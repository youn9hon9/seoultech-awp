const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const migrate = require("../lib/migrate");
const schema = fs.readFileSync(path.join(__dirname, "../schema.sql"), "utf8");
test("v1→v5 마이그레이션: 백업·개인 일정·가입 범위·확정값 유지, 동일 학기 통합, 재실행 안전", () => {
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
    assert.equal(db.pragma("user_version", { simple: true }), 8);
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
    assert.equal(db.prepare("SELECT count(*) n FROM invites").get().n, 0);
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

test("v2→v5: 만료 시각을 종료 기준으로 이관, 초대·응답 보존, 재실행 시 만료 재설정 없음", () => {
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
    assert.equal(db.pragma("user_version", { simple: true }), 8);
    assert.equal(
      db.prepare("SELECT expires_at FROM meetings").get().expires_at,
      Date.parse("2026-12-16T00:00:00+09:00"),
    );
    assert.equal(db.prepare("SELECT count(*) n FROM invites").get().n, 0);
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

test("v3→v5: 서비스 제한 제거, 기존 바로가기·약속 보존, 백업·재실행·cascade", () => {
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
        .replace(/user_version=\d+/, "user_version=3"),
    );
    db.exec(
      "INSERT INTO users(id,name,email,password_hash) VALUES(1,'민지','test@example.test','hash'); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'); INSERT INTO project_members VALUES(1,1); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end,expires_at) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660,1); INSERT INTO shortcuts(id,project_id,kind,title,url,description) VALUES(7,1,'Notion','문서','https://notion.so/private','설명'); INSERT INTO shortcuts(id,meeting_id,kind,title,url) VALUES(8,1,'Meet','회의','https://meet.google.com/abc');",
    );
    const before = db.prepare("SELECT * FROM shortcuts ORDER BY id").all();
    const meeting = db.prepare("SELECT * FROM meetings").get();
    assert.throws(() =>
      db.exec(
        "INSERT INTO shortcuts(project_id,kind,title,url) VALUES(1,'figma.com','디자인','https://figma.com')",
      ),
    );
    migrate(db, schema, file);
    assert.equal(db.pragma("user_version", { simple: true }), 8);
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

test("v4→v5: 약속 전용 참여자 권한 확대 없이 백업·정리, 이전 약속 링크 폐기, 그룹·정상 응답 보존", () => {
  const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "moa-membership-migration-"),
    ),
    file = path.join(dir, "old.db"),
    db = new Database(file);
  try {
    db.pragma("foreign_keys=ON");
    db.exec(
      schema.split("-- Every meeting participant")[0] +
        "PRAGMA user_version=4;",
    );
    db.exec(`INSERT INTO users(id,name,email,password_hash) VALUES(1,'방장','h@test','hash'),(2,'기존 외부인','g@test','hash'),(3,'멤버','m@test','hash');
   INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'),(2,1,'다른 그룹');
   INSERT INTO project_members VALUES(1,1),(1,3),(2,1);
   INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660);
   INSERT INTO meeting_members VALUES(1,1),(1,2),(1,3);
   INSERT INTO responses(meeting_id,user_id) VALUES(1,2),(1,3);
   INSERT INTO availability_slots VALUES(1,2,'2026-12-07',540),(1,3,'2026-12-07',570);
   INSERT INTO departure_regions VALUES(1,2,'서울특별시','노원구',0);
   INSERT INTO invites(token_hash,share_token,project_id,expires_at) VALUES('group','group',1,9999999999999);
   INSERT INTO invites(token_hash,share_token,meeting_id,expires_at) VALUES('meeting','meeting',1,9999999999999);`);
    const normal = db
      .prepare("SELECT * FROM availability_slots WHERE user_id=3")
      .all();
    migrate(db, schema, file);
    assert.equal(db.pragma("user_version", { simple: true }), 8);
    assert.ok(fs.existsSync(file + ".before-v5.db"));
    const backup = new Database(file + ".before-v5.db", { readonly: true });
    assert.ok(backup.prepare("SELECT 1 FROM responses WHERE user_id=2").get());
    backup.close();
    assert.equal(
      db.prepare("SELECT 1 FROM project_members WHERE user_id=2").get(),
      undefined,
    );
    for (const t of [
      "meeting_members",
      "responses",
      "availability_slots",
      "departure_regions",
    ])
      assert.equal(
        db.prepare(`SELECT count(*) n FROM ${t} WHERE user_id=2`).get().n,
        0,
      );
    assert.deepEqual(
      db.prepare("SELECT * FROM availability_slots WHERE user_id=3").all(),
      normal,
    );
    assert.equal(
      db.prepare("SELECT 1 FROM invites WHERE meeting_id=1").get(),
      undefined,
    );
    assert.ok(db.prepare("SELECT 1 FROM invites WHERE project_id=1").get());
    assert.throws(
      () => db.exec("INSERT INTO meeting_members VALUES(1,2)"),
      /requires group/,
    );
    assert.throws(
      () => db.exec("UPDATE meeting_members SET user_id=2 WHERE user_id=3"),
      /requires group/,
    );
    assert.throws(
      () => db.exec("UPDATE meetings SET project_id=2 WHERE id=1"),
      /destination group/,
    );
    assert.throws(
      () =>
        db.exec(
          "UPDATE project_members SET project_id=2 WHERE project_id=1 AND user_id=3",
        ),
      /leave meetings/,
    );
    db.exec(
      "INSERT INTO invites(token_hash,meeting_id,expires_at) VALUES('new',1,9999999999999)",
    );
    migrate(db, schema, file);
    assert.ok(db.prepare("SELECT 1 FROM invites WHERE token_hash='new'").get());
    db.exec("DELETE FROM project_members WHERE project_id=1 AND user_id=3");
    assert.equal(
      db.prepare("SELECT 1 FROM responses WHERE user_id=3").get(),
      undefined,
    );
    assert.deepEqual(db.pragma("foreign_key_check"), []);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("v4→v5: 그룹 밖 약속 방장은 임의 가입·삭제 대신 전체 이관 중단·rollback", () => {
  const db = new Database(":memory:");
  try {
    db.exec(
      schema.split("-- Every meeting participant")[0] +
        "PRAGMA user_version=4;",
    );
    db.exec(
      "INSERT INTO users VALUES(1,'방장','h@test','hash',NULL,datetime('now')); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660); INSERT INTO meeting_members VALUES(1,1)",
    );
    assert.throws(() => migrate(db, schema, ":memory:"), /host is outside/);
    assert.equal(db.pragma("user_version", { simple: true }), 4);
    assert.ok(db.prepare("SELECT 1 FROM meeting_members").get());
  } finally {
    db.close();
  }
});

test('v5→v6: 기존 자료를 보존하고 선택형 장소 도우미 테이블·삭제 규칙을 추가한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moa-helper-migrate-'));
  const file = path.join(dir, 'old.db');
  const db = new Database(file);
  try {
    db.pragma('foreign_keys=ON');
    db.exec(schema.split('-- Optional place helper:')[0] + 'PRAGMA user_version=5;');
    db.exec("INSERT INTO users(id,name,email,password_hash) VALUES(1,'기존 사용자','existing@test','hash'); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'보존할 그룹'); INSERT INTO project_members VALUES(1,1)");
    migrate(db, schema, file);
    assert.equal(db.pragma('user_version',{simple:true}),8);
    assert.equal(db.prepare('SELECT name FROM projects WHERE id=1').get().name,'보존할 그룹');
    assert.equal(db.prepare('SELECT count(*) n FROM place_helpers').get().n,0);
    assert.ok(fs.existsSync(file+'.before-v6.db'));
    migrate(db,schema,file);
    assert.deepEqual(db.pragma('foreign_key_check'),[]);
  } finally {db.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('v6→v7: 지역만 확정 표시를 추가하고 기존 장소를 보존한다', () => {
  const db = new Database(':memory:');
  try {
    db.exec(schema.replace(/^ place_is_area .*\n/m, '').replace('PRAGMA user_version=8;', 'PRAGMA user_version=6;'));
    db.exec("INSERT INTO users(id,name,email,password_hash) VALUES(1,'기존 사용자','old@test','hash'); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end,status,confirmed_date,confirmed_start,confirmed_end,place_name) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660,'confirmed','2026-12-07',540,600,'기존 장소')");
    migrate(db, schema, ':memory:');
    assert.equal(db.pragma('user_version', { simple: true }), 8);
    assert.deepEqual(db.prepare('SELECT place_name,place_is_area FROM meetings WHERE id=1').get(), { place_name: '기존 장소', place_is_area: 0 });
    migrate(db, schema, ':memory:');
  } finally {db.close();}
});


test('v7→v8: 확정 정보 보존·인원 잠금·불참 참조 무결성', () => {
  const db = new Database(':memory:');
  try {
    db.pragma('foreign_keys=ON');
    const legacy=schema.split('CREATE TRIGGER IF NOT EXISTS confirmed_participants_insert')[0].replace(/^ participants_locked .*\n/m,'');
    db.exec(legacy+'PRAGMA user_version=7;');
    db.exec("INSERT INTO users(id,name,email,password_hash) VALUES(1,'기존 사용자','v7@test','hash'); INSERT INTO projects(id,owner_id,name) VALUES(1,1,'그룹'); INSERT INTO project_members VALUES(1,1); INSERT INTO meetings(id,project_id,host_id,name,start_date,end_date,day_start,day_end,status,confirmed_date,confirmed_start,confirmed_end,place_name) VALUES(1,1,1,'약속','2026-12-07','2026-12-08',540,660,'confirmed','2026-12-07',540,600,'기존 장소'); INSERT INTO meeting_members VALUES(1,1)");
    migrate(db,schema,':memory:');
    assert.equal(db.pragma('user_version',{simple:true}),8);
    assert.deepEqual(db.prepare('SELECT place_name,confirmed_date,confirmed_start,confirmed_end,participants_locked FROM meetings').get(),{place_name:'기존 장소',confirmed_date:'2026-12-07',confirmed_start:540,confirmed_end:600,participants_locked:1});
    db.exec('INSERT INTO meeting_absences(meeting_id,user_id) VALUES(1,1)');
    assert.throws(()=>db.exec('INSERT INTO meeting_absences(meeting_id,user_id) VALUES(1,999)'),/FOREIGN KEY/);
    migrate(db,schema,':memory:');
    assert.equal(db.prepare('SELECT count(*) n FROM meeting_absences').get().n,1);
    db.exec('DELETE FROM meeting_members WHERE meeting_id=1 AND user_id=1');
    assert.equal(db.prepare('SELECT count(*) n FROM meeting_absences').get().n,0);
    assert.deepEqual(db.pragma('foreign_key_check'),[]);
  } finally {db.close();}
});
