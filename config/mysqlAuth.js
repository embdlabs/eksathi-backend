/** MySQL 8.4 uses caching_sha2_password. mysql2 blocks RSA public-key
 * retrieval on non-TLS connections unless this flag is set.
 * Safe here because the API and MySQL share the same VPS (127.0.0.1).
 */
const mysqlAuthOptions = {
  allowPublicKeyRetrieval: true,
};

module.exports = { mysqlAuthOptions };
