// Generic HTTPS shortcuts and rendered spacing/hierarchy across all placements.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-design-"));
const child = spawn(
  process.execPath,
  [
    "-e",
    "const db=require('./database');require('./scripts/seed-demo')(db);require('./scripts/seed-showcase')(db,'2026-12-02');const app=require('./server');const s=app.listen(0,'127.0.0.1',()=>console.log('READY:'+s.address().port));",
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      DB_PATH: path.join(tmp, "test.db"),
      SESSION_SECRET: "sharing-regression-test-secret-32-characters",
      NODE_ENV: "test",
      GOOGLE_OAUTH_CLIENT_ID: "",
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

  const w = await (await context.request.get(base + "/api/workspace")).json();
  const m = w.meetings.find((x) => x.name === "UI 검토");
  const ready = w.meetings.find((x) => x.name === "코드 리뷰");
  const final = w.meetings.find((x) => x.status === "confirmed");
  await p.locator("[data-action=collapse]").click();
  const reopen = await p.locator(".menu-button").boundingBox();
  assert.ok(reopen.x < 40 && reopen.y < 40, "Reopen stays top left");
  assert.match(await p.locator(".menu-button").textContent(), /그룹 목록/);
  await p.locator(".menu-button").click();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForFunction(
    () =>
      document.querySelector(".menu-button").getAttribute("aria-expanded") ===
      "false",
  );
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.locator("[data-action=edit-project]").click();
  const deleteButton = p.locator("dialog [data-action=delete-project]");
  assert.equal(
    await deleteButton.evaluate((el) => el.parentElement.className),
    "buttons",
  );
  assert.ok(
    (await deleteButton.boundingBox()).x <
      (await p.locator("dialog button[type=submit]").boundingBox()).x,
  );
  await p.screenshot({ path: "/tmp/moa-design-group-edit.png" });
  await deleteButton.click();
  assert.equal(
    await p.locator("dialog button[type=submit]").isDisabled(),
    true,
  );
  await p.waitForFunction(
    () =>
      getComputedStyle(document.querySelector("dialog button[type=submit]"))
        .backgroundColor === "rgb(179, 38, 30)",
  );
  await p.locator("dialog [data-action=close]").click();
  const routes = [
    ["group/1", ".group-workspace"],
    ["group-members/1", ".members-list"],
    ["group-links/1", ".link-section"],
    ["groups", ".group-directory"],
    ["group-new", "#project-form"],
    ["meeting-new/1", "#meeting-form"],
    [`meeting/${m.id}/overview`, ".meeting-overview"],
    [`meeting/${m.id}/members`, ".members-list"],
    [`meeting/${m.id}/availability`, ".availability-wrap"],
    [`meeting/${m.id}/results`, ".result-grid"],
    [`meeting/${ready.id}/place`, "#place-form"],
    [`meeting/${final.id}/final`, ".confirmed-facts"],
    ["presets", ".schedule-week"],
    ["account/password", "#password-form"],
  ];
  for (const [route, sel] of routes) {
    await p.goto(base + "/#" + route);
    await p.locator(sel).first().waitFor();
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 1000 });
      if (
        !(await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ))
      ) {
        await p.screenshot({ path: "/tmp/moa-overflow.png", fullPage: true });
        console.log(
          await p.evaluate(() =>
            [...document.querySelectorAll("main *")]
              .filter((el) => el.getBoundingClientRect().right > innerWidth)
              .map((el) => [
                el.tagName,
                el.className,
                el.getBoundingClientRect().x,
                el.getBoundingClientRect().width,
              ])
              .slice(0, 20),
          ),
        );
      }
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        route + " overflow " + width,
      );
      if (route === "groups") {
        assert.ok(
          await p.locator(".directory-row").evaluateAll((rows) =>
            rows.every((row) => {
              const surface = row
                .closest(".work-surface")
                .getBoundingClientRect();
              const rect = row.getBoundingClientRect();
              return (
                rect.left - surface.left >= 16 &&
                surface.right - rect.right >= 16
              );
            }),
          ),
          "group rows retain surface padding at " + width,
        );
        assert.ok(
          await p.locator(".group-progress").count(),
          "group progress is visible",
        );
      }
      if (route === `meeting/${ready.id}/place`) {
        assert.equal(
          await p
            .getByRole("heading", { name: "장소 조율 중", exact: true })
            .count(),
          1,
        );
        assert.ok(
          await p
            .getByText("장소 조율 중", {
              exact: true,
            })
            .count(),
        );
      }
      assert.equal(await p.locator("main h1").count(), 1, route + " title");
      assert.equal(
        await p
          .locator("main .work-surface")
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgb(255, 255, 255)",
        route + " surface",
      );
      if (route.includes("members")) {
        const styles = await p
          .locator(".member-actions > *")
          .evaluateAll((els) =>
            els.map((el) => {
              const s = getComputedStyle(el);
              return [
                s.minHeight,
                s.borderRadius,
                s.backgroundColor,
                s.fontSize,
                s.padding,
                s.display,
              ].join("/");
            }),
          );
        assert.equal(new Set(styles).size, 1, JSON.stringify(styles));
      }
      if (
        [390, 1440].includes(width) &&
        [
          "group/1",
          "group-members/1",
          "presets",
          `meeting/${m.id}/overview`,
          `meeting/${ready.id}/place`,
        ].includes(route)
      ) {
        if (route === "presets")
          await p.locator(".schedule-list").evaluate((el) => (el.open = true));
        await p.screenshot({
          path: `/tmp/moa-design-${route.replaceAll("/", "-")}-${width}.png`,
          fullPage: true,
        });
      }
    }
  }
  await p.goto(base + "/#presets");
  await p.locator(".schedule-week").waitFor();
  assert.equal(await p.locator("[data-action=use-timetable]").count(), 0);
  assert.equal(await p.locator("[data-action=return-availability]").count(), 0);
  const event = p.locator(".week-event").first(),
    eventId = await event.getAttribute("data-id");
  const color = await event.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  await event.hover();
  assert.equal(
    await event.evaluate((el) => getComputedStyle(el).backgroundColor),
    color,
    "hover preserves event identity",
  );
  await p.locator(".schedule-list").evaluate((el) => (el.open = true));
  assert.equal(
    await p
      .locator(`.schedule-list-row[data-id="${eventId}"] .schedule-dot`)
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    color,
  );
  await event.click();
  await p.locator("#entry-form").waitFor();
  assert.equal(
    await p
      .locator("#entry-form .schedule-dot")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    color,
  );
  await p.screenshot({ path: "/tmp/moa-design-schedule-editor.png" });
  await p.locator("dialog [data-action=close]").click();
  await p.locator(".timetable-toolbar [data-action=add-entry]").click();
  await p.locator("#entry-form [name=title]").fill("새 일정");
  assert.equal(await p.locator("#entry-form .schedule-dot").count(), 1);
  await p.locator("dialog [data-action=close]").click();
  await p.goto(base + `/#meeting/${m.id}/availability`);
  await p.locator(".preset-options").waitFor();
  await p.locator(".preset-options summary").click();
  await p.locator("[data-action=edit-timetable]").click();
  await p.locator(".schedule-week").waitFor();
  await p
    .getByRole("button", { name: "가능한 시간 선택으로 돌아가기", exact: true })
    .click();
  await p.locator(".preset-options summary").waitFor();
  assert.match(
    await p.locator(".preset-options summary").textContent(),
    /내 일정 시간 제외하기/,
  );
  await require("./helpers/language.cjs")(p);
  await p.goto(base + "/#group-members/1");
  await p.getByRole("heading", { name: "Participants", exact: true }).waitFor();
  for (const width of [320, 1440]) {
    await p.setViewportSize({ width, height: 900 });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    "PASS 14 screen types × four widths, shared surfaces, matching participant controls, left reopen, separated destructive action, timetable colors/list/editor/hover and contextual return; KO/EN, no JS errors",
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
