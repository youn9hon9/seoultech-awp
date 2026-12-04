const express = require("express");
const { randomUUID } = require("node:crypto");
const db = require("../database");
const providers = require("../lib/place-providers");
const { fail, text, choice, int } = require("../lib/validation");
const memory = require("../lib/helper-memory");
const examples = require("../data/demo/place-examples.json");
const seoulStations = require("../lib/seoul-station-lines");
const TTL = 15 * 60 * 1000;
const pending = new Set(),
  limits = new Map();
const sweep = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of limits) if (value.until <= now) limits.delete(key);
}, 60000);
sweep.unref();
const one = (sql, ...values) => db.prepare(sql).get(...values);
const rows = (sql, ...values) => db.prepare(sql).all(...values);
const run = (sql, ...values) => db.prepare(sql).run(...values);
const cached = (id, revision) => memory.cached(db.current, id, revision);
const save = (id, revision, payload) =>
  memory.save(db.current, id, revision, payload);
const offline = (req) => !!req.demo && !providers.configured().maps;
function areaKey(point) {
  const station = seoulStations.stationName(point.name);
  if (station) return `station:${station}`;
  const name = String(point.name || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  return name === "seoulstation" ? "station:서울역" : `name:${name}`;
}
function scope(req) {
  return req.demo?.namespace || "account";
}
function limiter(req) {
  const key = `${scope(req)}:${req.session.userId}`;
  const entry = limits.get(key);
  if (entry && entry.until > Date.now() && entry.count >= 12)
    fail(
      429,
      "요청이 많습니다. 잠시 후 다시 시도하세요.",
      "Too many requests. Try again in a minute.",
    );
  limits.set(
    key,
    entry && entry.until > Date.now()
      ? { ...entry, count: entry.count + 1 }
      : { count: 1, until: Date.now() + 60000 },
  );
}
async function mapLimit(values, fn, concurrency = 4) {
  const result = new Array(values.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (index < values.length) {
        const i = index++;
        result[i] = await fn(values[i], i);
      }
    }),
  );
  return result;
}
function arrival(m) {
  const hh = String(Math.floor(m.confirmed_start / 60)).padStart(2, "0"),
    mm = String(m.confirmed_start % 60).padStart(2, "0");
  const time = new Date(`${m.confirmed_date}T${hh}:${mm}:00+09:00`).getTime();
  if (time < Date.now() || time > Date.now() + 100 * 86400000)
    fail(
      409,
      "대중교통 추천은 현재부터 100일 이내 약속에 사용할 수 있습니다.",
      "Transit recommendations support future meetings within 100 days.",
    );
  return new Date(time).toISOString();
}
module.exports = ({ meeting }) => {
  const router = express.Router();
  const wrap = (fn) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error.status)
        return res.status(error.status).json({
          code: error.code,
          field: error.field,
          message: req.get("Accept-Language")?.startsWith("en")
            ? error.english || error.message
            : error.message,
        });
      next(error);
    }
  };
  router.get(
    "/meetings/:id/places",
    wrap(async (req, res) => {
      const m = meeting(req.params.id, req.session.userId);
      if (!["origins", "confirmed"].includes(m.status))
        fail(
          409,
          "시간 확정 후 장소를 검색할 수 있습니다.",
          "Search for places after setting the time.",
        );
      const query = text(req.query.q, "장소 검색어", 100);
      if (query.length < 2)
        fail(
          400,
          "장소 이름이나 지역을 두 글자 이상 입력하세요.",
          "Enter at least two characters.",
        );
      limiter(req);
      if (offline(req))
        return res.json({
          demo: true,
          offline: true,
          places: [examples.venue, ...examples.origins].filter((p) =>
            (p.name + p.address).includes(query),
          ),
        });
      const places = await providers.searchVenues(query);
      meeting(req.params.id, req.session.userId);
      res.json({ demo: !!req.demo, places });
    }),
  );
  router.post(
    "/meetings/:id/place-details",
    wrap(async (req, res) => {
      const m = meeting(req.params.id, req.session.userId);
      if (!["origins", "confirmed"].includes(m.status))
        fail(409, "시간을 먼저 확정하세요.", "Confirm the time first.");
      limiter(req);
      const id = text(req.body.id, "장소 ID", 300);
      if (!/^[A-Za-z0-9_-]+$/.test(id))
        fail(400, "장소를 다시 선택하세요.", "Select a place again.");
      const place = await providers.placeDetails(id);
      meeting(req.params.id, req.session.userId);
      res.json({ place });
    }),
  );
  function context(req, host = false, enabled = true) {
    if (req.demo?.ended)
      fail(401, "체험이 종료되었습니다.", "The demo has ended.", {
        code: "demo_expired",
      });
    const m = meeting(req.params.id, req.session.userId, host);
    if (m.status !== "origins")
      fail(
        409,
        "시간 확정 후 장소를 정하는 단계에서 사용할 수 있습니다.",
        "Use the helper after confirming the time and before confirming the place.",
      );
    const helper = one("SELECT * FROM place_helpers WHERE meeting_id=?", m.id);
    if (enabled && !helper)
      fail(
        409,
        "방장이 AI 장소 추천 도우미를 시작해야 합니다.",
        "The host needs to start the place helper.",
      );
    return { m, helper };
  }
  function requireAttending(id, uid) {
    if (one("SELECT 1 FROM meeting_absences WHERE meeting_id=? AND user_id=?", id, uid))
      fail(409, "불참 상태에서는 출발지를 입력할 수 없습니다. 참여 상태를 먼저 변경하세요.", "Restore attendance before entering a departure address.");
  }
  function valid(req, initial, host = false) {
    const latest = context(req, host);
    if (
      latest.helper.generation !== initial.helper.generation ||
      latest.helper.revision !== initial.helper.revision ||
      latest.m.time_revision !== initial.m.time_revision
    )
      fail(
        409,
        "출발지 또는 약속 정보가 변경되었습니다. 새로고침한 뒤 다시 시도하세요.",
        "Departure points or meeting details changed. Refresh and retry.",
        { code: "stale_helper" },
      );
    return latest;
  }
  function checkVersion(req, { m, helper }) {
    if (
      req.body.time_revision !== m.time_revision ||
      req.body.generation !== helper.generation ||
      req.body.revision !== helper.revision
    )
      fail(
        409,
        "출발지 또는 약속 정보가 변경되었습니다. 새로고침한 뒤 다시 시도하세요.",
        "Departure points or meeting details changed. Refresh and retry.",
        { code: "stale_helper" },
      );
  }
  router.get(
    "/meetings/:id/place-helper",
    wrap((req, res) => {
      const m = meeting(req.params.id, req.session.userId);
      const helper = one(
        "SELECT * FROM place_helpers WHERE meeting_id=?",
        m.id,
      );
      const my = helper && memory.get(db.current, m.id, req.session.userId);
      const result = helper && cached(m.id, helper.revision);
      const publicResult = result ? { ...result } : null;
      if (publicResult) {
        delete publicResult.routes_by_point;
        const myPoint = my?.id;
        const selectedId = result.spaces?.area_id || result.preferred_area_id;
        const distinct = new Map();
        for (const area of result.areas) {
          const key = areaKey(area);
          if (!distinct.has(key) || area.id === selectedId) distinct.set(key, area);
        }
        publicResult.areas = [...distinct.values()].map((area) => ({
          ...area,
          my_route: myPoint
            ? result.routes_by_point?.[myPoint]?.[area.id] || null
            : null,
        }));
      }
      // Never expose another person's points, coordinates or per-person durations.
      res.json({
        enabled: !!helper,
        absent: !!one("SELECT 1 FROM meeting_absences WHERE meeting_id=? AND user_id=?", m.id, req.session.userId),
        generation: helper?.generation,
        revision: helper?.revision,
        demo: !!req.demo,
        offline: offline(req),
        configured: req.demo
          ? { maps: true, search: true }
          : providers.configured(),
        submitted: one(
          "SELECT count(*) n FROM helper_origins WHERE meeting_id=?",
          m.id,
        ).n,
        total: one(
          "SELECT count(*) n FROM meeting_members mm WHERE meeting_id=? AND NOT EXISTS(SELECT 1 FROM meeting_absences a WHERE a.meeting_id=mm.meeting_id AND a.user_id=mm.user_id)",
          m.id,
        ).n,
        my_origin: my
          ? {
              point: my,
            }
          : null,
        result: publicResult
          ? {
              ...publicResult,
              search_suggestions: undefined,
              spaces: result.spaces
                ? {
                    ...result.spaces,
                    search_suggestions: undefined,
                    has_attribution: !!result.spaces.search_suggestions,
                  }
                : null,
            }
          : null,
      });
    }),
  );
  router.post(
    "/meetings/:id/place-helper",
    wrap((req, res) => {
      const { m, helper } = context(req, true, false);
      if (req.body.time_revision !== m.time_revision)
        fail(409, "약속 시간이 변경되었습니다.", "The meeting time changed.");
      if (!helper)
        run(
          "INSERT INTO place_helpers(meeting_id,generation,started_at) VALUES (?,?,?)",
          m.id,
          randomUUID(),
          Date.now(),
        );
      if (req.demo && !helper) {
        const h = one("SELECT * FROM place_helpers WHERE meeting_id=?", m.id);
        rows(
          "SELECT user_id FROM meeting_members mm WHERE meeting_id=? AND user_id<>? AND NOT EXISTS(SELECT 1 FROM meeting_absences a WHERE a.meeting_id=mm.meeting_id AND a.user_id=mm.user_id)",
          m.id,
          req.session.userId,
        ).forEach((r, i) =>
          memory.set(
            db.current,
            m.id,
            r.user_id,
            h.generation,
            examples.origins[i % examples.origins.length],
          ),
        );
      }
      res.json({ ok: true });
    }),
  );
  router.delete(
    "/meetings/:id/place-helper",
    wrap((req, res) => {
      const c = context(req, true);
      checkVersion(req, c);
      run("DELETE FROM place_helpers WHERE meeting_id=?", c.m.id);
      memory.reconcile(db.current);
      res.json({ ok: true });
    }),
  );
  router.post(
    "/meetings/:id/place-helper/points",
    wrap(async (req, res) => {
      const c = context(req);
      requireAttending(c.m.id, req.session.userId);
      checkVersion(req, c);
      limiter(req);
      const query = text(req.body.address, "출발 주소", 200);
      if (query.length < 4)
        fail(
          400,
          "도로명 주소를 네 글자 이상 입력하세요.",
          "Enter at least four address characters.",
        );
      const points = offline(req)
        ? examples.origins.filter((p) => (p.name + p.address).includes(query))
        : await providers.searchVenues(query);
      valid(req, c);
      if (!points.length)
        fail(
          404,
          "주소를 찾지 못했습니다. 도로명과 건물 번호를 확인하세요.",
          "No address found. Check the street and building number.",
        );
      const token = randomUUID();
      memory.space(db.current).selections.set(token, {
        until: Date.now() + TTL,
        scope: scope(req),
        uid: req.session.userId,
        meeting: c.m.id,
        generation: c.helper.generation,
        points,
      });
      res.json({ token, points, demo: !!req.demo });
    }),
  );
  router.put(
    "/meetings/:id/place-helper/origin",
    wrap((req, res) => {
      const c = context(req);
      requireAttending(c.m.id, req.session.userId);
      if (
        req.body.time_revision !== c.m.time_revision ||
        req.body.generation !== c.helper.generation
      )
        fail(
          409,
          "약속 정보가 변경되었습니다. 다시 선택하세요.",
          "Meeting details changed. Select a point again.",
          { code: "stale_helper" },
        );
      const selection = memory.space(db.current).selections.get(req.body.token);
      const point = selection?.points.find((p) => p.id === req.body.point_id);
      if (
        !point ||
        selection.until <= Date.now() ||
        selection.scope !== scope(req) ||
        selection.uid !== req.session.userId ||
        selection.meeting !== c.m.id ||
        selection.generation !== c.helper.generation
      )
        fail(
          400,
          "주소를 다시 검색하고 지도에서 확인하세요.",
          "Search for the address again and check its location.",
        );
      memory.set(
        db.current,
        c.m.id,
        req.session.userId,
        c.helper.generation,
        point,
      );
      memory.space(db.current).selections.delete(req.body.token);
      res.json({ ok: true });
    }),
  );
  router.delete(
    "/meetings/:id/place-helper/origin",
    wrap((req, res) => {
      const c = context(req);
      checkVersion(req, c);
      run(
        "DELETE FROM helper_origins WHERE meeting_id=? AND user_id=?",
        c.m.id,
        req.session.userId,
      );
      res.json({ ok: true });
    }),
  );
  router.post(
    "/meetings/:id/place-helper/regions",
    wrap(async (req, res) => {
      const c = context(req, true);
      checkVersion(req, c);
      limiter(req);
      const key = `${scope(req)}:${c.m.id}`;
      if (pending.has(key))
        fail(
          409,
          "추천을 계산 중입니다. 잠시 기다리세요.",
          "A recommendation is already running.",
        );
      if (cached(c.m.id, c.helper.revision)?.areas?.length)
        return res.json({ ok: true });
      const origins = memory.all(db.current, c.m.id);
      const total = one(
        "SELECT count(*) n FROM meeting_members mm WHERE meeting_id=? AND NOT EXISTS(SELECT 1 FROM meeting_absences a WHERE a.meeting_id=mm.meeting_id AND a.user_id=mm.user_id)",
        c.m.id,
      ).n;
      if (!total || origins.length !== total)
        fail(
          400,
          "모든 참여자가 출발지를 입력한 뒤 추천할 수 있습니다.",
          "All participants must enter a departure point before recommendations.",
        );
      const groups = [...new Set(origins.map((p) => p.id))].map((id) => ({
        point: origins.find((p) => p.id === id),
        count: origins.filter((p) => p.id === id).length,
      }));
      if (groups.length > 20)
        fail(
          400,
          "한 번에 최대 20개의 서로 다른 출발지을 비교할 수 있습니다.",
          "Up to 20 distinct departure addresses can be compared at once.",
        );
      const arrivalTime = offline(req)
        ? new Date(Date.now() + 86400000).toISOString()
        : arrival(c.m);
      pending.add(key);
      try {
        const center = {
          latitude:
            origins.reduce((a, p) => a + p.latitude, 0) / origins.length,
          longitude:
            origins.reduce((a, p) => a + p.longitude, 0) / origins.length,
        };
        const hubs = offline(req)
          ? [examples.hub]
          : await providers.searchPoints("환승역", center, 9);
        // Meeting areas must be public hubs, never a participant's private address.
        const seen = new Set();
        const candidates = hubs.filter((point) => {
          const key = areaKey(point);
          if (!/서울/.test(point.address) || seen.has(key)) return false;
          seen.add(key);
          return true;
        }).slice(0, 3);
        const matrix = await mapLimit(
          candidates.flatMap((point) =>
            groups.map((origin) => ({ point, origin })),
          ),
          async ({ point, origin }, i) => ({
            point,
            origin,
            route: offline(req)
              ? {
                  minutes: 15 + i * 4,
                  transfers: i % 2,
                  lines: [{ name: "예시 지하철·버스", mode: "SUBWAY" }],
                }
              : await providers.transit(origin.point, point, arrivalTime),
          }),
        );
        const areas = candidates
          .map((point) => {
            const paths = matrix.filter((v) => v.point.id === point.id);
            if (paths.some((v) => !v.route)) return null;
            const average =
              paths.reduce(
                (sum, v) => sum + v.route.minutes * v.origin.count,
                0,
              ) / origins.length;
            const max = Math.max(...paths.map((v) => v.route.minutes));
            const transfers =
              paths.reduce(
                (sum, v) => sum + v.route.transfers * v.origin.count,
                0,
              ) / origins.length;
            const modes = [
              ...new Set(
                paths.flatMap((v) => v.route.lines.map((l) => l.mode)),
              ),
            ];
            return {
              ...point,
              lines: seoulStations.lines(point.name),
              average_minutes: Math.round(average),
              max_minutes: max,
              average_transfers: Math.round(transfers * 10) / 10,
              modes,
              score: average + 0.2 * max + 5 * transfers,
            };
          })
          .filter(Boolean)
          .sort((a, b) => a.score - b.score)
          .slice(0, 3);
        if (!areas.length)
          fail(
            404,
            "입력된 모든 출발지에서 비교 가능한 대중교통 경로를 찾지 못했습니다. 장소를 직접 입력할 수 있습니다.",
            "No candidate had transit routes for all submitted origins. You can enter a place directly.",
          );
        valid(req, c, true);
        const routes_by_point = Object.fromEntries(
          groups.map((g) => [
            g.point.id,
            Object.fromEntries(
              matrix
                .filter((v) => v.origin.point.id === g.point.id)
                .map((v) => [v.point.id, v.route]),
            ),
          ]),
        );
        save(c.m.id, c.helper.revision, {
          areas,
          routes_by_point,
          submitted: origins.length,
          total: one(
            "SELECT count(*) n FROM meeting_members mm WHERE meeting_id=? AND NOT EXISTS(SELECT 1 FROM meeting_absences a WHERE a.meeting_id=mm.meeting_id AND a.user_id=mm.user_id)",
            c.m.id,
          ).n,
          arrival_time: arrivalTime,
          generated_at: Date.now(),
          demo: !!req.demo,
        });
        res.json({ ok: true });
      } finally {
        pending.delete(key);
      }
    }),
  );
  router.post(
    "/meetings/:id/place-helper/regions/custom",
    wrap(async (req, res) => {
      const c = context(req, true);
      checkVersion(req, c);
      limiter(req);
      const query = text(req.body.query, "만날 지역", 60).trim();
      if (query.length < 2)
        fail(400, "서울의 역이나 지역명을 두 글자 이상 입력하세요.", "Enter at least two characters for a Seoul station or area.");
      const result = cached(c.m.id, c.helper.revision);
      if (!result?.areas?.length)
        fail(409, "지역 후보를 먼저 확인하세요.", "Review meeting areas first.");
      const origins = memory.all(db.current, c.m.id);
      if (origins.length !== result.total)
        fail(409, "모든 참여자의 출발지를 다시 확인하세요.", "Check that all participants have submitted a departure point.");
      const key = `${scope(req)}:${c.m.id}`;
      if (pending.has(key))
        fail(409, "추천을 계산 중입니다. 잠시 기다리세요.", "A recommendation is already running.");
      pending.add(key);
      try {
        const center = {
          latitude: origins.reduce((sum, p) => sum + p.latitude, 0) / origins.length,
          longitude: origins.reduce((sum, p) => sum + p.longitude, 0) / origins.length,
        };
        const known = seoulStations.stationName(query);
        const points = offline(req)
          ? known ? [{ id: `demo-seoul-${known}`, name: known.endsWith("역") ? known : `${known}역`, address: `서울특별시 ${known}역 주변`, latitude: center.latitude, longitude: center.longitude, url: "" }] : []
          : await providers.searchPoints(`서울 ${query} 지하철역`, center, 5);
        const point = points.find((p) => /서울/.test(p.address) && seoulStations.lines(p.name).length && (!known || seoulStations.stationName(p.name) === known));
        if (!point)
          fail(404, "서울의 지하철역을 찾지 못했습니다. 역명을 확인하세요.", "No Seoul station was found. Check the station name.");
        const existing = result.areas.find((a) => areaKey(a) === areaKey(point));
        if (existing)
          return res.json({ ok: true, area_id: existing.id });
        const groups = [...new Set(origins.map((p) => p.id))].map((id) => ({
          point: origins.find((p) => p.id === id),
          count: origins.filter((p) => p.id === id).length,
        }));
        const paths = await mapLimit(groups, async (origin, i) => ({
          origin,
          route: offline(req)
            ? { minutes: 18 + i * 4, transfers: i % 2, lines: [] }
            : await providers.transit(origin.point, point, result.arrival_time),
        }));
        if (paths.some((path) => !path.route))
          fail(404, "이 지역으로 이동할 수 있는 경로를 모두 확인하지 못했습니다.", "Transit routes to this area were unavailable for some participants.");
        const average = paths.reduce((sum, path) => sum + path.route.minutes * path.origin.count, 0) / origins.length;
        const max = Math.max(...paths.map((path) => path.route.minutes));
        const transfers = paths.reduce((sum, path) => sum + path.route.transfers * path.origin.count, 0) / origins.length;
        const area = {
          ...point,
          lines: seoulStations.lines(point.name),
          average_minutes: Math.round(average),
          max_minutes: max,
          average_transfers: Math.round(transfers * 10) / 10,
          score: average + 0.2 * max + 5 * transfers,
          manual: true,
        };
        valid(req, c, true);
        save(c.m.id, c.helper.revision, {
          ...result,
          areas: [...result.areas.filter((a) => !a.manual).slice(0, 3), area],
          routes_by_point: Object.fromEntries(groups.map((g) => [
            g.point.id,
            { ...result.routes_by_point?.[g.point.id], [point.id]: paths.find((path) => path.origin.point.id === g.point.id).route },
          ])),
          spaces: undefined,
          preferred_area_id: point.id,
        });
        res.json({ ok: true, area_id: point.id });
      } finally {
        pending.delete(key);
      }
    }),
  );
  router.post(
    "/meetings/:id/place-helper/spaces",
    wrap(async (req, res) => {
      const c = context(req, true);
      checkVersion(req, c);
      limiter(req);
      const result = cached(c.m.id, c.helper.revision);
      const area = result?.areas.find((a) => a.id === req.body.area_id);
      if (!area)
        fail(
          409,
          "지역 추천이 만료되었거나 변경되었습니다. 지역을 다시 추천받으세요.",
          "Area recommendations expired or changed. Generate them again.",
          { code: "stale_helper" },
        );
      // The compact helper sends only the selected area. Keep older clients valid.
      const kind = choice(req.body.kind ?? "either", ["cafe", "meeting_room", "either"]);
      const budget = int(Number(req.body.budget ?? 0), 0, 1000000);
      const needs = text(req.body.needs ?? "", "조건", 300, true);
      if (
        result.spaces?.area_id === area.id &&
        result.spaces.kind === kind &&
        result.spaces.budget === budget &&
        result.spaces.needs === needs
      )
        return res.json({ ok: true });
      const key = `${scope(req)}:${c.m.id}`;
      if (pending.has(key))
        fail(
          409,
          "추천을 검색 중입니다. 잠시 기다리세요.",
          "A search is already running.",
        );
      pending.add(key);
      try {
        const spaces =
          req.demo && !providers.configured().search
            ? {
                venues: [
                  {
                    ...examples.venue,
                    reason:
                      "신촌에서 장소 선택과 지도 핀을 확인하기 위한 예시입니다.",
                    cautions:
                      "실제 장소이며 추천·이동 시간은 시연 예시입니다. 영업·좌석은 확인하세요.",
                    sources: [
                      { title: "Google Maps", url: examples.venue.url },
                    ],
                  },
                ],
                sources: [],
                search_suggestions: "",
                searched_at: Date.now(),
              }
            : await providers.searchSpaces({
                area,
                date: c.m.confirmed_date,
                start: c.m.confirmed_start,
                end: c.m.confirmed_end,
                count: result.total,
                kind,
                budget,
                needs,
                language: req.get("Accept-Language")?.startsWith("en")
                  ? "en"
                  : "ko",
              });
        valid(req, c, true);
        save(c.m.id, c.helper.revision, {
          ...result,
          spaces: { ...spaces, area_id: area.id, kind, budget, needs },
        });
        res.json({ ok: true });
      } finally {
        pending.delete(key);
      }
    }),
  );
  // Isolate Google's required search suggestion HTML from application DOM and cookies.
  router.get(
    "/meetings/:id/place-helper/attribution",
    wrap((req, res) => {
      const c = context(req);
      const html =
        cached(c.m.id, c.helper.revision)?.spaces?.search_suggestions || "";
      res.set(
        "Content-Security-Policy",
        "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'",
      );
      res.set("Referrer-Policy", "no-referrer");
      res.type("html").send(html);
    }),
  );
  return router;
};
