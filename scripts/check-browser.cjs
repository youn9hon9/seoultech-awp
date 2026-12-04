const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-ui-"));
  const project = path.resolve(__dirname, "..");
  const child = spawn(
    process.execPath,
    [
      "-e",
      "const app=require('./server'); const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
    ],
    {
      cwd: project,
      env: {
        ...process.env,
        DB_PATH: path.join(tmp, "test.db"),
        SESSION_SECRET: "ui-test-secret-only-at-least-thirty-two-chars",
        NODE_ENV: "test",
        GOOGLE_MAPS_BROWSER_API_KEY:"",
      },
    },
  );
  let browser;
  try {
    const port = await new Promise((resolve, reject) => {
      child.stdout.on("data", (d) => {
        const m = d.toString().match(/READY:(\d+)/);
        if (m) resolve(m[1]);
      });
      child.on("error", reject);
      child.stderr.on("data", (d) => console.error(d.toString()));
    });
    browser = await chromium.launch({
      headless: true,
      channel: "chromium",
      args: ["--disable-gpu", "--disable-software-rasterizer"],
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      locale: "ko-KR",
      timezoneId: "Asia/Seoul",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const dialog = () => page.locator("#dialog");
    const submit = async () => {
      await dialog().locator("button[type=submit]").click();
      await dialog().waitFor({ state: "hidden" });
    };
    page.setDefaultTimeout(10000);
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).waitFor();
    const formSubmit = (id) =>
      page.locator(id + " button[type=submit]").click();
    const navigate = async (hash) => {
      await page.evaluate((h) => (location.hash = h), hash);
    };
    const clickMain = (name) =>
      page.locator("main").getByRole("button", { name, exact: true }).click();
    await page.goto(`http://127.0.0.1:${port}`);
    await click("처음 오셨나요? 회원가입");
    await page.getByLabel("이름", { exact: true }).fill("브라우저 검증");
    await page.getByLabel("이메일", { exact: true }).fill("ui@example.test");
    await page.getByLabel("비밀번호", { exact: true }).fill("BrowserTest123!");
    await page.locator("form button[type=submit]").click();
    await heading("첫 그룹을 만들어 보세요");
    await navigate("#group-new");
    await page.getByLabel("그룹 이름 *").fill("UI 검증 그룹");
    await formSubmit("#project-form");
    await heading("UI 검증 그룹");
    const groupHash = new URL(page.url()).hash;
    await page
      .getByRole("link", { name: "바로가기 관리", exact: true })
      .click();
    await click("바로가기 추가");
    await heading("바로가기 등록");
    await page.getByText("UI 검증 그룹 · 공통", { exact: true }).waitFor();
    await page.getByLabel("링크 이름 *").fill("<script>test</script>");
    await page.getByLabel("URL *").fill("https://github.com/");
    await formSubmit("#link-form");
    await page.getByText("<script>test</script>", { exact: true }).waitFor();
    assert.equal(await page.locator("main script").count(), 0);
    await navigate("#presets");
    await heading("내 시간표");
    await page
      .locator('[data-weekday="1"]')
      .click({ position: { x: 25, y: 15 } });
    await page.getByLabel("일정명 *").fill("테스트 수업");
    await page.getByLabel("종료 시간 *").fill("10:00");
    await click("일정 저장");
    await dialog().waitFor({ state: "hidden" });
    await page.locator(".week-event").first().waitFor();
    await heading("내 시간표");
    await page
      .locator(".week-event")
      .filter({ hasText: "테스트 수업" })
      .waitFor();
    await navigate(groupHash);
    await clickMain("새 약속 만들기");
    await page.getByLabel("약속 이름 *").fill("브라우저 검증 약속");
    await page.getByLabel("시작일 *").fill("2026-12-07");
    await page.getByLabel("종료일 *").fill("2026-12-08");
    await page.getByLabel("시작 시간 *").fill("09:00");
    await page.getByLabel("종료 시간 *").fill("13:00");
    await formSubmit("#meeting-form");
    await heading("브라우저 검증 약속");
    const meetingHash = new URL(page.url()).hash;
    assert.deepEqual(await page.locator(".history a").allTextContents(), [
      "UI 검증 그룹",
    ]);
    assert.equal(
      await page
        .locator(".history a.selected")
        .evaluate((el) => getComputedStyle(el).borderLeftWidth),
      "0px",
    );
    assert.equal(await page.locator(".meeting-overview .link-section").count(), 0);
    assert.equal(await page.locator('.meeting-overview [data-action="invite"]').count(), 0);
    const meetingId = Number(page.url().match(/meeting\/(\d+)/)?.[1]);
    const inviteResponse = await page.request.post(`http://127.0.0.1:${port}/api/invites`, {
      headers: { "X-Moa-Request": "1" },
      data: { scope: "meeting", id: meetingId },
    });
    assert.equal(inviteResponse.status(), 201);
    const inviteUrl = `http://127.0.0.1:${port}/#join/${(await inviteResponse.json()).token}`;
    const guest = await browser.newContext();
    const gp = await guest.newPage();
    gp.on("pageerror", (e) => errors.push(e.message));
    await gp.goto(`http://127.0.0.1:${port}`);
    await gp.locator("[data-action=auth-switch]").click();
    await gp.getByLabel("이름", { exact: true }).fill("초대 손님");
    await gp.getByLabel("이메일", { exact: true }).fill("guest@example.test");
    await gp.getByLabel("비밀번호", { exact: true }).fill("BrowserTest123!");
    await gp.locator("form button[type=submit]").click();
    await gp
      .getByRole("heading", { name: "첫 그룹을 만들어 보세요" })
      .waitFor();
    await gp.goto(inviteUrl);
    await gp.getByRole("heading", { name: "약속 초대" }).waitFor();
    await gp.getByText("브라우저 검증 약속", { exact: true }).waitFor();
    await gp.getByRole("button", { name: "그룹 가입 및 약속 참여" }).click();
    await gp
      .getByRole("heading", { name: "브라우저 검증 약속", exact: true })
      .waitFor();
    await gp.locator(".history a").click();
    await gp.locator(".group-workspace").waitFor();
    await gp
      .getByRole("heading", { name: "공통 바로가기", exact: true })
      .waitFor();
    assert.equal(
      await gp.locator("script").filter({ hasText: "test</script>" }).count(),
      0,
    );
    await guest.close();
    console.log(
      "PASS group sidebar, borderless cards, shortcut scope, schedule overview/edit, invitation preview and confirmed group membership",
    );
    await page.locator("[data-tab=availability]").first().click();
    await page.locator(".preset-options summary").click();
    await click("내 시간표 적용");
    await submit();
    assert.equal(
      await page
        .locator('[data-slot="2026-12-07|540"]')
        .getAttribute("aria-pressed"),
      "false",
    );
    await click("선택 지우기");
    const first = await page
      .locator('[data-slot="2026-12-07|600"]')
      .boundingBox();
    const last = await page
      .locator('[data-slot="2026-12-07|660"]')
      .boundingBox();
    await page.mouse.move(first.x + 10, first.y + 10);
    await page.mouse.down();
    await page.mouse.move(last.x + 10, last.y + 10, { steps: 12 });
    await page.mouse.up();
    assert.equal(
      await page.locator("[data-slot][aria-pressed=true]").count(),
      3,
    );
    await click("내 시간표 편집");
    await heading("내 시간표");
    await click("가능한 시간 선택으로 돌아가기");
    await heading("가능한 시간을 선택하세요");
    await page.locator(".preset-options summary").click();
    await click("내 시간표 적용");
    await submit();
    assert.equal(
      await page
        .locator('[data-slot="2026-12-07|540"]')
        .getAttribute("aria-pressed"),
      "false",
    );
    await click("시간 응답 제출");
    await heading("시간 응답을 제출했습니다");
    assert.equal(
      await page.locator(".response-details").getAttribute("open"),
      null,
    );
    await page.locator(".response-details summary").click();
    await page.locator(".response-days dt").first().waitFor();
    await click("결과 확인");
    await heading("시간 현황");
    await page.locator('[data-result="2026-12-07|600"]').click();
    await page.locator('[data-result="2026-12-07|630"]').click();
    await click("시간 확정");
    await page.locator(".confirmed-time").waitFor();
    await click("장소 조율로");
    await heading("장소 조율 중");
    assert.equal(await page.locator("#origin-form").count(), 0);
    await page.route("**/api/meetings/*/places?*", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({demo:true,places:[{id:"demo-place-1",name:"예시 카페 (예시)",address:"",latitude:37.56,longitude:126.94,url:""}]}),
    }));
    await page.getByLabel("장소 검색·입력").fill("예시 카페");
    await page.locator("#search-place").click();
    await page.locator("[data-place-index='0']").click();
    assert.equal(await page.getByLabel("장소 검색·입력").inputValue(), "예시 카페 (예시)");
    assert.equal(await page.getByLabel("가상의 장소").isChecked(), false);
    await click("이 장소로 확정");
    await heading("약속이 확정되었습니다");
    await click("확정 정보 공유");
    await heading("확정 정보 공유");
    const shared = await page.locator("#share-text").inputValue();
    assert.ok(shared.includes("예시 카페"));
    assert.ok(!shared.includes("노원구"));
    assert.ok(!shared.includes("테스트 수업"));
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await click("공유 내용 복사");
    await page
      .getByText("공유 내용을 복사했습니다.", { exact: true })
      .waitFor();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      shared,
    );
    await page.screenshot({ path: "/tmp/moa-v3-share.png", fullPage: true });
    await click("약속으로");
    await click("장소 수정");
    await page.getByLabel("장소 검색·입력").fill("변경한 예시 카페");
    assert.equal(await page.locator("[name=reset_origins]").count(), 0);
    await page.route("**/api/meetings/*/confirmation", (r) => r.abort());
    await click("변경 저장");
    await page
      .locator("#final-edit-form .error")
      .filter({ hasText: /./ })
      .waitFor();
    assert.equal(
      await page.getByLabel("장소 검색·입력").inputValue(),
      "변경한 예시 카페",
    );
    await page.unroute("**/api/meetings/*/confirmation");
    await click("변경 저장");
    await heading("약속 정보를 변경했습니다");
    await click("확정 정보 보기");
    await heading("약속이 확정되었습니다");
    await page.getByText("변경한 예시 카페", { exact: true }).waitFor();
    await page.screenshot({ path: "/tmp/moa-v3-final.png", fullPage: true });
    await click("참여자");
    await page.getByRole("heading", { name: "참여자", exact: true }).waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    console.log(
      "PASS availability draft return, completion states, clipboard privacy, atomic time/place edit, failed-save preservation and participant page",
    );
    await navigate("#settings");
    await page.getByRole("radio", { name: "English", exact: true }).check();
    await click("선택한 언어 저장");
    await page.getByText("English saved.", { exact: true }).waitFor();
    await page.reload();
    await heading("Display language");
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      storageState: await page.context().storageState(),
    });
    const mp = await mobile.newPage();
    mp.on("pageerror", (e) => errors.push(e.message));
    await mp.goto(`http://127.0.0.1:${port}/${meetingHash}`);
    await mp.getByRole("button", { name: "Manage meeting", exact: true }).tap();
    await mp
      .getByRole("button", { name: "Restart availability", exact: true })
      .tap();
    await mp.locator("dialog button[type=submit]").tap();
    await mp
      .getByRole("heading", { name: "Choose your available times" })
      .waitFor();
    await mp.locator('[data-date="2026-12-08"]').tap();
    const slot = mp.locator('[data-slot="2026-12-08|540"]');
    await slot.tap();
    assert.ok((await slot.innerText()).includes("09:00–09:30"));
    assert.ok((await slot.boundingBox()).height >= 44);
    assert.equal(await mp.locator(".step-nav").isVisible(), false);
    await mp.locator("[data-action=toggle-steps]").click();
    assert.equal(await mp.locator(".step-nav").isVisible(), true);
    assert.equal(
      await mp.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await mp.screenshot({ path: "/tmp/moa-v3-mobile.png", fullPage: true });
    await mp
      .getByRole("button", { name: "Submit availability", exact: true })
      .tap();
    await mp
      .getByRole("heading", { name: "Availability submitted", exact: true })
      .waitFor();
    await mobile.close();
    await navigate("#join/invalid-code");
    await heading("This invitation has expired");
    await page.getByRole("link", { name: "Back to my groups" }).waitFor();
    await navigate(meetingHash);
    await heading("브라우저 검증 약속");
    await click("Manage meeting");
    await dialog()
      .getByRole("button", { name: "Delete meeting", exact: true })
      .click();
    assert.equal(
      await dialog().locator("button[type=submit]").isDisabled(),
      true,
    );
    await dialog().getByLabel("Type the name").fill("브라우저 검증 약속");
    await submit();
    await heading("My groups");
    await page.locator("#account-menu summary").click();
    await click("Log out");
    await page.getByLabel("Email", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS language persistence, mobile full-range touch rows, invite recovery, exact-name deletion, logout; all checks passed",
    );
  } finally {
    if (browser) await browser.close();
    child.kill();
    await new Promise((r) => child.on("exit", r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
