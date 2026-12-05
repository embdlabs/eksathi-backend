const { mysqlcon } = require("../model/db");

let ensured = false;

/** Create/repair emoji_reactions (utf8mb4 so emoji inserts don't fail). */
const ensureEmojiTable = async () => {
  if (ensured) return;
  const createSql = `
    CREATE TABLE IF NOT EXISTS emoji_reactions (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      question_id INT NOT NULL,
      emoji VARCHAR(64) NOT NULL,
      emoji_unified VARCHAR(128) NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      deletedAt DATETIME NULL,
      INDEX idx_emoji_q (question_id),
      INDEX idx_emoji_u (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `;
  await mysqlcon.promise().query(createSql);

  // Repair older local tables that were created without utf8mb4 / deletedAt
  const repairs = [
    `ALTER TABLE emoji_reactions CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    `ALTER TABLE emoji_reactions MODIFY emoji VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL`,
    `ALTER TABLE emoji_reactions MODIFY emoji_unified VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL`,
    `ALTER TABLE emoji_reactions ADD COLUMN IF NOT EXISTS deletedAt DATETIME NULL`,
  ];
  for (const sql of repairs) {
    try {
      await mysqlcon.promise().query(sql);
    } catch (_) {
      /* column already ok / MySQL version without IF NOT EXISTS */
    }
  }

  // Fallback for MySQL without ADD COLUMN IF NOT EXISTS
  try {
    const [cols] = await mysqlcon.promise().query(`SHOW COLUMNS FROM emoji_reactions LIKE 'deletedAt'`);
    if (!cols?.length) {
      await mysqlcon.promise().query(
        `ALTER TABLE emoji_reactions ADD COLUMN deletedAt DATETIME NULL`
      );
    }
  } catch (_) {
    /* ignore */
  }

  ensured = true;
};

module.exports = { ensureEmojiTable };
