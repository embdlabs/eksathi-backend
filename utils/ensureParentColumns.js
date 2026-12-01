const { mysqlcon } = require("../model/db");

let ensured = false;

/**
 * Optional parent/guardian fields for student profiles.
 * ALTER IF missing only.
 */
const ensureParentColumns = async () => {
  if (ensured) return;
  try {
    const addIfMissing = async (column, ddl) => {
      const [cols] = await mysqlcon
        .promise()
        .query(`SHOW COLUMNS FROM user_profiles LIKE ?`, [column]);
      if (!cols?.length) {
        await mysqlcon.promise().query(ddl);
        console.log(`[ensureParentColumns] Added user_profiles.${column}`);
      }
    };
    await addIfMissing(
      "father_name",
      `ALTER TABLE user_profiles ADD COLUMN father_name VARCHAR(100) NULL DEFAULT NULL`
    );
    await addIfMissing(
      "mother_name",
      `ALTER TABLE user_profiles ADD COLUMN mother_name VARCHAR(100) NULL DEFAULT NULL`
    );
    await addIfMissing(
      "parent_phone",
      `ALTER TABLE user_profiles ADD COLUMN parent_phone VARCHAR(20) NULL DEFAULT NULL`
    );
    ensured = true;
  } catch (err) {
    console.error("ensureParentColumns:", err?.message || err);
  }
};

module.exports = { ensureParentColumns };
