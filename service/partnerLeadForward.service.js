const { mysqlcon } = require("../model/db");
const {
  ensureTutoringPartnerTables,
} = require("../utils/ensureTutoringPartners");
const { sendEmailService, sendTemplatedEmail } = require("../utils/email");

function istMonthStart() {
  const now = new Date();
  // Approximate IST as UTC+5:30 for month boundaries
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  return new Date(Date.UTC(y, m, 1, 0, 0, 0) - 5.5 * 60 * 60 * 1000);
}

async function monthlyDeliveredCount(partnerId) {
  const start = istMonthStart();
  const [rows] = await mysqlcon.promise().query(
    `SELECT COUNT(*) AS cnt FROM tutoring_partner_leads
     WHERE tutoring_partner_id = ? AND delivered_at IS NOT NULL AND delivered_at >= ?`,
    [partnerId, start]
  );
  return Number(rows[0]?.cnt) || 0;
}

/**
 * After a tutor-need is saved with partner_forward_consent=1,
 * deliver to ≤5 eligible partners (city + mode), fair rotation, monthly cap.
 * Never puts phone in email — link to partner leads inbox.
 */
async function forwardTutorNeedToPartners(tutorNeedId) {
  await ensureTutoringPartnerTables();
  const [needs] = await mysqlcon.promise().query(
    `SELECT * FROM tutors WHERE id = ? LIMIT 1`,
    [tutorNeedId]
  );
  const need = needs[0];
  if (!need || !need.partner_forward_consent) {
    return { forwarded: 0, reason: "no_consent" };
  }

  const city = String(need.city || "").trim();
  const mode = String(need.teaching_mode || "").trim().toLowerCase();
  if (!city) return { forwarded: 0, reason: "no_city" };

  // Eligible partners
  const [partners] = await mysqlcon.promise().query(
    `SELECT p.id, p.email, p.name, p.monthly_lead_cap, pr.city, pr.service_cities, pr.modes
     FROM tutoring_partners p
     LEFT JOIN tutoring_partner_profiles pr ON pr.tutoring_partner_id = p.id
     WHERE p.status = 'Active'
       AND p.discoverable = 1
       AND p.lead_forward_enabled = 1`
  );

  const eligible = [];
  for (const p of partners || []) {
    const cities = String(p.service_cities || p.city || "").toLowerCase();
    if (!cities.includes(city.toLowerCase()) && String(p.city || "").toLowerCase() !== city.toLowerCase()) {
      continue;
    }
    let modes = [];
    try {
      modes = p.modes ? JSON.parse(p.modes) : [];
    } catch {
      modes = String(p.modes || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    }
    modes = (modes || []).map((m) => String(m).toLowerCase());
    if (mode && modes.length && !modes.includes(mode) && !modes.includes("all")) {
      continue;
    }
    const used = await monthlyDeliveredCount(p.id);
    const cap = Number(p.monthly_lead_cap) || 5;
    if (used >= cap) {
      continue;
    }
    // Already received this need?
    const [dup] = await mysqlcon.promise().query(
      `SELECT id FROM tutoring_partner_leads
       WHERE tutor_need_id = ? AND tutoring_partner_id = ? LIMIT 1`,
      [tutorNeedId, p.id]
    );
    if (dup.length) continue;
    eligible.push({ ...p, used, cap });
  }

  if (!eligible.length) return { forwarded: 0, reason: "no_eligible" };

  // Fair rotation: shuffle remaining by id after last
  const cityKey = city.toLowerCase();
  const modeKey = mode || "";
  const [rot] = await mysqlcon.promise().query(
    `SELECT * FROM tutoring_partner_lead_rotation WHERE city_key = ? AND mode_key = ? LIMIT 1`,
    [cityKey, modeKey]
  );
  let ordered = [...eligible].sort((a, b) => a.id - b.id);
  const lastId = rot[0]?.last_partner_id;
  if (lastId) {
    const idx = ordered.findIndex((p) => p.id > lastId);
    if (idx > 0) {
      ordered = ordered.slice(idx).concat(ordered.slice(0, idx));
    } else if (idx === -1) {
      // all ids <= last → new cycle, keep sorted
    }
  }

  const picked = ordered.slice(0, 5);
  const fe = process.env.FRONTEND_URL || "https://www.eksathi.com";
  let lastDelivered = lastId || null;

  for (const p of picked) {
    const [ins] = await mysqlcon.promise().query(
      `INSERT INTO tutoring_partner_leads
       (tutor_need_id, tutoring_partner_id, consent_version, consent_at, delivered_at, contact_visible)
       VALUES (?, ?, 'v1', NOW(), NOW(), 1)`,
      [tutorNeedId, p.id]
    );
    if (!ins.insertId) continue;
    lastDelivered = p.id;
    try {
      const html = `<p>Hello ${p.name},</p>
        <p>A new tutor requirement matched your city/mode on EkSathi.</p>
        <p><a href="${fe}/tutoring-partner/leads">Open your leads inbox</a> to view details (login required).</p>
        <p>Contact numbers are never sent by email.</p>`;
      await sendEmailService(p.email, "New tutor lead on EkSathi", html);
    } catch (e) {
      console.warn("TP lead mail:", e?.message || e);
    }

    const usedNow = await monthlyDeliveredCount(p.id);
    if (usedNow >= (Number(p.monthly_lead_cap) || 5)) {
      try {
        const html = `<p>You have reached your monthly lead quota (${p.monthly_lead_cap || 5}). Contact EkSathi sales to continue receiving leads.</p>`;
        await sendEmailService(p.email, "Lead quota reached — EkSathi", html);
      } catch (_) {}
    }
  }

  await mysqlcon.promise().query(
    `INSERT INTO tutoring_partner_lead_rotation (city_key, mode_key, last_partner_id)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE last_partner_id = VALUES(last_partner_id)`,
    [cityKey, modeKey, lastDelivered]
  );

  return { forwarded: picked.length, partnerIds: picked.map((p) => p.id) };
}

module.exports = {
  forwardTutorNeedToPartners,
  monthlyDeliveredCount,
  istMonthStart,
};
