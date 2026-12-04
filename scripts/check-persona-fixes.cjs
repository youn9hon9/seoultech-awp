// Reproduces the seven issues found by the three persona reviewers. Isolated DB only.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-persona-fixes-"));
const child = spawn(
  process.execPath,
  [
    "-e",
    "const db=require('./database');require('./scripts/seed-demo')(db);require('./scripts/seed-showcase')(db,'2026-12-02');const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
  ],
  {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      DB_PATH: path.join(tmp, "test.db"),
      SESSION_SECRET: "persona-regression-isolated-secret-longer-than-32",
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
  const invite = await api(
    host,
    "/invites",
    "POST",
    { scope: "meeting", id: 1 },
    201,
  );
  const newcomer = await browser.newContext({
      viewport: { width: 320, height: 760 },
      isMobile: true,
      hasTouch: true,
    }),
    np = await newcomer.newPage();
  np.setDefaultTimeout(12000);
  np.on("pageerror", (e) => errors.push(e.message));
  await np.goto(base + "/#join/" + invite.token);
  await np.locator("#auth-invitation strong").waitFor();
  assert.match(
    await np.locator("#auth-invitation").textContent(),
    /주제 선정 회의/,
  );
  assert.match(
    await np.locator("#auth-invitation").textContent(),
    /고급웹프로그래밍 팀플/,
  );
  await np.locator("[data-action=auth-switch]").click();
  await np.locator("#auth-invitation strong").waitFor();
  await np.getByLabel("이름", { exact: true }).fill("새 참여자");
  await np.getByLabel("이메일", { exact: true }).fill("persona@example.test");
  await np.getByLabel("비밀번호", { exact: true }).fill("PersonaTest123!");
  await np.screenshot({
    path: "/tmp/moa-persona-fixed-invitation.png",
    fullPage: true,
  });
  await np.locator(".login form button[type=submit]").click();
  await np.locator("#join-form").waitFor();
  assert.match(
    await np.locator("#join-form").textContent(),
    /그룹 가입 및 약속 참여/,
  );
  await np.locator("#join-form button").click();
  await np.locator(".meeting-overview").waitFor();
  // Direct time editing and draft survival across view changes, reload, and a new confirmed time.
  await p.goto(base + "/#meeting/4/final");
  await p.locator(".confirmed-panel").waitFor();
  assert.equal(await p.locator(".final-actions [data-tab=results]").count(), 1);
  await p.locator(".final-actions [data-tab=edit-final]").click();
  await p.locator("#final-edit-form").waitFor();
  const draft = "새 장소 <b>초안</b>";
  await p.locator("#final-edit-form [name=name]").fill(draft);
  await p
    .getByRole("button", { name: "확정 시간 변경", exact: true })
    .click();
  await p.locator(".result-grid").waitFor();
  const m = await api(host, "/meetings/4");
  await api(host, "/meetings/4/confirmation", "PATCH", {
    date: m.confirmed_date,
    start_min: 1020,
    end_min: 1080,
    name: m.place_name,
    region: m.place_region,
    description: m.place_description,
    url: m.place_url,
    is_example: !!m.place_is_example,
    reset_origins: true,
    time_revision: m.time_revision,
  });
  await p.goto(base + "/#meeting/4/edit-final");
  await p.locator("#final-edit-form").waitFor();
  assert.equal(
    await p.locator("#final-edit-form [name=name]").inputValue(),
    draft,
  );
  await p.reload();
  await p.locator("#final-edit-form").waitFor();
  assert.equal(
    await p.locator("#final-edit-form [name=name]").inputValue(),
    draft,
  );
  assert.equal(await p.locator("#final-edit-form b").count(), 0);
  await p.locator("#final-edit-form button[type=submit]").click();
  await p
    .getByRole("heading", { name: "약속 정보를 변경했습니다", exact: true })
    .waitFor();
  assert.equal((await api(host, "/meetings/4")).place_name, draft);
  assert.equal((await api(host, "/meetings/4")).confirmed_start, 1020);
  await p.goto(base + "/#meeting/4/edit-final");
  await p.locator("#final-edit-form [name=name]").fill("버릴 초안");
  await p.locator("[data-action=discard-place-edit]").click();
  await p.locator(".confirmed-panel").waitFor();
  await p.locator(".final-actions [data-tab=edit-final]").click();
  await p.locator("#final-edit-form").waitFor();
  assert.equal(
    await p.locator("#final-edit-form [name=name]").inputValue(),
    draft,
  );
  await p.screenshot({
    path: "/tmp/moa-persona-fixed-place.png",
    fullPage: true,
  });
  const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      storageState: await host.storageState(),
    }),
    mp = await mobile.newPage();
  mp.setDefaultTimeout(12000);
  mp.on("pageerror", (e) => errors.push(e.message));
  await mp.goto(base + "/#presets");
  await mp.locator(".schedule-list-row").first().waitFor();
  assert.equal(await mp.locator(".schedule-week").isVisible(), false);
  assert.ok(
    await mp
      .locator(".schedule-list-row")
      .filter({ hasText: "고급웹프로그래밍" })
      .first()
      .isVisible(),
  );
  assert.ok(
    await mp
      .locator(".schedule-list-row")
      .filter({ hasText: "팀플 자료 정리" })
      .isVisible(),
  );
  await mp.screenshot({
    path: "/tmp/moa-persona-fixed-schedule.png",
    fullPage: true,
  });
  await mp.locator("[data-action=schedule-view][data-view=week]").tap();
  assert.equal(await mp.locator(".schedule-week").isVisible(), true);
  await mp.locator("[data-action=schedule-view][data-view=list]").tap();
  await mp
    .locator(".schedule-list-row")
    .filter({ hasText: "팀플 자료 정리" })
    .tap();
  await mp.locator("#entry-form").waitFor();
  await mp.locator("dialog [data-action=close]").tap();
  await mp.goto(base + "/#meeting/1/availability");
  await mp.locator("[data-slot].shown").first().waitFor();
  const late = mp.locator('[data-slot="2026-12-07|1140"]');
  await late.scrollIntoViewIfNeeded();
  await late.tap();
  const nav = await mp.locator(".date-picker").boundingBox();
  assert.ok(nav.y >= 0 && nav.y + nav.height < 844);
  assert.ok(
    await mp.locator(".date-picker button.active").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
      );
    }),
  );
  await mp.locator('[data-date="2026-12-08"]').tap();
  assert.equal(
    await mp.locator('[data-date="2026-12-08"]').getAttribute("aria-pressed"),
    "true",
  );
  const noteBeforeGrid = await mp.evaluate(() => {
    const note = document.querySelector(".availability-sharing-note");
    const grid = document.querySelector(".availability-wrap");
    return !!(note && grid && (note.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  assert.ok(noteBeforeGrid);
  const submit = await mp.locator("[data-action=submit-slots]").boundingBox();
  assert.ok(submit.y + submit.height <= 844);
  await mp.screenshot({
    path: "/tmp/moa-persona-fixed-sticky-date.png",
    fullPage: false,
  });
  await mp.evaluate(() => scrollTo(0, 0));
  await mp.locator(".preset-options summary").tap();
  await mp.locator("[data-action=copy-preset]").tap();
  await mp.locator("dialog button[type=submit]").tap();
  await mp
    .locator("#toast.visible")
    .filter({ hasText: /응답 초안/ })
    .waitFor();
  assert.equal(
    await mp
      .locator("#toast")
      .evaluate((el) => getComputedStyle(el).pointerEvents),
    "none",
  );
  const toast = await mp.locator("#toast").boundingBox(),
    action = await mp.locator(".sticky-actions").boundingBox();
  assert.ok(
    toast.y + toast.height <= action.y,
    JSON.stringify({ toast, action }),
  );
  await mp.screenshot({
    path: "/tmp/moa-persona-fixed-toast.png",
    fullPage: false,
  });
  await mp.locator("[data-action=submit-slots]").tap({ timeout: 1000 });
  await mp
    .getByRole("heading", { name: "시간 응답을 제출했습니다", exact: true })
    .waitFor();
  await require("./helpers/language.cjs")(mp);
  await mp
    .getByRole("heading", { name: "Availability submitted", exact: true })
    .waitFor();
  for (const width of [320, 390]) {
    await mp.setViewportSize({ width, height: 844 });
    await mp.goto(base + "/#presets");
    await mp.locator(".schedule-list-row").first().waitFor();
    assert.ok(
      await mp.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS all seven persona regressions: invite context, explicit acceptance, retained/cancelled/saved place drafts, direct time action, mobile readable schedule/list toggle, pinned date/disclosure, toast-free immediate submit, KO/EN/320px",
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
