// Precise departure addresses and route caches never enter SQLite or browser storage.
const spaces = new Map();
const MAX_AGE = 2 * 60 * 60 * 1000;
function space(db) {
  if (!spaces.has(db))
    spaces.set(db, {
      origins: new Map(),
      results: new Map(),
      selections: new Map(),
    });
  return spaces.get(db);
}
function reconcile(db) {
  const s = spaces.get(db);
  if (!s) return;
  if (!db.open) {
    spaces.delete(db);
    return;
  }
  const now = Date.now();
  for (const [key, v] of s.origins) {
    const row = db
      .prepare(
        "SELECT h.generation,o.updated_at FROM place_helpers h JOIN helper_origins o ON o.meeting_id=h.meeting_id WHERE h.meeting_id=? AND o.user_id=?",
      )
      .get(v.meeting, v.user);
    if (
      !row ||
      row.generation !== v.generation ||
      row.updated_at !== v.saved ||
      v.until <= now
    ) {
      s.origins.delete(key);
      if (row && row.updated_at === v.saved)
        db.prepare(
          "DELETE FROM helper_origins WHERE meeting_id=? AND user_id=?",
        ).run(v.meeting, v.user);
    }
  }
  for (const row of db
    .prepare("SELECT meeting_id,user_id FROM helper_origins")
    .all()) {
    if (!s.origins.has(`${row.meeting_id}:${row.user_id}`))
      db.prepare(
        "DELETE FROM helper_origins WHERE meeting_id=? AND user_id=?",
      ).run(row.meeting_id, row.user_id);
  }
  for (const [key, v] of s.results) {
    const h = db
      .prepare(
        "SELECT generation,revision FROM place_helpers WHERE meeting_id=?",
      )
      .get(key);
    if (
      !h ||
      h.generation !== v.generation ||
      h.revision !== v.revision ||
      v.until <= now
    )
      s.results.delete(key);
  }
  for (const [key, v] of s.selections) {
    const h = db
      .prepare("SELECT generation FROM place_helpers WHERE meeting_id=?")
      .get(v.meeting);
    if (!h || h.generation !== v.generation || v.until <= now)
      s.selections.delete(key);
  }
}
const timer = setInterval(() => {
  for (const db of spaces.keys()) reconcile(db);
}, 30000);
timer.unref();
module.exports = {
  MAX_AGE,
  space,
  reconcile,
  get(db, meeting, user) {
    reconcile(db);
    return space(db).origins.get(`${meeting}:${user}`)?.point || null;
  },
  set(db, meeting, user, generation, point) {
    const saved = Date.now();
    space(db).origins.set(`${meeting}:${user}`, {
      meeting,
      user,
      generation,
      point,
      saved,
      until: saved + MAX_AGE,
    });
    // Only a submitted flag is durable, never an address, place ID or coordinates.
    db.prepare(
      "INSERT INTO helper_origins VALUES (?,?,'','','{}',?) ON CONFLICT(meeting_id,user_id) DO UPDATE SET province='',district='',point_json='{}',updated_at=excluded.updated_at",
    ).run(meeting, user, saved);
  },
  all(db, meeting) {
    reconcile(db);
    return [...space(db).origins.values()]
      .filter((v) => v.meeting === meeting)
      .map((v) => v.point);
  },
  cached(db, meeting, revision) {
    reconcile(db);
    const v = space(db).results.get(meeting);
    return v?.revision === revision ? v.payload : null;
  },
  save(db, meeting, revision, payload) {
    const h = db
      .prepare("SELECT generation FROM place_helpers WHERE meeting_id=?")
      .get(meeting);
    space(db).results.set(meeting, {
      revision,
      generation: h.generation,
      payload,
      until: Date.now() + 15 * 60 * 1000,
    });
  },
  forget(db) {
    spaces.delete(db);
  },
};
