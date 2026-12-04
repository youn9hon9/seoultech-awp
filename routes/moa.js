const express = require("express");
const crypto = require("node:crypto");
const db = require("../database");
const {
  fail,
  text,
  int,
  date,
  url,
  choice,
  hours,
} = require("../lib/validation");
const { purge } = require("../lib/lifecycle")(db);
const router = express.Router();
router.use((req,res,next)=>{
  const connection=db.current;
  require("../lib/helper-memory").reconcile(connection);
  res.on("finish",()=>require("../lib/helper-memory").reconcile(connection));
  next();
});
router.get("/invites/:token/summary", (req, res) => {
  res.set("Cache-Control", "no-store");
  purge();
  const token = req.params.token;
  const invite =
    /^[A-Za-z0-9_-]{32}$/.test(token) &&
    get(
      "SELECT * FROM invites WHERE token_hash=? AND expires_at>?",
      crypto.createHash("sha256").update(token).digest("hex"),
      Date.now(),
    );
  const resource =
    invite &&
    (invite.project_id
      ? get(
          "SELECT name,name group_name FROM projects WHERE id=?",
          invite.project_id,
        )
      : get(
          "SELECT m.name,p.name group_name,m.status,m.participants_locked FROM meetings m JOIN projects p ON p.id=m.project_id WHERE m.id=?",
          invite.meeting_id,
        ));
  if (!resource)
    fail(
      410,
      "초대 링크가 만료되었거나 유효하지 않습니다. 방장에게 새 링크를 요청하세요.",
      "This invitation has expired or is invalid. Ask the host for a new link.",
    );
  res.json({
    scope: invite.project_id ? "project" : "meeting",
    name: resource.name,
    group_name: resource.group_name,
    closed: !invite.project_id && (resource.status !== "collecting" || !!resource.participants_locked),
  });
});
router.use(require("../middleware/requireAuth"));
router.use((req, res, next) => {
  purge();
  next();
});
const get = (sql, ...v) => db.prepare(sql).get(...v),
  all = (sql, ...v) => db.prepare(sql).all(...v),
  run = (sql, ...v) => db.prepare(sql).run(...v);
const event = (id, code) =>
  run("INSERT INTO meeting_events(meeting_id,code) VALUES (?,?)", id, code);
const DAYS = 604800000;
function project(id, uid, owner = false) {
  const p = get(
    "SELECT p.* FROM projects p JOIN project_members pm ON pm.project_id=p.id WHERE p.id=? AND pm.user_id=?",
    id,
    uid,
  );
  if (!p) fail(404, "그룹을 찾을 수 없습니다.", "Group not found.");
  if (owner && p.owner_id !== uid)
    fail(
      403,
      "방장만 변경할 수 있습니다.",
      "Only the host can make this change.",
    );
  return p;
}
function meeting(id, uid, owner = false) {
  const m = get(
    "SELECT m.*,p.name project_name FROM meetings m JOIN projects p ON p.id=m.project_id JOIN meeting_members mm ON mm.meeting_id=m.id JOIN project_members pm ON pm.project_id=m.project_id AND pm.user_id=mm.user_id WHERE m.id=? AND mm.user_id=?",
    id,
    uid,
  );
  if (!m) fail(404, "약속을 찾을 수 없습니다.", "Meeting not found.");
  if (owner && m.host_id !== uid)
    fail(
      403,
      "방장만 변경할 수 있습니다.",
      "Only the host can make this change.",
    );
  return m;
}
function preset(id, uid) {
  const p = get("SELECT * FROM presets WHERE id=? AND user_id=?", id, uid);
  if (!p) fail(404, "시간표를 찾을 수 없습니다.", "Timetable not found.");
  return p;
}
function requireStatus(m, status) {
  if (m.status !== status)
    fail(
      409,
      "현재 약속 단계에서 할 수 없는 작업입니다. 새로고침해 주세요.",
      "This action is unavailable at the current stage. Refresh the meeting.",
    );
}
function dates(m) {
  const result = [];
  for (
    let t = Date.parse(m.start_date);
    t <= Date.parse(m.end_date);
    t += 86400000
  )
    result.push(new Date(t).toISOString().slice(0, 10));
  return result;
}
function meetingInput(b) {
  const start = date(b.start_date),
    end = date(b.end_date);
  if (end < start || Date.parse(end) - Date.parse(start) > 30 * 86400000)
    fail(
      400,
      "후보 날짜는 순서대로 최대 31일까지 입력해 주세요.",
      "Choose a candidate period of up to 31 days.",
    );
  return [
    text(b.name, "약속 이름"),
    start,
    end,
    ...hours(b.day_start, b.day_end),
  ];
}
function confirmName(req, name) {
  if (req.body?.confirm_name !== name)
    fail(
      400,
      "삭제하려는 이름을 정확히 입력해 주세요.",
      "Type the exact name to confirm deletion.",
    );
}
function confirmWithinRange(m, d, start, end) {
  if (d < m.start_date || d > m.end_date)
    fail(
      400,
      "후보 기간 안의 날짜를 선택하세요.",
      "Choose a date within the candidate period.",
      { field: "date" },
    );
  if (start < m.day_start || end > m.day_end)
    fail(
      400,
      "후보 시간 범위 안의 시간을 선택하세요.",
      "Choose a time within the candidate hours.",
      { field: start < m.day_start ? "start" : "end" },
    );
}
function scopeAccess(scope, id, uid, owner = false) {
  return scope === "project"
    ? project(id, uid, owner)
    : meeting(id, uid, owner);
}
function excluded(scope, id, uid) {
  return get(
    `SELECT 1 FROM ${scope}_exclusions WHERE ${scope}_id=? AND user_id=?`,
    id,
    uid,
  );
}
function joinMeeting(id, uid, confirmGroupJoin = false) {
  const m = get("SELECT * FROM meetings WHERE id=?", id);
  if (!m) fail(404, "약속을 찾을 수 없습니다.", "Meeting not found.");
  if (
    get(
      "SELECT 1 FROM meeting_members WHERE meeting_id=? AND user_id=?",
      id,
      uid,
    )
  )
    return;
  if (m.status !== "collecting" || m.participants_locked)
    fail(409, "확정 이후 새 인원과 조율하려면 새 약속을 만드세요.", "Create a new meeting to coordinate with new participants after confirmation.");
  if (excluded("meeting", id, uid) || excluded("project", m.project_id, uid))
    fail(
      403,
      "방장이 재참여를 허용해야 합니다.",
      "The host must allow you to rejoin.",
    );
  if (
    !get(
      "SELECT 1 FROM project_members WHERE project_id=? AND user_id=?",
      m.project_id,
      uid,
    )
  ) {
    if (confirmGroupJoin !== true)
      fail(
        409,
        "그룹 가입과 약속 참여를 함께 확인하세요.",
        "Confirm joining the group and this meeting together.",
        { code: "group_join_required" },
      );
    run("INSERT INTO project_members VALUES (?,?)", m.project_id, uid);
  }
  run("INSERT INTO meeting_members VALUES (?,?)", id, uid);
  event(id, "member_joined");
}
router.get("/workspace", (req, res) => {
  const uid = req.session.userId;
  res.json({
    demo: req.demo ? req.app.locals.demoSessions.info(req.demo) : null,
    projects: all(
      "SELECT p.* FROM projects p JOIN project_members pm ON pm.project_id=p.id WHERE pm.user_id=? ORDER BY p.id DESC",
      uid,
    ),
    meetings: all(
      "SELECT m.*,p.name project_name,(SELECT count(*) FROM meeting_members WHERE meeting_id=m.id) member_count,(SELECT count(*) FROM responses WHERE meeting_id=m.id) response_count FROM meetings m JOIN projects p ON p.id=m.project_id JOIN meeting_members mm ON mm.meeting_id=m.id JOIN project_members pm ON pm.project_id=m.project_id AND pm.user_id=mm.user_id WHERE mm.user_id=? ORDER BY m.id DESC",
      uid,
    ),
  });
});
router.post("/projects", (req, res) => {
  const name = text(req.body.name, "그룹 이름"),
    description = text(req.body.description, "설명", 500, true);
  const id = db.transaction(() => {
    const id = Number(
      run(
        "INSERT INTO projects(owner_id,name,description) VALUES (?,?,?)",
        req.session.userId,
        name,
        description,
      ).lastInsertRowid,
    );
    run("INSERT INTO project_members VALUES (?,?)", id, req.session.userId);
    return id;
  })();
  res.status(201).json({ id });
});
router.get("/projects/:id", (req, res) => {
  const p = project(req.params.id, req.session.userId);
  res.json({
    ...p,
    members: all(
      "SELECT u.id,u.name FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=?",
      p.id,
    ),
    excluded:
      p.owner_id === req.session.userId
        ? all(
            "SELECT u.id,u.name FROM project_exclusions x JOIN users u ON u.id=x.user_id WHERE project_id=?",
            p.id,
          )
        : [],
    meetings: all(
      "SELECT m.id,m.name,m.status,m.host_id,m.confirmed_date,m.confirmed_start,m.confirmed_end,m.place_name,m.expires_at,(SELECT count(*) FROM meeting_members mm WHERE mm.meeting_id=m.id) member_count,(SELECT count(*) FROM responses r WHERE r.meeting_id=m.id) response_count,(SELECT count(*) FROM helper_origins ho WHERE ho.meeting_id=m.id) helper_origin_count,EXISTS(SELECT 1 FROM meeting_members mm WHERE mm.meeting_id=m.id AND mm.user_id=?) joined,EXISTS(SELECT 1 FROM responses r WHERE r.meeting_id=m.id AND r.user_id=?) my_response_submitted,(EXISTS(SELECT 1 FROM departure_regions d WHERE d.meeting_id=m.id AND d.user_id=?) OR EXISTS(SELECT 1 FROM helper_origins ho WHERE ho.meeting_id=m.id AND ho.user_id=?)) my_origin_submitted,EXISTS(SELECT 1 FROM place_helpers ph WHERE ph.meeting_id=m.id) place_helper_active FROM meetings m WHERE m.project_id=? ORDER BY m.id DESC",
      req.session.userId,
      req.session.userId,
      req.session.userId,
      req.session.userId,
      p.id,
    ),
    shortcuts: all("SELECT * FROM shortcuts WHERE project_id=?", p.id),
  });
});
router.patch("/projects/:id", (req, res) => {
  const p = project(req.params.id, req.session.userId, true);
  run(
    "UPDATE projects SET name=?,description=? WHERE id=?",
    text(req.body.name, "그룹 이름"),
    text(req.body.description, "설명", 500, true),
    p.id,
  );
  res.json({ ok: true });
});
router.delete("/projects/:id", (req, res) => {
  const p = project(req.params.id, req.session.userId, true);
  confirmName(req, p.name);
  run("DELETE FROM projects WHERE id=?", p.id);
  res.json({ ok: true });
});
router.post("/projects/:id/meetings", (req, res) => {
  const p = project(req.params.id, req.session.userId);
  const input = meetingInput(req.body);
  const requested = req.body.member_ids;
  if (requested !== undefined && (!Array.isArray(requested) || requested.length > 100))
    fail(400, "참여자를 다시 선택하세요.", "Select participants again.");
  const memberIds = new Set([req.session.userId]);
  for (const value of requested || []) {
    const memberId = int(value, 1, Number.MAX_SAFE_INTEGER);
    if (!get("SELECT 1 FROM project_members WHERE project_id=? AND user_id=?", p.id, memberId))
      fail(400, "그룹에 속한 참여자만 선택할 수 있습니다.", "Choose members of this group only.");
    memberIds.add(memberId);
  }
  const id = db.transaction(() => {
    const id = Number(
      run(
        "INSERT INTO meetings(project_id,host_id,name,start_date,end_date,day_start,day_end) VALUES (?,?,?,?,?,?,?)",
        p.id,
        req.session.userId,
        ...input,
      ).lastInsertRowid,
    );
    for (const memberId of memberIds) run("INSERT INTO meeting_members VALUES (?,?)", id, memberId);
    event(id, "created");
    return id;
  })();
  res.status(201).json({ id });
});
router.post("/meetings/:id/join", (req, res) => {
  const m = get("SELECT * FROM meetings WHERE id=?", req.params.id);
  if (!m) fail(404, "약속을 찾을 수 없습니다.", "Meeting not found.");
  project(m.project_id, req.session.userId);
  db.transaction(() => joinMeeting(m.id, req.session.userId))();
  res.json({ id: m.id });
});
router.get("/meetings/:id", (req, res) => {
  const uid = req.session.userId,
    m = meeting(req.params.id, uid),
    pm = get(
      "SELECT owner_id FROM projects p JOIN project_members pm ON pm.project_id=p.id WHERE p.id=? AND pm.user_id=?",
      m.project_id,
      uid,
    );
  res.json({
    ...m,
    place_helper_active: !!get("SELECT 1 FROM place_helpers WHERE meeting_id=?",m.id),
    helper_origin_submitted: !!get("SELECT 1 FROM helper_origins WHERE meeting_id=? AND user_id=?",m.id,uid),
    project_access: !!pm,
    project_owner_id: pm?.owner_id,
    members: all(
      "SELECT u.id,u.name,EXISTS(SELECT 1 FROM meeting_absences a WHERE a.meeting_id=mm.meeting_id AND a.user_id=u.id) absent,EXISTS(SELECT 1 FROM responses r WHERE r.meeting_id=mm.meeting_id AND r.user_id=u.id) responded,(EXISTS(SELECT 1 FROM departure_regions d WHERE d.meeting_id=mm.meeting_id AND d.user_id=u.id) OR EXISTS(SELECT 1 FROM helper_origins h WHERE h.meeting_id=mm.meeting_id AND h.user_id=u.id)) origin_submitted FROM meeting_members mm JOIN users u ON u.id=mm.user_id WHERE mm.meeting_id=?",
      m.id,
    ),
    excluded:
      m.host_id === uid
        ? all(
            "SELECT u.id,u.name FROM meeting_exclusions x JOIN users u ON u.id=x.user_id WHERE meeting_id=?",
            m.id,
          )
        : [],
    my_response: !!get(
      "SELECT 1 FROM responses WHERE meeting_id=? AND user_id=?",
      m.id,
      uid,
    ),
    my_slots: all(
      "SELECT date,minute FROM availability_slots WHERE meeting_id=? AND user_id=?",
      m.id,
      uid,
    ),
    availability: all(
      "SELECT s.date,s.minute,count(*) available_count,json_group_array(s.user_id) available_user_ids FROM availability_slots s JOIN meeting_members mm ON mm.meeting_id=s.meeting_id AND mm.user_id=s.user_id JOIN responses r ON r.meeting_id=s.meeting_id AND r.user_id=s.user_id WHERE s.meeting_id=? GROUP BY s.date,s.minute ORDER BY s.date,s.minute",
      m.id,
    ).map((slot) => ({
      ...slot,
      available_user_ids: JSON.parse(slot.available_user_ids),
    })),
    my_origin:
      get(
        "SELECT province,district,time_revision FROM departure_regions WHERE meeting_id=? AND user_id=?",
        m.id,
        uid,
      ) || null,
    shortcuts: all("SELECT * FROM shortcuts WHERE meeting_id=?", m.id),
    project_shortcuts: pm
      ? all("SELECT * FROM shortcuts WHERE project_id=?", m.project_id)
      : [],
    events: all(
      "SELECT code,created_at FROM meeting_events WHERE meeting_id=? ORDER BY id DESC LIMIT 30",
      m.id,
    ),
  });
});
router.patch("/meetings/:id", (req, res) => {
  const m = meeting(req.params.id, req.session.userId, true),
    input = meetingInput(req.body),
    changed =
      input[1] !== m.start_date ||
      input[2] !== m.end_date ||
      input[3] !== m.day_start ||
      input[4] !== m.day_end;
  if (changed) {
    requireStatus(m, "collecting");
    if (req.body.reset_responses !== true)
      fail(
        409,
        "시간 범위를 바꾸면 기존 시간 응답이 초기화됩니다. 확인해 주세요.",
        "Changing the candidate range clears time responses. Confirm this change.",
      );
  }
  db.transaction(() => {
    if (changed) run("DELETE FROM responses WHERE meeting_id=?", m.id);
    run(
      "UPDATE meetings SET name=?,start_date=?,end_date=?,day_start=?,day_end=?,time_revision=time_revision+? WHERE id=?",
      ...input,
      changed ? 1 : 0,
      m.id,
    );
    event(m.id, "updated");
  })();
  res.json({ ok: true });
});
router.delete("/meetings/:id", (req, res) => {
  const m = meeting(req.params.id, req.session.userId, true);
  confirmName(req, m.name);
  run("DELETE FROM meetings WHERE id=?", m.id);
  res.json({ ok: true });
});
router.post("/meetings/:id/confirm-time", (req, res) => {
  const m = meeting(req.params.id, req.session.userId, true),
    d = date(req.body.date),
    [start, end] = hours(req.body.start_min, req.body.end_min);
  if (
    req.body.time_revision !== undefined &&
    req.body.time_revision !== m.time_revision
  )
    fail(
      409,
      "약속 시간이 변경되었습니다. 응답을 새로고침한 뒤 다시 선택하세요.",
      "The meeting time changed. Refresh responses and choose again.",
    );
  confirmWithinRange(m, d, start, end);
  const changed =
    m.confirmed_date &&
    (m.confirmed_date !== d ||
      m.confirmed_start !== start ||
      m.confirmed_end !== end);
  if (changed && req.body.reset_decisions !== true)
    fail(
      409,
      "시간 변경 시 기존 출발 지역과 장소를 다시 입력해야 합니다. 변경 영향을 확인해 주세요.",
      "Changing the time clears departure regions and the final place. Confirm this change.",
    );
  db.transaction(() => {
    if (!m.confirmed_date || changed) {
      run("DELETE FROM departure_regions WHERE meeting_id=?", m.id);
      run(
        "UPDATE meetings SET confirmed_date=?,confirmed_start=?,confirmed_end=?,status='origins',time_revision=time_revision+1,place_name='',place_region='',place_description='',place_url='',place_is_example=0,place_is_area=0 WHERE id=?",
        d,
        start,
        end,
        m.id,
      );
      event(m.id, changed ? "time_changed" : "time_confirmed");
    }
  })();
  res.json({ ok: true });
});
router.post("/meetings/:id/confirm-place", (req, res) => {
  const m = meeting(req.params.id, req.session.userId, true);
  if (m.status === "collecting")
    fail(409, "시간을 먼저 확정해 주세요.", "Confirm the time first.");
  if (req.body.time_revision !== m.time_revision)
    fail(
      409,
      "약속 시간이 변경되었습니다. 새로고침해 주세요.",
      "The meeting time changed. Refresh before saving.",
    );
  db.transaction(() => {
    run(
      "UPDATE meetings SET status='confirmed',place_name=?,place_region=?,place_description=?,place_url=?,place_is_example=?,place_is_area=? WHERE id=?",
      text(req.body.name, "장소명"),
      text(req.body.region, "위치·주소", 200, true),
      text(req.body.description, "설명", 500, true),
      url(req.body.url, true),
      req.body.is_example === true ? 1 : 0,
      req.body.is_area === true ? 1 : 0,
      m.id,
    );
    event(m.id, m.status === "confirmed" ? "place_changed" : "confirmed");
  })();
  res.json({ ok: true });
});
// Save final time and place together; failed validation leaves every value intact.
router.patch("/meetings/:id/confirmation", (req, res) => {
  const m = meeting(req.params.id, req.session.userId, true);
  requireStatus(m, "confirmed");
  if (req.body.time_revision !== m.time_revision)
    fail(
      409,
      "확정 정보가 바뀌었습니다. 새로고침해 주세요.",
      "The confirmed details changed. Refresh before saving.",
    );
  const d = date(req.body.date),
    [start, end] = hours(req.body.start_min, req.body.end_min);
  confirmWithinRange(m, d, start, end);
  const name = text(req.body.name, "장소명"),
    region = text(req.body.region, "위치·주소", 200, true),
    description = text(req.body.description, "설명", 500, true),
    placeUrl = url(req.body.url, true);
  const changed =
    m.confirmed_date !== d ||
    m.confirmed_start !== start ||
    m.confirmed_end !== end;
  if (
    changed &&
    get("SELECT 1 FROM departure_regions WHERE meeting_id=? LIMIT 1", m.id) &&
    req.body.reset_origins !== true
  )
    fail(
      409,
      "시간이 변경되면 출발 지역을 다시 입력해야 합니다. 변경 영향을 확인해 주세요.",
      "Changing the time clears departure areas. Confirm this change.",
    );
  db.transaction(() => {
    if (changed) run("DELETE FROM departure_regions WHERE meeting_id=?", m.id);
    run(
      "UPDATE meetings SET confirmed_date=?,confirmed_start=?,confirmed_end=?,time_revision=time_revision+?,place_name=?,place_region=?,place_description=?,place_url=?,place_is_example=?,place_is_area=? WHERE id=?",
      d,
      start,
      end,
      changed ? 1 : 0,
      name,
      region,
      description,
      placeUrl,
      req.body.is_example === true ? 1 : 0,
      req.body.is_area === true ? 1 : 0,
      m.id,
    );
    event(m.id, changed ? "final_changed" : "place_changed");
  })();
  res.json({ ok: true, time_changed: changed });
});
router.post("/meetings/:id/reopen", (req, res) => {
  const m = meeting(req.params.id, req.session.userId, true);
  if (m.participants_locked) fail(409, "확정된 약속에 새 인원과 조율하려면 새 약속을 만드세요.", "Create a new meeting to coordinate with new participants.");
  if (req.body.reset_decisions !== true)
    fail(400, "초기화할 내용을 확인해 주세요.", "Confirm the reset.");
  db.transaction(() => {
    run("DELETE FROM meeting_absences WHERE meeting_id=?", m.id);
    run("DELETE FROM responses WHERE meeting_id=?", m.id);
    run("DELETE FROM departure_regions WHERE meeting_id=?", m.id);
    run(
      "UPDATE meetings SET status='collecting',confirmed_date=NULL,confirmed_start=NULL,confirmed_end=NULL,time_revision=time_revision+1,place_name='',place_region='',place_description='',place_url='',place_is_example=0,place_is_area=0 WHERE id=?",
      m.id,
    );
    event(m.id, "reopened");
  })();
  res.json({ ok: true });
});
function invitationResource(s, id, uid) {
  let resource;
  if (s === "meeting") {
    resource = get("SELECT * FROM meetings WHERE id=?", id);
    if (!resource) fail(404, "약속을 찾을 수 없습니다.", "Meeting not found.");
    if (
      !get(
        "SELECT 1 FROM meeting_members WHERE meeting_id=? AND user_id=?",
        id,
        uid,
      )
    )
      project(resource.project_id, uid);
    if (resource.status === "confirmed")
      fail(
        409,
        "확정된 약속에는 초대를 만들 수 없습니다.",
        "A confirmed meeting cannot accept invitations.",
      );
  } else resource = project(id, uid);
  return resource;
}
// Read-only preflight: same permissions as issuance, no token or membership writes.
router.get("/invite-options", (req, res) => {
  const s = choice(req.query.scope, ["project", "meeting"]);
  const id = int(Number(req.query.id), 1, Number.MAX_SAFE_INTEGER);
  const resource = invitationResource(s, id, req.session.userId);
  const existing = get(`SELECT expires_at FROM invites WHERE ${s}_id=?`, id);
  res.json({
    name: resource.name,
    existing: !!existing,
    expires_at:
      existing?.expires_at ??
      (s === "meeting"
        ? Math.min(Date.now() + DAYS, resource.expires_at)
        : Date.now() + DAYS),
  });
});
router.post("/invites", (req, res) => {
  const s = choice(req.body.scope, ["project", "meeting"]),
    id = int(req.body.id, 1, Number.MAX_SAFE_INTEGER),
    uid = req.session.userId;
  const resource = invitationResource(s, id, uid);
  const existing = get(`SELECT * FROM invites WHERE ${s}_id=?`, id);
  const can_reissue =
    (s === "project" ? resource.owner_id : resource.host_id) === uid;
  if (
    existing?.share_token &&
    existing.expires_at > Date.now() &&
    !req.body.regenerate
  )
    return res.json({
      token: existing.share_token,
      can_reissue,
      expires_at: existing.expires_at,
      reissues: Math.max(0, resource.invite_generation - 1),
    });
  if (existing && req.body.regenerate !== true)
    return res.json({
      token: null,
      requires_reissue: true,
      can_reissue,
      expires_at: existing.expires_at,
      reissues: Math.max(0, resource.invite_generation - 1),
    });
  if (resource.invite_generation > 0) {
    scopeAccess(s, id, uid, true);
    if (resource.invite_generation >= 6)
      fail(
        409,
        "초대 링크 재발급은 최대 5회입니다.",
        "An invitation can be reissued up to five times.",
      );
  }
  const token = crypto.randomBytes(24).toString("base64url"),
    expires =
      s === "meeting"
        ? Math.min(Date.now() + DAYS, resource.expires_at)
        : Date.now() + DAYS;
  db.transaction(() => {
    run(`DELETE FROM invites WHERE ${s}_id=?`, id);
    run(
      "INSERT INTO invites(token_hash,share_token,project_id,meeting_id,expires_at) VALUES (?,?,?,?,?)",
      crypto.createHash("sha256").update(token).digest("hex"),
      token,
      s === "project" ? id : null,
      s === "meeting" ? id : null,
      expires,
    );
    run(
      `UPDATE ${s === "project" ? "projects" : "meetings"} SET invite_generation=invite_generation+1 WHERE id=?`,
      id,
    );
  })();
  res.status(201).json({
    token,
    can_reissue,
    expires_at: expires,
    reissues: resource.invite_generation,
  });
});
// Token-scoped preview: no membership changes and no private member data.
router.get("/invites/:token", (req, res) => {
  const token = text(req.params.token, "초대 코드", 128);
  const i = get(
    "SELECT * FROM invites WHERE token_hash=?",
    crypto.createHash("sha256").update(token).digest("hex"),
  );
  if (!i || i.expires_at <= Date.now())
    return res.status(410).json({
      code: "invite_expired",
      message: req.get("Accept-Language")?.startsWith("en")
        ? "This invitation has expired or is invalid."
        : "초대 링크가 만료되었거나 유효하지 않습니다.",
    });
  const scope = i.project_id ? "project" : "meeting",
    id = i.project_id || i.meeting_id;
  const r = get(
    `SELECT * FROM ${scope === "project" ? "projects" : "meetings"} WHERE id=?`,
    id,
  );
  if (!r)
    return res
      .status(410)
      .json({ code: "invite_expired", message: "Invitation unavailable" });
  const uid = req.session.userId;
  const blocked =
    excluded(scope, id, uid) ||
    (scope === "meeting" && excluded("project", r.project_id, uid));
  if (blocked)
    return res.status(403).json({
      code: "invite_blocked",
      message: req.get("Accept-Language")?.startsWith("en")
        ? "Ask the host to allow you to rejoin."
        : "방장에게 재참여 허용을 요청해 주세요.",
    });
  const joined = !!get(
    `SELECT 1 FROM ${scope}_members WHERE ${scope}_id=? AND user_id=?`,
    id,
    uid,
  );
  res.json({
    scope,
    id,
    name: r.name,
    description: scope === "project" ? r.description : undefined,
    group_name:
      scope === "meeting"
        ? get("SELECT name FROM projects WHERE id=?", r.project_id).name
        : r.name,
    group_id: scope === "meeting" ? r.project_id : r.id,
    group_join_required:
      scope === "meeting" &&
      !get(
        "SELECT 1 FROM project_members WHERE project_id=? AND user_id=?",
        r.project_id,
        uid,
      ),
    start_date: r.start_date,
    end_date: r.end_date,
    day_start: r.day_start,
    day_end: r.day_end,
    deletes_at: r.expires_at,
    expires_at: i.expires_at,
    joined,
    closed: scope === "meeting" && (r.status !== "collecting" || !!r.participants_locked) && !joined,
  });
});
router.post("/invites/join", (req, res) => {
  const token = text(req.body.token, "초대 코드", 128),
    uid = req.session.userId;
  const result = db.transaction(() => {
    const i = get(
      "SELECT * FROM invites WHERE token_hash=? AND expires_at>?",
      crypto.createHash("sha256").update(token).digest("hex"),
      Date.now(),
    );
    if (!i)
      fail(
        404,
        "초대가 만료되었거나 유효하지 않습니다.",
        "The invitation is invalid or expired.",
      );
    if (i.project_id) {
      if (excluded("project", i.project_id, uid))
        fail(
          403,
          "방장이 재참여를 허용해야 합니다.",
          "The host must allow you to rejoin.",
        );
      run(
        "INSERT OR IGNORE INTO project_members VALUES (?,?)",
        i.project_id,
        uid,
      );
      return { scope: "project", id: i.project_id };
    }
    joinMeeting(i.meeting_id, uid, req.body.confirm_group_join === true);
    return { scope: "meeting", id: i.meeting_id };
  })();
  res.json(result);
});
// Attendance is independent of group/meeting access and never clears decisions.
router.put("/meetings/:id/attendance", (req, res) => {
  const m = meeting(req.params.id, req.session.userId);
  if (m.status === "collecting") fail(409, "시간 확정 후 불참을 표시할 수 있습니다.", "Mark attendance after the time is set.");
  if (req.body.time_revision !== m.time_revision) fail(409, "약속 정보가 바뀌었습니다. 새로고침하세요.", "Meeting details changed. Refresh first.");
  if (typeof req.body.attending !== "boolean") fail(400, "참여 여부를 확인하세요.", "Specify attendance.");
  db.transaction(() => {
    const changed = req.body.attending
      ? run("DELETE FROM meeting_absences WHERE meeting_id=? AND user_id=?", m.id, req.session.userId).changes
      : run("INSERT OR IGNORE INTO meeting_absences(meeting_id,user_id) VALUES (?,?)", m.id, req.session.userId).changes;
    if (changed) event(m.id, req.body.attending ? "attendance_restored" : "attendance_declined");
  })();
  require("../lib/helper-memory").reconcile(db.current);
  res.json({ ok: true });
});
for (const scope of ["project", "meeting"]) {
  const table = scope === "project" ? "projects" : "meetings",
    prefix = `/${table}/:id`;
  function remove(id, uid, kick) {
    const r = scopeAccess(scope, id, uid);
    if ((scope === "project" ? r.owner_id : r.host_id) === uid)
      fail(
        409,
        "방장을 다른 참여자에게 넘긴 후 탈퇴하세요.",
        "Transfer hosting to another participant before leaving.",
      );
    if (
      scope === "project" &&
      get("SELECT 1 FROM meetings WHERE project_id=? AND host_id=?", id, uid)
    )
      fail(
        409,
        "이 그룹에서 방장인 약속을 먼저 양도하거나 삭제하세요.",
        "Transfer or delete the meetings you host before leaving this group.",
      );
    if (scope === "project") {
      for (const m of all(
        "SELECT m.id FROM meetings m JOIN meeting_members mm ON mm.meeting_id=m.id WHERE m.project_id=? AND mm.user_id=?",
        id,
        uid,
      ))
        event(m.id, kick ? "member_removed" : "member_left");
      run(
        "DELETE FROM meeting_members WHERE user_id=? AND meeting_id IN (SELECT id FROM meetings WHERE project_id=?)",
        uid,
        id,
      );
    }
    run(
      `DELETE FROM ${scope}_members WHERE ${scope}_id=? AND user_id=?`,
      id,
      uid,
    );
    if (kick)
      run(`INSERT OR IGNORE INTO ${scope}_exclusions VALUES (?,?)`, id, uid);
    if (scope === "meeting") event(id, kick ? "member_removed" : "member_left");
  }
  router.post(`${prefix}/transfer-host`, (req, res) => {
    const r = scopeAccess(scope, req.params.id, req.session.userId, true);
    const uid = int(req.body.user_id, 1, Number.MAX_SAFE_INTEGER);
    if (req.body.confirm !== true || uid === req.session.userId)
      fail(
        400,
        "새 방장을 선택하고 권한 변경을 확인하세요.",
        "Select a new host and confirm the transfer.",
      );
    if (
      !get(
        `SELECT 1 FROM ${scope}_members WHERE ${scope}_id=? AND user_id=?`,
        r.id,
        uid,
      )
    )
      fail(
        400,
        "현재 참여자에게만 방장을 넘길 수 있습니다.",
        "Only a current participant can become host.",
      );
    db.transaction(() => {
      run(
        `UPDATE ${table} SET ${scope === "project" ? "owner_id" : "host_id"}=? WHERE id=?`,
        uid,
        r.id,
      );
      if (scope === "meeting") event(r.id, "host_transferred");
    })();
    res.json({ ok: true });
  });
  router.post(`${prefix}/leave`, (req, res) => {
    db.transaction(() => remove(req.params.id, req.session.userId, false))();
    res.json({ ok: true });
  });
  router.delete(`${prefix}/members/:userId`, (req, res) => {
    scopeAccess(scope, req.params.id, req.session.userId, true);
    const uid = int(Number(req.params.userId), 1, Number.MAX_SAFE_INTEGER);
    db.transaction(() => remove(req.params.id, uid, true))();
    res.json({ ok: true });
  });
  router.post(`${prefix}/members/:userId/restore`, (req, res) => {
    scopeAccess(scope, req.params.id, req.session.userId, true);
    run(
      `DELETE FROM ${scope}_exclusions WHERE ${scope}_id=? AND user_id=?`,
      req.params.id,
      int(Number(req.params.userId), 1, Number.MAX_SAFE_INTEGER),
    );
    res.json({ ok: true });
  });
}
function shortcutFields(b) {
  const address = url(b.url);
  return [
    new URL(address).hostname,
    text(b.title, "제목"),
    address,
    text(b.description, "설명", 300, true),
  ];
}
router.post("/shortcuts", (req, res) => {
  const s = choice(req.body.scope, ["project", "meeting"]),
    id = int(req.body.scope_id, 1, Number.MAX_SAFE_INTEGER);
  scopeAccess(s, id, req.session.userId);
  res.status(201).json({
    id: run(
      "INSERT INTO shortcuts(project_id,meeting_id,kind,title,url,description) VALUES (?,?,?,?,?,?)",
      s === "project" ? id : null,
      s === "meeting" ? id : null,
      ...shortcutFields(req.body),
    ).lastInsertRowid,
  });
});
function ownShortcut(id, uid) {
  const s = get("SELECT * FROM shortcuts WHERE id=?", id);
  if (!s) fail(404, "바로가기가 없습니다.", "Shortcut not found.");
  scopeAccess(
    s.project_id ? "project" : "meeting",
    s.project_id || s.meeting_id,
    uid,
    true,
  );
  return s;
}
router.patch("/shortcuts/:id", (req, res) => {
  ownShortcut(req.params.id, req.session.userId);
  run(
    "UPDATE shortcuts SET kind=?,title=?,url=?,description=? WHERE id=?",
    ...shortcutFields(req.body),
    req.params.id,
  );
  res.json({ ok: true });
});
router.delete("/shortcuts/:id", (req, res) => {
  ownShortcut(req.params.id, req.session.userId);
  run("DELETE FROM shortcuts WHERE id=?", req.params.id);
  res.json({ ok: true });
});
router.get("/presets", (req, res) =>
  res.json(
    all(
      "SELECT * FROM presets WHERE user_id=? ORDER BY academic_year DESC,id DESC",
      req.session.userId,
    ).map((p) => ({
      ...p,
      entries: all(
        "SELECT * FROM schedule_entries WHERE preset_id=? ORDER BY weekday,start_min",
        p.id,
      ),
    })),
  ),
);
const semesterInput = (b) => [
  int(b.academic_year, 2000, 2100),
  choice(b.semester, ["1", "summer", "2", "winter"]),
];
router.post("/presets", (req, res) =>
  res.status(201).json({
    id: run(
      "INSERT INTO presets(user_id,academic_year,semester) VALUES (?,?,?)",
      req.session.userId,
      ...semesterInput(req.body),
    ).lastInsertRowid,
  }),
);
router.patch("/presets/:id", (req, res) => {
  preset(req.params.id, req.session.userId);
  run(
    "UPDATE presets SET academic_year=?,semester=? WHERE id=?",
    ...semesterInput(req.body),
    req.params.id,
  );
  res.json({ ok: true });
});
router.delete("/presets/:id", (req, res) => {
  preset(req.params.id, req.session.userId);
  run("DELETE FROM presets WHERE id=?", req.params.id);
  res.json({ ok: true });
});
const entryInput = (b) => [
  text(b.title, "일정명"),
  int(b.weekday, 0, 6),
  ...hours(b.start_min, b.end_min),
  text(b.place, "장소", 150, true),
];
router.post("/presets/:id/entries", (req, res) => {
  preset(req.params.id, req.session.userId);
  res.status(201).json({
    id: run(
      "INSERT INTO schedule_entries(preset_id,title,weekday,start_min,end_min,place) VALUES (?,?,?,?,?,?)",
      req.params.id,
      ...entryInput(req.body),
    ).lastInsertRowid,
  });
});
function ownEntry(id, uid) {
  const row = get("SELECT * FROM schedule_entries WHERE id=?", id);
  if (!row) fail(404, "일정이 없습니다.", "Schedule entry not found.");
  preset(row.preset_id, uid);
  return row;
}
router.patch("/entries/:id", (req, res) => {
  ownEntry(req.params.id, req.session.userId);
  run(
    "UPDATE schedule_entries SET title=?,weekday=?,start_min=?,end_min=?,place=? WHERE id=?",
    ...entryInput(req.body),
    req.params.id,
  );
  res.json({ ok: true });
});
router.delete("/entries/:id", (req, res) => {
  ownEntry(req.params.id, req.session.userId);
  run("DELETE FROM schedule_entries WHERE id=?", req.params.id);
  res.json({ ok: true });
});
router.post("/meetings/:id/draft", (req, res) => {
  const m = meeting(req.params.id, req.session.userId);
  requireStatus(m, "collecting");
  const id = int(req.body.preset_id, 1, Number.MAX_SAFE_INTEGER);
  preset(id, req.session.userId);
  const entries = all(
      "SELECT weekday,start_min,end_min FROM schedule_entries WHERE preset_id=?",
      id,
    ),
    slots = [],
    busy = [];
  for (const d of dates(m))
    for (let t = m.day_start; t < m.day_end; t += 30)
      (entries.some(
        (e) =>
          e.weekday === new Date(d).getUTCDay() &&
          e.start_min < t + 30 &&
          e.end_min > t,
      )
        ? busy
        : slots
      ).push({ date: d, minute: t });
  res.json({ slots, busy });
});
router.put("/meetings/:id/response", (req, res) => {
  const m = meeting(req.params.id, req.session.userId);
  requireStatus(m, "collecting");
  if (req.body.time_revision !== m.time_revision)
    fail(
      409,
      "응답 기간이 바뀌거나 시간 수집이 다시 시작되었습니다. 최신 내용을 확인하고 다시 응답하세요.",
      "The candidate window changed or collection restarted. Refresh and submit a new response.",
      { code: "stale_collection" },
    );
  const slots = req.body.slots;
  if (!Array.isArray(slots) || slots.length > 1488)
    fail(
      400,
      "가능 시간 입력을 확인해 주세요.",
      "Check the availability slots.",
    );
  const allowed = new Set(dates(m)),
    seen = new Set();
  for (const s of slots) {
    if (
      !s ||
      !allowed.has(s.date) ||
      !Number.isInteger(s.minute) ||
      s.minute % 30 ||
      s.minute < m.day_start ||
      s.minute >= m.day_end ||
      seen.has(`${s.date}/${s.minute}`)
    )
      fail(
        400,
        "후보 기간의 시간을 중복 없이 선택해 주세요.",
        "Select unique slots within the candidate period.",
      );
    seen.add(`${s.date}/${s.minute}`);
  }
  db.transaction(() => {
    run(
      "INSERT INTO responses(meeting_id,user_id) VALUES (?,?) ON CONFLICT(meeting_id,user_id) DO UPDATE SET submitted_at=datetime('now')",
      m.id,
      req.session.userId,
    );
    run(
      "DELETE FROM availability_slots WHERE meeting_id=? AND user_id=?",
      m.id,
      req.session.userId,
    );
    for (const s of slots)
      run(
        "INSERT INTO availability_slots VALUES (?,?,?,?)",
        m.id,
        req.session.userId,
        s.date,
        s.minute,
      );
  })();
  res.json({ ok: true });
});
const provinces = [
  "서울특별시",
  "경기도",
  "인천광역시",
  "부산광역시",
  "대구광역시",
  "광주광역시",
  "대전광역시",
  "울산광역시",
  "세종특별자치시",
  "강원특별자치도",
  "충청북도",
  "충청남도",
  "전북특별자치도",
  "전라남도",
  "경상북도",
  "경상남도",
  "제주특별자치도",
];
router.put("/meetings/:id/origin", (req, res) => {
  const m = meeting(req.params.id, req.session.userId);
  if (m.status === "collecting")
    fail(409, "시간을 먼저 확정해 주세요.", "Confirm the time first.");
  if (req.body.time_revision !== m.time_revision)
    fail(
      409,
      "약속 시간이 변경되었습니다. 새로고침해 주세요.",
      "The meeting time changed. Refresh before saving.",
    );
  run(
    "INSERT INTO departure_regions VALUES (?,?,?,?,?) ON CONFLICT(meeting_id,user_id) DO UPDATE SET province=excluded.province,district=excluded.district,time_revision=excluded.time_revision",
    m.id,
    req.session.userId,
    choice(req.body.province, provinces),
    text(req.body.district, "시·군·구", 30),
    m.time_revision,
  );
  res.json({ ok: true });
});
router.use(require("./place-helper")({ meeting }));
module.exports = router;
