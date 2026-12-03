// Compare the new binder with the prior escaped-string rendering algorithm.
// This unsafe reference exists only in the test browser, using curated fixture data.
const { chromium } = require("playwright"),
  { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-r11-layout-"));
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
      SESSION_SECRET: "r11-layout-test-secret-longer-than-32-characters",
      NODE_ENV: "test",
    },
  },
);
const reference = `window.MoaView={bindValue(value=''){const el=document.createElement('span');el.textContent=String(value??'');return el.innerHTML.replaceAll('"','&quot;').replaceAll("'",'&#39;')},render(target,markup){target.innerHTML=markup},append(target,markup){target.insertAdjacentHTML('beforeend',markup)}};`;
let browser;
(async () => {
  const port = await new Promise((resolve, reject) => {
    child.stdout.on("data", (b) => {
      const m = b.toString().match(/READY:(\d+)/);
      if (m) resolve(m[1]);
    });
    child.once("error", reject);
    child.once("exit", (c) => reject(Error("Server exit " + c)));
  });
  const base = "http://127.0.0.1:" + port;
  browser = await chromium.launch({
    headless: true,
    channel: "chromium",
    args: ["--disable-gpu", "--disable-software-rasterizer"],
  });
  const snapshots = new Map(),
    errors = [];
  for (const mode of ["reference", "current"]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    if (mode === "reference")
      await context.route("**/js/dom-view.js", (r) =>
        r.fulfill({ contentType: "application/javascript", body: reference }),
      );
    await context.request.post(base + "/api/login", {
      headers: { "X-Moa-Request": "1" },
      data: { email: "demo@moa.local", password: "MoaDemo2026!" },
    });
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
    const routes = [
      ["group/1", ".group-workspace"],
      ["meeting/1/overview", ".meeting-overview"],
      ["meeting/1/members", ".members-list"],
      ["presets", ".schedule-week"],
      ["meeting/1/availability", ".availability-wrap"],
    ];
    for (const width of [390, 1440]) {
      await p.setViewportSize({ width, height: 1000 });
      for (const [route, selector] of routes) {
        await p.goto(base + "/#" + route);
        await p.locator(selector).waitFor();
        await p.evaluate(() => document.fonts.ready);
        await p.evaluate(() => window.scrollTo(0, 0));
        const shot = await p.screenshot({
            fullPage: true,
            animations: "disabled",
          }),
          key = width + ":" + route;
        if (mode === "reference") snapshots.set(key, shot);
        else if (!shot.equals(snapshots.get(key))) {
          fs.writeFileSync(
            "/tmp/moa-r11-layout-before.png",
            snapshots.get(key),
          );
          fs.writeFileSync("/tmp/moa-r11-layout-after.png", shot);
          assert.fail("Rendering pixels changed: " + key);
        }
      }
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS pixel-identical group, overview, participants, timetable and availability at 390/1440px; previous escaped rendering vs textContent/value binding",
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
