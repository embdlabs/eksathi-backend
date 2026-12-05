const { mysqlcon } = require("../model/db");

let ensured = false;

/**
 * Runtime tables for Tutoring Partners (no formal migrations).
 * Also ensures job_descriptions.poster_type / tutoring_partner_id.
 */
const ensureTutoringPartnerTables = async () => {
  if (ensured) return;
  const p = mysqlcon.promise();

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partners (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      display_name VARCHAR(255) NULL,
      email VARCHAR(255) NOT NULL,
      password VARCHAR(255) NOT NULL,
      mobile VARCHAR(20) NOT NULL DEFAULT '',
      username VARCHAR(255) NOT NULL,
      logo VARCHAR(500) NULL,
      status ENUM(
        'Verification','Onboarding','Pending','Active','Inactive','On-Hold','Suspended','Rejected'
      ) NOT NULL DEFAULT 'Verification',
      discoverable TINYINT(1) NOT NULL DEFAULT 0,
      can_post_jobs TINYINT(1) NOT NULL DEFAULT 0,
      contact_enabled TINYINT(1) NOT NULL DEFAULT 0,
      lead_forward_enabled TINYINT(1) NOT NULL DEFAULT 0,
      monthly_lead_cap INT NOT NULL DEFAULT 5,
      rejection_reason TEXT NULL,
      authorized_accepted TINYINT(1) NOT NULL DEFAULT 0,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tp_email (email),
      UNIQUE KEY uq_tp_username (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partner_profiles (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tutoring_partner_id INT NOT NULL,
      business_type VARCHAR(64) NULL,
      about TEXT NULL,
      address VARCHAR(500) NULL,
      city VARCHAR(120) NULL,
      state VARCHAR(120) NULL,
      country VARCHAR(120) NOT NULL DEFAULT 'India',
      postal_code VARCHAR(20) NULL,
      service_cities TEXT NULL,
      services TEXT NULL,
      modes TEXT NULL,
      teachers_on_board INT NULL,
      year_started INT NULL,
      registration_number VARCHAR(120) NULL,
      pan VARCHAR(32) NULL,
      gstin VARCHAR(32) NULL,
      gst_not_applicable TINYINT(1) NOT NULL DEFAULT 0,
      gst_na_reason VARCHAR(255) NULL,
      poc_name VARCHAR(120) NULL,
      poc_designation VARCHAR(120) NULL,
      poc_email VARCHAR(255) NULL,
      poc_mobile VARCHAR(20) NULL,
      website VARCHAR(255) NULL,
      kyc_docs_json TEXT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tpp_partner (tutoring_partner_id),
      CONSTRAINT fk_tpp_partner FOREIGN KEY (tutoring_partner_id)
        REFERENCES tutoring_partners(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partner_otp (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tutoring_partner_id INT NOT NULL,
      code VARCHAR(12) NOT NULL,
      expired_at DATETIME NOT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_tp_otp_partner (tutoring_partner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partner_enquiries (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tutoring_partner_id INT NOT NULL,
      sender_user_id INT NULL,
      message TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_tpe_partner (tutoring_partner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partner_leads (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tutor_need_id INT NOT NULL,
      tutoring_partner_id INT NOT NULL,
      consent_version VARCHAR(32) NULL,
      consent_at DATETIME NULL,
      delivered_at DATETIME NULL,
      contact_visible TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_lead_need_partner (tutor_need_id, tutoring_partner_id),
      KEY idx_tpl_partner_month (tutoring_partner_id, delivered_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partner_lead_rotation (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      city_key VARCHAR(120) NOT NULL,
      mode_key VARCHAR(64) NOT NULL DEFAULT '',
      last_partner_id INT NULL,
      cycle_json TEXT NULL,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_rot_city_mode (city_key, mode_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS tutoring_partner_admin_audit (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tutoring_partner_id INT NOT NULL,
      admin_user_id INT NULL,
      action VARCHAR(64) NOT NULL,
      detail TEXT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_tpaa_partner (tutoring_partner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // Job poster columns + allow partner jobs without institute FK
  try {
    const [cols] = await p.query(
      `SHOW COLUMNS FROM job_descriptions LIKE 'poster_type'`
    );
    if (!cols?.length) {
      await p.query(
        `ALTER TABLE job_descriptions ADD COLUMN poster_type VARCHAR(32) NOT NULL DEFAULT 'institute'`
      );
    }
  } catch (e) {
    console.warn("ensureTutoringPartners poster_type:", e?.message || e);
  }
  try {
    const [cols] = await p.query(
      `SHOW COLUMNS FROM job_descriptions LIKE 'tutoring_partner_id'`
    );
    if (!cols?.length) {
      await p.query(
        `ALTER TABLE job_descriptions ADD COLUMN tutoring_partner_id INT NULL DEFAULT NULL`
      );
    }
  } catch (e) {
    console.warn("ensureTutoringPartners tutoring_partner_id:", e?.message || e);
  }
  try {
    const [cols] = await p.query(
      `SHOW COLUMNS FROM job_descriptions LIKE 'teaching_delivery_mode'`
    );
    if (!cols?.length) {
      await p.query(
        `ALTER TABLE job_descriptions ADD COLUMN teaching_delivery_mode VARCHAR(64) NULL DEFAULT NULL`
      );
    }
  } catch (e) {
    console.warn("ensureTutoringPartners teaching_delivery_mode:", e?.message || e);
  }
  try {
    // Allow NULL institute_id for tutoring_partner posters
    await p.query(
      `ALTER TABLE job_descriptions MODIFY COLUMN institute_id INT NULL`
    );
  } catch (e) {
    console.warn("ensureTutoringPartners institute_id nullable:", e?.message || e);
  }

  // Tutor-need partner-forward consent
  try {
    const [cols] = await p.query(
      `SHOW COLUMNS FROM tutors LIKE 'partner_forward_consent'`
    );
    if (!cols?.length) {
      await p.query(
        `ALTER TABLE tutors ADD COLUMN partner_forward_consent TINYINT(1) NOT NULL DEFAULT 0`
      );
    }
  } catch (e) {
    console.warn("ensureTutoringPartners partner_forward_consent:", e?.message || e);
  }
  try {
    const [cols] = await p.query(
      `SHOW COLUMNS FROM tutors LIKE 'teaching_mode'`
    );
    if (!cols?.length) {
      await p.query(
        `ALTER TABLE tutors ADD COLUMN teaching_mode VARCHAR(64) NULL DEFAULT NULL`
      );
    }
  } catch (e) {
    console.warn("ensureTutoringPartners teaching_mode:", e?.message || e);
  }

  // Never auto-seed demo partners on boot (especially production).
  // Local-only: call seedDummyTutoringPartners() explicitly when needed.

  ensured = true;
  console.log("[ensureTutoringPartners] tables ready");
};

/**
 * Seed a few Active+discoverable partners when the directory is empty.
 * Local/dev only — never runs when NODE_ENV=production.
 */
async function seedDummyTutoringPartners(p = mysqlcon.promise()) {
  const env = String(process.env.NODE_ENV || "").toLowerCase();
  if (env === "production") {
    console.warn(
      "[ensureTutoringPartners] seedDummyTutoringPartners skipped (production)"
    );
    return;
  }
  try {
    const [cntRows] = await p.query(
      `SELECT COUNT(*) AS c FROM tutoring_partners
       WHERE status = 'Active' AND discoverable = 1`
    );
    if (Number(cntRows?.[0]?.c || 0) > 0) return;

    const dummies = [
      {
        name: "BrightPath Tutors",
        email: "dummy.brightpath@eksathi.local",
        username: "brightpathtutors",
        mobile: "9000000001",
        city: "Lucknow",
        state: "Uttar Pradesh",
        services: JSON.stringify(["Home tutoring", "Exam prep", "Online classes"]),
        modes: JSON.stringify(["Online", "Offline"]),
        about: "Demo tutoring partner supplying verified home tutors across Lucknow.",
      },
      {
        name: "LearnNest Agency",
        email: "dummy.learnnest@eksathi.local",
        username: "learnnestagency",
        mobile: "9000000002",
        city: "Delhi",
        state: "Delhi",
        services: JSON.stringify(["Subject experts", "Board exam coaching"]),
        modes: JSON.stringify(["Online", "Hybrid"]),
        about: "Demo partner connecting schools and parents with freelance teachers.",
      },
      {
        name: "Gyani Hub Partners",
        email: "dummy.gyanihub@eksathi.local",
        username: "gyanihubpartners",
        mobile: "9000000003",
        city: "Pune",
        state: "Maharashtra",
        services: JSON.stringify(["STEM tutors", "Language teachers"]),
        modes: JSON.stringify(["Offline", "Online"]),
        about: "Demo listing — Tutoring Partner (supplier), not a school campus.",
      },
    ];

    // Non-login placeholder hash (directory-only demo rows)
    const placeholderHash =
      "$2b$10$abcdefghijklmnopqrstuuXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";

    for (const d of dummies) {
      const [ins] = await p.query(
        `INSERT IGNORE INTO tutoring_partners
         (name, display_name, email, password, mobile, username, status, discoverable,
          can_post_jobs, contact_enabled, lead_forward_enabled, authorized_accepted)
         VALUES (?, ?, ?, ?, ?, ?, 'Active', 1, 0, 1, 0, 1)`,
        [d.name, d.name, d.email, placeholderHash, d.mobile, d.username]
      );
      const partnerId = ins.insertId;
      if (!partnerId) {
        const [existing] = await p.query(
          `SELECT id FROM tutoring_partners WHERE email = ? LIMIT 1`,
          [d.email]
        );
        if (!existing?.[0]?.id) continue;
        await p.query(
          `UPDATE tutoring_partners SET status='Active', discoverable=1 WHERE id=?`,
          [existing[0].id]
        );
        const [prof] = await p.query(
          `SELECT id FROM tutoring_partner_profiles WHERE tutoring_partner_id = ? LIMIT 1`,
          [existing[0].id]
        );
        if (!prof?.length) {
          await p.query(
            `INSERT INTO tutoring_partner_profiles
             (tutoring_partner_id, city, state, country, services, modes, about, teachers_on_board, year_started)
             VALUES (?, ?, ?, 'India', ?, ?, ?, 12, 2019)`,
            [existing[0].id, d.city, d.state, d.services, d.modes, d.about]
          );
        }
        continue;
      }
      await p.query(
        `INSERT INTO tutoring_partner_profiles
         (tutoring_partner_id, city, state, country, services, modes, about, teachers_on_board, year_started)
         VALUES (?, ?, ?, 'India', ?, ?, ?, 12, 2019)`,
        [partnerId, d.city, d.state, d.services, d.modes, d.about]
      );
    }
    console.log("[ensureTutoringPartners] seeded dummy public partners");
  } catch (e) {
    console.warn("seedDummyTutoringPartners:", e?.message || e);
  }
}

module.exports = { ensureTutoringPartnerTables, seedDummyTutoringPartners };
