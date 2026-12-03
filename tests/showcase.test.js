const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  Database = require("better-sqlite3");
test("데모 쇼케이스: 기존 데이터 보존, 상태·역할·일정 예시, 재실행 중복 없음", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys=ON");
  try {
    db.exec(fs.readFileSync(path.join(__dirname, "../schema.sql"), "utf8"));
    require("../scripts/seed-demo")(db);
    db.exec(
      "INSERT INTO schedule_entries(preset_id,title,weekday,start_min,end_min) VALUES(1,'내가 추가한 일정',2,600,630)",
    );
    const tables = [
      "users",
      "projects",
      "meetings",
      "shortcuts",
      "schedule_entries",
    ];
    const old = Object.fromEntries(
      tables.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()]),
    );
    const show = require("../scripts/seed-showcase");
    const result = show(db, "2026-12-02");
    assert.equal(result.meetings.length, 6);
    assert.equal(result.groups.length, 3);
    for (const t of tables)
      for (const row of old[t])
        assert.deepEqual(
          db.prepare(`SELECT * FROM ${t} WHERE id=?`).get(row.id),
          row,
          `${t}/${row.id} must survive`,
        );
    const mixed = db
      .prepare("SELECT * FROM meetings WHERE name='UI 검토 · 응답 모으는 중'")
      .get();
    assert.equal(
      db
        .prepare("SELECT count(*) n FROM responses WHERE meeting_id=?")
        .get(mixed.id).n,
      4,
    );
    const counts = db
      .prepare(
        "SELECT user_id,count(*) n FROM availability_slots WHERE meeting_id=? GROUP BY user_id",
      )
      .all(mixed.id);
    assert.equal(counts.length, 3);
    assert.ok(new Set(counts.map((c) => c.n)).size > 1);
    const guest = db
      .prepare("SELECT * FROM meetings WHERE name='외부 팀 발표 피드백'")
      .get();
    assert.ok(
      db
        .prepare(
          "SELECT 1 FROM meeting_members WHERE meeting_id=? AND user_id=1",
        )
        .get(guest.id),
    );
    assert.ok(
      db
        .prepare(
          "SELECT 1 FROM project_members WHERE project_id=? AND user_id=1",
        )
        .get(guest.project_id),
    );
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM meeting_members mm JOIN meetings m ON m.id=mm.meeting_id WHERE NOT EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=m.project_id AND pm.user_id=mm.user_id)",
        )
        .get().n,
      0,
    );
    const before = db.prepare("SELECT count(*) n FROM meetings").get().n;
    assert.deepEqual(show(db, "2026-12-02"), {
      groups: [],
      meetings: [],
      shortcuts: 0,
      entries: 0,
    });
    assert.equal(db.prepare("SELECT count(*) n FROM meetings").get().n, before);
    assert.deepEqual(db.pragma("foreign_key_check"), []);
  } finally {
    db.close();
  }
});
