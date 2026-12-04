const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-v2-test-"));
process.env.DB_PATH = path.join(temp, "test.db");
process.env.SESSION_SECRET =
  "moa-test-only-secret-at-least-thirty-two-characters";
delete process.env.RENDER;
const app = require("../server"),
  db = require("../database"),
  server = app.listen(0, "127.0.0.1");
const ready = new Promise((r) => server.on("listening", r));
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
function client(cookie = "") {
  return {
    cookie,
    async req(route, method = "GET", body, status = 200, headers = {}) {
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
      const data = await r.json();
      if (r.headers.get("set-cookie"))
        this.cookie = r.headers.get("set-cookie").split(";")[0];
      assert.equal(
        r.status,
        status,
        `${method} ${route}: ${JSON.stringify(data)}`,
      );
      return data;
    },
  };
}
let counter = 0;
async function account() {
  const c = client(),
    email = `user${++counter}@example.test`;
  const r = await c.req(
    "/register",
    "POST",
    { name: "사용자", email, password: "TestPassword123!" },
    201,
  );
  await c.req("/login", "POST", { email, password: "TestPassword123!" });
  return { c, id: r.user.id, email };
}
const input = {
  name: "회의",
  start_date: "2026-12-07",
  end_date: "2026-12-08",
  day_start: 540,
  day_end: 660,
};
async function setup() {
  const a = await account();
  a.p = (await a.c.req("/projects", "POST", { name: "프로젝트" }, 201)).id;
  a.m = (await a.c.req(`/projects/${a.p}/meetings`, "POST", input, 201)).id;
  return a;
}
async function join(a, b, scope = "meeting") {
  const i = await a.c.req(
    "/invites",
    "POST",
    { scope, id: scope === "meeting" ? a.m : a.p },
    201,
  );
  await b.c.req("/invites/join", "POST", {
    token: i.token,
    confirm_group_join: true,
  });
  return i;
}
const time = { date: "2026-12-07", start_min: 540, end_min: 630 };
test("로그인 전 초대 요약은 유효 토큰의 이름만 공개하고 가입·상세 조회를 허용하지 않는다", async () => {
  const a = await setup(),
    anon = client();
  const invitation = await a.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m },
    201,
  );
  const before = db
    .prepare("SELECT count(*) n FROM meeting_members WHERE meeting_id=?")
    .get(a.m).n;
  const summary = await anon.req(`/invites/${invitation.token}/summary`);
  assert.deepEqual(summary, {
    scope: "meeting",
    name: "회의",
    group_name: "프로젝트",
    closed: false,
  });
  await anon.req(`/invites/${invitation.token}`, "GET", undefined, 401);
  await anon.req(`/meetings/${a.m}`, "GET", undefined, 401);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM meeting_members WHERE meeting_id=?")
      .get(a.m).n,
    before,
  );
  const group = await a.c.req(
    "/invites",
    "POST",
    { scope: "project", id: a.p },
    201,
  );
  assert.deepEqual(await anon.req(`/invites/${group.token}/summary`), {
    scope: "project",
    name: "프로젝트",
    group_name: "프로젝트",
    closed: false,
  });
  await a.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m, regenerate: true },
    201,
  );
  await anon.req(`/invites/${invitation.token}/summary`, "GET", undefined, 410);
  await anon.req("/invites/invalid/summary", "GET", undefined, 410);
});
test("필수 보안 1: 실패 로그인 동일 메시지와 401, 중복 이메일 409", async () => {
  const a = await account(),
    c = client();
  const missing = await c.req(
      "/login",
      "POST",
      { email: "absent@example.test", password: "wrong" },
      401,
    ),
    wrong = await c.req(
      "/login",
      "POST",
      { email: a.email, password: "wrong" },
      401,
    );
  assert.deepEqual(wrong, missing);
  await c.req(
    "/register",
    "POST",
    { name: "중복", email: a.email.toUpperCase(), password: "Password123!" },
    409,
  );
  await c.req("/workspace", "GET", undefined, 401);
});
test("필수 보안 2: B는 A의 비공개 레코드 조회 수정 삭제 불가", async () => {
  const a = await setup(),
    b = await account();
  for (const route of [`/projects/${a.p}`, `/meetings/${a.m}`]) {
    await b.c.req(route, "GET", undefined, 404);
    await b.c.req(route, "PATCH", input, 404);
    await b.c.req(route, "DELETE", { confirm_name: "회의" }, 404);
  }
  const p = await a.c.req(
      "/presets",
      "POST",
      { academic_year: 2026, semester: "2" },
      201,
    ),
    entry = await a.c.req(
      `/presets/${p.id}/entries`,
      "POST",
      { title: "비공개", weekday: 1, start_min: 540, end_min: 600 },
      201,
    );
  await b.c.req(`/entries/${entry.id}`, "PATCH", {}, 404);
  await b.c.req(`/entries/${entry.id}`, "DELETE", {}, 404);
  assert.deepEqual(await b.c.req("/presets"), []);
});
test("필수 보안 3: 로그아웃 이전 쿠키 재사용은 401", async () => {
  const a = await account(),
    old = client(a.c.cookie);
  await a.c.req("/logout", "POST", {});
  await old.req("/me", "GET", undefined, 401);
});
test("그룹 멤버의 약속 생성·공유, 외부 초대는 그룹 가입 후 대상 약속만 참여", async () => {
  const a = await setup(),
    b = await account(),
    c = await account();
  await join(a, b, "project");
  const m = await b.c.req(`/projects/${a.p}/meetings`, "POST", input, 201);
  await b.c.req(`/projects/${a.p}`, "PATCH", { name: "탈취" }, 403);
  const i = await b.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: m.id },
    201,
  );
  await c.c.req("/invites/join", "POST", {
    token: i.token,
    confirm_group_join: true,
  });
  const detail = await c.c.req(`/meetings/${m.id}`);
  assert.equal(detail.project_access, true);
  assert.deepEqual(detail.project_shortcuts, []);
  await c.c.req(`/projects/${a.p}`);
  await c.c.req(`/meetings/${a.m}`, "GET", undefined, 404);
  const j = await c.c.req("/invites", "POST", { scope: "meeting", id: m.id });
  assert.equal(j.token, i.token);
  assert.ok(!Object.hasOwn(await a.c.req(`/projects/${a.p}`), "kind"));
});
test("초대 최초 발급+5회 재발급, 기존 링크 폐기와 참여자의 재발급 금지", async () => {
  const a = await setup(),
    b = await account(),
    i = await join(a, b);
  await b.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m, regenerate: true },
    403,
  );
  db.prepare("UPDATE invites SET share_token=NULL WHERE meeting_id=?").run(a.m);
  const legacy = await a.c.req("/invites", "POST", {
    scope: "meeting",
    id: a.m,
  });
  assert.equal(legacy.token, null);
  assert.equal(legacy.can_reissue, true);
  const guest = await b.c.req("/invites", "POST", {
    scope: "meeting",
    id: a.m,
  });
  assert.equal(guest.can_reissue, false);
  db.prepare("UPDATE invites SET expires_at=0 WHERE meeting_id=?").run(a.m);
  assert.equal(
    (await a.c.req("/invites", "POST", { scope: "meeting", id: a.m }))
      .requires_reissue,
    true,
  );
  for (let n = 1; n <= 5; n++) {
    const r = await a.c.req(
      "/invites",
      "POST",
      { scope: "meeting", id: a.m, regenerate: true },
      201,
    );
    assert.equal(r.reissues, n);
  }
  await b.c.req(
    "/invites/join",
    "POST",
    { token: i.token, confirm_group_join: true },
    404,
  );
  await a.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m, regenerate: true },
    409,
  );
});
test("학기당 프리셋 하나, 프리셋 초안은 원본과 응답 독립", async () => {
  const a = await setup(),
    p = await a.c.req(
      "/presets",
      "POST",
      { academic_year: 2026, semester: "2" },
      201,
    );
  await a.c.req(
    "/presets",
    "POST",
    { academic_year: 2026, semester: "2" },
    409,
  );
  const entry = await a.c.req(
    `/presets/${p.id}/entries`,
    "POST",
    { title: "수업", weekday: 1, start_min: 540, end_min: 600, place: "" },
    201,
  );
  await a.c.req(
    `/presets/${p.id}/entries`,
    "POST",
    { title: "야간", weekday: 1, start_min: 1380, end_min: 60 },
    400,
  );
  const draft = await a.c.req(`/meetings/${a.m}/draft`, "POST", {
    preset_id: p.id,
  });
  assert.equal(draft.slots.length, 6);
  assert.equal(draft.busy.length, 2);
  assert.equal((await a.c.req(`/meetings/${a.m}`)).my_response, false);
  await a.c.req(`/meetings/${a.m}/response`, "PUT", {
    time_revision: 0,
    slots: draft.slots,
  });
  await a.c.req(`/entries/${entry.id}`, "DELETE");
  assert.equal((await a.c.req(`/meetings/${a.m}`)).my_slots.length, 6);
});
test("시간별 참여자 ID는 제출 응답만 포함하고 미응답·빈 응답·외부 접근을 구분한다", async () => {
  const a = await setup(),
    b = await account(),
    c = await account(),
    outsider = await account();
  const invitation = await join(a, b);
  await c.c.req("/invites/join", "POST", {
    token: invitation.token,
    confirm_group_join: true,
  });
  await a.c.req(`/meetings/${a.m}/response`, "PUT", {
    time_revision: 0,
    slots: [{ date: "2026-12-07", minute: 540 }],
  });
  await b.c.req(`/meetings/${a.m}/response`, "PUT", {
    time_revision: 0,
    slots: [],
  });
  let result = await c.c.req(`/meetings/${a.m}`);
  assert.deepEqual(result.availability[0].available_user_ids, [a.id]);
  assert.equal(result.availability[0].available_count, 1);
  assert.equal(result.members.find((u) => u.id === b.id).responded, 1);
  assert.equal(result.members.find((u) => u.id === c.id).responded, 0);
  await outsider.c.req(`/meetings/${a.m}`, "GET", undefined, 404);
  await c.c.req(`/meetings/${a.m}/response`, "PUT", {
    time_revision: 0,
    slots: [{ date: "2026-12-07", minute: 540 }],
  });
  result = await b.c.req(`/meetings/${a.m}`);
  assert.deepEqual(
    new Set(result.availability[0].available_user_ids),
    new Set([a.id, c.id]),
  );
  assert.equal(result.availability[0].available_count, 2);
});
test("현황판 시간 확정은 오래된 시간 버전을 거부하고 확정값을 보존한다", async () => {
  const a = await setup();
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", {
    ...time,
    time_revision: 0,
  });
  await a.c.req(
    `/meetings/${a.m}/confirm-time`,
    "POST",
    { ...time, start_min: 570, time_revision: 0, reset_decisions: true },
    409,
  );
  const m = await a.c.req(`/meetings/${a.m}`);
  assert.equal(m.confirmed_start, time.start_min);
  assert.equal(m.time_revision, 1);
});
test("가능 인원 집계→방장 시간·장소 직접 확정, 개인 정보·타임 버전 보호", async () => {
  const a = await setup(),
    b = await account();
  await join(a, b);
  await a.c.req(
    `/meetings/${a.m}/origin`,
    "PUT",
    { province: "서울특별시", district: "노원구", time_revision: 0 },
    409,
  );
  await a.c.req(`/meetings/${a.m}/response`, "PUT", {
    time_revision: 0,
    slots: [{ date: "2026-12-07", minute: 540 }],
  });
  const result = await b.c.req(`/meetings/${a.m}`);
  assert.equal(result.availability[0].available_count, 1);
  assert.equal(result.my_slots.length, 0);
  assert.equal(result.members.filter((m) => m.responded).length, 1);
  await b.c.req(`/meetings/${a.m}/confirm-time`, "POST", time, 403);
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  await b.c.req(`/meetings/${a.m}/origin`, "PUT", {
    province: "서울특별시",
    district: "비밀구",
    time_revision: 1,
  });
  assert.ok(
    !JSON.stringify(await a.c.req(`/meetings/${a.m}`)).includes("비밀구"),
  );
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "직접 정한 장소",
    region: "지역",
    time_revision: 1,
  });
  assert.equal((await a.c.req(`/meetings/${a.m}`)).status, "confirmed");
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "바뀐 장소",
    region: "지역",
    time_revision: 1,
  });
  await a.c.req(
    `/meetings/${a.m}/confirm-time`,
    "POST",
    { ...time, end_min: 660 },
    409,
  );
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", {
    ...time,
    end_min: 660,
    reset_decisions: true,
  });
  const changed = await b.c.req(`/meetings/${a.m}`);
  assert.equal(changed.status, "origins");
  assert.equal(changed.my_origin, null);
  assert.equal(changed.place_name, "");
  assert.equal(changed.time_revision, 2);
  await b.c.req(
    `/meetings/${a.m}/origin`,
    "PUT",
    { province: "서울특별시", district: "노원구", time_revision: 1 },
    409,
  );
});
test("약속 생성 시 그룹 참여자를 선택하고 외부인 선택을 거부한다", async () => {
  const a = await setup(), b = await account(), outsider = await account();
  await join(a, b);
  const created = await a.c.req(`/projects/${a.p}/meetings`, "POST", {...input, name: "선택한 약속", member_ids: [b.id]}, 201);
  const meeting = await a.c.req(`/meetings/${created.id}`);
  assert.deepEqual(meeting.members.map((member) => member.id).sort((x, y) => x - y), [a.id, b.id].sort((x, y) => x - y));
  await b.c.req(`/meetings/${created.id}`);
  await a.c.req(`/projects/${a.p}/meetings`, "POST", {...input, name: "잘못된 약속", member_ids: [outsider.id]}, 400);
});
test("진행 중 참가·탈퇴·강퇴·재참여 허용, 확정 후 신규 참가 차단", async () => {
  const a = await setup(),
    b = await account(),
    c = await account(),
    i = await join(a, b);
  await c.c.req("/invites/join", "POST", {
    token: i.token,
    confirm_group_join: true,
  });
  await b.c.req(`/meetings/${a.m}/leave`, "POST", {});
  await b.c.req(`/meetings/${a.m}`, "GET", undefined, 404);
  await b.c.req("/invites/join", "POST", {
    token: i.token,
    confirm_group_join: true,
  });
  await a.c.req(`/meetings/${a.m}/members/${b.id}`, "DELETE", {});
  await b.c.req(
    "/invites/join",
    "POST",
    { token: i.token, confirm_group_join: true },
    403,
  );
  await a.c.req(`/meetings/${a.m}/members/${b.id}/restore`, "POST", {});
  await b.c.req("/invites/join", "POST", {
    token: i.token,
    confirm_group_join: true,
  });
  await a.c.req(`/meetings/${a.m}/leave`, "POST", {}, 409);
  await b.c.req(`/meetings/${a.m}/leave`, "POST", {});
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "장소",
    region: "지역",
    time_revision: 1,
  });
  await b.c.req(
    "/invites/join",
    "POST",
    { token: i.token, confirm_group_join: true },
    409,
  );
});
test("이름 재입력 삭제, 만료 자동 정리, HTTPS 링크 CRUD와 이전 투표 API 제거", async () => {
  const a = await setup();
  await a.c.req(`/meetings/${a.m}`, "DELETE", {}, 400);
  const s = await a.c.req(
    "/shortcuts",
    "POST",
    {
      scope: "project",
      scope_id: a.p,
      kind: "Notion",
      title: "문서",
      url: "https://notion.so",
    },
    201,
  );
  await a.c.req(
    `/shortcuts/${s.id}`,
    "PATCH",
    { kind: "Notion", title: "문서", url: "http://example.com" },
    400,
  );
  await a.c.req(`/shortcuts/${s.id}`, "PATCH", {
    kind: "GitHub",
    title: "코드",
    url: "https://github.com",
  });
  await a.c.req(`/shortcuts/${s.id}`, "DELETE");
  await a.c.req(`/meetings/${a.m}/time-vote`, "PUT", { candidate_id: 1 }, 404);
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM sqlite_master WHERE name IN ('time_votes','place_votes','time_candidates','place_candidates')",
      )
      .get().n,
    0,
  );
  db.prepare("UPDATE meetings SET expires_at=? WHERE id=?").run(
    Date.now() - 1,
    a.m,
  );
  await a.c.req(`/meetings/${a.m}`, "GET", undefined, 404);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM meeting_members WHERE meeting_id=?")
      .get(a.m).n,
    0,
  );
  await a.c.req(`/projects/${a.p}`, "DELETE", { confirm_name: "프로젝트" });
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});
test("영문 API 오류와 외부 Origin 차단", async () => {
  const a = await setup();
  const r = await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", {}, 400, {
    "Accept-Language": "en",
  });
  assert.match(r.message, /date/i);
  await a.c.req("/projects", "POST", { name: "공격" }, 403, {
    Origin: "https://unrelated.example",
  });
});
test("그룹 초대 미리보기는 가입·개인정보 노출 없이 범위와 상태를 안내한다", async () => {
  const a = await setup(),
    b = await account();
  const invite = await a.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m },
    201,
  );
  const preview = await b.c.req("/invites/" + invite.token);
  assert.equal(preview.scope, "meeting");
  assert.equal(preview.group_name, "프로젝트");
  assert.equal(preview.joined, false);
  assert.equal(Object.hasOwn(preview, "members"), false);
  assert.equal(Object.hasOwn(preview, "shortcuts"), false);
  await b.c.req(`/meetings/${a.m}`, "GET", undefined, 404);
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", {
    date: input.start_date,
    start_min: 540,
    end_min: 600,
  });
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "예시",
    time_revision: 1,
  });
  assert.equal((await b.c.req("/invites/" + invite.token)).closed, true);
  db.prepare("UPDATE invites SET expires_at=0 WHERE meeting_id=?").run(a.m);
  assert.equal(
    (await b.c.req("/invites/" + invite.token, "GET", undefined, 410)).code,
    "invite_expired",
  );
});
test("확정 시간·장소 통합 수정은 원자적으로 저장하고 변경 동의·권한·버전을 확인한다", async () => {
  const a = await setup(),
    b = await account();
  await join(a, b);
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", {
    date: input.start_date,
    start_min: 540,
    end_min: 600,
  });
  await a.c.req(`/meetings/${a.m}/origin`, "PUT", {
    province: "서울특별시",
    district: "노원구",
    time_revision: 1,
  });
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "예시 A",
    time_revision: 1,
  });
  const edit = {
    date: input.start_date,
    start_min: 600,
    end_min: 660,
    name: "예시 B",
    region: "예시 지역",
    time_revision: 1,
  };
  await b.c.req(`/meetings/${a.m}/confirmation`, "PATCH", edit, 403);
  await a.c.req(`/meetings/${a.m}/confirmation`, "PATCH", edit, 409);
  await a.c.req(
    `/meetings/${a.m}/confirmation`,
    "PATCH",
    { ...edit, reset_origins: true, url: "javascript:alert(1)" },
    400,
  );
  assert.equal((await a.c.req(`/meetings/${a.m}`)).place_name, "예시 A");
  await a.c.req(`/meetings/${a.m}/confirmation`, "PATCH", {
    ...edit,
    reset_origins: true,
  });
  const m = await a.c.req(`/meetings/${a.m}`);
  assert.equal(m.status, "confirmed");
  assert.equal(m.place_name, "예시 B");
  assert.equal(m.confirmed_start, 600);
  assert.equal(m.time_revision, 2);
  assert.equal(m.my_origin, null);
  await a.c.req(
    `/meetings/${a.m}/confirmation`,
    "PATCH",
    { ...edit, reset_origins: true },
    409,
  );
  await a.c.req(`/meetings/${a.m}/origin`, "PUT", {
    province: "서울특별시",
    district: "노원구",
    time_revision: 2,
  });
  await a.c.req(`/meetings/${a.m}/confirmation`, "PATCH", {
    ...edit,
    time_revision: 2,
    name: "예시 C",
  });
  assert.equal(
    (await a.c.req(`/meetings/${a.m}`)).my_origin.district,
    "노원구",
  );
});

test("초대 사전 확인: 발급 없이 범위·만료 확인, 기존 만료 유지, 권한 차단", async () => {
  const a = await setup(),
    outsider = await account();
  const before = db.prepare("SELECT COUNT(*) count FROM invites").get().count;
  const preview = await a.c.req(`/invite-options?scope=meeting&id=${a.m}`);
  assert.equal(preview.name, input.name);
  assert.equal(preview.existing, false);
  assert.ok(preview.expires_at <= Date.now() + 7 * 86400000);
  assert.ok(preview.expires_at >= Date.now() + 7 * 86400000 - 5000);
  assert.ok(
    preview.expires_at <
      db.prepare("SELECT expires_at FROM meetings WHERE id=?").get(a.m)
        .expires_at,
  );
  assert.equal(preview.token, undefined);
  assert.equal(
    db.prepare("SELECT COUNT(*) count FROM invites").get().count,
    before,
  );
  await outsider.c.req(
    `/invite-options?scope=meeting&id=${a.m}`,
    "GET",
    undefined,
    404,
  );
  await outsider.c.req(
    `/invite-options?scope=project&id=${a.p}`,
    "GET",
    undefined,
    404,
  );
  await client().req(
    `/invite-options?scope=meeting&id=${a.m}`,
    "GET",
    undefined,
    401,
  );
  const issued = await a.c.req(
    "/invites",
    "POST",
    { scope: "project", id: a.p },
    201,
  );
  const again = await a.c.req(`/invite-options?scope=project&id=${a.p}`);
  assert.equal(again.existing, true);
  assert.equal(again.expires_at, issued.expires_at);
  assert.equal(again.token, undefined);
  await a.c.req(
    `/invite-options?scope=meeting&id=invalid`,
    "GET",
    undefined,
    400,
  );
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "검증 장소",
    region: "서울",
    description: "",
    url: "",
    is_example: true,
    time_revision: 1,
  });
  await a.c.req(
    `/invite-options?scope=meeting&id=${a.m}`,
    "GET",
    undefined,
    409,
  );
});

test("비밀번호 변경: 재인증·길이 검사, 본인 변경, 이전 세션 무효화", async () => {
  const a = await account(),
    b = await account();
  const other = client();
  await other.req("/login", "POST", {
    email: a.email,
    password: "TestPassword123!",
  });
  const oldCookie = a.c.cookie;
  await a.c.req(
    "/account/password",
    "PATCH",
    { current_password: "wrong", new_password: "NewPassword123!" },
    403,
  );
  await a.c.req(
    "/account/password",
    "PATCH",
    { current_password: "TestPassword123!", new_password: "short" },
    400,
  );
  await a.c.req("/account/password", "PATCH", {
    current_password: "TestPassword123!",
    new_password: "NewPassword123!",
  });
  await a.c.req("/me");
  await other.req("/me", "GET", undefined, 401);
  await client(oldCookie).req("/workspace", "GET", undefined, 401);
  await client().req(
    "/login",
    "POST",
    { email: a.email, password: "TestPassword123!" },
    401,
  );
  await client().req("/login", "POST", {
    email: a.email,
    password: "NewPassword123!",
  });
  await b.c.req("/me");
});

test("회원 탈퇴: 운영 자료 보호, 재인증 후 본인 데이터만 삭제하고 세션 폐기", async () => {
  const a = await setup(),
    b = await setup();
  await a.c.req(
    "/account",
    "DELETE",
    { confirm_email: a.email, password: "TestPassword123!" },
    409,
  );
  assert.ok(db.prepare("SELECT id FROM users WHERE id=?").get(a.id));
  await a.c.req(`/projects/${a.p}`, "DELETE", { confirm_name: "프로젝트" });
  await join(b, a, "project");
  await join(b, a);
  const preset = await a.c.req(
    "/presets",
    "POST",
    { academic_year: 2026, semester: "2" },
    201,
  );
  await a.c.req(`/meetings/${b.m}/response`, "PUT", {
    time_revision: 0,
    slots: [{ date: "2026-12-07", minute: 540 }],
  });
  await a.c.req(
    "/account",
    "DELETE",
    { confirm_email: "wrong@example.test", password: "TestPassword123!" },
    400,
  );
  await a.c.req(
    "/account",
    "DELETE",
    { confirm_email: a.email, password: "wrong" },
    403,
  );
  const cookie = a.c.cookie;
  await a.c.req("/account", "DELETE", {
    confirm_email: a.email,
    password: "TestPassword123!",
  });
  assert.equal(
    db.prepare("SELECT id FROM users WHERE id=?").get(a.id),
    undefined,
  );
  assert.equal(
    db.prepare("SELECT id FROM presets WHERE id=?").get(preset.id),
    undefined,
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM responses WHERE user_id=?").get(a.id).n,
    0,
  );
  assert.ok(db.prepare("SELECT id FROM meetings WHERE id=?").get(b.m));
  await client(cookie).req("/workspace", "GET", undefined, 401);
  await client().req(
    "/login",
    "POST",
    { email: a.email, password: "TestPassword123!" },
    401,
  );
  await b.c.req(`/projects/${b.p}`);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("통합 QA: 후보 변경·재수집은 이전 응답을 거절하고 새 버전만 저장한다", async () => {
  const a = await setup();
  const slots = [{ date: input.start_date, minute: input.day_start }];
  await a.c.req(`/meetings/${a.m}/response`, "PUT", { slots }, 409);
  await a.c.req(`/meetings/${a.m}/response`, "PUT", {
    slots,
    time_revision: 0,
  });
  await a.c.req(`/meetings/${a.m}`, "PATCH", {
    ...input,
    end_date: "2026-12-09",
    reset_responses: true,
  });
  let m = await a.c.req(`/meetings/${a.m}`);
  assert.equal(m.time_revision, 1);
  assert.equal(m.my_response, false);
  const stale = await a.c.req(
    `/meetings/${a.m}/response`,
    "PUT",
    { slots, time_revision: 0 },
    409,
  );
  assert.equal(stale.code, "stale_collection");
  await a.c.req(`/meetings/${a.m}/response`, "PUT", {
    slots,
    time_revision: 1,
  });
  await a.c.req(`/meetings/${a.m}/reopen`, "POST", { reset_decisions: true });
  await a.c.req(
    `/meetings/${a.m}/response`,
    "PUT",
    { slots, time_revision: 1 },
    409,
  );
  m = await a.c.req(`/meetings/${a.m}`);
  assert.equal(m.my_response, false);
  await a.c.req(`/meetings/${a.m}/response`, "PUT", {
    slots,
    time_revision: 2,
  });
});

test("통합 QA: 후보 범위 밖 확정 차단, 필드 오류, 확정 편집의 원자성", async () => {
  const a = await setup();
  for (const invalid of [
    { ...time, date: "2027-02-01" },
    { ...time, start_min: 510 },
    { ...time, end_min: 690 },
  ])
    await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", invalid, 400);
  const order = await a.c.req(
    `/meetings/${a.m}/confirm-time`,
    "POST",
    { ...time, start_min: 630, end_min: 600 },
    400,
  );
  assert.equal(order.field, "end");
  assert.match(order.message, /종료 시간은 시작 시간보다/);
  assert.equal((await a.c.req(`/meetings/${a.m}`)).status, "collecting");
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    name: "도서관",
    time_revision: 1,
  });
  await a.c.req(
    `/meetings/${a.m}/confirmation`,
    "PATCH",
    { ...time, date: "2027-02-01", name: "바뀌면 안 됨", time_revision: 1 },
    400,
  );
  assert.equal((await a.c.req(`/meetings/${a.m}`)).place_name, "도서관");
});

test("통합 QA: 삭제 시각은 KST 종료+7일, 재수집은 후보 종료일, 초대 만료는 독립", async () => {
  const a = await setup();
  const deadline = (iso) => Date.parse(iso) + 7 * 86400000;
  let m = await a.c.req(`/meetings/${a.m}`);
  assert.equal(m.expires_at, deadline("2026-12-09T00:00:00+09:00"));
  const invite = await a.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m },
    201,
  );
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  m = await a.c.req(`/meetings/${a.m}`);
  assert.equal(m.expires_at, deadline("2026-12-07T10:30:00+09:00"));
  const sameInvite = await a.c.req("/invites", "POST", {
    scope: "meeting",
    id: a.m,
  });
  assert.equal(sameInvite.expires_at, invite.expires_at);
  await a.c.req(`/meetings/${a.m}/reopen`, "POST", { reset_decisions: true });
  assert.equal(
    (await a.c.req(`/meetings/${a.m}`)).expires_at,
    deadline("2026-12-09T00:00:00+09:00"),
  );
  await a.c.req(`/meetings/${a.m}`, "PATCH", {
    ...input,
    day_end: 1440,
    reset_responses: true,
  });
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", {
    date: input.end_date,
    start_min: 1410,
    end_min: 1440,
  });
  assert.equal(
    (await a.c.req(`/meetings/${a.m}`)).expires_at,
    deadline("2026-12-09T00:00:00+09:00"),
  );
});

test("통합 QA: 방장 양도는 기존 참여자에게만, 범위별 독립·이전 방장 권한 회수·탈퇴", async () => {
  const a = await setup(),
    b = await account(),
    outsider = await account();
  await join(a, b, "project");
  await b.c.req(`/meetings/${a.m}/join`, "POST");
  const transfer = { user_id: b.id, confirm: true };
  await b.c.req(`/projects/${a.p}/transfer-host`, "POST", transfer, 403);
  await a.c.req(
    `/projects/${a.p}/transfer-host`,
    "POST",
    { user_id: outsider.id, confirm: true },
    400,
  );
  await a.c.req(
    `/projects/${a.p}/transfer-host`,
    "POST",
    { user_id: a.id, confirm: true },
    400,
  );
  await a.c.req(
    `/projects/${a.p}/transfer-host`,
    "POST",
    { user_id: b.id },
    400,
  );
  await a.c.req(`/projects/${a.p}/transfer-host`, "POST", transfer);
  const group = await b.c.req(`/projects/${a.p}`);
  assert.equal(group.owner_id, b.id);
  assert.equal(group.members.length, 2);
  assert.equal((await a.c.req(`/meetings/${a.m}`)).host_id, a.id);
  await a.c.req(`/projects/${a.p}`, "PATCH", { name: "금지" }, 403);
  await a.c.req(`/projects/${a.p}/leave`, "POST", {}, 409);
  await a.c.req(`/meetings/${a.m}/transfer-host`, "POST", transfer);
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time, 403);
  await a.c.req(`/projects/${a.p}/leave`, "POST", {});
  await b.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  assert.equal((await b.c.req(`/projects/${a.p}`)).members.length, 1);
  await a.c.req(`/meetings/${a.m}`, "GET", undefined, 404);
});

test("모든 HTTPS 바로가기: 서비스 입력 없이 등록·수정, 범위 권한·위험 URL 거절", async () => {
  const a = await setup(),
    outsider = await account();
  for (const scope of ["project", "meeting"]) {
    const body = {
      scope,
      scope_id: scope === "project" ? a.p : a.m,
      title: "학교 자료",
      url: "https://www.seoultech.ac.kr/study?q=web",
    };
    const s = await a.c.req("/shortcuts", "POST", body, 201);
    assert.equal(
      db.prepare("SELECT kind FROM shortcuts WHERE id=?").get(s.id).kind,
      "www.seoultech.ac.kr",
    );
    await outsider.c.req(
      `/shortcuts/${s.id}`,
      "PATCH",
      { title: "변경", url: "https://figma.com" },
      404,
    );
    await a.c.req(`/shortcuts/${s.id}`, "PATCH", {
      title: "디자인",
      url: "https://figma.com/design/example",
    });
    assert.equal(
      db.prepare("SELECT url FROM shortcuts WHERE id=?").get(s.id).url,
      "https://figma.com/design/example",
    );
    for (const url of [
      "http://example.com",
      "javascript:alert(1)",
      "https://user:secret@example.com",
    ])
      await a.c.req("/shortcuts", "POST", { ...body, url }, 400);
    await a.c.req(`/shortcuts/${s.id}`, "DELETE");
  }
});

test("약속 초대: 미리보기·미확인은 가입 없음, 명시 확인 후 원자적 가입, 중복·기존 멤버", async () => {
  const a = await setup(),
    b = await account();
  const second = (
    await a.c.req(
      `/projects/${a.p}/meetings`,
      "POST",
      { ...input, name: "다른 약속" },
      201,
    )
  ).id;
  const invite = await a.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: a.m },
    201,
  );
  const preview = await b.c.req("/invites/" + invite.token);
  assert.equal(preview.group_join_required, true);
  assert.equal(preview.group_id, a.p);
  for (const confirm of [undefined, false, "true"]) {
    const error = await b.c.req(
      "/invites/join",
      "POST",
      { token: invite.token, confirm_group_join: confirm },
      409,
    );
    assert.equal(error.code, "group_join_required");
  }
  await b.c.req(`/projects/${a.p}`, "GET", undefined, 404);
  await b.c.req(`/meetings/${a.m}/join`, "POST", {}, 404);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM meeting_members WHERE user_id=?")
      .get(b.id).n,
    0,
  );
  await b.c.req("/invites/join", "POST", {
    token: invite.token,
    confirm_group_join: true,
  });
  assert.equal(
    (await b.c.req("/invites/" + invite.token)).group_join_required,
    false,
  );
  assert.equal((await b.c.req(`/projects/${a.p}`)).meetings.length, 2);
  await b.c.req(`/meetings/${second}`, "GET", undefined, 404);
  await b.c.req("/invites/join", "POST", { token: invite.token });
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM project_members WHERE user_id=?")
      .get(b.id).n,
    1,
  );
  await b.c.req(`/meetings/${a.m}/leave`, "POST", {});
  await b.c.req(`/projects/${a.p}`);
  await b.c.req("/invites/join", "POST", { token: invite.token });
});

test("그룹 탈퇴·강퇴: 모든 약속 응답·지역 cascade, 다른 그룹 유지, 링크 우회 차단·명시 재가입", async () => {
  const a = await setup(),
    b = await account(),
    other = await setup();
  let invite = await join(a, b);
  await join(other, b);
  const second = (
    await a.c.req(
      `/projects/${a.p}/meetings`,
      "POST",
      { ...input, name: "두 번째" },
      201,
    )
  ).id;
  await b.c.req(`/meetings/${second}/join`, "POST", {});
  for (const id of [a.m, second]) {
    await b.c.req(`/meetings/${id}/response`, "PUT", {
      time_revision: 0,
      slots: [{ date: input.start_date, minute: 540 }],
    });
    await a.c.req(`/meetings/${id}/confirm-time`, "POST", time);
    await b.c.req(`/meetings/${id}/origin`, "PUT", {
      time_revision: 1,
      province: "서울특별시",
      district: "노원구",
    });
  }
  await a.c.req(`/meetings/${second}/confirm-place`, "POST", {
    time_revision: 1,
    name: "회의실",
    region: "교내",
  });
  await b.c.req(`/projects/${a.p}/leave`, "POST", {});
  for (const id of [a.m, second]) {
    await b.c.req(`/meetings/${id}`, "GET", undefined, 404);
    for (const table of [
      "meeting_members",
      "responses",
      "availability_slots",
      "departure_regions",
    ])
      assert.equal(
        db
          .prepare(
            `SELECT count(*) n FROM ${table} WHERE meeting_id=? AND user_id=?`,
          )
          .get(id, b.id).n,
        0,
      );
  }
  assert.equal((await a.c.req(`/meetings/${second}`)).place_name, "회의실");
  await b.c.req(`/meetings/${other.m}`);
  await b.c.req("/invites/join", "POST", { token: invite.token, confirm_group_join: true }, 409);
  const next = await a.c.req(`/projects/${a.p}/meetings`, "POST", input, 201);
  a.m = next.id;
  invite = await a.c.req("/invites", "POST", {scope:"meeting",id:a.m},201);
  await b.c.req("/invites/join", "POST", { token: invite.token }, 409);
  await b.c.req("/invites/join", "POST", {
    token: invite.token,
    confirm_group_join: true,
  });
  await a.c.req(`/projects/${a.p}/members/${b.id}`, "DELETE", {});
  await b.c.req("/invites/" + invite.token, "GET", undefined, 403);
  await b.c.req(
    "/invites/join",
    "POST",
    { token: invite.token, confirm_group_join: true },
    403,
  );
  const groupInvite = await a.c.req(
    "/invites",
    "POST",
    { scope: "project", id: a.p },
    201,
  );
  await b.c.req("/invites/join", "POST", { token: groupInvite.token }, 403);
  await a.c.req(`/projects/${a.p}/members/${b.id}/restore`, "POST", {});
  await b.c.req(`/projects/${a.p}`, "GET", undefined, 404);
  await b.c.req("/invites/join", "POST", {
    token: invite.token,
    confirm_group_join: true,
  });
  assert.equal((await b.c.req(`/meetings/${a.m}`)).my_response, false);
});

test("초대 실패는 그룹 가입도 rollback, 약속 강퇴는 그룹 유지·그룹 재가입으로 우회 불가", async () => {
  const a = await setup(),
    b = await account(),
    c = await account();
  const i = await join(a, b);
  await a.c.req(`/meetings/${a.m}/members/${b.id}`, "DELETE", {});
  await b.c.req(`/projects/${a.p}`);
  await b.c.req(`/projects/${a.p}/leave`, "POST", {});
  await b.c.req(
    "/invites/join",
    "POST",
    { token: i.token, confirm_group_join: true },
    403,
  );
  await b.c.req(`/projects/${a.p}`, "GET", undefined, 404);
  await a.c.req(`/meetings/${a.m}/confirm-time`, "POST", time);
  await a.c.req(`/meetings/${a.m}/confirm-place`, "POST", {
    time_revision: 1,
    name: "확정 장소",
  });
  await c.c.req(
    "/invites/join",
    "POST",
    { token: i.token, confirm_group_join: true },
    409,
  );
  await c.c.req(`/projects/${a.p}`, "GET", undefined, 404);
  // Confirmed meetings cannot reopen to bypass the participant freeze.
  await a.c.req(`/meetings/${a.m}/reopen`, "POST", { reset_decisions: true }, 409);
  // Check atomic acceptance on a new meeting instead.
  const fresh = await a.c.req(`/projects/${a.p}/meetings`, "POST", input, 201);
  const freshInvite = await a.c.req("/invites", "POST", {scope:"meeting",id:fresh.id},201);
  db.exec(
    `CREATE TRIGGER fail_join BEFORE INSERT ON meeting_members WHEN NEW.user_id=${c.id} BEGIN SELECT RAISE(ABORT,'test rollback'); END`,
  );
  try {
    await c.c.req(
      "/invites/join",
      "POST",
      { token: freshInvite.token, confirm_group_join: true },
      409,
    );
  } finally {
    db.exec("DROP TRIGGER fail_join");
  }
  await c.c.req(`/projects/${a.p}`, "GET", undefined, 404);
});

test("그룹 탈퇴·강퇴는 소속 약속 방장 양도 전 거절하고 상태 보존", async () => {
  const a = await setup(),
    b = await account();
  await join(a, b);
  const hosted = await b.c.req(`/projects/${a.p}/meetings`, "POST", input, 201);
  await b.c.req(`/projects/${a.p}/leave`, "POST", {}, 409);
  await a.c.req(`/projects/${a.p}/members/${b.id}`, "DELETE", {}, 409);
  await b.c.req(`/projects/${a.p}`);
  await b.c.req(`/meetings/${hosted.id}`);
  await a.c.req(`/meetings/${hosted.id}/join`, "POST", {});
  await b.c.req(`/meetings/${hosted.id}/transfer-host`, "POST", {
    user_id: a.id,
    confirm: true,
  });
  await b.c.req(`/projects/${a.p}/leave`, "POST", {});
  await b.c.req(`/meetings/${hosted.id}`, "GET", undefined, 404);
});

test("R11: 실제 쓰기 API는 서버 성공 메시지, 실패 메시지·상태 보존, 한/영 응답", async () => {
  const a = await setup();
  const created = await a.c.req(
    "/shortcuts",
    "POST",
    {
      scope: "project",
      scope_id: a.p,
      title: "메시지 검증",
      url: "https://example.com",
    },
    201,
  );
  assert.equal(created.message, "등록했습니다.");
  const edited = await a.c.req(
    `/shortcuts/${created.id}`,
    "PATCH",
    { title: "변경", url: "https://example.org" },
    200,
    { "Accept-Language": "en" },
  );
  assert.equal(edited.message, "Changes saved.");
  assert.equal((await a.c.req(`/projects/${a.p}`)).shortcuts[0].title, "변경");
  const failed = await a.c.req(
    `/shortcuts/${created.id}`,
    "PATCH",
    { title: "실패", url: "javascript:alert(1)" },
    400,
  );
  assert.equal(typeof failed.message, "string");
  assert.notEqual(failed.message, "변경 내용을 저장했습니다.");
  assert.equal((await a.c.req(`/projects/${a.p}`)).shortcuts[0].title, "변경");
  const deleted = await a.c.req(`/shortcuts/${created.id}`, "DELETE", {}, 200, {
    "Accept-Language": "en",
  });
  assert.equal(deleted.message, "Deleted.");
  assert.equal((await a.c.req(`/projects/${a.p}`)).shortcuts.length, 0);
  assert.equal("message" in (await a.c.req("/workspace")), false);
});

test("CSRF: 변경 요청은 전용 헤더가 필요하고 다른 출처를 거부한다", async () => {
  await ready;
  const url = `http://127.0.0.1:${server.address().port}/api/login`;
  const body = JSON.stringify({
    email: "csrf@example.test",
    password: "wrong-password",
  });
  const request = (headers) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    });
  assert.equal((await request({})).status, 403);
  assert.equal(
    (await request({ "X-Moa-Request": "1", Origin: "https://other.example" }))
      .status,
    403,
  );
  assert.equal(
    (await request({ "X-Moa-Request": "1", "Sec-Fetch-Site": "cross-site" }))
      .status,
    403,
  );
  assert.equal((await request({ "X-Moa-Request": "1" })).status, 401);
});

test("로그인: 같은 계정·IP의 연속 실패는 429와 재시도 시간을 반환한다", async () => {
  await ready;
  const url = `http://127.0.0.1:${server.address().port}/api/login`;
  const body = JSON.stringify({
    email: "rate-limit@example.test",
    password: "wrong-password",
  });
  const request = () =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Moa-Request": "1" },
      body,
    });
  for (let n = 0; n < 5; n++) assert.equal((await request()).status, 401);
  const blocked = await request();
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("Retry-After")) > 0);
});

test("발표 12: 불참은 가입·확정값 유지, 본인만 변경·복귀, 확정 후 새 인원은 새 약속", async () => {
  const a=await setup(), b=await account(), outsider=await account();
  const invite=await join(a,b);
  await a.c.req(`/meetings/${a.m}/confirm-time`,"POST",time);
  await a.c.req(`/meetings/${a.m}/confirm-place`,"POST",{time_revision:1,name:"도서관",region:"공유 장소"});
  const before=await a.c.req(`/meetings/${a.m}`);
  const preview=await outsider.c.req(`/invites/${invite.token}`);assert.equal(preview.closed,true);
  await outsider.c.req('/invites/join','POST',{token:invite.token,confirm_group_join:true},409);
  await outsider.c.req(`/projects/${a.p}`,'GET',undefined,404);
  await outsider.c.req(`/meetings/${a.m}/attendance`,'PUT',{attending:false,time_revision:1},404);
  await b.c.req(`/meetings/${a.m}/attendance`,'PUT',{attending:'false',time_revision:1},400);
  await b.c.req(`/meetings/${a.m}/attendance`,'PUT',{attending:false,time_revision:0},409);
  await b.c.req(`/meetings/${a.m}/attendance`,'PUT',{attending:false,time_revision:1,user_id:a.id});
  let after=await a.c.req(`/meetings/${a.m}`);
  assert.equal(after.members.find(u=>u.id===b.id).absent,1);
  assert.equal(after.members.find(u=>u.id===a.id).absent,0);
  for(const key of ['status','confirmed_date','confirmed_start','confirmed_end','place_name','place_region','time_revision','expires_at']) assert.equal(after[key],before[key],key);
  await b.c.req(`/projects/${a.p}`);
  await b.c.req(`/meetings/${a.m}/attendance`,'PUT',{attending:true,time_revision:1});
  assert.equal((await a.c.req(`/meetings/${a.m}`)).members.find(u=>u.id===b.id).absent,0);
  await a.c.req(`/meetings/${a.m}/reopen`,'POST',{reset_decisions:true},409);
  await b.c.req(`/projects/${a.p}/leave`,'POST',{});
  after=await a.c.req(`/meetings/${a.m}`);assert.equal(after.status,'confirmed');assert.equal(after.place_name,before.place_name);
  assert.equal(after.members.some(u=>u.id===b.id),false);
  await b.c.req(`/meetings/${a.m}`,'GET',undefined,404);
  // Editing a previously final meeting must not unlock membership.
  await a.c.req(`/meetings/${a.m}/confirm-time`,'POST',{...time,end_min:time.end_min+30,time_revision:1,reset_decisions:true});
  after=await a.c.req(`/meetings/${a.m}`);
  assert.equal(after.status,'origins');assert.equal(after.participants_locked,1);
  assert.equal((await outsider.c.req(`/invites/${invite.token}/summary`)).closed,true);
  await a.c.req(`/meetings/${a.m}/reopen`,'POST',{reset_decisions:true},409);
  await outsider.c.req('/invites/join','POST',{token:invite.token,confirm_group_join:true},409);
  const next=await a.c.req(`/projects/${a.p}/meetings`,'POST',{...input,name:'다음 약속'},201);
  const nextInvite=await a.c.req('/invites','POST',{scope:'meeting',id:next.id},201);
  await outsider.c.req('/invites/join','POST',{token:nextInvite.token,confirm_group_join:true});
  assert.deepEqual(db.pragma('foreign_key_check'),[]);
});
