/**
 * Jobs browse/apply gates — pure students must not retrieve job data via API.
 * Guests may browse. Dual students (offers_teaching) treated like teachers.
 */

const { mysqlcon } = require("../model/db");

async function isPureStudentUser(user) {
  if (!user?.id) return false;
  const role = String(user.role || "").toLowerCase();
  if (role !== "student") return false;
  try {
    const [rows] = await mysqlcon.promise().query(
      `SELECT offers_teaching FROM user_profiles WHERE user_id = ? LIMIT 1`,
      [user.id]
    );
    const offers =
      rows[0]?.offers_teaching === 1 ||
      rows[0]?.offers_teaching === true ||
      rows[0]?.offers_teaching === "1";
    return !offers;
  } catch (_) {
    // Fail closed for authenticated students if profile lookup fails
    return true;
  }
}

/**
 * Express middleware-style guard for controllers.
 * Guests (no req.user) allowed. Pure students → 403.
 * @returns {Promise<boolean>} true if request may continue
 */
async function assertCanBrowseJobs(req, res) {
  if (!req.user?.id) return true;
  const pure = await isPureStudentUser(req.user);
  if (!pure) return true;
  res.status(403).json({
    message:
      "Students cannot browse jobs. Use Wall, Experts, and institutes instead.",
  });
  return false;
}

module.exports = {
  isPureStudentUser,
  assertCanBrowseJobs,
};
