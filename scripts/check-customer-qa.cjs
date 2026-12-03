// Customer regressions use an isolated, seeded database; the local demo is untouched.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const project = path.resolve(__dirname, ".."),
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-qa-"));
  const child = spawn(
    process.execPath,
    [
      "-e",
      "const db=require('./database');require('./scripts/seed-demo')(db);const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
    ],
    {
      cwd: project,
      env: {
        ...process.env,
        DB_PATH: path.join(tmp, "qa.db"),
        SESSION_SECRET:
          "customer-qa-only-secret-at-least-thirty-two-characters",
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
      child.once("exit", (c) => reject(new Error("QA server exited " + c)));
    });
    const base = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({
      headless: true,
      channel: "chromium",
      args: ["--disable-gpu", "--disable-software-rasterizer"],
    });
    const p = await browser.newPage({
        viewport: { width: 1440, height: 960 },
        locale: "ko-KR",
      }),
      errors = [];
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(base);
    await p.getByLabel("이메일", { exact: true }).fill("demo@moa.local");
    await p.getByLabel("비밀번호", { exact: true }).fill("MoaDemo2026!");
    await p.locator(".login form button[type=submit]").click();
    await p.getByRole("heading", { name: "내 그룹", exact: true }).waitFor();
    const xs = await p
      .locator(".directory-row")
      .evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().left));
    assert.equal(new Set(xs).size, 1);
    const ws = await p.evaluate(() =>
      fetch("/api/workspace").then((r) => r.json()),
    );
    const m = ws.meetings.find((m) => m.name === "주제 선정 회의"),
      final = ws.meetings.find((m) => m.status === "confirmed");
    await p.goto(base + "/#group/" + m.project_id);
    await p.locator(`.open-meeting[href="#meeting/${m.id}"] strong`).click();
    await p.getByRole("heading", { name: m.name, exact: true }).waitFor();
    assert.equal(await p.locator("main h1").count(), 1);
    assert.ok((await p.locator(".next-action").boundingBox()).height <= 60);
    await p.locator(".next-action").click();
    await p.locator("[data-slot]").first().waitFor();
    const slot = p.locator("[data-slot]").first(),
      key = await slot.getAttribute("data-slot");
    await slot.click();
    assert.equal(await slot.getAttribute("aria-pressed"), "true");
    await p.locator(".step-nav [data-tab=results]").click();
    await p.locator(".result-grid").waitFor();
    await p.goBack();
    await p.locator("[data-slot]").first().waitFor();
    assert.ok(p.url().endsWith("/availability"));
    assert.equal(
      await p.locator(`[data-slot="${key}"]`).getAttribute("aria-pressed"),
      "true",
    );
    await p.reload();
    await p.locator("[data-slot]").first().waitFor();
    assert.equal(
      await p.locator(`[data-slot="${key}"]`).getAttribute("aria-pressed"),
      "true",
    );
    await p.locator(".step-nav [data-tab=results]").click();
    await p.locator(".result-grid").waitFor();
    const before = await p
      .locator("[data-result]")
      .evaluateAll((cells) => cells.map((c) => c.dataset.detail).join("\n"));
    const member = await browser.newPage();
    await member.goto(base);
    await member
      .getByLabel("이메일", { exact: true })
      .fill("member4@moa.local");
    await member.getByLabel("비밀번호", { exact: true }).fill("MoaDemo2026!");
    await member.locator("form button[type=submit]").click();
    await member.locator(".history").waitFor();
    const response = await member.evaluate(
      async ({ id, key }) => {
        const [date, minute] = key.split("|");
        return (
          await fetch(`/api/meetings/${id}/response`, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              "X-Moa-Request": "1",
            },
            body: JSON.stringify({
              time_revision: 0,
              slots: [{ date, minute: Number(minute) }],
            }),
          })
        ).status;
      },
      { id: m.id, key },
    );
    assert.equal(response, 200);
    await p.getByRole("button", { name: "응답 새로고침", exact: true }).click();
    await p.getByText("최신 응답을 불러왔습니다.", { exact: true }).waitFor();
    assert.notEqual(
      await p
        .locator("[data-result]")
        .evaluateAll((cells) => cells.map((c) => c.dataset.detail).join("\n")),
      before,
    );
    await p.goto(base + "/#meeting/" + final.id);
    await p
      .getByRole("heading", { name: "약속이 확정되었습니다", exact: true })
      .waitFor();
    assert.ok(p.url().endsWith("/final"));
    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      storageState: await p.context().storageState(),
    });
    const mp = await mobile.newPage();
    mp.setDefaultTimeout(10000);
    mp.on("pageerror", (e) => errors.push(e.message));
    await mp.goto(base + `/#meeting/${m.id}/availability`);
    await mp.locator(".slot.shown").first().waitFor();
    const box = await mp.locator(".slot.shown").first().boundingBox();
    assert.ok(box.y < 500, `first input at ${box.y}`);
    assert.ok(box.height >= 44 && box.height <= 64);
    await mp.screenshot({
      path: "/tmp/moa-qa-mobile-availability.png",
      fullPage: true,
    });
    await mp.goto(base + `/#meeting/${m.id}/results`);
    await mp.locator(".result-grid").waitFor();
    assert.match(
      await mp.locator(".result-grid .slot.shown").first().innerText(),
      /09:00–09:30/,
    );
    assert.ok(
      await mp
        .locator(".result-grid .slot.shown .slot-range")
        .first()
        .isVisible(),
    );
    await mp.screenshot({
      path: "/tmp/moa-qa-mobile-results.png",
      fullPage: true,
    });
    await mp.getByRole("button", { name: "그룹 목록 열기", exact: true }).tap();
    assert.equal(
      await mp.locator(".main-shell").evaluate((el) => el.inert),
      true,
    );
    await mp.locator(".sidebar button").last().focus();
    await mp.keyboard.press("Tab");
    assert.equal(
      await mp.evaluate(() => !!document.activeElement.closest(".sidebar")),
      true,
    );
    await mp.keyboard.press("Escape");
    assert.equal(await mp.locator(".layout.mobile-open").count(), 0);
    assert.equal(
      await mp
        .locator(".menu-button")
        .evaluate((el) => el === document.activeElement),
      true,
    );
    for (const width of [360, 390, 768]) {
      await mp.setViewportSize({ width, height: 844 });
      assert.ok(
        await mp.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await p.goto(base + "/#group/" + m.project_id);
    await p.locator(".meeting-list-row").first().waitFor();
    await p.screenshot({ path: "/tmp/moa-qa-group.png", fullPage: true });
    await p.goto(base + "/#meeting/" + m.id);
    await p.getByRole("heading", { name: m.name, exact: true }).waitFor();
    await p.screenshot({ path: "/tmp/moa-qa-overview.png", fullPage: true });
    // Workspace contents are visible without entering management pages.
    await p.goto(base + "/#group/" + m.project_id);
    await p.locator(".workspace-shortcuts a").first().waitFor();
    assert.ok((await p.locator(".workspace-shortcuts a").count()) >= 4);
    assert.ok((await p.locator(".people-list li").count()) >= 2);
    assert.equal(await p.locator('.sidebar a[href="#settings"]').count(), 0);
    assert.equal(await p.locator('.side-foot a[href="#groups"]').count(), 0);
    assert.equal(
      await p.locator("main [data-action=delete-project]").count(),
      0,
    );
    await p.getByRole("button", { name: "그룹 편집", exact: true }).click();
    assert.ok(
      await p.locator("dialog [data-action=delete-project]").isVisible(),
    );
    await p.locator("dialog [data-action=close]").click();
    await p.screenshot({ path: "/tmp/moa-v6-workspace.png", fullPage: true });
    await p.goto(base + `/#meeting/${m.id}/availability`);
    await p.locator("[data-slot]").first().waitFor();
    const navBefore = await p.locator(".step-nav").boundingBox();
    await p.locator(".step-nav [data-tab=results]").click();
    await p.locator("[data-result]").first().waitFor();
    const navAfter = await p.locator(".step-nav").boundingBox();
    for (const key of ["x", "y", "width", "height"])
      assert.ok(
        Math.abs(navBefore[key] - navAfter[key]) < 2,
        `navigation ${key} shifted`,
      );
    assert.equal(await p.locator(".step-nav button").count(), 3);
    await p
      .getByText("가능 시간은 모두가 응답하고, 방장이 최종 시간을 정합니다.", {
        exact: true,
      })
      .waitFor();
    const cell = p.locator("[data-result]").first();
    await cell.hover();
    assert.equal(
      await p.locator("#heatmap-detail").innerText(),
      await cell.getAttribute("data-detail"),
    );
    assert.doesNotMatch(await cell.innerText(), /\d+\s*\/\s*\d+/);
    const meetingDetail = await p.evaluate(
      (id) => fetch(`/api/meetings/${id}`).then((r) => r.json()),
      m.id,
    );
    const details = await p
      .locator("[data-result]")
      .evaluateAll((cells) =>
        cells.map((el) => ({
          key: el.dataset.result,
          detail: el.dataset.detail,
        })),
      );
    for (const { key, detail } of details) {
      const [date, minute] = key.split("|");
      const ids = new Set(
        meetingDetail.availability.find(
          (s) => s.date === date && s.minute === Number(minute),
        )?.available_user_ids || [],
      );
      const names = (predicate) =>
        meetingDetail.members
          .filter(predicate)
          .map((u) => u.name)
          .join(", ") || "없음";
      const lines = detail.split("\n");
      assert.equal(
        lines[1],
        "가능: " + names((u) => u.responded && ids.has(u.id)),
      );
      assert.equal(
        lines[2],
        "불가능: " + names((u) => u.responded && !ids.has(u.id)),
      );
      assert.equal(lines[3], "미응답: " + names((u) => !u.responded));
    }
    await p.mouse.move(0, 0);
    const keyboardCell = p.locator("[data-result]").nth(1);
    await keyboardCell.focus();
    assert.equal(
      await p.locator("#heatmap-detail").innerText(),
      await keyboardCell.getAttribute("data-detail"),
    );
    const colors = await p
      .locator("[data-result]")
      .evaluateAll((cells) => [
        ...new Set(cells.map((el) => getComputedStyle(el).backgroundColor)),
      ]);
    assert.ok(colors.length > 1);
    await p.screenshot({ path: "/tmp/moa-v6-heatmap.png", fullPage: true });
    await mp.setViewportSize({ width: 390, height: 844 });
    await mp.goto(base + `/#meeting/${m.id}/results`);
    await mp.locator("[data-result].shown").first().waitFor();
    const touchCell = mp.locator("[data-result].shown").nth(8);
    await touchCell.scrollIntoViewIfNeeded();
    await touchCell.tap();
    assert.equal(
      await mp.locator("#heatmap-detail").innerText(),
      await touchCell.getAttribute("data-detail"),
    );
    const detailRect = await mp.locator("#heatmap-detail").boundingBox(),
      touchRect = await touchCell.boundingBox();
    assert.ok(
      detailRect.y >= 0 && detailRect.y + detailRect.height <= touchRect.y + 2,
      "touch detail must stay above the finger",
    );
    assert.ok(
      await mp.locator("#heatmap-detail").evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(
          r.x + r.width / 2,
          r.y + r.height / 2,
        );
        return el === top || el.contains(top);
      }),
      "selected count must not be covered by the sticky toolbar",
    );
    await mp.screenshot({
      path: "/tmp/moa-v6-mobile-heatmap.png",
      fullPage: false,
    });
    const english = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      timezoneId: "America/Los_Angeles",
      locale: "en-US",
      storageState: await p.context().storageState(),
    });
    await english.addInitScript(() =>
      localStorage.setItem("moa-language", "en"),
    );
    const ep = await english.newPage();
    await ep.goto(base + `/#meeting/${m.id}/results`);
    await ep
      .getByText("Korea Standard Time (KST, UTC+09:00)", { exact: true })
      .waitFor();
    assert.match(
      await ep.locator("[data-result]").first().getAttribute("data-detail"),
      /7 Dec.*09:00–09:30 KST/,
    );
    await ep.screenshot({
      path: "/tmp/moa-v6-english-kst.png",
      fullPage: true,
    });
    await english.close();
    const account = await browser.newContext();
    const ap = await account.newPage();
    ap.on("pageerror", (e) => errors.push(e.message));
    await ap.goto(base);
    await ap.locator("[data-action=auth-switch]").click();
    await ap.getByLabel("이름", { exact: true }).fill("계정 검증");
    await ap
      .getByLabel("이메일", { exact: true })
      .fill("account-ui@example.test");
    await ap.getByLabel("비밀번호", { exact: true }).fill("BeforePassword123!");
    await ap.locator("form button[type=submit]").click();
    await ap.locator("#account-menu summary").click();
    await ap.getByRole("link", { name: "비밀번호 변경", exact: true }).click();
    await ap.locator("#password-form").waitFor();
    await ap
      .getByLabel("현재 비밀번호 *", { exact: true })
      .fill("BeforePassword123!");
    await ap
      .getByLabel("새 비밀번호 *", { exact: true })
      .fill("AfterPassword123!");
    await ap
      .getByLabel("새 비밀번호 확인 *", { exact: true })
      .fill("Mismatch123!");
    await ap.locator("#password-form button[type=submit]").click();
    await ap
      .getByText("새 비밀번호가 일치하지 않습니다.", { exact: true })
      .waitFor();
    await ap
      .getByLabel("새 비밀번호 확인 *", { exact: true })
      .fill("AfterPassword123!");
    await ap.locator("#password-form button[type=submit]").click();
    await ap
      .getByText(
        "비밀번호를 변경했습니다. 다른 기기의 로그인이 종료되었습니다.",
        { exact: true },
      )
      .waitFor();
    await ap.screenshot({ path: "/tmp/moa-v6-password.png", fullPage: true });
    await ap.locator("#account-menu summary").click();
    await ap.getByRole("link", { name: "회원 탈퇴", exact: true }).click();
    await ap.locator("#delete-account-form").waitFor();
    await ap
      .getByLabel("가입 이메일 확인 *", { exact: true })
      .fill("account-ui@example.test");
    await ap.getByLabel("현재 비밀번호 *", { exact: true }).fill("wrong");
    await ap
      .getByRole("button", { name: "계정 영구 삭제", exact: true })
      .click();
    await ap.getByText("비밀번호를 확인하세요.", { exact: true }).waitFor();
    await ap
      .getByLabel("현재 비밀번호 *", { exact: true })
      .fill("AfterPassword123!");
    await ap.screenshot({
      path: "/tmp/moa-v6-delete-account.png",
      fullPage: true,
    });
    await ap
      .getByRole("button", { name: "계정 영구 삭제", exact: true })
      .click();
    await ap.getByRole("button", { name: "로그인", exact: true }).waitFor();
    assert.equal((await ap.request.get(base + "/api/me")).status(), 401);
    await account.close();
    console.log(
      "PASS visible workspace, group deletion in edit, steady three-step navigation, heat intensity/hover/touch, KST under Los Angeles timezone, password change and account deletion UI",
    );
    await mp.setViewportSize({ width: 390, height: 844 });
    await mp.getByRole("button", { name: "그룹 목록 열기", exact: true }).tap();
    await mp.locator("#account-menu summary").tap();
    await mp.getByRole("button", { name: "로그아웃", exact: true }).tap();
    await mp.getByLabel("이메일", { exact: true }).waitFor();
    assert.equal(await mp.locator("body.menu-open").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS row click/alignment, one title, compact action, draft round-trip/reload, browser Back, response refresh, confirmed entry, mobile time labels/input placement, menu Escape/focus, 360/390/768 overflow",
    );
  } finally {
    if (browser) await browser.close();
    child.kill();
    await new Promise((r) =>
      child.exitCode !== null ? r() : child.once("exit", r),
    );
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
