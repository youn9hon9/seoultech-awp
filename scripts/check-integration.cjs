// Integration regressions for PM, designer, orchestrator and developer QA. Isolated database only.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const assert = require("node:assert/strict");
const { chromium } = require(path.join(root, "node_modules/playwright"));
const tmp = fs.mkdtempSync("/tmp/moa-dev-probe-");
const out = {};
const child = spawn(
  process.execPath,
  [
    "-e",
    "const db=require('./database');require('./scripts/seed-demo')(db);const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      DB_PATH: path.join(tmp, "qa.db"),
      SESSION_SECRET: "developer-qa-isolated-secret-over-32-chars",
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
    child.once("exit", (c) => reject(Error("server exit " + c)));
  });
  browser = await chromium.launch({
    headless: true,
    channel: "chromium",
    args: ["--disable-gpu", "--disable-software-rasterizer"],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const base = "http://127.0.0.1:" + port;
  await p.goto(base);
  await p.getByLabel("이메일", { exact: true }).fill("demo@moa.local");
  await p.getByLabel("비밀번호", { exact: true }).fill("MoaDemo2026!");
  await p.locator(".login form button[type=submit]").click();
  await p.locator("#account-menu").waitFor();
  const api = async (url, method = "GET", data) => {
    const r = await context.request.fetch(base + "/api" + url, {
      method,
      data,
      headers: { "X-Moa-Request": "1" },
    });
    return { status: r.status(), body: await r.json() };
  };
  const goto = async (hash, selector) => {
    await p.goto(base + "/" + hash);
    await p.locator(selector).first().waitFor();
  };
  const workspace = (await api("/workspace")).body;
  const meeting =
    workspace.meetings.find((m) => m.name === "주제 선정 회의") ||
    workspace.meetings.find((m) => m.status === "collecting");

  // A candidate-window reset leaves a same-version local draft containing hidden cells.
  await goto("#meeting/" + meeting.id + "/availability", "[data-slot]");
  const slots = await p
    .locator("[data-slot]")
    .evaluateAll((nodes) => [
      nodes[0].dataset.slot,
      nodes[nodes.length - 1].dataset.slot,
    ]);
  await p.locator('[data-slot="' + slots[0] + '"]').click();
  await p.locator('[data-slot="' + slots[1] + '"]').click();
  const newEnd = new Date(Date.parse(meeting.end_date) - 86400000)
    .toISOString()
    .slice(0, 10);
  const reset = await api("/meetings/" + meeting.id, "PATCH", {
    name: meeting.name,
    start_date: meeting.start_date,
    end_date: newEnd,
    day_start: meeting.day_start,
    day_end: meeting.day_end,
    reset_responses: true,
  });
  await p.reload();
  await p.locator("[data-slot]").first().waitFor();
  const draft = await p.evaluate(() => ({
    selected: [...selectedSlots],
    visibleSelected: document.querySelectorAll(
      '[data-slot][aria-pressed="true"]',
    ).length,
    count: document.querySelector("#selection-count").textContent,
    revision: state.meeting.time_revision,
  }));
  assert.deepEqual(draft.selected, []);
  assert.equal(draft.revision, meeting.time_revision + 1);
  await p.locator('[data-slot="' + slots[0] + '"]').click();
  const submitted = p.waitForResponse(
    (r) => r.url().endsWith("/response") && r.request().method() === "PUT",
  );
  await p.locator('[data-action="submit-slots"]').click();
  const response = await submitted;
  assert.equal(response.status(), 200);
  out.hiddenDraft = {
    reset: reset.status,
    beforeRevision: meeting.time_revision,
    after: draft,
    submitStatus: response.status(),
    message: await response.json(),
  };

  // An old tab can silently restore an answer after the host starts a new collection.
  const oldRevision = (await api("/meetings/" + meeting.id)).body.time_revision;
  await api("/meetings/" + meeting.id + "/reopen", "POST", {
    reset_decisions: true,
  });
  const staleSubmit = await api(
    "/meetings/" + meeting.id + "/response",
    "PUT",
    {
      time_revision: oldRevision,
      slots: [{ date: meeting.start_date, minute: meeting.day_start }],
    },
  );
  assert.equal(staleSubmit.status, 409);
  assert.equal((await api("/meetings/" + meeting.id)).body.my_response, false);
  out.staleResponse = {
    oldRevision,
    currentRevision: (await api("/meetings/" + meeting.id)).body.time_revision,
    staleSubmit,
    stored: (await api("/meetings/" + meeting.id)).body.my_slots,
  };

  // A late failed request replaces a newer successful route.
  let delayedRoute;
  let reachedResolve;
  const reached = new Promise((resolve) => (reachedResolve = resolve));
  await p.route("**/api/meetings/999999", (route) => {
    delayedRoute = route;
    reachedResolve();
  });
  await p.evaluate(() => (location.hash = "#meeting/999999/overview"));
  await reached;
  await p.evaluate(() => (location.hash = "#presets"));
  await p.locator(".schedule-week").waitFor();
  const beforeTitle = await p.locator("#app h1").textContent();
  await delayedRoute.fulfill({
    status: 404,
    contentType: "application/json",
    body: JSON.stringify({ message: "약속을 찾을 수 없습니다." }),
  });
  await p.waitForTimeout(100);
  assert.equal(await p.locator("#app h1").textContent(), beforeTitle);
  out.lateRoute = {
    beforeTitle,
    afterTitle: await p.locator("#app h1").textContent(),
    hash: await p.evaluate(() => location.hash),
  };
  await p.unroute("**/api/meetings/999999");

  // Cancel a pending save, then open another event editor. The old save closes the new one.
  await p.reload();
  await p.locator(".schedule-week").waitFor();
  let saveRoute;
  let saveResolve;
  const saveReached = new Promise((resolve) => (saveResolve = resolve));
  await p.route("**/api/presets/*/entries", (route) => {
    if (route.request().method() === "POST") {
      saveRoute = route;
      saveResolve();
    } else route.continue();
  });
  await p.locator('.timetable-toolbar [data-action="add-entry"]').click();
  await p.locator('#entry-form [name="title"]').fill("첫 저장");
  await p.locator('#entry-form button[type="submit"]').click();
  await saveReached;
  await p.keyboard.press("Escape");
  await p.locator("dialog").waitFor({ state: "hidden" });
  await p.locator('.timetable-toolbar [data-action="add-entry"]').click();
  await p.locator('#entry-form [name="title"]').fill("작성 중인 새 일정");
  const secondBefore = await p
    .locator('#entry-form [name="title"]')
    .inputValue();
  await saveRoute.continue();
  await p.getByText("일정을 저장했습니다.", { exact: true }).waitFor();
  assert.equal(
    await p.locator("#entry-form [name=title]").inputValue(),
    secondBefore,
  );
  assert.equal(await p.locator("dialog").evaluate((d) => d.open), true);
  await p.unroute("**/api/presets/*/entries");
  const entries = (await api("/presets")).body.flatMap((p) => p.entries);
  out.lateModal = {
    secondBefore,
    dialogOpen: await p.locator("dialog").evaluate((d) => d.open),
    newInputStillPresent: await p.locator('#entry-form [name="title"]').count(),
    firstSaved: entries.some((e) => e.title === "첫 저장"),
    secondSaved: entries.some((e) => e.title === "작성 중인 새 일정"),
  };
  await p.locator("#entry-form button[type=submit]").click();
  await p.locator("dialog").waitFor({ state: "hidden" });
  assert.ok(
    (await api("/presets")).body
      .flatMap((p) => p.entries)
      .some((e) => e.title === secondBefore),
  );

  // Mobile dense schedules remain reachable as full-width list rows.
  const preset = (await api("/presets")).body[0];
  for (let i = 0; i < 3; i++)
    await api("/presets/" + preset.id + "/entries", "POST", {
      title: "겹친 일정 " + i,
      weekday: 6,
      start_min: 540,
      end_min: 600,
      place: "",
    });
  const mobile = await browser.newContext({
    viewport: { width: 320, height: 760 },
    isMobile: true,
    hasTouch: true,
    storageState: await context.storageState(),
  });
  const mp = await mobile.newPage();
  mp.on("pageerror", (e) => errors.push(e.message));
  await mp.goto(base + "/#presets");
  await mp.locator("[data-action=schedule-view][data-view=list]").click();
  assert.equal(
    await mp.locator(".schedule-list").evaluate((d) => d.open),
    true,
  );
  const row = mp
    .locator(".schedule-list-row")
    .filter({ hasText: "겹친 일정 1" });
  await row.scrollIntoViewIfNeeded();
  assert.ok((await row.boundingBox()).width > 240);
  await row.click();
  await mp.locator("#entry-form").waitFor();
  assert.equal(
    await mp.locator("#entry-form [name=title]").inputValue(),
    "겹친 일정 1",
  );
  await mp.locator("dialog [data-action=close]").click();
  await mp.goto(base + "/#meeting/" + meeting.id + "/availability");
  await mp.locator("[data-slot].shown").first().click();
  assert.equal(await mp.locator(".step-nav").isVisible(), false);
  await mp.locator("[data-action=toggle-steps]").click();
  assert.equal(await mp.locator(".step-nav").isVisible(), true);
  await mp.locator("[data-action=toggle-steps]").click();
  const summary = await mp.locator(".selection-summary").boundingBox();
  assert.ok(summary.y >= 0 && summary.y + summary.height <= 760);
  assert.match(await mp.locator("#selection-count").textContent(), /1개/);
  assert.match(await mp.locator("#draft-status").textContent(), /미제출/);
  assert.ok(
    await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await mp.screenshot({
    path: "/tmp/moa-integrated-mobile-selection.png",
    fullPage: false,
  });
  await mp.goto(base + "/#meeting/" + meeting.id + "/time-form");
  await mp.locator("#time-decision-form").waitFor();
  assert.ok(mp.url().endsWith("/results"));
  assert.equal(
    await mp.locator('input[type="time"], input[type="date"]').count(),
    0,
  );
  await mp.locator("[data-result].shown").nth(2).tap();
  await mp.locator("[data-result].shown").nth(1).tap();
  assert.match(
    await mp.locator("#time-selection").textContent(),
    /09:30–10:30/,
  );
  await mp.route("**/api/meetings/*/confirm-time", (r) => r.abort());
  await mp.locator("#time-decision-form button[type=submit]").tap();
  await mp
    .locator("#time-decision-form .error")
    .filter({ hasText: /./ })
    .waitFor();
  assert.match(
    await mp.locator("#time-selection").textContent(),
    /09:30–10:30/,
  );
  await mp.unroute("**/api/meetings/*/confirm-time");
  await mp.screenshot({
    path: "/tmp/moa-integrated-mobile-error.png",
    fullPage: false,
  });
  await mp.locator("[data-action=language]").click();
  await mp.getByRole("heading", { name: "Availability" }).waitFor();
  assert.ok(!(await mp.locator("main").textContent()).includes("departure"));
  await mp.screenshot({
    path: "/tmp/moa-integrated-english-response.png",
    fullPage: false,
  });
  await mobile.close();

  // Host-transfer UI changes only this resource and keeps the previous host as a member.
  await goto(
    "#group-members/" + meeting.project_id,
    "[data-action=transfer-host]",
  );
  await p.locator("[data-action=transfer-host]").click();
  const newHost = await p.locator("dialog select[name=user_id]").inputValue();
  await p.locator("dialog [name=confirm]").check();
  await p.locator("dialog button[type=submit]").click();
  await p.locator("dialog").waitFor({ state: "hidden" });
  assert.equal(
    (await api("/projects/" + meeting.project_id)).body.owner_id,
    Number(newHost),
  );
  assert.equal(await p.locator("[data-action=transfer-host]").count(), 0);
  assert.equal(
    (await api("/meetings/" + meeting.id)).body.host_id,
    meeting.host_id,
  );
  assert.deepEqual(errors, []);
  out.mobile =
    "PASS selection summary, compact steps, dense event list, field errors, English copy, 320px overflow";
  out.hostTransfer = "PASS scoped transfer and former-host controls";
  out.pageErrors = errors;
  console.log(JSON.stringify(out, null, 2));
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    fs.writeFileSync(
      "/tmp/moa-integration-results.json",
      JSON.stringify(out, null, 2),
    );
    if (browser) await browser.close();
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
