// Generic HTTPS shortcuts and rendered spacing/hierarchy across all placements.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-shortcuts-"));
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
      DB_PATH: path.join(tmp, "test.db"),
      SESSION_SECRET: "sharing-regression-test-secret-32-characters",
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
    child.once("exit", (c) => reject(Error("server exit " + c)));
  });
  const base = "http://127.0.0.1:" + port;
  browser = await chromium.launch({
    headless: true,
    channel: "chromium",
    args: ["--disable-gpu", "--disable-software-rasterizer"],
  });
  const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    p = await context.newPage(),
    errors = [],
    external = [];
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(base))
      external.push(r.url());
  });
  await p.goto(base);
  await p.getByLabel("이메일", { exact: true }).fill("demo@moa.local");
  await p.getByLabel("비밀번호", { exact: true }).fill("MoaDemo2026!");
  await p.locator(".login form button[type=submit]").click();
  await p.locator("#account-menu").waitFor();
  await p.goto(base + "/#group/1");
  await p.locator(".group-workspace").waitFor();

  await p.locator(".workspace-resources [data-action=add-link]").click();
  await p.locator("#link-form").waitFor();
  assert.equal(await p.locator("#link-form [name=kind]").count(), 0);
  await p
    .locator("#link-form [name=title]")
    .fill("학교 강의 자료와 팀 공동 발표 디자인");
  await p
    .locator("#link-form [name=url]")
    .fill("https://www.seoultech.ac.kr/study");
  await p
    .locator("#link-form [name=description]")
    .fill("서비스 제한 없이 저장한 자료");
  await p.locator("#link-form button[type=submit]").click();
  await p.locator(".group-workspace").waitFor();
  await p
    .getByRole("link", { name: /학교 강의 자료와 팀 공동 발표 디자인/ })
    .waitFor();
  const w = await (await context.request.get(base + "/api/workspace")).json();
  const m = w.meetings.find(
    (m) => m.project_id === 1 && m.status === "collecting",
  );
  assert.ok(m);
  const url = "https://example.edu/" + "long-path-".repeat(18);
  const created = await context.request.post(base + "/api/shortcuts", {
    headers: { "X-Moa-Request": "1" },
    data: {
      scope: "meeting",
      scope_id: m.id,
      title: "약속 준비 자료",
      url,
      description: "이번 약속에서만 공유하는 자료",
    },
  });
  assert.equal(created.status(), 201);
  const paths = [
    ["group/1", ".group-workspace"],
    ["group-links/1", ".link-section"],
    [`meeting/${m.id}/overview`, ".meeting-overview"],
    [`meeting/${m.id}/links`, ".link-section"],
  ];
  for (const [route, selector] of paths) {
    await p.goto(base + "/#" + route);
    await p.locator(selector).first().waitFor();
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 1000 });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${route} overflow ${width}`,
      );
      const metrics = await p.locator(".shortcut-main").evaluateAll((items) =>
        items.map((el) => {
          const icon = el
              .querySelector(".shortcut-icon-box")
              .getBoundingClientRect(),
            txt = el.querySelector(".shortcut-copy").getBoundingClientRect();
          const img = el.querySelector("img");
          return {
            width: icon.width,
            gap: txt.left - icon.right,
            vertical: Math.abs(txt.top - icon.top),
            loaded: !img || (img.complete && img.naturalWidth > 0),
          };
        }),
      );
      assert.ok(metrics.length >= 5, route);
      for (const metric of metrics) {
        assert.equal(metric.width, 36);
        assert.ok(metric.gap >= 12, JSON.stringify(metric));
        assert.ok(metric.vertical <= 3);
        assert.ok(metric.loaded);
      }
      if (route === "group/1" || route.endsWith("/overview")) {
        const sizes = await p.locator(selector).evaluate((el) => ({
          title: parseFloat(getComputedStyle(el.querySelector("h1")).fontSize),
          section: parseFloat(
            getComputedStyle(
              el.querySelector(
                ".workspace-resources h2,.overview-resources h2",
              ),
            ).fontSize,
          ),
          body: parseFloat(
            getComputedStyle(el.querySelector(".shortcut-title")).fontSize,
          ),
        }));
        assert.ok(
          sizes.title > sizes.section && sizes.section > sizes.body,
          JSON.stringify(sizes),
        );
        const divider = await p
          .locator(route === "group/1" ? ".group-tools" : ".overview-resources")
          .evaluate((el) => ({
            left: getComputedStyle(el).borderLeftWidth,
            top: getComputedStyle(el).borderTopWidth,
          }));
        if (width === 1440) assert.equal(divider.left, "1px");
        if (width === 390) assert.equal(divider.top, "1px");
        if (width === 390 || width === 1440)
          await p.screenshot({
            path: `/tmp/moa-shortcuts-${route === "group/1" ? "group" : "overview"}-${width}.png`,
            fullPage: true,
          });
      }
    }
  }
  await p.goto(base + "/#group-links/1");
  const row = p
    .locator(".shortcut-row")
    .filter({ hasText: "학교 강의 자료와 팀 공동 발표 디자인" });
  await row.locator("[data-action=edit-link]").click();
  await p
    .locator("#link-form [name=url]")
    .fill("https://www.figma.com/design/example");
  await p.locator("#link-form button[type=submit]").click();
  await p
    .locator('.shortcut-main[href="https://www.figma.com/design/example"]')
    .waitFor();
  assert.equal(
    await p
      .locator(
        '.shortcut-main[href="https://www.figma.com/design/example"] .shortcut-domain',
      )
      .textContent(),
    "figma.com",
  );
  await p.locator("[data-action=language]").click();
  await p.getByRole("button", { name: "Add shortcut", exact: true }).click();
  await p.locator("#link-form").waitFor();
  assert.equal(await p.locator("#link-form [name=kind]").count(), 0);
  await p
    .getByText("Add any HTTPS link, regardless of service.", { exact: true })
    .waitFor();
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS any HTTPS shortcut create/edit, KO/EN form, four placements, 320/390/768/1440px, icon padding/gaps, loaded assets, heading hierarchy and section dividers; no external requests or JS errors",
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
