const { mysqlcon } = require("../model/db");

let ensured = false;

const ensureTaxonomySuggestions = async () => {
  if (ensured) return;
  await mysqlcon.promise().query(`
    CREATE TABLE IF NOT EXISTS taxonomy_suggestions (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      kind ENUM('subject','class') NOT NULL,
      value VARCHAR(120) NOT NULL,
      requested_by INT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tax_kind_value (kind, value),
      KEY idx_tax_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  ensured = true;
};

module.exports = { ensureTaxonomySuggestions };
