const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

// Moa stores application data in its configured database.
const dbPath = process.env.DB_PATH || path.join(__dirname, ".data", "moa.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");
require("./lib/migrate")(
  db,
  fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"),
  dbPath,
);

// Clear legacy helper payloads; precise departures are now memory-only.
db.exec("DELETE FROM helper_origins; DELETE FROM helper_results;");

// Existing repositories resolve the connection at call time. AsyncLocalStorage
// carries the visitor connection through async handlers without changing global state.
const { AsyncLocalStorage } = require("node:async_hooks");
const connections = new AsyncLocalStorage();
module.exports = new Proxy(db, {
  get(base, key) {
    if (key === "withConnection")
      return (connection, fn) => connections.run(connection, fn);
    if (key === "persistent") return base;
    if (key === "current") return connections.getStore() || base;
    const current = connections.getStore() || base;
    const value = current[key];
    return typeof value === "function" ? value.bind(current) : value;
  },
});
