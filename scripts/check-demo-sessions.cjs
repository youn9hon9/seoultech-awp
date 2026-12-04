// Browser checks use a private server and a fresh normal database.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-demo-browser-"));
// The expiry hook exists only in this disposable test process, never in server.js.
const child = spawn(
  process.execPath,
  [
    "-e",
    `const app=require('./server');app.post('/__test/expire',(req,res)=>{app.locals.demoSessions.sweep(Date.now()+31*60000);res.json({ok:true})});const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));`,
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      DB_PATH: path.join(tmp, "normal.db"),
      SESSION_SECRET: "visitor-browser-test-secret-more-than-thirty-two",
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
  const a = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    b = await browser.newContext(),
    normal = await browser.newContext();
  const p = await a.newPage(),
    q = await b.newPage(),
    n = await normal.newPage(),
    errors = [];
  for (const page of [p, q, n]) {
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
  }
  const workspace = async (c) =>
    (await c.request.get(base + "/api/workspace")).json();
  const start = async (page) => {
    await page.goto(base);
    await page.locator("[data-action=demo-login]").click();
    await page.locator(".demo-session-note").waitFor();
  };
  // The utility opens a choice, rather than changing the language immediately.
  await p.goto(base);
  const languageButton = p.getByRole("button", {
    name: "Language",
    exact: true,
  });
  await languageButton.waitFor();
  assert.equal(
    await languageButton.locator("img").getAttribute("src"),
    "/images/globe.svg",
  );
  assert.equal(
    await languageButton.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  await languageButton.focus();
  await p.keyboard.press("Enter");
  await p.locator(".language-menu[open]").waitFor();
  assert.equal(await p.locator("html").getAttribute("lang"), "ko");
  assert.equal(
    await p.locator("[data-language=ko]").getAttribute("aria-pressed"),
    "true",
  );
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".language-menu[open]").count(), 0);
  assert.equal(
    await languageButton.evaluate((el) => el === document.activeElement),
    true,
  );
  await languageButton.click();
  await p.locator("h1").click();
  assert.equal(await p.locator(".language-menu[open]").count(), 0);
  await p.locator("[data-action=auth-switch]").click();
  await p.locator("[name=name]").fill("입력 유지 확인");
  await p.locator("[name=email]").fill("language@example.test");
  await require("./helpers/language.cjs")(p, "en");
  await p
    .getByRole("heading", { name: "Create an account", exact: true })
    .waitFor();
  assert.equal(await p.locator("[name=name]").inputValue(), "입력 유지 확인");
  assert.equal(
    await p.locator("[name=email]").inputValue(),
    "language@example.test",
  );
  await p.reload();
  await p.getByRole("button", { name: "Language", exact: true }).waitFor();
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  for (const width of [320, 390]) {
    await p.setViewportSize({ width, height: 844 });
    await p.locator("[data-action=language]").click();
    const box = await p.locator(".language-options").boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width);
    await p.keyboard.press("Escape");
  }
  await require("./helpers/language.cjs")(p, "ko");
  await p.setViewportSize({ width: 1440, height: 1000 });
  await start(p);
  await start(q);
  const initial = await workspace(a),
    other = await workspace(b);
  assert.equal(initial.meetings.length, 8);
  for (const width of [1440, 320]) {
    await p.setViewportSize({ width, height: 844 });
    await p.locator("[data-action=language]").click();
    const option = p.locator("[data-action=set-language][data-language=en]");
    const box = await option.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width);
    assert.ok(
      await option.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          ),
        );
      }),
      "Language options must not be covered by the page toolbar",
    );
    await p.screenshot({ path: `/tmp/moa-language-menu-${width}.png` });
    await p.keyboard.press("Escape");
  }
  await p.setViewportSize({ width: 1440, height: 1000 });

  assert.match(
    await p.locator("#account-menu summary").textContent(),
    /데모 사용자/,
  );
  assert.deepEqual(await p.locator(".history a").allTextContents(), [
    "고급웹프로그래밍 팀플",
    "동아리 운영",
    "디자인 스터디",
    "캡스톤디자인 3조",
    "토익 스터디",
  ]);
  await p.goto(base + "/#groups");
  await p.locator(".directory-row").first().waitFor();
  assert.deepEqual(await p.locator(".directory-row strong").allTextContents(), [
    "고급웹프로그래밍 팀플",
    "동아리 운영",
    "디자인 스터디",
    "캡스톤디자인 3조",
    "토익 스터디",
  ]);
  await p.screenshot({ path: "/tmp/moa-demo-scenarios.png", fullPage: true });
  await p.goto(base + "/#group/2");
  await p.locator(".place-pending").waitFor();
  assert.equal(await p.locator(".place-pending .open-meeting").count(), 2);
  assert.equal(await p.locator(".active-meetings").count(), 1);
  assert.ok(await p.locator(".active-meetings").evaluate(el => el.compareDocumentPosition(document.querySelector(".upcoming-meetings")) & Node.DOCUMENT_POSITION_FOLLOWING));
  assert.equal(await p.locator(".place-pending .response-needed").count(), 0);
  assert.equal(await p.locator(".place-pending .meeting-status").count(), 2);
  assert.equal(await p.locator(".active-meetings .nearest-label").count(), 0);
  assert.equal(await p.locator(".place-pending .meeting-status").first().textContent(), "장소 조율 중");
  assert.equal(await p.locator(".upcoming-meetings .empty").textContent(), "다가오는 약속 없음");
  assert.equal(await p.locator(".upcoming-meetings .mini-calendar").count(), 1);
  assert.equal(await p.locator(".timezone-note").count(), 0);
  await p.goto(base + "/#group/1");
  await p.locator(".time-pending").waitFor();
  assert.equal(await p.locator(".time-pending .meeting-list-row progress").count(), 1);
  assert.equal(await p.locator(".time-pending .meeting-response-mini small").count(), 1);
  assert.equal(await p.locator(".time-pending .meeting-status").count(), 1);
  assert.ok(await p.locator(".time-pending .response-needed").count());
  assert.equal(await p.locator(".upcoming-meetings .meeting-list-row").count(), 1);
  assert.equal(await p.locator(".next-meeting .meeting-status").count(), 0);
  assert.equal(await p.locator(".next-meeting .nearest-label").count(), 1);
  await p.goto(base + "/#group/2");
  await p.locator(".place-pending").waitFor();
  await p.goto(base + "/#meeting/12/results");
  await p.locator(".result-grid").waitFor();
  assert.equal(await p.locator("#time-decision-form").count(), 0);
  await p.goto(base + "/#group/6");
  await p.getByRole("heading", { name: "토익 스터디", exact: true }).waitFor();
  assert.equal(await p.locator(".open-meeting").count(), 0);
  assert.equal(await p.locator(".people-list li").count(), 1);

  assert.notEqual(initial.demo.namespace, other.demo.namespace);
  assert.equal(
    (await a.cookies()).find((c) => c.name === "connect.sid").expires,
    -1,
  );
  await p.goto(base + "/#group/1");
  await p.locator("[data-action=edit-project]").click();
  await p.locator("dialog input[name=name]").fill("내 체험에서만 수정한 그룹");
  await p.locator("dialog button[type=submit]").click();
  await p
    .getByRole("heading", { name: "내 체험에서만 수정한 그룹", exact: true })
    .waitFor();
  await p.reload();
  await p
    .getByRole("heading", { name: "내 체험에서만 수정한 그룹", exact: true })
    .waitFor();
  const tab = await a.newPage();
  await tab.goto(base + "/#group/1");
  await tab
    .getByRole("heading", { name: "내 체험에서만 수정한 그룹", exact: true })
    .waitFor();
  await tab.close();
  await q.goto(base + "/#group/1");
  await q
    .getByRole("heading", { name: "고급웹프로그래밍 팀플", exact: true })
    .waitFor();
  const meeting = initial.meetings.find(
    (m) => m.name === "주제 선정 회의",
  );
  await p.goto(base + `/#meeting/${meeting.id}/availability`);
  await p.locator("[data-slot]").first().click();
  const draft = await p.evaluate(() =>
    Object.keys(sessionStorage).find((k) => k.startsWith("moa-draft:demo:")),
  );
  assert.ok(draft.includes(initial.demo.namespace));
  await p.evaluate(() =>
    sessionStorage.setItem("moa-draft:999:1", "unrelated normal draft"),
  );
  await p.reload();
  await p.locator("[data-slot]").first().waitFor();
  assert.equal(
    await p.evaluate((k) => sessionStorage.getItem(k) !== null, draft),
    true,
  );
  await p.locator("#account-menu summary").click();
  assert.equal(
    await p.getByRole("button", { name: "데모 초기화", exact: true }).count(),
    0,
  );
  await p.getByRole("button", { name: "체험 종료", exact: true }).click();
  await p.locator("[data-action=demo-login]").waitFor();
  assert.equal(await p.evaluate((k) => sessionStorage.getItem(k), draft), null);
  assert.equal(
    await p.evaluate(() => sessionStorage.getItem("moa-draft:999:1")),
    "unrelated normal draft",
  );
  assert.equal((await a.request.get(base + "/api/workspace")).status(), 401);
  assert.equal((await workspace(b)).demo.namespace, other.demo.namespace);
  await p.locator("[data-action=demo-login]").click();
  await p.locator("#account-menu").waitFor();
  const fresh = await workspace(a);
  assert.notEqual(fresh.demo.namespace, initial.demo.namespace);
  assert.equal(
    fresh.projects.find((g) => g.id === 1).name,
    "고급웹프로그래밍 팀플",
  );
  assert.equal(fresh.meetings.length, 8);
  // Normal users live in a separate persistent DB, even with the same numeric ID.
  assert.equal(
    (
      await normal.request.post(base + "/api/register", {
        headers: { "X-Moa-Request": "1" },
        data: {
          name: "일반 사용자",
          email: "browser@example.test",
          password: "NormalPassword123!",
        },
      })
    ).status(),
    201,
  );
  assert.equal(
    (
      await normal.request.post(base + "/api/login", {
        headers: { "X-Moa-Request": "1" },
        data: { email: "browser@example.test", password: "NormalPassword123!" },
      })
    ).status(),
    200,
  );
  assert.equal(
    (
      await normal.request.post(base + "/api/projects", {
        headers: { "X-Moa-Request": "1" },
        data: { name: "일반 계정 그룹" },
      })
    ).status(),
    201,
  );
  await n.goto(base + "/#group/1");
  await n
    .getByRole("heading", { name: "일반 계정 그룹", exact: true })
    .waitFor();
  assert.equal(await n.locator(".demo-session-note").count(), 0);
  for (const width of [320, 390, 1440]) {
    await p.setViewportSize({ width, height: 900 });
    await p.goto(base + "/#group/1");
    await p.locator(".group-workspace").waitFor();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await p.screenshot({ path: "/tmp/moa-visitor-desktop.png", fullPage: true });
  await require("./helpers/language.cjs")(p);
  await p
    .locator(".demo-session-note")
    .filter({ hasText: "Temporary demo" })
    .waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: "/tmp/moa-visitor-mobile.png", fullPage: true });
  await p.locator(".menu-button").click();
  await p.locator("#account-menu summary").click();
  await p.getByRole("button", { name: "End demo", exact: true }).waitFor();
  await p.locator("[data-action=collapse]").click();
  await a.request.post(base + "/__test/expire");
  await p.goto(base + "/#group/2");
  await p.locator("[data-action=demo-login]").waitFor();
  assert.equal((await a.request.get(base + "/api/projects/1")).status(), 401);
  await n.reload();
  await n
    .getByRole("heading", { name: "일반 계정 그룹", exact: true })
    .waitFor();
  assert.equal((await workspace(normal)).demo, null);
  await q.reload();
  await q.locator("[data-action=demo-login]").waitFor();
  await start(p);
  assert.equal((await workspace(a)).meetings.length, 8);
  assert.deepEqual(errors, []);
  console.log(
    "PASS visitor isolation, UI edits + refresh + shared-cookie tab, per-demo drafts, End demo + clean restart, expiry, normal account persistence, KO/EN, 320/390/1440px, no JS errors",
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
