const { mysqlcon } = require("../model/db");
const {
  generateOTP,
  createJWT,
} = require("../service/auth.service");
const {
  hashingPassword,
  checkHashedPass,
} = require("../utils/validation");
const sendEmailService = require("../utils/email");
const {
  ensureTutoringPartnerTables,
} = require("../utils/ensureTutoringPartners");
const { getAgeFromDob } = require("../utils/profilePrivacy");
const fs = require("fs");
const path = require("path");
const {
  finalizePartnerKycFile,
  resolveKycDiskPath,
  contentTypeForPath,
  safeUnlink,
} = require("../utils/partnerKycStorage");

const ROLE = "tutoring_partner";
const ADMIN_ROLES = ["admin", "superadmin"];

const publicCard = (row, profile) => ({
  id: row.id,
  name: row.display_name || row.name,
  logo: row.logo || null,
  city: profile?.city || null,
  state: profile?.state || null,
  service_cities: safeJson(profile?.service_cities, []),
  services: safeJson(profile?.services, []),
  modes: safeJson(profile?.modes, []),
  teachers_on_board: profile?.teachers_on_board ?? null,
  year_started: profile?.year_started ?? null,
  registration_number: profile?.registration_number || null,
  badges: {
    emailVerified: ["Onboarding", "Pending", "Active"].includes(row.status),
    adminVerified: row.status === "Active" && !!row.discoverable,
    mobileVerified: false,
  },
});

function safeJson(val, fallback) {
  if (val == null || val === "") return fallback;
  if (typeof val === "object") return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function slugUsername(name, email) {
  const base = String(name || email.split("@")[0] || "partner")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 24);
  return `${base || "partner"}${Date.now().toString(36).slice(-6)}`;
}

async function loadPartner(id) {
  const [rows] = await mysqlcon.promise().query(
    `SELECT * FROM tutoring_partners WHERE id = ? LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function loadProfile(partnerId) {
  const [rows] = await mysqlcon.promise().query(
    `SELECT * FROM tutoring_partner_profiles WHERE tutoring_partner_id = ? LIMIT 1`,
    [partnerId]
  );
  return rows[0] || null;
}

async function audit(partnerId, adminUserId, action, detail) {
  try {
    await mysqlcon.promise().query(
      `INSERT INTO tutoring_partner_admin_audit
       (tutoring_partner_id, admin_user_id, action, detail) VALUES (?, ?, ?, ?)`,
      [partnerId, adminUserId || null, action, detail ? String(detail).slice(0, 2000) : null]
    );
  } catch (e) {
    console.warn("TP audit:", e?.message || e);
  }
}

const signup = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const mobile = String(req.body?.mobile || req.body?.contact || "")
      .replace(/\D/g, "")
      .slice(0, 15);
    const password = req.body?.password;
    const authorized = !!(req.body?.authorizedAccepted || req.body?.termsAccepted);

    if (!name || name.length < 3) {
      return res.status(400).json({ message: "Business name is required" });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: "Valid email is required" });
    }
    if (!mobile || mobile.length < 10) {
      return res.status(400).json({ message: "Valid mobile number is required" });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters" });
    }
    if (!authorized) {
      return res.status(400).json({
        message: "You must confirm you are authorised to register this business",
      });
    }

    const [existing] = await mysqlcon.promise().query(
      `SELECT id FROM tutoring_partners WHERE email = ? LIMIT 1`,
      [email]
    );
    if (existing.length) {
      return res.status(409).json({
        message: "Already Registered",
        desc: "This Tutoring Partner email is already registered.",
      });
    }

    const hashed = await hashingPassword(password);
    const username = slugUsername(name, email);
    const [ins] = await mysqlcon.promise().query(
      `INSERT INTO tutoring_partners
       (name, display_name, email, password, mobile, username, status, authorized_accepted)
       VALUES (?, ?, ?, ?, ?, ?, 'Verification', 1)`,
      [name, name, email, hashed, mobile, username]
    );
    const partnerId = ins.insertId;

    await mysqlcon.promise().query(
      `INSERT INTO tutoring_partner_profiles (tutoring_partner_id, poc_mobile, poc_email)
       VALUES (?, ?, ?)`,
      [partnerId, mobile, email]
    );

    const code = generateOTP();
    const expiredAt = new Date(Date.now() + 10 * 60 * 1000);
    await mysqlcon.promise().query(
      `INSERT INTO tutoring_partner_otp (tutoring_partner_id, code, expired_at) VALUES (?, ?, ?)`,
      [partnerId, code, expiredAt]
    );

    try {
      await sendEmailService.sendTemplatedEmail(
        { email, subject: `Your Verification OTP is ${code}` },
        { name, otpCode: code, expirationTime: "10 Minutes" },
        "SEND_OTP"
      );
    } catch (mailErr) {
      console.error("TP OTP mail:", mailErr?.message || mailErr);
    }

    return res.status(200).json({
      message: "Registered successfully. Check your email for the OTP.",
      userId: partnerId,
      expirationTime: expiredAt.toISOString(),
    });
  } catch (err) {
    console.error("TP signup:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const sendOtp = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const partnerId = req.body?.userId || req.body?.partnerId;
    const email = String(req.body?.email || "").trim().toLowerCase();
    let id = partnerId;
    if (!id && email) {
      const [rows] = await mysqlcon.promise().query(
        `SELECT id, name, email FROM tutoring_partners WHERE email = ? LIMIT 1`,
        [email]
      );
      if (!rows.length) {
        return res.status(404).json({ message: "Tutoring Partner not found" });
      }
      id = rows[0].id;
    }
    const partner = await loadPartner(id);
    if (!partner) {
      return res.status(404).json({ message: "Tutoring Partner not found" });
    }
    const code = generateOTP();
    const expiredAt = new Date(Date.now() + 10 * 60 * 1000);
    await mysqlcon.promise().query(
      `DELETE FROM tutoring_partner_otp WHERE tutoring_partner_id = ?`,
      [id]
    );
    await mysqlcon.promise().query(
      `INSERT INTO tutoring_partner_otp (tutoring_partner_id, code, expired_at) VALUES (?, ?, ?)`,
      [id, code, expiredAt]
    );
    await sendEmailService.sendTemplatedEmail(
      { email: partner.email, subject: `Your Verification OTP is ${code}` },
      { name: partner.name, otpCode: code, expirationTime: "10 Minutes" },
      "SEND_OTP"
    );
    return res.status(200).json({
      message: "OTP sent",
      userId: id,
      expirationTime: expiredAt.toISOString(),
    });
  } catch (err) {
    console.error("TP sendOtp:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const verifyOtp = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const userId = req.body?.userId;
    const code = String(req.body?.code || "").trim();
    if (!userId || !code) {
      return res.status(403).json({ message: "Invalid OTP Code" });
    }
    const now = new Date();
    const [otpRows] = await mysqlcon.promise().query(
      `SELECT * FROM tutoring_partner_otp
       WHERE tutoring_partner_id = ? AND code = ? AND expired_at > ?
       LIMIT 1`,
      [userId, code, now]
    );
    if (!otpRows.length) {
      return res.status(400).json({ message: "Invalid or expired OTP code" });
    }
    await mysqlcon.promise().query(
      `UPDATE tutoring_partners SET status = 'Onboarding' WHERE id = ?`,
      [userId]
    );
    await mysqlcon.promise().query(
      `DELETE FROM tutoring_partner_otp WHERE tutoring_partner_id = ?`,
      [userId]
    );
    const partner = await loadPartner(userId);
    const jwt = await createJWT({
      id: partner.id,
      email: partner.email,
      role: ROLE,
    });
    return res.status(200).json({
      message: "OTP code verified successfully",
      user: { ...partner, password: undefined, role: ROLE },
      jwt,
    });
  } catch (err) {
    console.error("TP verifyOtp:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const signin = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = req.body?.password;
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password required" });
    }
    const [rows] = await mysqlcon.promise().query(
      `SELECT * FROM tutoring_partners WHERE email = ? LIMIT 1`,
      [email]
    );
    if (!rows.length) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    const partner = rows[0];
    if (partner.status === "Verification") {
      try {
        const code = generateOTP();
        const expiredAt = new Date(Date.now() + 10 * 60 * 1000);
        await mysqlcon.promise().query(
          `DELETE FROM tutoring_partner_otp WHERE tutoring_partner_id = ?`,
          [partner.id]
        );
        await mysqlcon.promise().query(
          `INSERT INTO tutoring_partner_otp (tutoring_partner_id, code, expired_at) VALUES (?, ?, ?)`,
          [partner.id, code, expiredAt]
        );
        await sendEmailService.sendTemplatedEmail(
          { email: partner.email, subject: `Your Verification OTP is ${code}` },
          {
            name: partner.name,
            otpCode: code,
            expirationTime: "10 Minutes",
          },
          "SEND_OTP"
        );
      } catch (e) {
        console.warn("TP resend OTP on signin:", e?.message || e);
      }
      return res.status(403).json({
        message: "Email not verified. OTP sent.",
        userId: partner.id,
        status: partner.status,
      });
    }
    if (partner.status === "Suspended") {
      return res.status(403).json({ message: "Account suspended" });
    }
    const ok = await checkHashedPass(password, partner.password);
    if (!ok) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    const jwt = await createJWT({
      id: partner.id,
      email: partner.email,
      role: ROLE,
    });
    const { password: _, ...safe } = partner;
    return res.status(200).json({
      message: "Login successful",
      user: { ...safe, role: ROLE },
      jwt,
    });
  } catch (err) {
    console.error("TP signin:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const getMe = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const partner = await loadPartner(req.user.id);
    if (!partner) return res.status(404).json({ message: "Not found" });
    const profile = await loadProfile(partner.id);
    const { password, ...safe } = partner;
    return res.json({ success: true, partner: { ...safe, role: ROLE }, profile });
  } catch (err) {
    console.error("TP getMe:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const parseKycDocs = (raw) => {
  const list = safeJson(raw, []);
  return Array.isArray(list)
    ? list.filter((d) => d && (d.id || d.url || d.storedName))
    : [];
};

const findDocInList = (docs, docId) =>
  (docs || []).find((d) => String(d?.id) === String(docId));

const isAdminUser = (user) => ADMIN_ROLES.includes(user?.role);

/** Append a KYC/business document to partner profile (PDF or image). */
const uploadKycDocument = async (req, res) => {
  const tmpPath = req.file?.path || null;
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      safeUnlink(tmpPath);
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const partner = await loadPartner(req.user.id);
    if (!partner) {
      safeUnlink(tmpPath);
      return res.status(404).json({ message: "Not found" });
    }
    if (["Suspended", "Rejected"].includes(partner.status)) {
      safeUnlink(tmpPath);
      return res.status(403).json({
        message: "Account cannot be updated in this status",
      });
    }
    if (!tmpPath || !fs.existsSync(tmpPath)) {
      return res.status(400).json({
        message: "Document file required (PDF or JPG/PNG, max 5MB)",
      });
    }
    const docType = String(req.body?.doc_type || req.body?.type || "other")
      .trim()
      .slice(0, 64);
    const originalName = String(
      req.body?.original_name || req.file?.originalname || "document"
    ).slice(0, 255);

    const conn = await mysqlcon.promise().getConnection();
    let finalized = null;
    try {
      await conn.beginTransaction();

      // Ensure profile row exists
      const [existing] = await conn.query(
        `SELECT id, kyc_docs_json FROM tutoring_partner_profiles
         WHERE tutoring_partner_id = ? LIMIT 1 FOR UPDATE`,
        [partner.id]
      );
      if (!existing[0]) {
        await conn.query(
          `INSERT INTO tutoring_partner_profiles (tutoring_partner_id) VALUES (?)`,
          [partner.id]
        );
      }

      const [locked] = await conn.query(
        `SELECT kyc_docs_json FROM tutoring_partner_profiles
         WHERE tutoring_partner_id = ? LIMIT 1 FOR UPDATE`,
        [partner.id]
      );
      const docs = parseKycDocs(locked[0]?.kyc_docs_json);
      if (docs.length >= 8) {
        await conn.rollback();
        safeUnlink(tmpPath);
        return res.status(400).json({
          message: "Maximum 8 documents allowed. Remove one to add another.",
        });
      }

      finalized = finalizePartnerKycFile(
        tmpPath,
        partner.id,
        originalName,
        req.file.mimetype
      );
      if (!finalized) {
        await conn.rollback();
        return res.status(400).json({
          message: "Invalid or unsupported file content (PDF/JPG/PNG/WebP only)",
        });
      }

      const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const entry = {
        id: docId,
        type: docType || "other",
        name: originalName,
        storedName: finalized.storedName,
        // Authenticated download path (not a public static URL)
        url: `/app/tutoring-partners/me/kyc-docs/${docId}/file`,
        uploadedAt: new Date().toISOString(),
      };
      docs.push(entry);
      await conn.query(
        `UPDATE tutoring_partner_profiles SET kyc_docs_json = ? WHERE tutoring_partner_id = ?`,
        [JSON.stringify(docs), partner.id]
      );
      await conn.commit();
      return res.json({
        success: true,
        document: entry,
        documents: docs,
        message: "Document uploaded",
      });
    } catch (txErr) {
      try {
        await conn.rollback();
      } catch (_) {
        /* ignore */
      }
      if (finalized?.absolutePath) safeUnlink(finalized.absolutePath);
      safeUnlink(tmpPath);
      throw txErr;
    } finally {
      conn.release();
    }
  } catch (err) {
    safeUnlink(tmpPath);
    console.error("TP uploadKycDocument:", err?.message || err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const removeKycDocument = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const docId = String(req.params?.docId || req.body?.id || "").trim();
    if (!docId || docId.length > 128 || /[\\/]/.test(docId)) {
      return res.status(400).json({ message: "Document id required" });
    }

    let partnerId = null;
    if (req.user?.role === ROLE) {
      const partner = await loadPartner(req.user.id);
      if (!partner) return res.status(404).json({ message: "Not found" });
      if (["Suspended", "Rejected"].includes(partner.status)) {
        return res.status(403).json({
          message: "Account cannot be updated in this status",
        });
      }
      partnerId = partner.id;
    } else if (isAdminUser(req.user)) {
      partnerId = Number(req.params?.partnerId || req.body?.partnerId);
      if (!partnerId) {
        return res.status(400).json({ message: "Partner id required" });
      }
    } else {
      return res.status(403).json({ message: "Forbidden" });
    }

    const profile = await loadProfile(partnerId);
    if (!profile) return res.status(404).json({ message: "Not found" });
    const allDocs = parseKycDocs(profile.kyc_docs_json);
    const target = findDocInList(allDocs, docId);
    if (!target) {
      return res.status(404).json({ message: "Document not found" });
    }

    const diskPath = resolveKycDiskPath(target);
    const docs = allDocs.filter((d) => String(d.id) !== String(docId));
    await mysqlcon.promise().query(
      `UPDATE tutoring_partner_profiles SET kyc_docs_json = ? WHERE tutoring_partner_id = ?`,
      [JSON.stringify(docs), partnerId]
    );
    // Remove file after DB update; missing file is OK
    if (diskPath) safeUnlink(diskPath);

    return res.json({
      success: true,
      documents: docs,
      message: "Document removed",
    });
  } catch (err) {
    console.error("TP removeKycDocument:", err?.message || err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * Authenticated KYC download — owner or admin/superadmin.
 * Authorization is based on DB doc id ownership, not client-supplied paths.
 */
const downloadKycDocument = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const docId = String(req.params?.docId || "").trim();
    if (!docId) {
      return res.status(400).json({ message: "Document id required" });
    }

    let partnerId = null;
    if (req.user?.role === ROLE) {
      partnerId = req.user.id;
    } else if (isAdminUser(req.user)) {
      partnerId = Number(req.params?.partnerId);
      if (!partnerId) {
        return res.status(400).json({ message: "Partner id required" });
      }
    } else {
      return res.status(403).json({ message: "Forbidden" });
    }

    const partner = await loadPartner(partnerId);
    if (!partner) return res.status(404).json({ message: "Not found" });

    // Partner may only download own docs
    if (req.user?.role === ROLE && Number(req.user.id) !== Number(partner.id)) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const profile = await loadProfile(partner.id);
    const docs = parseKycDocs(profile?.kyc_docs_json);
    const doc = findDocInList(docs, docId);
    if (!doc) {
      return res.status(404).json({ message: "Document not found" });
    }

    const diskPath = resolveKycDiskPath(doc);
    if (!diskPath) {
      return res.status(404).json({ message: "File not found" });
    }

    const downloadName = String(doc.name || path.basename(diskPath))
      .replace(/[\r\n"]/g, "")
      .slice(0, 180);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", contentTypeForPath(diskPath));
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${downloadName.replace(/"/g, "")}"`
    );
    res.setHeader("Cache-Control", "private, no-store");
    return fs.createReadStream(diskPath).pipe(res);
  } catch (err) {
    console.error("TP downloadKycDocument:", err?.message || err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/** Logo upload — same pattern as user profile photo (multer + ImageReduce). */
const uploadLogo = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const partner = await loadPartner(req.user.id);
    if (!partner) return res.status(404).json({ message: "Not found" });
    if (["Suspended", "Rejected"].includes(partner.status)) {
      return res.status(403).json({ message: "Account cannot be updated in this status" });
    }
    const logoUrl =
      req.file?.url ||
      req.body?.profile_pic_url ||
      req.body?.logo ||
      null;
    if (!logoUrl) {
      return res.status(400).json({ message: "Logo image required" });
    }
    await mysqlcon.promise().query(
      `UPDATE tutoring_partners SET logo = ? WHERE id = ?`,
      [logoUrl, partner.id]
    );
    return res.json({ success: true, logo: logoUrl });
  } catch (err) {
    console.error("TP uploadLogo:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const updateProfile = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const id = req.user.id;
    const partner = await loadPartner(id);
    if (!partner) return res.status(404).json({ message: "Not found" });
    if (["Suspended", "Rejected"].includes(partner.status)) {
      return res.status(403).json({ message: "Account cannot be updated in this status" });
    }

    const b = req.body || {};
    if (b.display_name || b.name || b.logo || b.mobile) {
      await mysqlcon.promise().query(
        `UPDATE tutoring_partners SET
           display_name = COALESCE(?, display_name),
           name = COALESCE(?, name),
           logo = COALESCE(?, logo),
           mobile = COALESCE(?, mobile)
         WHERE id = ?`,
        [
          b.display_name || null,
          b.name || null,
          b.logo || null,
          b.mobile ? String(b.mobile).replace(/\D/g, "").slice(0, 15) : null,
          id,
        ]
      );
    }

    const jsonFields = ["service_cities", "services", "modes", "kyc_docs_json"];
    const profilePayload = { ...b };
    for (const f of jsonFields) {
      if (profilePayload[f] != null && typeof profilePayload[f] !== "string") {
        profilePayload[f] = JSON.stringify(profilePayload[f]);
      }
    }

    const existing = await loadProfile(id);
    if (!existing) {
      await mysqlcon.promise().query(
        `INSERT INTO tutoring_partner_profiles (tutoring_partner_id) VALUES (?)`,
        [id]
      );
    }

    await mysqlcon.promise().query(
      `UPDATE tutoring_partner_profiles SET
        business_type = COALESCE(?, business_type),
        about = COALESCE(?, about),
        address = COALESCE(?, address),
        city = COALESCE(?, city),
        state = COALESCE(?, state),
        country = COALESCE(?, country),
        postal_code = COALESCE(?, postal_code),
        service_cities = COALESCE(?, service_cities),
        services = COALESCE(?, services),
        modes = COALESCE(?, modes),
        teachers_on_board = COALESCE(?, teachers_on_board),
        year_started = COALESCE(?, year_started),
        registration_number = COALESCE(?, registration_number),
        pan = COALESCE(?, pan),
        gstin = COALESCE(?, gstin),
        gst_not_applicable = COALESCE(?, gst_not_applicable),
        gst_na_reason = COALESCE(?, gst_na_reason),
        poc_name = COALESCE(?, poc_name),
        poc_designation = COALESCE(?, poc_designation),
        poc_email = COALESCE(?, poc_email),
        poc_mobile = COALESCE(?, poc_mobile),
        website = COALESCE(?, website),
        kyc_docs_json = COALESCE(?, kyc_docs_json)
      WHERE tutoring_partner_id = ?`,
      [
        profilePayload.business_type ?? null,
        profilePayload.about ?? null,
        profilePayload.address ?? null,
        profilePayload.city ?? null,
        profilePayload.state ?? null,
        profilePayload.country ?? null,
        profilePayload.postal_code ?? null,
        profilePayload.service_cities ?? null,
        profilePayload.services ?? null,
        profilePayload.modes ?? null,
        profilePayload.teachers_on_board ?? null,
        profilePayload.year_started ?? null,
        profilePayload.registration_number ?? null,
        profilePayload.pan ?? null,
        profilePayload.gstin ?? null,
        profilePayload.gst_not_applicable ?? null,
        profilePayload.gst_na_reason ?? null,
        profilePayload.poc_name ?? null,
        profilePayload.poc_designation ?? null,
        profilePayload.poc_email ?? null,
        profilePayload.poc_mobile ?? null,
        profilePayload.website ?? null,
        profilePayload.kyc_docs_json ?? null,
        id,
      ]
    );

    return res.json({ success: true, message: "Profile updated" });
  } catch (err) {
    console.error("TP updateProfile:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const submitForApproval = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const id = req.user.id;
    const profile = await loadProfile(id);
    if (!profile?.city || !profile?.business_type || !profile?.pan) {
      return res.status(400).json({
        message:
          "Complete mandatory profile fields (business type, city, PAN) before submit",
      });
    }
    if (!profile.gstin && !profile.gst_not_applicable) {
      return res.status(400).json({
        message: "Provide GSTIN or mark GST not applicable",
      });
    }
    const kycDocs = parseKycDocs(profile.kyc_docs_json);
    if (!kycDocs.length) {
      return res.status(400).json({
        message:
          "Upload at least one business / KYC document before submitting for approval",
      });
    }
    await mysqlcon.promise().query(
      `UPDATE tutoring_partners SET status = 'Pending', rejection_reason = NULL WHERE id = ?`,
      [id]
    );
    await audit(id, null, "submit_for_approval", null);
    return res.json({
      success: true,
      message: "Submitted for admin approval. Listing stays private until approved.",
      status: "Pending",
    });
  } catch (err) {
    console.error("TP submitForApproval:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/** Public directory — Active + discoverable only */
const listPublic = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const city = String(req.query?.city || "").trim();
    let sql = `
      SELECT p.*, pr.city, pr.state, pr.service_cities, pr.services, pr.modes,
             pr.teachers_on_board, pr.year_started, pr.registration_number, pr.about
      FROM tutoring_partners p
      LEFT JOIN tutoring_partner_profiles pr ON pr.tutoring_partner_id = p.id
      WHERE p.status = 'Active' AND p.discoverable = 1`;
    const params = [];
    if (city) {
      sql += ` AND (pr.city LIKE ? OR pr.service_cities LIKE ?)`;
      params.push(`%${city}%`, `%${city}%`);
    }
    sql += ` ORDER BY p.name ASC LIMIT 200`;
    const [rows] = await mysqlcon.promise().query(sql, params);
    const cards = rows.map((r) =>
      publicCard(r, {
        city: r.city,
        state: r.state,
        service_cities: r.service_cities,
        services: r.services,
        modes: r.modes,
        teachers_on_board: r.teachers_on_board,
        year_started: r.year_started,
        registration_number: r.registration_number,
      })
    );
    return res.json({ success: true, results: cards });
  } catch (err) {
    console.error("TP listPublic:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const getPublicById = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const id = req.params.id;
    const partner = await loadPartner(id);
    if (!partner || partner.status !== "Active" || !partner.discoverable) {
      return res.status(404).json({ message: "Tutoring Partner not found" });
    }
    const profile = await loadProfile(id);
    const card = publicCard(partner, profile);

    // Guests: card only
    if (!req.user?.id) {
      return res.json({
        success: true,
        partner: card,
        detail: null,
        requireLogin: true,
      });
    }

    // Logged-in: detail without PII
    const detail = {
      ...card,
      about: profile?.about || null,
      address_city: profile?.city || null,
      website: profile?.website || null,
      modes: safeJson(profile?.modes, []),
      services: safeJson(profile?.services, []),
      service_cities: safeJson(profile?.service_cities, []),
      trustNote:
        "Verified Tutoring Partner means this business passed EkSathi's stated review. It does not mean every tutor they supply has been individually identity-verified.",
    };

    return res.json({
      success: true,
      partner: card,
      detail,
      requireLogin: false,
    });
  } catch (err) {
    console.error("TP getPublicById:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * Directory Enquire — separate from tutor-need Connect.
 * Under-18: message-only (no contact either way).
 */
const createEnquiry = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (!req.user?.id || req.user.role === ROLE || req.user.role === "institute") {
      return res.status(401).json({ message: "Login as a member to enquire" });
    }
    const partnerId = Number(req.params.id);
    const message = String(req.body?.message || "").trim();
    if (!message || message.length < 5) {
      return res.status(400).json({ message: "Message is required" });
    }
    const partner = await loadPartner(partnerId);
    if (!partner || partner.status !== "Active" || !partner.discoverable) {
      return res.status(404).json({ message: "Tutoring Partner not found" });
    }
    if (!partner.contact_enabled) {
      return res.status(403).json({ message: "Enquiries are disabled for this partner" });
    }

    // Under-18: allow message store only; never return partner contact
    let under18 = false;
    if (String(req.user.role).toLowerCase() === "student") {
      const [prof] = await mysqlcon.promise().query(
        `SELECT dob FROM user_profiles WHERE user_id = ? LIMIT 1`,
        [req.user.id]
      );
      const age = getAgeFromDob(prof[0]?.dob);
      under18 = age === null || age < 18;
    }

    await mysqlcon.promise().query(
      `INSERT INTO tutoring_partner_enquiries
       (tutoring_partner_id, sender_user_id, message) VALUES (?, ?, ?)`,
      [partnerId, req.user.id, message.slice(0, 4000)]
    );

    return res.status(201).json({
      success: true,
      message: under18
        ? "Message sent. Contact numbers are not shared for student accounts under 18."
        : "Enquiry sent. The partner will respond through EkSathi.",
      messageOnly: under18,
      partnerContact: null,
    });
  } catch (err) {
    console.error("TP createEnquiry:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const listEnquiries = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const [rows] = await mysqlcon.promise().query(
      `SELECT id, sender_user_id, message, status, createdAt
       FROM tutoring_partner_enquiries
       WHERE tutoring_partner_id = ?
       ORDER BY createdAt DESC LIMIT 200`,
      [req.user.id]
    );
    return res.json({ success: true, results: rows });
  } catch (err) {
    console.error("TP listEnquiries:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const listLeads = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const [rows] = await mysqlcon.promise().query(
      `SELECT l.*, t.subject, t.class, t.city, t.state, t.teaching_mode, t.name AS requester_name,
              t.posted_by_user_id
       FROM tutoring_partner_leads l
       JOIN tutors t ON t.id = l.tutor_need_id
       WHERE l.tutoring_partner_id = ?
       ORDER BY l.createdAt DESC LIMIT 200`,
      [req.user.id]
    );

    const results = [];
    for (const row of rows) {
      let phone = null;
      if (row.contact_visible && row.posted_by_user_id) {
        const [u] = await mysqlcon.promise().query(
          `SELECT u.role, u.phone, up.parent_phone
           FROM users u
           LEFT JOIN user_profiles up ON up.user_id = u.id
           WHERE u.id = ? LIMIT 1`,
          [row.posted_by_user_id]
        );
        if (u[0] && String(u[0].role).toLowerCase() === "student") {
          phone = u[0].parent_phone || null;
        } else {
          phone = u[0]?.phone || null;
        }
      } else if (row.contact_visible) {
        const [t] = await mysqlcon.promise().query(
          `SELECT phone FROM tutors WHERE id = ? LIMIT 1`,
          [row.tutor_need_id]
        );
        phone = t[0]?.phone || null;
      }
      results.push({
        id: row.id,
        tutor_need_id: row.tutor_need_id,
        subject: row.subject,
        class: row.class,
        city: row.city,
        teaching_mode: row.teaching_mode,
        requester_name: row.requester_name,
        delivered_at: row.delivered_at,
        phone: row.contact_visible ? phone : null,
        contactLocked: !row.contact_visible || !phone,
      });
    }
    return res.json({ success: true, results });
  } catch (err) {
    console.error("TP listLeads:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

// ——— Super-admin ———

const adminList = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const status = req.query?.status;
    let sql = `SELECT id, name, display_name, email, mobile, status, discoverable,
                      can_post_jobs, contact_enabled, lead_forward_enabled,
                      monthly_lead_cap, rejection_reason, createdAt
               FROM tutoring_partners`;
    const params = [];
    if (status) {
      sql += ` WHERE status = ?`;
      params.push(status);
    }
    sql += ` ORDER BY createdAt DESC LIMIT 500`;
    const [rows] = await mysqlcon.promise().query(sql, params);
    return res.json({ success: true, results: rows });
  } catch (err) {
    console.error("TP adminList:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const adminGet = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const partner = await loadPartner(req.params.id);
    if (!partner) return res.status(404).json({ message: "Not found" });
    const profile = await loadProfile(partner.id);
    const { password, ...safe } = partner;
    return res.json({ success: true, partner: safe, profile });
  } catch (err) {
    console.error("TP adminGet:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/** Super-admin full edit — partner + profile + optional password reset */
const adminUpdate = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const id = req.params.id;
    const partner = await loadPartner(id);
    if (!partner) return res.status(404).json({ message: "Not found" });

    const b = req.body || {};
    const name = b.display_name || b.name || null;
    let passwordHash = null;
    if (b.password && String(b.password).length >= 6) {
      passwordHash = await hashingPassword(String(b.password));
    }

    await mysqlcon.promise().query(
      `UPDATE tutoring_partners SET
         display_name = COALESCE(?, display_name),
         name = COALESCE(?, name),
         email = COALESCE(?, email),
         mobile = COALESCE(?, mobile),
         logo = COALESCE(?, logo),
         password = COALESCE(?, password),
         discoverable = COALESCE(?, discoverable),
         can_post_jobs = COALESCE(?, can_post_jobs),
         contact_enabled = COALESCE(?, contact_enabled),
         lead_forward_enabled = COALESCE(?, lead_forward_enabled),
         monthly_lead_cap = COALESCE(?, monthly_lead_cap)
       WHERE id = ?`,
      [
        name,
        b.name || name,
        b.email ? String(b.email).trim().toLowerCase() : null,
        b.mobile != null
          ? String(b.mobile).replace(/\D/g, "").slice(0, 15)
          : null,
        b.logo || null,
        passwordHash,
        b.discoverable !== undefined ? (b.discoverable ? 1 : 0) : null,
        b.can_post_jobs !== undefined ? (b.can_post_jobs ? 1 : 0) : null,
        b.contact_enabled !== undefined ? (b.contact_enabled ? 1 : 0) : null,
        b.lead_forward_enabled !== undefined
          ? b.lead_forward_enabled
            ? 1
            : 0
          : null,
        b.monthly_lead_cap != null ? Number(b.monthly_lead_cap) : null,
        id,
      ]
    );

    const jsonFields = ["service_cities", "services", "modes", "kyc_docs_json"];
    const profilePayload = { ...b };
    for (const f of jsonFields) {
      if (profilePayload[f] != null && typeof profilePayload[f] !== "string") {
        profilePayload[f] = JSON.stringify(profilePayload[f]);
      }
    }

    const existing = await loadProfile(id);
    if (!existing) {
      await mysqlcon.promise().query(
        `INSERT INTO tutoring_partner_profiles (tutoring_partner_id) VALUES (?)`,
        [id]
      );
    }

    await mysqlcon.promise().query(
      `UPDATE tutoring_partner_profiles SET
        business_type = COALESCE(?, business_type),
        about = COALESCE(?, about),
        address = COALESCE(?, address),
        city = COALESCE(?, city),
        state = COALESCE(?, state),
        country = COALESCE(?, country),
        postal_code = COALESCE(?, postal_code),
        service_cities = COALESCE(?, service_cities),
        services = COALESCE(?, services),
        modes = COALESCE(?, modes),
        teachers_on_board = COALESCE(?, teachers_on_board),
        year_started = COALESCE(?, year_started),
        registration_number = COALESCE(?, registration_number),
        pan = COALESCE(?, pan),
        gstin = COALESCE(?, gstin),
        gst_not_applicable = COALESCE(?, gst_not_applicable),
        poc_name = COALESCE(?, poc_name),
        poc_designation = COALESCE(?, poc_designation),
        poc_email = COALESCE(?, poc_email),
        poc_mobile = COALESCE(?, poc_mobile),
        website = COALESCE(?, website)
      WHERE tutoring_partner_id = ?`,
      [
        profilePayload.business_type ?? null,
        profilePayload.about ?? null,
        profilePayload.address ?? null,
        profilePayload.city ?? null,
        profilePayload.state ?? null,
        profilePayload.country ?? null,
        profilePayload.postal_code ?? null,
        profilePayload.service_cities ?? null,
        profilePayload.services ?? null,
        profilePayload.modes ?? null,
        profilePayload.teachers_on_board ?? null,
        profilePayload.year_started ?? null,
        profilePayload.registration_number ?? null,
        profilePayload.pan ?? null,
        profilePayload.gstin ?? null,
        profilePayload.gst_not_applicable ?? null,
        profilePayload.poc_name ?? null,
        profilePayload.poc_designation ?? null,
        profilePayload.poc_email ?? null,
        profilePayload.poc_mobile ?? null,
        profilePayload.website ?? null,
        id,
      ]
    );

    await audit(id, req.user?.id, "admin_edit", JSON.stringify({
      fields: Object.keys(b).filter((k) => k !== "password"),
      passwordReset: Boolean(passwordHash),
    }));

    const updated = await loadPartner(id);
    const profile = await loadProfile(id);
    const { password: _, ...safe } = updated;
    return res.json({
      success: true,
      message: "Tutoring partner updated",
      partner: safe,
      profile,
    });
  } catch (err) {
    console.error("TP adminUpdate:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const adminUpdateStatus = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    const id = req.params.id;
    const partner = await loadPartner(id);
    if (!partner) return res.status(404).json({ message: "Not found" });

    const status = req.body?.status;
    const rejection_reason = req.body?.rejection_reason || null;
    const allowed = [
      "Active",
      "Rejected",
      "Suspended",
      "Pending",
      "On-Hold",
      "Inactive",
      "Onboarding",
    ];
    if (!allowed.includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    let discoverable = partner.discoverable;
    let can_post_jobs = partner.can_post_jobs;
    let contact_enabled = partner.contact_enabled;
    let lead_forward_enabled = partner.lead_forward_enabled;

    if (status === "Active") {
      discoverable = req.body?.discoverable !== undefined ? (req.body.discoverable ? 1 : 0) : 1;
      can_post_jobs = req.body?.can_post_jobs !== undefined ? (req.body.can_post_jobs ? 1 : 0) : 1;
      contact_enabled =
        req.body?.contact_enabled !== undefined ? (req.body.contact_enabled ? 1 : 0) : 1;
      lead_forward_enabled =
        req.body?.lead_forward_enabled !== undefined
          ? req.body.lead_forward_enabled
            ? 1
            : 0
          : 1;
    }
    if (["Rejected", "Suspended", "Inactive"].includes(status)) {
      discoverable = 0;
      can_post_jobs = 0;
      contact_enabled = 0;
      lead_forward_enabled = 0;
    }

    const cap =
      req.body?.monthly_lead_cap != null
        ? Number(req.body.monthly_lead_cap)
        : partner.monthly_lead_cap;

    await mysqlcon.promise().query(
      `UPDATE tutoring_partners SET
         status = ?, rejection_reason = ?, discoverable = ?, can_post_jobs = ?,
         contact_enabled = ?, lead_forward_enabled = ?, monthly_lead_cap = ?
       WHERE id = ?`,
      [
        status,
        status === "Rejected" ? rejection_reason : null,
        discoverable,
        can_post_jobs,
        contact_enabled,
        lead_forward_enabled,
        Number.isFinite(cap) ? cap : 5,
        id,
      ]
    );

    await audit(
      id,
      req.user?.id,
      status === "Active" ? "approve" : status.toLowerCase(),
      rejection_reason || JSON.stringify(req.body || {})
    );

    if (status === "Active") {
      try {
        await sendEmailService.sendWelcomeMail(
          partner.email,
          partner.username || partner.name,
          "Tutoring Partner",
          process.env.FRONTEND_URL || "https://www.eksathi.com/",
          partner.name || "Partner",
          "",
          ""
        );
      } catch (e) {
        console.warn("TP welcome mail:", e?.message || e);
      }
    }

    return res.json({ success: true, message: `Status set to ${status}` });
  } catch (err) {
    console.error("TP adminUpdateStatus:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const { default: slugify } = require("slugify");
const { uid } = require("uid");

/** Partner job post — draft anytime; live only if Active + can_post_jobs */
const createJob = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const partner = await loadPartner(req.user.id);
    if (!partner) return res.status(404).json({ message: "Not found" });

    const {
      job_title,
      job_description,
      employment_type,
      work_schedule,
      salary_range,
      subjects,
      minimum_qualification,
      experience,
      job_location,
      designation,
      vacancies,
      special_note,
      category_id,
      start_date,
      end_date,
      teaching_delivery_mode,
      publish,
      name,
      email,
      phone,
    } = req.body || {};

    if (!job_title || !job_description) {
      return res.status(400).json({ message: "job_title and job_description required" });
    }

    // Same teacher-requirement form as Institute: go live when allowed;
    // otherwise save draft so Pending partners can still raise requirements.
    const preferLive =
      publish === undefined ||
      publish === null ||
      publish === true ||
      publish === 1 ||
      publish === "1";
    const canGoLive =
      partner.status === "Active" && Boolean(partner.can_post_jobs);
    const status = preferLive && canGoLive ? "active" : "draft";

    const slug =
      slugify(String(job_title).toLowerCase().replace(/[^a-z0-9]+/g, "-")) +
      uid(5);

    const [ins] = await mysqlcon.promise().query(
      `INSERT INTO job_descriptions
       (slug, institute_id, tutoring_partner_id, poster_type, name, email, phone,
        job_title, job_description, employment_type, work_schedule, salary_range,
        subjects, minimum_qualification, experience, job_location, designation,
        vacancies, special_note, createdAt, expiry_date, job_category_id, status,
        teaching_delivery_mode)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?,?,?)`,
      [
        slug,
        null,
        partner.id,
        "tutoring_partner",
        name || partner.display_name || partner.name,
        email || partner.email,
        phone || partner.mobile || "0000000000",
        job_title,
        job_description,
        JSON.stringify(employment_type || []),
        JSON.stringify(work_schedule || []),
        salary_range || "",
        JSON.stringify(subjects || []),
        JSON.stringify(minimum_qualification || []),
        experience || "",
        job_location || "",
        designation || "",
        vacancies || 1,
        special_note || "",
        end_date || start_date || null,
        category_id || null,
        status,
        teaching_delivery_mode || null,
      ]
    );

    return res.status(201).json({
      success: true,
      message:
        status === "active"
          ? "Job published"
          : "Job saved as draft (live publish needs Active account + Post jobs)",
      jobId: ins.insertId,
      status,
      poster_type: "tutoring_partner",
    });
  } catch (err) {
    console.error("TP createJob:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

const listMyJobs = async (req, res) => {
  try {
    await ensureTutoringPartnerTables();
    if (req.user?.role !== ROLE) {
      return res.status(403).json({ message: "Tutoring Partner only" });
    }
    const [rows] = await mysqlcon.promise().query(
      `SELECT jd.*,
         (SELECT COUNT(*) FROM job_applications ja WHERE ja.job_id = jd.id) AS totalApplications
       FROM job_descriptions jd
       WHERE jd.tutoring_partner_id = ? AND jd.poster_type = 'tutoring_partner'
       ORDER BY jd.createdAt DESC LIMIT 200`,
      [req.user.id]
    );
    return res.json({ success: true, results: rows });
  } catch (err) {
    console.error("TP listMyJobs:", err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

module.exports = {
  ROLE,
  uploadKycDocument,
  removeKycDocument,
  downloadKycDocument,
  signup,
  sendOtp,
  verifyOtp,
  signin,
  getMe,
  uploadLogo,
  updateProfile,
  submitForApproval,
  listPublic,
  getPublicById,
  createEnquiry,
  listEnquiries,
  listLeads,
  createJob,
  listMyJobs,
  adminList,
  adminGet,
  adminUpdate,
  adminUpdateStatus,
  ensureTutoringPartnerTables,
  loadPartner,
  loadProfile,
  publicCard,
  safeJson,
};
