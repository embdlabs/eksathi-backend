-- Run once as MySQL root (local only). Creates sandbox DB + app user.
-- Does NOT touch remote production.

CREATE USER IF NOT EXISTS 'Eksathi'@'localhost' IDENTIFIED BY 'Eksathi@1';
CREATE USER IF NOT EXISTS 'Eksathi'@'127.0.0.1' IDENTIFIED BY 'Eksathi@1';

CREATE DATABASE IF NOT EXISTS `eksathi_local_test`
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

GRANT ALL PRIVILEGES ON `eksathi_local_test`.* TO 'Eksathi'@'localhost';
GRANT ALL PRIVILEGES ON `eksathi_local_test`.* TO 'Eksathi'@'127.0.0.1';

-- Optional: also allow reading the local source DB to re-clone later
GRANT SELECT, SHOW VIEW, TRIGGER, LOCK TABLES ON `eksathi-production`.* TO 'Eksathi'@'localhost';
GRANT SELECT, SHOW VIEW, TRIGGER, LOCK TABLES ON `eksathi-production`.* TO 'Eksathi'@'127.0.0.1';

FLUSH PRIVILEGES;
