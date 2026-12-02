const { createHash } = require("node:crypto");
module.exports = (passwordHash) =>
  createHash("sha256").update(passwordHash).digest("hex");
