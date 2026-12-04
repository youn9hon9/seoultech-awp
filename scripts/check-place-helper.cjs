const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-helper-ui-"));
  const child = spawn(
    process.execPath,
    [
      "-e",
      "const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
    ],
    {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env,
        DB_PATH: path.join(temp, "test.db"),
        SESSION_SECRET: "helper-ui-test-only-secret-at-least-32-characters",
        NODE_ENV: "test",
        RENDER: "",
        GOOGLE_OAUTH_CLIENT_ID: "",
        GOOGLE_MAPS_API_KEY: "",
        GOOGLE_MAPS_BROWSER_API_KEY: "",
        GEMINI_API_KEY: "",
      },
    },
  );
  let browser;
  try {
    const port = await new Promise((resolve, reject) => {
      child.stdout.on("data", (b) => {
        const m = b.toString().match(/READY:(\d+)/);
        if (m) resolve(m[1]);
      });
      child.on("error", reject);
      child.on("exit", (code) => reject(new Error("Server exited " + code)));
      child.stderr.on("data", (b) => process.stderr.write(b));
    });
    browser = await chromium.launch({
      headless: true,
      channel: "chromium",
      args: ["--disable-gpu", "--disable-software-rasterizer"],
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    page.setDefaultTimeout(10000);
    // Mock only the SDK; the real DOM, selection state and API remain under test.
    await page.route("**/app-config.js", (r) =>
      r.fulfill({
        contentType: "application/javascript",
        body: 'window.APP_CONFIG={googleMapsBrowserKey:"test-browser",googleMapId:"DEMO_MAP_ID"};',
      }),
    );
    await page.route("https://maps.googleapis.com/maps/api/js?*", (r) =>
      r.fulfill({
        contentType: "application/javascript",
        body: `window.google={maps:{importLibrary:async()=>({}),LatLngBounds:class{extend(){}},Map:class{constructor(el){this.el=el;}setCenter(){}setZoom(){}fitBounds(){}addListener(){}},marker:{AdvancedMarkerElement:class{constructor(o){this.position=o.position;this.el=document.createElement('button');this.el.type='button';this.el.append(o.content);o.map.el.append(this.el);}addListener(type,fn){this.el.addEventListener(type,fn);}set map(v){if(v===null)this.el.remove();}}},event:{clearInstanceListeners(){}}}};window.moaMapsReady();`,
      }),
    );
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const base = `http://127.0.0.1:${port}`;
    await page.goto(base);
    await page.locator("[data-action=demo-login]").click();
    await page.locator("#account-menu").waitFor();
    const workspace = await page.evaluate(() =>
      fetch("/api/workspace").then((r) => r.json()),
    );
    const user = await page.evaluate(() =>
      fetch("/api/me").then((r) => r.json()),
    );
    const meeting = workspace.meetings.find(
      (m) => m.status === "origins" && m.host_id === user.user.id,
    );
    assert.ok(meeting);
    await page.goto(base + `/#meeting/${meeting.id}/place`);
    await page.locator("#place-map .venue-map-pin").first().waitFor();
    await page.locator("#place-map .venue-map-pin").first().click();
    assert.match(await page.locator("#place-query").inputValue(), /독수리다방/);
    await page.locator("#open-place-helper").click();
    await page
      .getByRole("button", { name: "도우미 시작", exact: true })
      .click();
    await page.locator("#helper-origin-search").waitFor();
    await page
      .locator("#helper-origin-search [name=address]")
      .fill("마포중앙도서관");
    await page.getByRole("button", { name: "주소 찾기", exact: true }).click();
    await page.locator("#helper-point-form").waitFor();
    assert.equal(
      await page.locator("#helper-point-form select option").count(),
      1,
    );
    await page
      .getByRole("button", { name: "내 출발지로 사용", exact: true })
      .click();
    await page.locator(".helper-origin").waitFor();
    await page
      .getByRole("button", { name: "만남 지역 추천받기", exact: true })
      .click();
    await page.locator(".helper-area").first().waitFor();
    assert.match(
      await page.locator("#place-helper-content").innerText(),
      /데모 참여자/,
    );
    await page
      .locator("#helper-space-search [name=needs]")
      .fill('<img src=x onerror="window.injected=true">');
    await page
      .getByRole("button", { name: "웹에서 공간 추천받기", exact: true })
      .click();
    await page.locator(".helper-venue").waitFor();
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.match(await page.locator(".helper-venue").innerText(), /실제 장소/);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "overflow at " + width,
      );
      await page.screenshot({
        path: `/tmp/moa-place-helper-${width}.png`,
        fullPage: true,
      });
    }
    await page
      .getByRole("button", { name: "지도에서 선택", exact: true })
      .click();
    assert.match(
      await page.locator("#place-form [name=name]").inputValue(),
      /독수리다방/,
    );
    assert.equal(
      await page.locator("#place-form [name=is_example]").isChecked(),
      false,
    );
    await page.reload();
    await page.locator("#open-place-helper").click();
    await page.locator(".helper-venue").waitFor();
    await page
      .getByRole("button", { name: "내 출발지 삭제", exact: true })
      .click();
    await page.locator(".helper-origin").waitFor({ state: "detached" });
    assert.equal(await page.locator(".helper-area").count(), 0);
    await page
      .getByRole("button", { name: "도우미 종료", exact: true })
      .click();
    await page
      .getByRole("button", { name: "삭제하고 종료", exact: true })
      .click();
    await page
      .getByRole("button", { name: "도우미 시작", exact: true })
      .waitFor();
    await page.locator("#close-place-helper").click();
    await page.locator("#place-form [name=name]").fill("직접 정한 도서관");
    await page.locator("#place-form button[type=submit]").click();
    await page
      .getByRole("heading", { name: "약속이 확정되었습니다", exact: true })
      .waitFor();
    await page.locator("#final-place-map .place-map-canvas").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS optional helper dialog, exact address selection, private origin removal, region ranking, web-search demo labels, venue selection without auto-confirming, refresh persistence, stop/delete, direct place confirmation, 320/390/1440px",
    );
  } finally {
    if (browser) await browser.close();
    const ended = once(child, "exit");
    child.kill();
    await ended;
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
