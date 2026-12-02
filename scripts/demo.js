const crypto = require("node:crypto");
const path = require("node:path");
// Normal accounts use database.js's persistent DB. Demo visits each get an
// independent in-memory database; the former shared moa-demo.db stays untouched.
process.env.SESSION_SECRET = crypto.randomBytes(48).toString("hex");
process.env.NODE_ENV = "development";
// Keep the local launcher independent of legacy deployment paths in .env.
process.env.DB_PATH ||= path.join(__dirname, "..", ".data", "moa.db");
const port = process.env.PORT || 4173;
const app = require("../server");
app.listen(port, "127.0.0.1", () =>
  console.log(`Moa local demo: http://localhost:${port}`),
);
