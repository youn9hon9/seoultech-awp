const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const migrate = require("../lib/migrate");
const schema = fs.readFileSync(path.join(__dirname, "../schema.sql"), "utf8");
test("v1→v4 마이그레이션: 백업·개인 일정·가입 범위·확정값 유지, 동일 학기 통합, 재실행 안전", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moa-migration-")),
    file = path.join(dir, "old.db"),
    db = new Database(file);
  try {
    db.pragma("foreign_keys=ON");
    db.exec(
      fs.readFileSync(path.join(__dirname, "fixtures/moa-v1.sql"), "utf8"),
    );
    db.exec(
      "INSERT INTO users(id,name,email,password_hash) VALUES(1,'민지','demo@example.test','hash'); INSERT INTO projects(id,owner_id,name,kind) VALUES(1,1,'프로젝트','팀플'); INSERT INTO project_members VALUES(1,1); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end,duration) VALUES(1,1,1,'모임','2026-12-07','2026-12-08',540,1260,120); INSERT INTO meeting_members VALUES(1,1); INSERT INTO place_candidates(id,meeting_id,name,region,is_example,selected) VALUES(1,1,'예시 장소','지역',1,1); UPDATE meetings SET status='confirmed',confirmed_date='2026-12-07',confirmed_start=540,confirmed_end=660,final_place_id=1 WHERE id=1; INSERT INTO presets(id,user_id,name) VALUES(1,1,'2026년 2학기'),(2,1,'2026 2학기 사본'); INSERT INTO schedule_entries(id,preset_id,title,weekday,start_min,end_min,place) VALUES(1,1,'수업',1,545,605,'비공개'),(2,2,'일정',2,660,720,''); INSERT INTO departure_regions VALUES(1,1,'서울특별시','노원구'); INSERT INTO responses(meeting_id,user_id) VALUES(1,1); INSERT INTO availability_slots VALUES(1,1,'2026-12-07',540); INSERT INTO invites(token_hash,meeting_id,expires_at) VALUES('abc',1,9999999999999);",
    );
    const created = db
      .prepare("SELECT created_at FROM meetings")
      .get().created_at;
    migrate(db, schema, file);
    assert.ok(fs.existsSync(file + ".before-v2.db"));
    assert.equal(db.pragma("user_version", { simple: true }), 4);
    const m = db.prepare("SELECT * FROM meetings").get();
    assert.equal(m.place_name, "예시 장소");
    assert.equal(m.status, "confirmed");
    assert.equal(m.confirmed_date, "2026-12-07");
    assert.equal(m.created_at, created);
    assert.equal(m.time_revision, 1);
    assert.ok(!("duration" in m));
    assert.ok(!("kind" in db.prepare("SELECT * FROM projects").get()));
    assert.equal(db.prepare("SELECT count(*) n FROM presets").get().n, 1);
    assert.equal(
      db
        .prepare("SELECT count(*) n FROM schedule_entries WHERE preset_id=1")
        .get().n,
      2,
    );
    assert.equal(
      db.prepare("SELECT start_min FROM schedule_entries WHERE id=1").get()
        .start_min,
      545,
    );
    assert.equal(
      db.prepare("SELECT district FROM departure_regions").get().district,
      "노원구",
    );
    assert.equal(
      db.prepare("SELECT count(*) n FROM availability_slots").get().n,
      1,
    );
    assert.equal(
      db.prepare("SELECT share_token FROM invites").get().share_token,
      null,
    );
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    migrate(db, schema, file);
    assert.equal(
      db.prepare("SELECT count(*) n FROM schedule_entries").get().n,
      2,
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("v2→v4: 만료 시각을 종료 기준으로 이관, 초대·응답 보존, 재실행 시 만료 재설정 없음", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moa-v3-migration-"));
  const file = path.join(dir, "old.db"),
    db = new Database(file);
  try {
    db.exec(schema);
    db.exec(
      "DROP TRIGGER meeting_retention_insert; DROP TRIGGER meeting_retention_update; PRAGMA user_version=2;",
    );
    db.exec(
      "INSERT INTO users(id,name,email,password_hash) VALUES(1,'민지','test@example.test','hash'); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'); INSERT INTO project_members VALUES(1,1); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end,expires_at) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660,1); INSERT INTO meeting_members VALUES(1,1); INSERT INTO responses(meeting_id,user_id) VALUES(1,1); INSERT INTO availability_slots VALUES(1,1,'2026-12-07',540); INSERT INTO invites(token_hash,share_token,meeting_id,expires_at) VALUES('hash','token',1,12345);",
    );
    migrate(db, schema, file);
    assert.ok(fs.existsSync(file + ".before-v3.db"));
    assert.equal(db.pragma("user_version", { simple: true }), 4);
    assert.equal(
      db.prepare("SELECT expires_at FROM meetings").get().expires_at,
      Date.parse("2026-12-16T00:00:00+09:00"),
    );
    assert.equal(
      db.prepare("SELECT expires_at FROM invites").get().expires_at,
      12345,
    );
    assert.equal(
      db.prepare("SELECT count(*) n FROM availability_slots").get().n,
      1,
    );
    db.prepare("UPDATE meetings SET expires_at=1").run();
    migrate(db, schema, file);
    assert.equal(
      db.prepare("SELECT expires_at FROM meetings").get().expires_at,
      1,
    );
    assert.deepEqual(db.pragma("foreign_key_check"), []);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("v3→v4: 서비스 제한 제거, 기존 바로가기·약속 보존, 백업·재실행·cascade", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moa-v4-"));
  const file = path.join(dir, "old.db"),
    db = new Database(file);
  try {
    db.pragma("foreign_keys=ON");
    db.exec(
      schema
        .replace(
          "kind TEXT NOT NULL DEFAULT ''",
          "kind TEXT NOT NULL CHECK(kind IN ('Notion','Meet','GitHub','Google Drive'))",
        )
        .replace("user_version=4", "user_version=3"),
    );
    db.exec(
      "INSERT INTO users(id,name,email,password_hash) VALUES(1,'민지','test@example.test','hash'); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end,expires_at) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660,1); INSERT INTO shortcuts(id,project_id,kind,title,url,description) VALUES(7,1,'Notion','문서','https://notion.so/private','설명'); INSERT INTO shortcuts(id,meeting_id,kind,title,url) VALUES(8,1,'Meet','회의','https://meet.google.com/abc');",
    );
    const before = db.prepare("SELECT * FROM shortcuts ORDER BY id").all();
    const meeting = db.prepare("SELECT * FROM meetings").get();
    assert.throws(() =>
      db.exec(
        "INSERT INTO shortcuts(project_id,kind,title,url) VALUES(1,'figma.com','디자인','https://figma.com')",
      ),
    );
    migrate(db, schema, file);
    assert.equal(db.pragma("user_version", { simple: true }), 4);
    assert.ok(fs.existsSync(file + ".before-v4.db"));
    assert.deepEqual(
      db.prepare("SELECT * FROM shortcuts ORDER BY id").all(),
      before,
    );
    assert.deepEqual(db.prepare("SELECT * FROM meetings").get(), meeting);
    db.exec(
      "INSERT INTO shortcuts(project_id,kind,title,url) VALUES(1,'figma.com','디자인','https://figma.com')",
    );
    migrate(db, schema, file);
    assert.equal(db.prepare("SELECT count(*) n FROM shortcuts").get().n, 3);
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.exec("DELETE FROM meetings WHERE id=1");
    assert.equal(
      db.prepare("SELECT count(*) n FROM shortcuts WHERE id=8").get().n,
      0,
    );
    assert.equal(
      db.prepare("SELECT count(*) n FROM shortcuts WHERE project_id=1").get().n,
      2,
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
