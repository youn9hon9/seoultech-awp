// Isolated browser regression for title invitations and choosing a range on results.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-time-decision-"));
const child = spawn(
  process.execPath,
  [
    "-e",
    "const db=require('./database');require('./scripts/seed-demo')(db);const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
  ],
  {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      DB_PATH: path.join(tmp, "test.db"),
      SESSION_SECRET: "time-decision-test-secret-at-least-32-characters",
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
    child.once("error", reject);
    child.once("exit", (c) => reject(Error("server " + c)));
  });
  const base = "http://127.0.0.1:" + port;
  browser = await chromium.launch({
    headless: true,
    channel: "chromium",
    args: ["--disable-gpu", "--disable-software-rasterizer"],
  });
  const host = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    p = await host.newPage(),
    errors = [];
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => errors.push(e.message));
  const api = async (c, url, method = "GET", data, status = 200) => {
    const r = await c.request.fetch(base + "/api" + url, {
      method,
      data,
      headers: { "X-Moa-Request": "1" },
    });
    const b = await r.json();
    assert.equal(r.status(), status, JSON.stringify(b));
    return b;
  };
  await api(host, "/login", "POST", {
    email: "demo@moa.local",
    password: "MoaDemo2026!",
  });
  const group = await api(
    host,
    "/projects",
    "POST",
    { name: "시간·장소 조율 검증 그룹" },
    201,
  );
  const m = await api(
    host,
    `/projects/${group.id}/meetings`,
    "POST",
    {
      name: "현황판 시간 결정",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
      day_start: 540,
      day_end: 1440,
    },
    201,
  );
  await p.goto(base + `/#meeting/${m.id}/results`);
  await p.locator("#time-decision-form").waitFor();
  assert.equal(await p.locator(".step-nav button").count(), 3);
  assert.equal(await p.locator(".topbar [data-action=invite]").count(), 0);
  assert.equal(await p.locator(".resource-title [data-action=invite]").count(), 0);
  assert.equal(await p.locator("input[type=date],input[type=time]").count(), 0);
  assert.equal(
    await p.locator("#time-decision-form button[type=submit]").isDisabled(),
    true,
  );
  // Drag selects one contiguous range, with the end slot included.
  const first = p.locator('[data-result="2026-12-07|540"]'),
    last = p.locator('[data-result="2026-12-07|600"]');
  await first.scrollIntoViewIfNeeded();
  const a = await first.boundingBox(),
    b = await last.boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await p.mouse.up();
  assert.match(await p.locator("#time-selection").textContent(), /09:00–10:30/);
  assert.equal(await p.locator(".time-chosen").count(), 3);
  await p.screenshot({
    path: "/tmp/moa-time-decision-desktop.png",
    fullPage: true,
  });
  await p.locator("#time-decision-form button[type=submit]").click();
  await p.locator(".confirmed-time").waitFor();
  assert.ok(p.url().endsWith("/results"));
  assert.equal((await api(host, `/meetings/${m.id}`)).status, "origins");
  await p.goto(base + `/#group/${group.id}`);
  await p.locator(".place-pending .open-meeting").waitFor();
  assert.equal(await p.locator(".place-pending .open-meeting").count(), 1);
  await p.screenshot({
    path: "/tmp/moa-place-pending-group.png",
    fullPage: true,
  });
  await p.goto(base + `/#meeting/${m.id}/place`);
  await p.locator("#place-form [name=name]").fill("함께 정한 장소");
  await p.locator("#place-form button[type=submit]").click();
  await p.locator(".confirmed-panel").waitFor();
  assert.equal(
    await p.locator(".resource-title [data-action=invite]").count(),
    0,
  );
  // Confirmed time edits use the same grid and preserve the chosen place.
  await p.goto(base + `/#meeting/${m.id}/results`);
  await p.locator(".results-after-decision").waitFor();
  assert.equal(await p.locator(".result-grid").count(), 0);
  await p.locator("[data-action=edit-time]").click();
  await p.locator("#time-decision-form").waitFor();
  await p.locator('[data-result="2026-12-07|660"]').click();
  await p.locator('[data-result="2026-12-07|630"]').click();
  assert.match(await p.locator("#time-selection").textContent(), /10:30–11:30/);
  await p.locator("#time-decision-form button[type=submit]").click();
  await p.waitForFunction(() =>
    document
      .querySelector(".confirmed-time-range")
      ?.textContent.includes("10:30–11:30"),
  );
  const changed = await api(host, `/meetings/${m.id}`);
  assert.equal(changed.place_name, "함께 정한 장소");
  assert.equal(changed.status, "confirmed");
  // Mobile endpoint taps, day change, midnight, and a saved request failure.
  const n = await api(
    host,
    `/projects/${group.id}/meetings`,
    "POST",
    {
      name: "모바일 시간 선택",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
      day_start: 540,
      day_end: 1440,
    },
    201,
  );
  const member = await browser.newContext();
  await api(member, "/login", "POST", {
    email: "member1@moa.local",
    password: "MoaDemo2026!",
  });
  const invitation = await api(host, "/invites", "POST", { scope: "meeting", id: n.id }, 201);
  await api(member, "/invites/join", "POST", { token: invitation.token, confirm_group_join: true });
  await p.goto(base + `/#meeting/${n.id}/results`);
  await p.locator("#time-decision-form").waitFor();
  await p.mouse.move(0, 0);
  await p.locator('[data-result="2026-12-07|570"]').focus();
  await p.keyboard.press("Enter");
  await p.locator('[data-result="2026-12-07|540"]').focus();
  await p.keyboard.press("Enter");
  assert.match(await p.locator("#time-selection").textContent(), /09:00–10:00/);
  await require("./helpers/language.cjs")(p);
  await p.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  assert.match(await p.locator("#time-selection").textContent(), /09:00–10:00/);
  assert.equal(await p.locator(".time-chosen").count(), 2);
  await require("./helpers/language.cjs")(p);
  await p.getByRole("heading", { name: "시간 현황", exact: true }).waitFor();
  const mobile = await browser.newContext({
      viewport: { width: 320, height: 760 },
      isMobile: true,
      hasTouch: true,
      storageState: await host.storageState(),
    }),
    mp = await mobile.newPage();
  mp.setDefaultTimeout(12000);
  mp.on("pageerror", (e) => errors.push(e.message));
  await mp.goto(base + `/#meeting/${n.id}/results`);
  await mp.locator("#time-decision-form").waitFor();
  await mp.locator('[data-result="2026-12-07|570"]').tap();
  await mp.locator('[data-result="2026-12-07|540"]').tap();
  assert.match(
    await mp.locator("#time-selection").textContent(),
    /09:00–10:00/,
  );
  await mp.locator('[data-date="2026-12-08"]').tap();
  assert.equal(
    await mp.locator("#time-decision-form button[type=submit]").isDisabled(),
    true,
  );
  await mp.locator('[data-result="2026-12-08|1410"]').tap();
  assert.match(
    await mp.locator("#time-selection").textContent(),
    /23:30–24:00/,
  );
  await mp.route("**/api/meetings/*/confirm-time", (r) => r.abort());
  await mp.locator("#time-decision-form button[type=submit]").tap();
  await mp
    .locator("#time-decision-form .error")
    .filter({ hasText: /./ })
    .waitFor();
  assert.match(
    await mp.locator("#time-selection").textContent(),
    /23:30–24:00/,
  );
  await mp.unroute("**/api/meetings/*/confirm-time");
  await mp.locator("#time-decision-form button[type=submit]").tap();
  await mp.locator(".confirmed-time").waitFor();
  assert.equal((await api(host, `/meetings/${n.id}`)).confirmed_end, 1440);
  await mp.screenshot({
    path: "/tmp/moa-time-decision-mobile.png",
    fullPage: true,
  });
  await mp.evaluate(() => scrollTo(0, 0));
  await mp.screenshot({
    path: "/tmp/moa-time-decision-mobile-viewport.png",
    fullPage: false,
  });
  await mp.goto(base + `/#group/${group.id}`);
  const invite = mp.locator(".resource-title [data-action=invite]");
  await invite.waitFor();
  assert.equal(await invite.locator("span").isVisible(), false);
  assert.ok((await invite.boundingBox()).width >= 44);
  await invite.tap();
  await mp.locator("dialog[open]").waitFor();
  await mp.locator("dialog [data-action=close]").click();
  await mp.goto(base + `/#meeting/${n.id}/overview`);
  await mp.locator(".meeting-overview").waitFor();
  assert.equal(await mp.locator(".resource-title [data-action=invite]").count(), 0);
  assert.ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Other participants may inspect names but cannot select or submit a meeting time.
  const vp = await member.newPage();
  await vp.goto(base + `/#meeting/${n.id}/results`);
  await vp.locator(".results-after-decision").waitFor();
  assert.equal(await vp.locator(".result-grid, #time-decision-form").count(), 0);
  assert.equal(await vp.locator("[data-action=edit-time]").count(), 0);
  await api(
    member,
    `/meetings/${n.id}/confirm-time`,
    "POST",
    { date: "2026-12-08", start_min: 540, end_min: 600 },
    403,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS contextual title invitations, 3 steps, place-pending group, drag/reverse/touch/day reset/midnight, inline save, final place preservation, failure retention, participant permissions, mobile overflow",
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
