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
    const evidenceFixture = {
      name: '검증 장소', address: '공개 테스트 주소', id:'verified-venue', latitude:37.56, longitude:126.94, url:'https://maps.google.com/verified',
      reason:'조회된 날짜별 영업시간에 약속 전체 시간이 포함됩니다. Google Maps 평점 3.2/5. 평가 25개.',
      cautions:'영업·좌석·예약 가능은 보장하지 않습니다.',
      sources:[{title:'검색 근거',url:'https://example.com/evidence'}],
      evidence:{checked_at:Date.now(),opening:{status:'open'},rating:3.2,review_count:25,reviews:[{text:'<img src=x onerror=alert(1)> 조용하지 않다는 의견입니다.',author:'검증 작성자',author_url:'https://example.com/author',url:'https://maps.google.com/review',published_at:'2026-12-01'}]}
    };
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
    await page.getByRole("button", { name: "도우미 시작", exact: true }).click();
    await page.locator("#helper-origin-search [name=address]").fill("마포중앙도서관");
    await page.getByRole("button", { name: "주소 찾기", exact: true }).click();
    await page.locator("#helper-point-form").waitFor();
    assert.equal(await page.locator("#helper-point-form select option").count(), 1);
    await page.getByRole("button", { name: "내 출발지로 사용", exact: true }).click();
    await page.locator(".helper-origin-address").waitFor();
    await page.getByRole("button", { name: "지역 후보 보기", exact: true }).click();
    await page.locator(".helper-area[data-area-id]").first().waitFor();
    assert.equal(await page.locator('.helper-area[aria-pressed=true]').count(),1);
    assert.ok(await page.locator('.subway-line').count()>0);
    const areas=page.locator('.helper-area[data-area-id]');
    await areas.first().click();
    assert.equal(await areas.first().getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#helper-space-search [name=area_id]').inputValue(),await areas.first().getAttribute('data-area-id'));
    await page.locator('.helper-area-custom').click();
    await page.locator('#helper-custom-area [name=query]').fill('성수역');
    await page.locator('#helper-custom-area button[type=submit]').click();
    await page.locator('.helper-area[aria-pressed=true]').filter({hasText:'성수'}).waitFor();
    await areas.first().click();
    await page.setViewportSize({width:390,height:1000});
    await page.screenshot({ path: "/tmp/moa-place-helper-region-390.png", fullPage: true });
    assert.match(await page.locator("#place-helper-content").innerText(), /데모 출발지/);
    assert.equal(await page.locator("#helper-space-search [name=kind], #helper-space-search [name=needs]").count(), 0);
    await page.getByRole("button", { name: "이 지역에서 장소 찾기", exact: true }).click();
    await page.locator(".helper-venue:not(.helper-other-venue)").first().waitFor();
    assert.equal(await page.locator(".helper-region-details").evaluate((el) => el.open), false);
    await page.locator(".helper-region-details summary").click();
    await page.locator(".helper-area-custom").click();
    await page.locator("#helper-custom-area [name=query]").waitFor();
    assert.equal(await page.locator(".helper-region-details").evaluate((el) => el.open), true);
    await page.locator(".helper-area[data-area-id]").first().click();
    assert.equal(await page.locator("#helper-custom-area").count(), 0);
    await page.locator(".helper-region-details summary").click();
    assert.match(await page.locator(".helper-venue:not(.helper-other-venue)").first().innerText(), /독수리다방/);
    assert.equal(await page.locator(".helper-venue .helper-sources").count(), 0);
    assert.equal(await page.locator(".helper-venue a").count(), 1);
    assert.equal(await page.locator(".helper-other-venue button[data-helper=other-place]").count(), 1);
    await page.getByRole("button", { name: "다른 장소 직접 찾기" }).click();
    assert.equal(await page.locator("#place-helper-dialog").evaluate((dialog) => dialog.open), false);
    await page.waitForFunction(() => document.activeElement.id === "place-query");
    await page.locator("#open-place-helper").click();
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
      await page.screenshot({path: `/tmp/moa-place-helper-${width}.png`,fullPage: true});
    }
    await page.getByRole("button", { name: "이 장소 선택", exact: true }).click();
    assert.match(await page.locator("#place-form [name=name]").inputValue(),/독수리다방/);
    assert.equal(await page.locator("#place-form [name=is_example]").isChecked(),false);
    // Mock only evidence response; exercise the production renderer and safe text binding.
    await page.route(`**/api/meetings/${meeting.id}/place-helper`, async route => {
      if(route.request().method()!=='GET') return route.continue();
      const response=await route.fetch(), data=await response.json();
      data.enabled=true;data.submitted=data.total;data.my_origin={point:{address:'테스트 출발지'}};
      data.result={areas:[{id:'verified-area',name:'신촌역',average_minutes:20,max_minutes:30,lines:['2']}],spaces:{area_id:'verified-area',venues:[evidenceFixture],has_attribution:false,unverified_count:1}};
      await route.fulfill({response,json:data});
    });
    await page.reload();
    await page.locator('#open-place-helper').click();
    await page.getByRole('heading',{name:'검증 장소',exact:true}).waitFor();
    for (const width of [1440,390]) {
      await page.setViewportSize({width,height:1000});
      const details=page.locator('.venue-evidence details');
      if(!await details.evaluate(el=>el.open)) await details.locator('summary').click();
      await page.getByText('<img src=x onerror=alert(1)> 조용하지 않다는 의견입니다.',{exact:true}).waitFor();
      assert.equal(await page.locator('.venue-evidence img').count(),0);
      assert.equal(await page.getByRole('link',{name:'원문 리뷰',exact:true}).getAttribute('href'),'https://maps.google.com/review');
      assert.ok(await page.locator('.venue-evidence').innerText().then(text=>text.includes('3.2/5')&&text.includes('25개')&&text.includes('보장하지')));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await details.scrollIntoViewIfNeeded();
      await page.screenshot({path:`/tmp/awp-venue-evidence-${width}.png`,fullPage:true});
    }
    await page.unroute(`**/api/meetings/${meeting.id}/place-helper`);
    await page.reload();
    await page.locator("#open-place-helper").click();
    await page.locator(".helper-venue:not(.helper-other-venue)").first().waitFor();
    await page.getByRole("button", { name: "지역만 정하고 완료", exact: true }).click();
    await page.getByRole("heading", { name: "약속이 확정되었습니다", exact: true }).waitFor();
    assert.equal(await page.locator("#final-place-map").count(), 0);
    assert.match(await page.locator(".confirmed-facts").innerText(), /만날 지역|세부 장소는 정하지 않았습니다/);
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.screenshot({ path: "/tmp/moa-area-only-390.png", fullPage: true });
    assert.equal(await page.evaluate((id) => fetch(`/api/meetings/${id}`).then((r) => r.json()).then((m) => m.place_is_area), meeting.id), 1);
    await page.getByRole("button", { name: "장소 수정", exact: true }).click();
    await page.locator("#final-edit-form [name=name]").fill("직접 정한 도서관");
    await page.locator("#final-edit-form button[type=submit]").click();
    assert.equal(await page.evaluate((id) => fetch(`/api/meetings/${id}`).then((r) => r.json()).then((m) => m.place_is_area), meeting.id), 0);
    await page.getByRole("button", { name: "확정 정보 보기", exact: true }).click();
    await page.locator("#final-place-map .place-map-canvas").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS area card selection, alternate place search, area-only confirmation, direct place edit, refresh persistence, and 320/390/1440px layout",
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
