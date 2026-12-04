const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-helper-test-"));
process.env.DB_PATH = path.join(temp, "test.db");
process.env.SESSION_SECRET =
  "helper-test-only-session-secret-at-least-32-characters";
process.env.GOOGLE_MAPS_API_KEY = "test-map-key";
process.env.GEMINI_API_KEY = "test-ai-key";
process.env.GOOGLE_MAPS_EMBED_API_KEY = "test-embed-key";
process.env.RENDER = "";
process.env.NODE_ENV = "test";
const provider = require("../lib/place-providers");
const seoulStations = require("../lib/seoul-station-lines");
assert.deepEqual(seoulStations.lines("서울역"), [1, 4]);
assert.deepEqual(seoulStations.lines("신길역"), [1, 5]);
const originals = { ...provider };
const calls = [];
const point = (id) => ({
  id,
  name: `공공 지점 ${id}`,
  address: "서울특별시 노원구",
  latitude: 37.65,
  longitude: 127.06,
  url: "https://maps.google.com/?q=" + id,
});
provider.searchPoints = async (query, center) => {
  calls.push({ type: "points", query });
  if (center && query.includes("성수"))
    return [{ ...point("seongsu"), name: "성수역" }];
  return center
    ? [point("hub")]
    : [point(query.includes("마포") ? "west" : "east")];
};
provider.searchVenues = async (query) => {
  calls.push({ type: "venues", query });
  return query.includes("노원") || query.includes("마포")
    ? [point(query.includes("마포") ? "west" : "east")]
    : [
        {
          id: "test-place",
          name: "검증 장소",
          address: "테스트 주소",
          latitude: 37.65,
          longitude: 127.06,
          url: "https://maps.google.com/?q=test-place",
        },
      ];
};
provider.transit = async (origin, destination, time) => {
  calls.push({ type: "transit", origin, destination, time });
  return {
    minutes: origin.id === destination.id ? 0 : origin.id === "east" ? 20 : 60,
    transfers: 1,
    lines: [{ name: "테스트 노선", mode: "SUBWAY" }],
  };
};
provider.searchSpaces = async (input) => {
  calls.push({ type: "spaces", input });
  return {
    venues: [
      {
        name: "<img src=x onerror=alert(1)>",
        address: "공개 장소",
        reason: "검색 근거",
        cautions: "좌석 확인 필요",
        sources: [{ title: "공식 사이트", url: "https://example.com/venue" }],
      },
    ],
    sources: [],
    search_suggestions:
      '<style>body{color:black}</style><a href="https://google.com/search?q=cafe">Search</a>',
    searched_at: Date.now(),
  };
};
const app = require("../server"),
  db = require("../database"),
  server = app.listen(0, "127.0.0.1");
const ready = once(server, "listening");
let serial = 0;
function client() {
  return {
    cookie: "",
    async req(url, method = "GET", body, status = 200) {
      await ready;
      const r = await fetch(
        `http://127.0.0.1:${server.address().port}/api${url}`,
        {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-Moa-Request": "1",
            cookie: this.cookie,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      );
      if (r.headers.get("set-cookie"))
        this.cookie = r.headers.get("set-cookie").split(";")[0];
      const d = await r.json();
      assert.equal(r.status, status, JSON.stringify(d));
      return d;
    },
  };
}
async function account() {
  const c = client(),
    email = `helper-${++serial}@example.test`;
  await c.req(
    "/register",
    "POST",
    { name: "테스트 사용자", email, password: "TestHelper123!" },
    201,
  );
  await c.req("/login", "POST", { email, password: "TestHelper123!" });
  return c;
}
async function setup() {
  const c = await account();
  const p = await c.req("/projects", "POST", { name: "도우미 검증" }, 201);
  const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const m = await c.req(
    `/projects/${p.id}/meetings`,
    "POST",
    {
      name: "약속",
      start_date: date,
      end_date: date,
      day_start: 540,
      day_end: 1020,
    },
    201,
  );
  const base = `/meetings/${m.id}`,
    helper = base + "/place-helper";
  return { c, p, base, helper, date, id: m.id };
}
async function enable(s) {
  await s.c.req(s.base + "/confirm-time", "POST", {
    date: s.date,
    start_min: 600,
    end_min: 660,
  });
  s.m = await s.c.req(s.base);
  await s.c.req(s.helper, "POST", { time_revision: s.m.time_revision });
}
async function version(s, c = s.c) {
  const h = await c.req(s.helper);
  return {
    generation: h.generation,
    revision: h.revision,
    time_revision: s.m.time_revision,
  };
}
async function origin(s, c = s.c, district = "노원구") {
  const v = await version(s, c);
  const found = await c.req(s.helper + "/points", "POST", {
    ...v,
    address: `서울특별시 ${district} 도로 123`,
  });
  await c.req(s.helper + "/origin", "PUT", {
    ...v,
    token: found.token,
    point_id: found.points[0].id,
  });
  return found;
}
async function join(s) {
  const c = await account();
  const i = await s.c.req(
    "/invites",
    "POST",
    { scope: "meeting", id: s.id },
    201,
  );
  await c.req("/invites/join", "POST", {
    token: i.token,
    confirm_group_join: true,
  });
  return c;
}
test.after(async () => {
  await new Promise((r) => server.close(r));
  app.locals.demoSessions.closeAll();
  db.close();
  Object.assign(provider, originals);
  fs.rmSync(temp, { recursive: true, force: true });
});

test("장소 검색은 시간 확정 뒤 참여자가 조회하며 결과 주소와 지도 링크를 반환한다", async () => {
  const s = await setup(),
    guest = await join(s);
  await s.c.req(s.base + "/places?q=카페", "GET", undefined, 409);
  await s.c.req(s.base + "/confirm-time", "POST", {
    date: s.date,
    start_min: 600,
    end_min: 660,
  });
  await guest.req(s.base + "/places?q=카페");
  await s.c.req(s.base + "/places?q=x", "GET", undefined, 400);
  const result = await s.c.req(s.base + "/places?q=카페");
  assert.equal(result.places[0].name, "검증 장소");
  assert.equal(result.places[0].address, "테스트 주소");
  assert.equal(result.places[0].latitude, 37.65);
  assert.ok(
    calls.some((call) => call.type === "venues" && call.query === "카페"),
  );
  await s.c.req(s.base + "/confirm-place", "POST", {
    name: "검증 장소",
    time_revision: (await s.c.req(s.base)).time_revision,
  });
  const afterConfirm = await s.c.req(s.base + "/places?q=카페");
  assert.equal(afterConfirm.places[0].name, "검증 장소");
});

test("추천 장소를 고르지 않고 지역만 확정한 뒤 직접 장소로 바꿀 수 있다", async () => {
  const s = await setup();
  await s.c.req(s.base + "/confirm-time", "POST", {
    date: s.date,
    start_min: 600,
    end_min: 660,
  });
  const revision = (await s.c.req(s.base)).time_revision;
  const confirmed = await s.c.req(s.base + "/confirm-place", "POST", {
    name: "성수역 일대",
    is_area: true,
    time_revision: revision,
  });
  assert.equal(confirmed.message, "만날 지역을 정하고 약속을 확정했습니다.");
  const area = await s.c.req(s.base);
  assert.equal(area.status, "confirmed");
  assert.equal(area.place_name, "성수역 일대");
  assert.equal(area.place_is_area, 1);
  await s.c.req(s.base + "/confirmation", "PATCH", {
    date: s.date,
    start_min: 600,
    end_min: 660,
    name: "직접 정한 도서관",
    is_area: false,
    time_revision: revision,
  });
  const venue = await s.c.req(s.base);
  assert.equal(venue.place_name, "직접 정한 도서관");
  assert.equal(venue.place_is_area, 0);
});

test("도우미는 선택 사항이며 시간 확정·방장 권한과 주소 선택을 검사한다", async () => {
  const s = await setup(),
    guest = await join(s);
  await s.c.req(s.helper, "POST", { time_revision: 0 }, 409);
  await enable(s);
  await guest.req(s.helper, "DELETE", await version(s, guest), 403);
  const v = await version(s);
  await s.c.req(s.helper + "/points", "POST", { ...v, address: "" }, 400);
  const found = await s.c.req(s.helper + "/points", "POST", {
    ...v,
    address: "서울특별시 노원구 도로 123",
  });
  await guest.req(
    s.helper + "/origin",
    "PUT",
    {
      ...(await version(s, guest)),
      token: found.token,
      point_id: found.points[0].id,
    },
    400,
  );
  await s.c.req(
    s.helper + "/origin",
    "PUT",
    { ...v, token: found.token, point_id: "made-up-point" },
    400,
  );
  await s.c.req(s.helper + "/origin", "PUT", {
    ...v,
    token: found.token,
    point_id: found.points[0].id,
  });
  const mine = await s.c.req(s.helper),
    other = await guest.req(s.helper);
  assert.equal(mine.my_origin.point.id, "east");
  assert.equal(other.my_origin, null);
  assert.equal(other.submitted, 1);
  const stored = db
    .prepare(
      "SELECT province,district,point_json FROM helper_origins WHERE meeting_id=?",
    )
    .get(s.id);
  assert.deepEqual(stored, { province: "", district: "", point_json: "{}" });
  assert.equal(db.prepare("SELECT count(*) n FROM helper_results").get().n, 0);
  assert.equal(JSON.stringify(other).includes("latitude"), false);
  await guest.req(s.helper + "/regions", "POST", await version(s, guest), 403);
  await s.c.req(s.base + "/confirm-place", "POST", {
    name: "직접 정한 도서관",
    time_revision: s.m.time_revision,
  });
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM place_helpers WHERE meeting_id=?")
      .get(s.id).n,
    0,
  );
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM helper_origins WHERE meeting_id=?")
      .get(s.id).n,
    0,
  );
});

test("분포·실제 교통 결과로 순위를 만들고 개인 출발지는 AI와 다른 참여자 응답에서 제외한다", async () => {
  const s = await setup();
  const guest = await join(s);
  await enable(s);
  await origin(s);
  await s.c.req(s.helper + "/regions", "POST", await version(s), 400);
  const group = await s.c.req(`/projects/${s.p.id}`);
  assert.equal(
    group.meetings.find((m) => m.id === s.id).helper_origin_count,
    1,
  );
  await origin(s, guest, "마포구");
  await s.c.req(s.helper + "/regions", "POST", await version(s));
  let state = await s.c.req(s.helper);
  assert.equal(state.result.submitted, 2);
  assert.equal(state.result.total, 2);
  assert.equal(state.result.routes_by_point, undefined);
  assert.ok(state.result.areas.every((a) => a.my_route));
  await s.c.req(s.helper + "/regions/custom", "POST", {
    ...(await version(s)),
    query: "성수역",
  });
  state = await s.c.req(s.helper);
  const custom = state.result.areas.find((a) => a.name === "성수역");
  assert.deepEqual(custom.lines, [2]);
  assert.equal(state.result.preferred_area_id, custom.id);
  assert.equal(state.result.routes_by_point, undefined);
  await s.c.req(s.helper + "/regions/custom", "POST", {
    ...(await version(s)),
    query: "인천역",
  }, 404);
  const transit = calls.filter((c) => c.type === "transit").at(-1);
  assert.match(transit.time, /T01:00:00.000Z$/);
  const area = state.result.areas[0];
  await s.c.req(s.helper + "/spaces", "POST", {
    ...(await version(s)),
    area_id: area.id,
    kind: "cafe",
    budget: 10000,
    needs: "조용한 곳",
  });
  const sent = calls.filter((c) => c.type === "spaces").at(-1).input;
  assert.equal(sent.count, 2);
  assert.equal(sent.origins, undefined);
  assert.equal(JSON.stringify(sent).includes("point_json"), false);
  await s.c.req(s.helper + "/spaces", "POST", {
    ...(await version(s)),
    area_id: area.id,
  });
  const defaultSearch = calls.filter((c) => c.type === "spaces").at(-1).input;
  assert.equal(defaultSearch.kind, "either");
  assert.equal(defaultSearch.budget, 0);
  assert.equal(defaultSearch.needs, "");
  state = await s.c.req(s.helper);
  assert.equal(state.result.spaces.search_suggestions, undefined);
  assert.equal(state.result.spaces.has_attribution, true);
  const frame = await fetch(
    `http://127.0.0.1:${server.address().port}/api${s.helper}/attribution`,
    { headers: { cookie: s.c.cookie } },
  );
  assert.match(frame.headers.get("content-security-policy"), /sandbox/);
  assert.match(
    frame.headers.get("content-security-policy"),
    /default-src 'none'/,
  );
  await guest.req(s.helper + "/origin", "DELETE", await version(s, guest));
  assert.equal((await s.c.req(s.helper)).result, null);
});

test("같은 서울역의 서로 다른 지도 ID는 지역 카드 하나로 표시한다", async () => {
  const s = await setup();
  await enable(s);
  await origin(s);
  const search = provider.searchPoints;
  provider.searchPoints = async (query, center) => {
    if (query === "환승역") return [
      { ...point("seoul-line-1"), name: "서울역", address: "서울특별시 용산구" },
      { ...point("seoul-line-4"), name: "서울역 (4호선)", address: "서울특별시 중구" },
      { ...point("seoul-english"), name: "Seoul Station", address: "서울특별시 중구" },
      { ...point("singil"), name: "신길역", address: "서울특별시 영등포구" },
    ];
    if (query.includes("서울역")) return [
      { ...point("seoul-manual"), name: "서울역", address: "서울특별시 용산구" },
    ];
    return search(query, center);
  };
  try {
    await s.c.req(s.helper + "/regions", "POST", await version(s));
    const first = await s.c.req(s.helper);
    assert.equal(first.result.areas.length, 2);
    assert.equal(first.result.areas.filter((area) => seoulStations.stationName(area.name) === "서울역").length, 1);
    const original = first.result.areas.find((area) => seoulStations.stationName(area.name) === "서울역");
    const added = await s.c.req(s.helper + "/regions/custom", "POST", {
      ...(await version(s)), query: "서울역",
    });
    assert.equal(added.area_id, original.id);
    assert.equal((await s.c.req(s.helper)).result.areas.length, 2);
  } finally {
    provider.searchPoints = search;
  }
});

test("추천 중 출발지·권한 변경, 시간 변경 및 도우미 재시작은 오래된 결과를 저장하지 않는다", async () => {
  const s = await setup();
  await enable(s);
  await origin(s);
  const old = await version(s);
  let release;
  const gate = new Promise((r) => (release = r)),
    original = provider.transit;
  provider.transit = async (...args) => {
    await gate;
    return original(...args);
  };
  const pending = s.c.req(s.helper + "/regions", "POST", old, 409);
  await new Promise((r) => setTimeout(r, 50));
  await s.c.req(s.helper + "/origin", "DELETE", await version(s));
  release();
  await pending;
  provider.transit = original;
  assert.equal((await s.c.req(s.helper)).result, null);
  await s.c.req(s.helper, "DELETE", await version(s));
  await s.c.req(s.helper, "POST", { time_revision: s.m.time_revision });
  await s.c.req(s.helper + "/regions", "POST", old, 409);
  await origin(s);
  await s.c.req(s.base + "/confirm-time", "POST", {
    date: s.date,
    start_min: 660,
    end_min: 720,
    reset_decisions: true,
    time_revision: s.m.time_revision,
  });
  assert.equal((await s.c.req(s.helper)).enabled, false);
});

test("탈퇴·강퇴는 출발지를 지우고 데모는 일반 DB와 분리되며 실제 조회도 지원한다", async () => {
  const s = await setup();
  const guest = await join(s);
  await enable(s);
  await origin(s, guest);
  await origin(s);
  await s.c.req(s.helper + "/regions", "POST", await version(s));
  await guest.req(s.base + "/leave", "POST", {});
  const h = await s.c.req(s.helper);
  assert.equal(h.submitted, 1); // The remaining host keeps their own departure.
  assert.equal(h.total, 1);
  assert.equal(h.result, null);
  const demo = client();
  await demo.req("/demo/start", "POST", {}, 201);
  const workspace = await demo.req("/workspace");
  const dm =
    workspace.meetings.find(
      (m) => m.status === "origins" && m.host_id === workspace.user?.id,
    ) || workspace.meetings.find((m) => m.status === "origins");
  const user = (await demo.req("/me")).user;
  const owned = workspace.meetings.find(
    (m) => m.status === "origins" && m.host_id === user.id,
  );
  assert.ok(owned);
  const ds = {
    c: demo,
    id: owned.id,
    base: `/meetings/${owned.id}`,
    helper: `/meetings/${owned.id}/place-helper`,
  };
  ds.m = await demo.req(ds.base);
  const before = calls.length;
  await demo.req(ds.helper, "POST", { time_revision: ds.m.time_revision });
  await origin(ds, demo);
  await demo.req(ds.helper + "/regions", "POST", await version(ds, demo));
  const result = await demo.req(ds.helper);
  assert.equal(result.demo, true);
  await demo.req(ds.helper + "/spaces", "POST", {
    ...(await version(ds, demo)),
    area_id: result.result.areas[0].id,
    kind: "cafe",
    budget: 0,
    needs: "",
  });
  assert.ok(calls.length > before);
  assert.match((await demo.req(ds.helper)).result.spaces.venues[0].name, /img/);
  await demo.req("/logout", "POST", {});
});

test("출발 주소·경로는 DB에 쓰지 않고 만료·재시작·확정 시 메모리에서 제거한다", async () => {
  const s = await setup();
  await enable(s);
  await origin(s);
  const mem = require("../lib/helper-memory");
  assert.ok(mem.get(db.current, s.id, (await s.c.req("/me")).user.id));
  for (const v of mem.space(db.current).origins.values())
    if (v.meeting === s.id) v.until = Date.now() - 1;
  assert.equal((await s.c.req(s.helper)).my_origin, null);
  assert.equal((await s.c.req(s.helper)).submitted, 0);
  await origin(s);
  mem.forget(db.current);
  // A new process cannot recover precise addresses from durable submitted flags.
  mem.space(db.current);
  mem.reconcile(db.current);
  assert.equal((await s.c.req(s.helper)).my_origin, null);
  await origin(s);
  await s.c.req(s.base + "/confirm-place", "POST", {
    name: "공개 도서관",
    time_revision: s.m.time_revision,
  });
  assert.equal(
    [...mem.space(db.current).origins.values()].some((v) => v.meeting === s.id),
    false,
  );
  assert.equal(mem.space(db.current).selections.size, 0);
});

test("불참은 도우미 대상·내 출발지만 제외하고 시간·다른 출발지 유지, 복귀 시 다시 입력", async()=>{
 const s=await setup(), guest=await join(s);
 await enable(s);await origin(s);await origin(s,guest);
 const before=await s.c.req(s.base);
 await s.c.req(s.helper+'/regions','POST',await version(s));
 const initial=await guest.req(s.helper);
 await guest.req(s.base+'/attendance','PUT',{attending:false,time_revision:before.time_revision});
 const after=await s.c.req(s.helper);
 assert.equal(after.total,1);assert.equal(after.submitted,1);assert.equal(after.result,null);
 assert.ok(after.revision>initial.revision);
 assert.equal((await s.c.req(s.base)).confirmed_date,before.confirmed_date);
 await guest.req(s.helper+'/points','POST',{...(await version(s,guest)),address:'서울특별시 노원구 공릉로 232'},409);
 await guest.req(s.base+'/attendance','PUT',{attending:true,time_revision:before.time_revision});
 const restored=await guest.req(s.helper);
 assert.equal(restored.total,2);assert.equal(restored.submitted,1);assert.equal(restored.my_origin,null);
});
