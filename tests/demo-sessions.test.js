const { test, after } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const make = require("../lib/demo-sessions");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-visitor-"));
process.env.DB_PATH = path.join(temp, "normal.db");
process.env.SESSION_SECRET =
  "visitor-isolation-test-secret-longer-than-thirty-two";
const app = require("../server"),
  db = require("../database");
const server = app.listen(0, "127.0.0.1"),
  ready = new Promise((r) => server.on("listening", r));
after(async () => {
  await new Promise((r) => server.close(r));
  app.locals.demoSessions.closeAll();
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
function client(cookie = "") {
  return {
    cookie,
    async req(route, method = "GET", body, headers = {}) {
      await ready;
      const r = await fetch(
        `http://127.0.0.1:${server.address().port}/api${route}`,
        {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-Moa-Request": "1",
            cookie: this.cookie,
            ...headers,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      );
      if (r.headers.get("set-cookie"))
        this.cookie = r.headers.get("set-cookie").split(";")[0];
      return {
        status: r.status,
        body: await r.json(),
        cookie: r.headers.get("set-cookie"),
      };
    },
  };
}
const snapshot = () =>
  JSON.stringify(
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]),
  );
async function visitor() {
  const c = client();
  const r = await c.req("/demo/start", "POST", {});
  assert.equal(r.status, 201);
  return c;
}
let regular;
test("데모는 순서별 시연 목적·상태·역할과 빈 그룹을 유지한다", () => {
  const sessions = make({
    clock: () => Date.parse("2026-12-03T12:00:00+09:00"),
  });
  try {
    const demo = sessions.create(),
      d = demo.db;
    assert.equal(demo.user.name, "데모 사용자");
    assert.deepEqual(sessions.info(demo).group_order, [1, 2, 4, 5, 6]);
    const expected = [
      [1, "고급웹프로그래밍 팀플", 1, null, 2],
      [2, "동아리 운영", 1, "origins", 2],
      [4, "디자인 스터디", 1, "confirmed", 3],
      [5, "캡스톤디자인 3조", 3, "collecting", 1],
      [6, "토익 스터디", 1, null, 0],
    ];
    for (const [id, name, owner, status, count] of expected) {
      const group = d.prepare("SELECT * FROM projects WHERE id=?").get(id);
      assert.equal(group.name, name);
      assert.equal(group.owner_id, owner);
      assert.match(group.description, /시연/);
      const meetings = d
        .prepare("SELECT * FROM meetings WHERE project_id=?")
        .all(id);
      assert.equal(meetings.length, count);
      assert.ok(meetings.every((m) => m.host_id === owner));
      if (status) assert.ok(meetings.every((m) => m.status === status));
    }
    assert.deepEqual(
      d.prepare("SELECT status,count(*) n FROM meetings WHERE project_id=1 GROUP BY status ORDER BY status").all(),
      [{ status: "collecting", n: 1 }, { status: "confirmed", n: 1 }],
    );
    assert.equal(
      d
        .prepare(
          "SELECT count(*) n FROM responses WHERE meeting_id=12 AND user_id=1",
        )
        .get().n,
      0,
    );
    assert.equal(
      d.prepare("SELECT count(*) n FROM shortcuts WHERE project_id=6").get().n,
      0,
    );
    assert.equal(
      d
        .prepare("SELECT count(*) n FROM project_members WHERE project_id=6")
        .get().n,
      1,
    );
    assert.equal(
      d.prepare("SELECT count(*) n FROM departure_regions").get().n,
      0,
    );
    assert.equal(
      d
        .prepare(
          "SELECT count(*) n FROM meeting_members mm JOIN meetings m ON m.id=mm.meeting_id WHERE NOT EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=m.project_id AND pm.user_id=mm.user_id)",
        )
        .get().n,
      0,
    );
    const memory = require("../lib/helper-memory");
    assert.deepEqual(d.prepare("SELECT meeting_id FROM place_helpers").all(), [{meeting_id:3}]);
    const members = d.prepare("SELECT user_id FROM meeting_members WHERE meeting_id=3").all();
    assert.equal(memory.get(d,3,demo.user.id),null);
    assert.equal(memory.all(d,3).length,members.length-1);
    for(const member of members.filter(m=>m.user_id!==demo.user.id)) assert.ok(memory.get(d,3,member.user_id)?.address);
    assert.ok(d.prepare("SELECT * FROM helper_origins").all().every(row=>row.point_json==='{}'&&row.province===''&&row.district===''));
    assert.deepEqual(d.pragma("foreign_key_check"), []);
  } finally {
    sessions.closeAll();
  }
});
test("임시 SQLite 방문자 격리, idle/absolute 만료, 용량 제한·진행 요청 해제", () => {
  let now = Date.parse("2026-12-02T12:00:00+09:00");
  const m = make({ clock: () => now, idleMs: 100, maxMs: 250, limit: 2 });
  const a = m.create(),
    b = m.create();
  assert.notEqual(a.db, b.db);
  assert.equal(a.db.name, ":memory:");
  a.db.prepare("UPDATE projects SET name='A만 변경' WHERE id=1").run();
  assert.equal(
    b.db.prepare("SELECT name FROM projects WHERE id=1").get().name,
    "고급웹프로그래밍 팀플",
  );
  assert.throws(
    () => m.create(),
    (e) => e.status === 503,
  );
  const hold = m.acquire(a.id);
  m.end(a.id);
  assert.equal(m.get(a.id), null);
  assert.equal(a.db.open, true);
  hold.release();
  assert.equal(a.db.open, false);
  now += 100;
  m.sweep();
  assert.equal(m.size, 0);
  assert.equal(b.db.open, false);
  const c = m.create();
  now += 90;
  m.get(c.id, { touch: true });
  now += 90;
  m.get(c.id, { touch: true });
  now += 71;
  assert.equal(m.get(c.id), null);
  assert.equal(c.db.open, false);
  m.closeAll();
});
test("일반 계정·같은 숫자 ID와 방문자 A/B의 CRUD·응답·초대 물리적 분리", async () => {
  regular = client();
  assert.equal(
    (
      await regular.req("/register", "POST", {
        name: "실제 계정",
        email: "real@example.test",
        password: "RealPassword123!",
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await regular.req("/login", "POST", {
        email: "real@example.test",
        password: "RealPassword123!",
      })
    ).status,
    200,
  );
  const group = await regular.req("/projects", "POST", {
    name: "일반 계정 비공개",
  });
  assert.equal(group.body.id, 1);
  const normalInvite = await regular.req("/invites", "POST", {
    scope: "project",
    id: 1,
  });
  const before = snapshot(),
    a = await visitor(),
    b = await visitor();
  const wa = await a.req("/workspace"),
    wb = await b.req("/workspace");
  assert.equal(wa.body.meetings.length, 8);
  assert.equal(wb.body.meetings.length, 8);
  assert.notEqual(wa.body.demo.namespace, wb.body.demo.namespace);
  assert.equal("id" in wa.body.demo, false);
  assert.equal("demo_reset_available" in wa.body, false);
  await a.req("/projects/1", "PATCH", { name: "A만 변경", description: "A" });
  assert.equal((await b.req("/projects/1")).body.name, "고급웹프로그래밍 팀플");
  assert.equal(
    (await regular.req("/projects/1")).body.name,
    "일반 계정 비공개",
  );
  const target = wa.body.meetings.find((x) => x.status === "collecting");
  const original = (await b.req(`/meetings/${target.id}`)).body.my_slots;
  assert.equal(
    (
      await a.req(`/meetings/${target.id}/response`, "PUT", {
        time_revision: target.time_revision,
        slots: [],
      })
    ).status,
    200,
  );
  assert.deepEqual(
    (await b.req(`/meetings/${target.id}`)).body.my_slots,
    original,
  );
  const invite = await a.req("/invites", "POST", { scope: "project", id: 1 });
  assert.equal((await b.req("/invites/" + invite.body.token)).status, 410);
  assert.equal(
    (await regular.req("/invites/" + invite.body.token)).status,
    410,
  );
  assert.equal(
    (await a.req("/invites/" + normalInvite.body.token)).status,
    410,
  );
  assert.equal(
    (
      await a.req("/register", "POST", {
        name: "우회",
        email: "bypass@example.test",
        password: "BypassPassword123!",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await a.req("/projects/1", "GET", undefined, {
        "X-Demo-Id": wb.body.demo.namespace,
      })
    ).body.name,
    "A만 변경",
  );
  assert.equal(snapshot(), before);
  assert.equal(
    (await a.req("/demo/reset", "POST", { confirm: "RESET_DEMO" })).status,
    404,
  );
  await a.req("/logout", "POST", {});
  await b.req("/logout", "POST", {});
});
test("쿠키 재조회/재시작 요청은 상태 유지, 종료 시 폐기·새 체험은 깨끗한 예시", async () => {
  const a = client();
  const created = await a.req("/demo/start", "POST", { demoId: "untrusted" });
  assert.equal(created.status, 201);
  assert.match(created.cookie, /HttpOnly/);
  assert.match(created.cookie, /SameSite=Lax/i);
  assert.doesNotMatch(created.cookie, /Expires=|Max-Age=/i);
  const before = snapshot(),
    cookie = a.cookie,
    otherTab = client(cookie);
  await a.req("/projects/1", "PATCH", { name: "새로고침 유지" });
  assert.equal((await otherTab.req("/projects/1")).body.name, "새로고침 유지");
  const startAgain = await otherTab.req("/demo/start", "POST", {});
  assert.equal(startAgain.status, 200);
  assert.equal((await otherTab.req("/projects/1")).body.name, "새로고침 유지");
  const size = app.locals.demoSessions.size;
  await a.req("/logout", "POST", {});
  assert.equal(app.locals.demoSessions.size, size - 1);
  const old = client(cookie);
  assert.equal((await old.req("/projects/1")).status, 401);
  assert.equal((await old.req("/demo/start", "POST", {})).status, 201);
  assert.equal(
    (await old.req("/projects/1")).body.name,
    "고급웹프로그래밍 팀플",
  );
  assert.equal(snapshot(), before);
  await old.req("/logout", "POST", {});
});
test("만료 후 일반 DB fallback 금지, 일반 로그인은 유지, 만료 공간 제거", async () => {
  const a = await visitor(),
    before = snapshot();
  const entry = [
    ...(await new Promise((r) =>
      app.locals.sessionStore.all((e, s) => r(Object.values(s))),
    )),
  ].find((s) => s.demoId);
  assert.ok(entry);
  app.locals.demoSessions.sweep(Date.now() + 31 * 60000);
  assert.equal(app.locals.demoSessions.size, 0);
  const stored = await new Promise((r) =>
    app.locals.sessionStore.all((e, s) => r(Object.values(s))),
  );
  assert.equal(
    stored.some((s) => s.demoId),
    false,
  );
  const expired = await a.req("/projects/1");
  assert.equal(expired.status, 401);
  assert.equal((await a.req("/projects/1")).status, 401);
  assert.equal((await regular.req("/me")).status, 200);
  assert.equal(snapshot(), before);
});
test("일반 계정으로 로그인 전환 시 체험 정리, 실패 로그인은 체험 유지", async () => {
  const a = await visitor(),
    size = app.locals.demoSessions.size;
  assert.equal(
    (
      await a.req("/login", "POST", {
        email: "real@example.test",
        password: "wrong",
      })
    ).status,
    401,
  );
  assert.equal(app.locals.demoSessions.size, size);
  assert.equal((await a.req("/workspace")).body.demo.active, true);
  assert.equal(
    (
      await a.req("/login", "POST", {
        email: "real@example.test",
        password: "RealPassword123!",
      })
    ).status,
    200,
  );
  assert.equal(app.locals.demoSessions.size, size - 1);
  assert.equal((await a.req("/workspace")).body.demo, null);
  assert.equal((await a.req("/projects/1")).body.name, "일반 계정 비공개");
  assert.equal((await a.req("/demo/start", "POST", {})).status, 409);
  assert.equal((await a.req("/me")).status, 200);
});
test("동시 요청과 async 경계에서도 방문자 연결 유지, 종료된 연결을 일반 DB로 대체하지 않음", async () => {
  const a = await visitor(),
    b = await visitor();
  await Promise.all([
    a.req("/projects/1", "PATCH", { name: "동시 A" }),
    b.req("/projects/1", "PATCH", { name: "동시 B" }),
  ]);
  assert.deepEqual(
    (
      await Promise.all([
        a.req("/projects/1"),
        b.req("/projects/1"),
        regular.req("/projects/1"),
      ])
    ).map((r) => r.body.name),
    ["동시 A", "동시 B", "일반 계정 비공개"],
  );
  const isolated = make(),
    x = isolated.create(),
    y = isolated.create();
  const values = await Promise.all(
    [x, y].map((v, i) =>
      db.withConnection(v.db, async () => {
        await new Promise((r) => setTimeout(r, 5 - i));
        db.prepare("UPDATE projects SET name=? WHERE id=1").run("scope" + i);
        return db.prepare("SELECT name FROM projects WHERE id=1").get().name;
      }),
    ),
  );
  assert.deepEqual(values, ["scope0", "scope1"]);
  assert.equal(
    db.prepare("SELECT name FROM projects WHERE id=1").get().name,
    "일반 계정 비공개",
  );
  isolated.closeAll();
  await a.req("/logout", "POST", {});
  await b.req("/logout", "POST", {});
});

test("체험 비밀번호 변경은 해당 공간·쿠키만 갱신하고 종료 시 세션 메타데이터 제거", async () => {
  const before = snapshot(),
    a = await visitor(),
    b = await visitor(),
    oldCookie = a.cookie;
  const namespace = (await a.req("/workspace")).body.demo.namespace;
  assert.equal(
    (
      await a.req("/account/password", "PATCH", {
        current_password: "MoaDemo2026!",
        new_password: "VisitorNewPassword123!",
      })
    ).status,
    200,
  );
  assert.notEqual(a.cookie, oldCookie);
  assert.equal((await a.req("/workspace")).body.demo.namespace, namespace);
  assert.equal((await client(oldCookie).req("/workspace")).status, 401);
  assert.equal((await b.req("/workspace")).body.demo.active, true);
  assert.equal(snapshot(), before);
  await a.req("/logout", "POST", {});
  await b.req("/logout", "POST", {});
  const stored = await new Promise((r) =>
    app.locals.sessionStore.all((e, s) => r(Object.values(s))),
  );
  assert.equal(
    stored.some((s) => s.demoId),
    false,
  );
});
