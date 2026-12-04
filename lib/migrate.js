const fs = require("node:fs");
// Read known columns only; never derive SQL identifiers from a request.
module.exports = function migrate(db, schema, dbPath) {
  const old = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='projects'",
    )
    .get();
  const version = db.pragma("user_version", { simple: true });
  const membershipTriggers = [
    "meeting_member_group_insert",
    "meeting_member_group_update",
    "meeting_group_move",
    "group_member_departure",
    "group_member_key_update",
  ];
  const dropMembershipTriggers = () => {
    for (const name of membershipTriggers)
      db.exec(`DROP TRIGGER IF EXISTS ${name}`);
  };
  const migrateMembership = () => {
    // Never silently grant group resources to old meeting-only invitees.
    if (
      db
        .prepare(
          "SELECT 1 FROM meetings m WHERE NOT EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=m.project_id AND pm.user_id=m.host_id)",
        )
        .get()
    )
      throw new Error(
        "Membership migration stopped: a meeting host is outside its group. Restore or transfer that host before retrying; no data was changed.",
      );
    db.exec(`DELETE FROM meeting_members WHERE NOT EXISTS(SELECT 1 FROM meetings m JOIN project_members pm ON pm.project_id=m.project_id WHERE m.id=meeting_members.meeting_id AND pm.user_id=meeting_members.user_id);
      DELETE FROM responses WHERE NOT EXISTS(SELECT 1 FROM meeting_members mm WHERE mm.meeting_id=responses.meeting_id AND mm.user_id=responses.user_id);
      DELETE FROM availability_slots WHERE NOT EXISTS(SELECT 1 FROM responses r WHERE r.meeting_id=availability_slots.meeting_id AND r.user_id=availability_slots.user_id);
      DELETE FROM departure_regions WHERE NOT EXISTS(SELECT 1 FROM meeting_members mm WHERE mm.meeting_id=departure_regions.meeting_id AND mm.user_id=departure_regions.user_id);
      UPDATE meetings SET invite_generation=0 WHERE id IN (SELECT meeting_id FROM invites WHERE meeting_id IS NOT NULL);
      DELETE FROM invites WHERE meeting_id IS NOT NULL;`);
  };
  if (!old || version >= 2) {
    if (old && version < 8 && dbPath !== ":memory:") {
      const target = version < 3 ? 3 : version < 4 ? 4 : version < 5 ? 5 : version < 6 ? 6 : version < 7 ? 7 : 8;
      let backup = `${dbPath}.before-v${target}.db`;
      if (fs.existsSync(backup))
        backup = `${dbPath}.before-v${target}-${Date.now()}.db`;
      db.prepare("VACUUM INTO ?").run(backup);
    }
    db.transaction(() => {
      if (old && version < 4) {
        // shortcuts has no inbound foreign keys. Rebuild only this table to
        // remove the four-service CHECK, preserving IDs, scopes and URLs.
        db.exec("ALTER TABLE shortcuts RENAME TO shortcuts_before_v4");
      }
      if (old && !db.pragma("table_info(meetings)").some((column) => column.name === "place_is_area"))
        db.exec("ALTER TABLE meetings ADD COLUMN place_is_area INTEGER NOT NULL DEFAULT 0 CHECK(place_is_area IN (0,1))");
      if (old && !db.pragma("table_info(meetings)").some(c=>c.name === "participants_locked"))
        db.exec("ALTER TABLE meetings ADD COLUMN participants_locked INTEGER NOT NULL DEFAULT 0 CHECK(participants_locked IN (0,1))");
      db.exec(schema);
      db.exec("UPDATE meetings SET participants_locked=1 WHERE status='confirmed'");
      if (old && version < 4) {
        db.exec(
          "INSERT INTO shortcuts SELECT * FROM shortcuts_before_v4; DROP TABLE shortcuts_before_v4;",
        );
        if (db.pragma("foreign_key_check").length)
          throw new Error("Shortcut migration foreign key check failed");
      }
      if (old && version < 5) migrateMembership();
      // Triggers calculate the new deadline for existing rows before purge runs.
      if (old && version < 3) db.exec("UPDATE meetings SET end_date=end_date");
    })();
    return;
  }
  const tables = [
    "projects",
    "project_members",
    "meetings",
    "meeting_members",
    "invites",
    "shortcuts",
    "presets",
    "schedule_entries",
    "responses",
    "availability_slots",
    "time_candidates",
    "time_votes",
    "departure_regions",
    "place_candidates",
    "place_votes",
    "meeting_events",
  ];
  const data = Object.fromEntries(
    tables.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()]),
  );
  // Keep a reversible, ignored pre-migration snapshot before removing obsolete tables.
  if (dbPath !== ":memory:") {
    let backup = `${dbPath}.before-v2.db`;
    if (fs.existsSync(backup)) backup = `${dbPath}.before-v2-${Date.now()}.db`;
    db.prepare("VACUUM INTO ?").run(backup);
  }
  const insert = (table, row) => {
    const columns = Object.keys(row);
    db.prepare(
      `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
    ).run(...Object.values(row));
  };
  db.pragma("foreign_keys=OFF");
  try {
    db.transaction(() => {
      for (const t of [...tables].reverse()) db.exec(`DROP TABLE ${t}`);
      db.exec(schema);
      dropMembershipTriggers();
      for (const p of data.projects)
        insert("projects", {
          id: p.id,
          owner_id: p.owner_id,
          name: p.name,
          description: p.description,
          created_at: p.created_at,
          invite_generation: 0,
        });
      for (const m of data.meetings) {
        const place = data.place_candidates.find(
          (p) => p.id === m.final_place_id,
        );
        const status =
          place && m.confirmed_date
            ? "confirmed"
            : m.confirmed_date
              ? "origins"
              : "collecting";
        insert("meetings", {
          id: m.id,
          project_id: m.project_id,
          host_id: m.host_id,
          name: m.name,
          start_date: m.start_date,
          end_date: m.end_date,
          day_start: m.day_start,
          day_end: m.day_end,
          status,
          confirmed_date: m.confirmed_date,
          confirmed_start: m.confirmed_start,
          confirmed_end: m.confirmed_end,
          time_revision: m.confirmed_date ? 1 : 0,
          place_name: place?.name || "",
          place_region: place?.region || "",
          place_description: place?.description || "",
          place_url: place?.url || "",
          place_is_example: place?.is_example || 0,
          created_at: m.created_at,
          expires_at:
            Date.parse(m.created_at.replace(" ", "T") + "Z") + 604800000,
        });
      }
      for (const t of [
        "project_members",
        "meeting_members",
        "shortcuts",
        "responses",
        "availability_slots",
      ])
        for (const row of data[t]) insert(t, row);
      const mapped = new Map(),
        semesters = new Map();
      for (const p of data.presets) {
        const year = Number(
          p.name.match(/20\d{2}/)?.[0] || new Date().getUTCFullYear(),
        );
        const semester = /여름|summer/i.test(p.name)
          ? "summer"
          : /겨울|winter/i.test(p.name)
            ? "winter"
            : /1\s*학기|spring/i.test(p.name)
              ? "1"
              : "2";
        const key = `${p.user_id}/${year}/${semester}`;
        if (!semesters.has(key)) {
          insert("presets", {
            id: p.id,
            user_id: p.user_id,
            academic_year: year,
            semester,
          });
          semesters.set(key, p.id);
        }
        mapped.set(p.id, semesters.get(key));
      }
      for (const row of data.schedule_entries)
        insert("schedule_entries", {
          ...row,
          preset_id: mapped.get(row.preset_id),
        });
      for (const row of data.departure_regions) {
        const m = data.meetings.find((m) => m.id === row.meeting_id);
        if (m?.confirmed_date)
          insert("departure_regions", { ...row, time_revision: 1 });
      }
      for (const row of data.invites) {
        insert("invites", { ...row, share_token: null });
        const scope = row.project_id ? "projects" : "meetings";
        db.prepare(`UPDATE ${scope} SET invite_generation=1 WHERE id=?`).run(
          row.project_id || row.meeting_id,
        );
      }
      for (const row of data.meeting_events)
        insert("meeting_events", {
          id: row.id,
          meeting_id: row.meeting_id,
          code: "legacy",
          created_at: row.created_at,
        });
      migrateMembership();
      db.exec(schema);
      const violations = db.pragma("foreign_key_check");
      if (violations.length)
        throw new Error("Moa migration foreign key check failed");
    })();
  } finally {
    db.pragma("foreign_keys=ON");
  }
};
