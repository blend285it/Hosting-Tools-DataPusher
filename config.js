// Shared SSH credential configuration
// Override via environment variable: set SSH_PASSWORD=yourpassword
// Falls back to default if not set (backward compatible)

const SSH_CONFIG = {
  username: process.env.SSH_USERNAME || "root",
  password: process.env.SSH_PASSWORD || "027220245",
  algorithms: { serverHostKey: ["ssh-rsa"] },
};

module.exports = { SSH_CONFIG };
