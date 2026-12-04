const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const baseline = require("../data/demo/baseline.json");
const schema = fs.readFileSync(path.join(__dirname, "../schema.sql"), "utf8");
let passwordHash;
const koreaDate = (now = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
module.exports = function seedVisitor(db, now = Date.now()) {
  db.pragma("foreign_keys=ON");
  db.exec(schema);
  if (db.prepare("SELECT 1 FROM users").get())
    throw Error("Visitor fixture requires an empty database");
  passwordHash ||= bcrypt.hashSync("MoaDemo2026!", 12);
  const delta = Date.parse(koreaDate(now)) - Date.parse(baseline.baseDate);
  const date = (value) =>
    new Date(Date.parse(value) + delta).toISOString().slice(0, 10);
  const timestamp = (value) =>
    new Date(Date.parse(value.replace(" ", "T") + "Z") + delta)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
  db.transaction(() => {
    for (const u of baseline.users)
      db.prepare(
        "INSERT INTO users(id,name,email,password_hash) VALUES(?,?,?,?)",
      ).run(u.id, u.name, u.email, passwordHash);
    // This database has no normal users. Fixture IDs are local to one visitor.
    for (const table of [
      "projects",
      "project_members",
      "meetings",
      "meeting_members",
      "project_exclusions",
      "meeting_exclusions",
      "presets",
      "schedule_entries",
      "responses",
      "availability_slots",
      "departure_regions",
      "meeting_events",
      "shortcuts",
    ]) {
      for (const original of baseline.tables[table]) {
        const row = { ...original };
        for (const key of ["start_date", "end_date", "confirmed_date", "date"])
          if (row[key]) row[key] = date(row[key]);
        for (const key of ["created_at", "submitted_at"])
          if (row[key]) row[key] = timestamp(row[key]);
        const columns = Object.keys(row);
        db.prepare(
          `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
        ).run(...columns.map((c) => row[c]));
      }
    }
    if (db.pragma("foreign_key_check").length)
      throw Error("Visitor fixture FK validation failed");
  })();
  return db
    .prepare(
      "SELECT id,name,email,password_hash FROM users WHERE email='demo@moa.local'",
    )
    .get();
};

// Stable presentation order applies only to isolated demo workspaces.
module.exports.groupOrder = baseline.tables.projects.map((group) => group.id);

// Initialize only visitor sessions, never the persistent account database.
module.exports.startPlaceHelper = function(db, user, now = Date.now()) {
  const meetingId = baseline.active_place_helper_meeting_id;
  const meeting = db.prepare("SELECT id FROM meetings WHERE id=? AND status='origins'").get(meetingId);
  if (!meeting) throw new Error("Demo helper scenario requires a meeting with a confirmed time");
  const generation = require("node:crypto").randomUUID();
  const memory = require("./helper-memory");
  const examples = require("../data/demo/place-examples.json");
  db.prepare("INSERT INTO place_helpers(meeting_id,generation,started_at) VALUES (?,?,?)").run(meetingId, generation, now);
  const peers = db.prepare("SELECT user_id FROM meeting_members WHERE meeting_id=? AND user_id<>? ORDER BY user_id").all(meetingId, user.id);
  peers.forEach((peer, index) => memory.set(db, meetingId, peer.user_id, generation, examples.origins[index % examples.origins.length]));
};
