const { mysqlcon } = require("../model/db");

let ensured = false;

/**
 * Teacher/pro fee fields — optional profile display, not used in Experts search.
 * ALTER IF missing only.
 */
const ensureFeeColumns = async () => {
  if (ensured) return;
  try {
    const addIfMissing = async (column, ddl) => {
      const [cols] = await mysqlcon
        .promise()
        .query(`SHOW COLUMNS FROM user_profiles LIKE ?`, [column]);
      if (!cols?.length) {
        await mysqlcon.promise().query(ddl);
        console.log(`[ensureFeeColumns] Added user_profiles.${column}`);
      }
    };
    await addIfMissing(
      "fee_amount",
      `ALTER TABLE user_profiles ADD COLUMN fee_amount DECIMAL(10,2) NULL DEFAULT NULL`
    );
    await addIfMissing(
      "fee_unit",
      `ALTER TABLE user_profiles ADD COLUMN fee_unit ENUM('per_hour','per_month','per_session') NULL DEFAULT NULL`
    );
    ensured = true;
  } catch (err) {
    console.error("ensureFeeColumns:", err?.message || err);
  }
};

module.exports = { ensureFeeColumns };
