const { chromium } = require("playwright"),
  { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-membership-browser-"));
const child = spawn(
  process.execPath,
  [
    "-e",
    "const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port))",
  ],
  {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      DB_PATH: path.join(tmp, "db.sqlite"),
      SESSION_SECRET: "membership-browser-test-secret-long-enough",
      NODE_ENV: "test",
    },
  },
);
let browser;
(async () => {
  const port = await new Promise((resolve, reject) => {
    child.stdout.on("data", (b) => {
      const m = b.toString().match(/READY:(\d+)/);
      if (m) resolve(m[1]);
    });
    child.stderr.on("data", (b) => process.stderr.write(b));
    child.once("error", reject);
    child.once("exit", (c) => reject(Error("Server exit " + c)));
  });
  const base = "http://127.0.0.1:" + port;
  browser = await chromium.launch({
    headless: true,
    channel: "chromium",
    args: ["--disable-gpu", "--disable-software-rasterizer"],
  });
  const h = await browser.newContext(),
    g = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    hp = await h.newPage(),
    gp = await g.newPage(),
    errors = [];
  for (const p of [hp, gp]) {
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
  }
  const api = async (c, route, method = "GET", data, status = 200) => {
    const r = await c.request.fetch(base + "/api" + route, { method, data, headers: { "X-Moa-Request": "1" } });
    const b = await r.json();
    assert.equal(r.status(), status, JSON.stringify(b));
    return b;
  };
  const signup = async (c, email) => {
    const a = await api(
      c,
      "/register",
      "POST",
      { name: email.split("@")[0], email, password: "Membership123!" },
      201,
    );
    await api(c, "/login", "POST", { email, password: "Membership123!" });
    return a.user.id;
  };
  await signup(h, "host@example.test");
  const uid = await signup(g, "member@example.test");
  const group = await api(
    h,
    "/projects",
    "POST",
    { name: "팀플 검토 그룹" },
    201,
  );
  const meeting = await api(
    h,
    `/projects/${group.id}/meetings`,
    "POST",
    {
      name: "중간 검토",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
      day_start: 540,
      day_end: 660,
    },
    201,
  );
  const invite = await api(
    h,
    "/invites",
    "POST",
    { scope: "meeting", id: meeting.id },
    201,
  );
  const joinUrl = base + "/#join/" + invite.token;
  await gp.goto(joinUrl);
  await gp
    .getByRole("button", { name: "그룹 가입 및 약속 참여", exact: true })
    .waitFor();
  assert.equal((await api(g, "/workspace")).projects.length, 0);
  await gp.goto(base + "/#groups");
  assert.equal((await api(g, "/workspace")).meetings.length, 0);
  await gp.goto(joinUrl);
  await gp
    .getByRole("button", { name: "그룹 가입 및 약속 참여", exact: true })
    .waitFor();
  assert.ok(
    await gp.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await gp.screenshot({
    path: "/tmp/moa-membership-preview-ko.png",
    fullPage: true,
  });
  await require("./helpers/language.cjs")(gp);
  await gp
    .getByRole("button", { name: "Join group and meeting", exact: true })
    .waitFor();
  assert.ok(
    await gp.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await gp.screenshot({
    path: "/tmp/moa-membership-preview-en.png",
    fullPage: true,
  });
  assert.equal(await gp.locator('[name=confirm_group_join]').isChecked(),false);
  await gp.getByRole("button", {name:"Join group and meeting",exact:true}).click();
  assert.equal((await api(g,"/workspace")).projects.length,0);
  await gp.locator('[name=confirm_group_join]').check();
  await gp
    .getByRole("button", { name: "Join group and meeting", exact: true })
    .click();
  await gp.locator(".meeting-overview").waitFor();
  assert.equal((await api(g, "/workspace")).projects.length, 1);
  await require("./helpers/language.cjs")(gp);
  await gp.goto(base + `/#group/${group.id}`);
  await gp.locator(".group-workspace").waitFor();
  assert.equal(
    await gp.getByText("초대받은 약속만", { exact: true }).count(),
    0,
  );
  await gp.locator("[data-action=leave]").click();
  await gp
    .locator("dialog")
    .getByText(/그룹과 모든 약속에서 나갑니다/)
    .waitFor();
  await gp.locator("dialog button[type=submit]").click();
  await gp.getByRole("heading", { name: "첫 그룹을 만들어 보세요" }).waitFor();
  assert.equal((await api(g, "/workspace")).meetings.length, 0);
  await gp.goto(joinUrl);
  await gp.locator('[name=confirm_group_join]').check();
  await gp
    .getByRole("button", { name: "그룹 가입 및 약속 참여", exact: true })
    .click();
  await gp.locator(".meeting-overview").waitFor();
  await hp.goto(base + `/#group-members/${group.id}`);
  await hp.locator(`[data-action=remove-member][data-user="${uid}"]`).click();
  await hp
    .locator("dialog")
    .getByText(/그룹과 모든 약속에서 내보냅니다/)
    .waitFor();
  await hp.locator("dialog button[type=submit]").click();
  await hp
    .locator(`[data-action=restore-member][data-user="${uid}"]`)
    .waitFor();
  await gp.goto(joinUrl);
  await gp
    .getByRole("heading", { name: "참여할 수 없는 초대입니다" })
    .waitFor();
  assert.equal((await api(g, "/workspace")).projects.length, 0);
  await hp.locator(`[data-action=restore-member][data-user="${uid}"]`).click();
  await hp.locator("dialog button[type=submit]").click();
  await hp
    .locator(`[data-action=restore-member][data-user="${uid}"]`)
    .waitFor({ state: "detached" });
  await gp.goto(base + "/#groups");
  await gp.goto(joinUrl);
  await gp.locator('[name=confirm_group_join]').check();
  await gp
    .getByRole("button", { name: "그룹 가입 및 약속 참여", exact: true })
    .click();
  await gp.locator(".meeting-overview").waitFor();
  // A group member leaving while preview is open must receive a new consent step.
  await api(g, `/meetings/${meeting.id}/leave`, "POST", {});
  await gp.goto(joinUrl);
  await gp.getByRole("button", { name: "초대 수락", exact: true }).waitFor();
  await api(g, `/projects/${group.id}/leave`, "POST", {});
  await gp.getByRole("button", { name: "초대 수락", exact: true }).click();
  await gp
    .getByRole("button", { name: "그룹 가입 및 약속 참여", exact: true })
    .waitFor();
  assert.equal((await api(g, "/workspace")).projects.length, 0);
  await gp.locator('[name=confirm_group_join]').check();
  await gp
    .getByRole("button", { name: "그룹 가입 및 약속 참여", exact: true })
    .click();
  await gp.locator(".meeting-overview").waitFor();
  await gp.goto(base + `/#meeting/${meeting.id}/members`);
  await gp.locator("[data-action=leave]").click();
  await gp
    .locator("dialog")
    .getByText(/그룹 멤버 자격은 유지/)
    .waitFor();
  await gp.locator("dialog button[type=submit]").click();
  await gp.locator(".group-directory").waitFor();
  assert.equal((await api(g, "/workspace")).projects.length, 1);
  assert.equal((await api(g, "/workspace")).meetings.length, 0);
  // The same member can decline a confirmed meeting without leaving the group.
  await api(g, `/meetings/${meeting.id}/join`, "POST", {});
  await api(h, `/meetings/${meeting.id}/confirm-time`, "POST", {date:"2026-12-07",start_min:540,end_min:600});
  await api(h, `/meetings/${meeting.id}/confirm-place`, "POST", {time_revision:1,name:"QA 확인 장소"});
  await gp.goto(base+`/#meeting/${meeting.id}/overview`);
  await gp.getByRole("button",{name:"약속 불참",exact:true}).click();
  await gp.locator("dialog button[type=submit]").click();
  await gp.getByRole("button",{name:"불참 취소",exact:true}).waitFor();
  const declined=await api(g,`/meetings/${meeting.id}`);
  assert.equal(declined.members.find(u=>u.id===uid).absent,1);
  assert.equal(declined.place_name,"QA 확인 장소");assert.equal(declined.confirmed_start,540);
  assert.equal((await api(g,"/workspace")).projects.length,1);
  assert.ok(await gp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await gp.screenshot({path:"/tmp/awp-attendance-mobile.png",fullPage:true});
  await hp.goto(base+`/#meeting/${meeting.id}/members`);
  await hp.getByText("참여자 · 불참",{exact:true}).waitFor();
  await hp.screenshot({path:"/tmp/awp-attendance-desktop.png",fullPage:true});
  await gp.getByRole("button",{name:"불참 취소",exact:true}).click();
  await gp.locator("dialog button[type=submit]").click();
  await gp.getByRole("button",{name:"약속 불참",exact:true}).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS external invite explicit consent/cancel, KO/EN mobile preview, group leave/removal/restore, blocked links, stale preview reconfirmation, meeting-only leave retains group, confirmed attendance decline/restore preserves time/place on mobile/desktop, no JS errors",
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
