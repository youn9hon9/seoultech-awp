// Interaction regressions for the weekly timetable and role-aware overview.
// Uses an isolated seeded DB; never changes the live demo.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-timetable-"));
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
        DB_PATH: path.join(tmp, "qa.db"),
        SESSION_SECRET: "timetable-regression-only-secret-over-thirty-two",
        NODE_ENV: "test",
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
      child.once("error", reject);
      child.once("exit", (c) => reject(Error("server exited " + c)));
    });
    const base = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({
      headless: true,
      channel: "chromium",
      args: ["--disable-gpu", "--disable-software-rasterizer"],
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      timezoneId: "Asia/Seoul",
    });
    const p = await context.newPage(),
      errors = [];
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
    const api = (url, method = "GET", data) =>
      p.evaluate(
        async ({ url, method, data }) => {
          const r = await fetch("/api" + url, {
            method,
            headers: {
              "Content-Type": "application/json",
              "X-Moa-Request": "1",
            },
            body: data === undefined ? undefined : JSON.stringify(data),
          });
          if (!r.ok) throw Error(await r.text());
          return r.json();
        },
        { url, method, data },
      );
    const goto = async (hash, selector) => {
      await p.goto(base + "/" + hash);
      if (
        hash === "#presets" &&
        selector === ".schedule-week" &&
        p.viewportSize().width <= 760
      )
        await p.locator("[data-action=schedule-view][data-view=week]").click();
      await p.locator(selector).first().waitFor();
    };
    await p.goto(base);
    await p.getByLabel("이메일", { exact: true }).fill("demo@moa.local");
    await p.getByLabel("비밀번호", { exact: true }).fill("MoaDemo2026!");
    await p.locator(".login form button[type=submit]").click();
    await p.locator("#account-menu").waitFor();
    await goto("#presets", ".schedule-week");
    assert.equal(await p.locator(".timetable-heading h1").innerText(), "내 시간표");
    assert.equal(await p.locator(".timetable-heading button").count(), 0);
    assert.equal(await p.locator(".timetable-toolbar [data-action=add-entry]").count(), 1);
    assert.equal(await p.locator("#preset-select, .timetable-options").count(), 0);
    assert.equal(await p.locator(".week-column").count(), 5);
    assert.equal(await p.locator("#entry-form").count(), 0);
    assert.equal(await p.locator(".schedule-week").isVisible(), true);
    const column = await p.locator('[data-weekday="1"]').boundingBox();
    await p.mouse.move(column.x + 24, column.y + 5);
    await p.mouse.down();
    await p.mouse.move(column.x + 24, column.y + 68, { steps: 8 });
    await p.mouse.up();
    await p.locator("#entry-form").waitFor();
    assert.equal(
      await p.locator("#entry-form [name=start]").inputValue(),
      "09:00",
    );
    assert.equal(
      await p.locator("#entry-form [name=end]").inputValue(),
      "10:30",
    );
    await p.getByLabel("일정명 *", { exact: true }).fill("자료구조");
    await p
      .getByLabel("장소 (선택)", { exact: true })
      .fill("혜성관 101호 (예시)");
    await p.screenshot({
      path: "/tmp/moa-v7-schedule-editor.png",
      fullPage: true,
    });
    await p.locator("#entry-form button[type=submit]").click();
    await p.locator("dialog").waitFor({ state: "hidden" });
    const preset = (await api("/presets"))[0];
    const item = preset.entries.find((x) => x.title === "자료구조");
    assert.ok(item);
    await api(`/presets/${preset.id}/entries`, "POST", {
      title: "프로젝트 실습",
      weekday: 1,
      start_min: 570,
      end_min: 660,
      place: "",
    });
    await p.reload();
    await p.locator(".week-event").first().waitFor();
    const first = await p
      .locator(`.week-event[data-id="${item.id}"]`)
      .boundingBox();
    const other = await p
      .locator(".week-event")
      .filter({ hasText: "프로젝트 실습" })
      .boundingBox();
    assert.ok(
      first.x + first.width <= other.x + 1,
      "Overlapping events must not cover each other",
    );
    assert.ok(
      Math.abs(first.height / other.height - 1) < 0.03,
      "Equal duration events must have equal height",
    );
    await p.screenshot({
      path: "/tmp/moa-v7-timetable-desktop.png",
      fullPage: true,
    });
    await p.locator(`.week-event[data-id="${item.id}"]`).click();
    await p.getByLabel("종료 시간 *", { exact: true }).fill("08:00");
    await p.locator("#entry-form button[type=submit]").click();
    await p
      .locator("#entry-form .error")
      .filter({ hasText: /시간|time/ })
      .waitFor();
    assert.equal(
      await p.getByLabel("일정명 *", { exact: true }).inputValue(),
      "자료구조",
    );
    await p.getByLabel("종료 시간 *", { exact: true }).fill("11:00");
    await p.locator("#entry-form button[type=submit]").click();
    await p.locator("dialog").waitFor({ state: "hidden" });
    assert.equal(
      (await api("/presets"))[0].entries.find((x) => x.id === item.id).end_min,
      660,
    );
    // Keyboard slot navigation and cancellation never save a blank event.
    const n = (await api("/presets"))[0].entries.length;
    await p.locator('.week-slot[data-day="4"]').first().focus();
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await p.locator("#entry-form").waitFor();
    assert.equal(
      await p.locator("#entry-form [name=start]").inputValue(),
      "09:30",
    );
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "hidden" });
    assert.equal((await api("/presets"))[0].entries.length, n);
    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
      storageState: await context.storageState(),
    });
    const mp = await mobile.newPage();
    mp.on("pageerror", (e) => errors.push(e.message));
    mp.setDefaultTimeout(10000);
    await mp.goto(base + "/#presets");
    await mp.locator(".schedule-list-row").first().waitFor();
    assert.equal(await mp.locator(".schedule-week").isVisible(), false);
    await mp.locator("[data-action=schedule-view][data-view=week]").tap();
    await mp.locator(".week-event").first().waitFor();
    assert.equal(await mp.locator(".week-column").count(), 5);
    assert.ok(await mp.locator(".schedule-week").isVisible());
    await mp.screenshot({
      path: "/tmp/moa-v7-timetable-mobile.png",
      fullPage: true,
    });
    await mp.locator('.week-slot[data-day="4"][data-minute="600"]').tap();
    await mp.locator("#entry-form").waitFor();
    assert.equal(
      await mp.locator("#entry-form [name=weekday]").inputValue(),
      "4",
    );
    assert.equal(
      await mp.locator("#entry-form [name=start]").inputValue(),
      "10:00",
    );
    await mp.screenshot({
      path: "/tmp/moa-v7-schedule-mobile-editor.png",
      fullPage: true,
    });
    await mp.getByRole("button", { name: "취소", exact: true }).tap();
    await mp.locator("dialog").waitFor({ state: "hidden" });
    // A touch scroll over blank cells must not open an editor.
    const cdp = await mobile.newCDPSession(mp);
    const box = await mp.locator(".week-column").first().boundingBox();
    const x = box.x + 12,
      y = Math.max(350, box.y + 150);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (let i = 1; i <= 5; i++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y - i * 20 }],
      });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    assert.equal(await mp.locator("dialog[open]").count(), 0);
    // Weekends and midnight endpoints are always represented, never hidden.
    await api(`/presets/${preset.id}/entries`, "POST", {
      title: "주말 작업",
      weekday: 0,
      start_min: 1410,
      end_min: 1440,
      place: "",
    });
    await api(`/presets/${preset.id}/entries`, "POST", {
      title: "아침 운동",
      weekday: 2,
      start_min: 420,
      end_min: 450,
      place: "",
    });
    await mp.reload();
    await mp.locator("[data-action=schedule-view][data-view=week]").tap();
    await mp.locator('.week-column[data-weekday="0"]').waitFor();
    assert.equal(await mp.locator(".week-column").count(), 7);
    assert.ok(await mp.locator("#show-weekend").isDisabled());
    assert.equal(
      await mp.locator(".week-column").first().getAttribute("data-start"),
      "420",
    );
    assert.equal(
      await mp.locator(".week-column").first().getAttribute("data-end"),
      "1440",
    );
    await mp.locator(".week-event").filter({ hasText: "주말 작업" }).tap();
    assert.equal(
      await mp.locator("#entry-form [name=end]").inputValue(),
      "00:00",
    );
    await mp.getByRole("button", { name: "일정 삭제", exact: true }).tap();
    await mp.getByRole("button", { name: "유지", exact: true }).tap();
    assert.equal(await mp.locator("#entry-delete-confirm").isVisible(), false);
    await mp.getByRole("button", { name: "일정 삭제", exact: true }).tap();
    await mp.getByRole("button", { name: "삭제 확인", exact: true }).tap();
    await mp.locator("dialog").waitFor({ state: "hidden" });
    assert.equal(
      (await api("/presets"))[0].entries.some((x) => x.title === "주말 작업"),
      false,
    );
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      await goto("#presets", ".schedule-week");
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `timetable overflow at ${width}`,
      );
    }
    // Overview hierarchy and next action change with role and response state.
    await p.setViewportSize({ width: 1440, height: 1000 });
    const ws = await api("/workspace");
    const pending = ws.meetings.find((m) => m.name === "주제 선정 회의"),
      answered = ws.meetings.find((m) => m.name === "중간 점검"),
      place = ws.meetings.find((m) => m.status === "origins"),
      final = ws.meetings.find((m) => m.status === "confirmed");
    await goto(`#meeting/${pending.id}/overview`, ".meeting-overview");
    await p.waitForFunction((name) => document.querySelector(".overview-heading h1")?.textContent?.includes(name), pending.name);
    assert.equal(
      await p.locator(".next-action").getAttribute("data-tab"),
      "availability",
    );
    const heading = await p.locator(".overview-heading h1").boundingBox(),
      next = await p.locator(".overview-next").boundingBox(),
      details = await p.locator(".overview-details").boundingBox();
    assert.ok(heading.y < next.y && next.y < details.y);
    assert.equal(await p.locator("main h1").count(), 1);
    assert.notEqual(
      await p
        .locator(".work-surface")
        .evaluate((e) => getComputedStyle(e).backgroundColor),
      await p
        .locator("body")
        .evaluate(
          (e) => getComputedStyle(document.documentElement).backgroundColor,
        ),
    );
    await p.screenshot({
      path: "/tmp/moa-v7-overview-desktop.png",
      fullPage: true,
    });
    await goto(`#meeting/${answered.id}/overview`, ".meeting-overview");
    await p.waitForFunction((name) => document.querySelector(".overview-heading h1")?.textContent?.includes(name), answered.name);
    assert.equal(
      await p.locator(".next-action").getAttribute("data-tab"),
      "results",
    );
    await goto(`#meeting/${place.id}/overview`, ".meeting-overview");
    assert.equal(
      await p.locator(".next-action").getAttribute("data-tab"),
      "place",
    );
    assert.match(await p.locator(".overview-next h2").innerText(), /장소/);
    await goto(`#meeting/${final.id}/overview`, ".meeting-overview");
    assert.match(
      await p.locator(".overview-details").innerText(),
      /모아 스터디 카페/,
    );
    assert.match(await p.locator(".overview-details").innerText(), /예시/);
    const member = await browser.newPage();
    await member.goto(base);
    await member
      .getByLabel("이메일", { exact: true })
      .fill("member4@moa.local");
    await member.getByLabel("비밀번호", { exact: true }).fill("MoaDemo2026!");
    await member.locator("form button[type=submit]").click();
    await member.locator("#account-menu").waitFor();
    await member.goto(base + `/#meeting/${place.id}/overview`);
    await member.locator(".overview-next").waitFor();
    assert.match(
      await member.locator(".overview-next h2").innerText(),
      /방장이/,
    );
    assert.equal(
      await member.getByRole("button", { name: "장소 입력하기" }).count(),
      0,
    );
    await mp.goto(base + `/#meeting/${pending.id}/overview`);
    await mp.locator(".meeting-overview").waitFor();
    await mp.screenshot({
      path: "/tmp/moa-v7-overview-mobile.png",
      fullPage: true,
    });
    for (const width of [320, 390, 768]) {
      await p.setViewportSize({ width, height: 900 });
      await goto(`#meeting/${pending.id}/overview`, ".meeting-overview");
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `overview overflow at ${width}`,
      );
    }
    await goto("#presets", ".schedule-week");
    await require("./helpers/language.cjs")(p, "en");
    await p
      .getByRole("heading", { name: "My schedule", exact: true })
      .waitFor();
    assert.match(
      await p.locator(".week-event").first().innerText(),
      /자료구조|프로젝트 실습|아침 운동|고급웹/,
    );
    await p.locator(".timetable-toolbar [data-action=add-entry]").click();
    await p
      .getByRole("heading", { name: "Add schedule", exact: true })
      .waitFor();
    await p.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.deepEqual(errors, []);
    console.log(
      "PASS weekly desktop/mobile timetable, drag/tap/keyboard, overlap lanes, weekend and midnight, edit/error preservation/delete, unchanged saved response contract, role-aware overview hierarchy, English and 320/390/768/1440 layouts",
    );
  } finally {
    await browser?.close();
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
