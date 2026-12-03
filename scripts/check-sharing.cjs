// Real QR decoding, token rotation, local service assets and group layout.
const { chromium } = require("playwright");
const decode = require("jsqr");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-sharing-"));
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
  assert.equal(await p.locator("h1").textContent(), "고급웹프로그래밍 팀플");
  assert.equal(
    await p
      .locator(".group-workspace-heading [data-action=new-meeting]")
      .count(),
    1,
  );
  await p.waitForFunction(() =>
    [...document.querySelectorAll(".service-icon")].every(
      (i) => i.tagName !== "IMG" || (i.complete && i.naturalWidth > 0),
    ),
  );
  assert.equal(
    await p.locator(".workspace-shortcuts img.service-icon").count(),
    4,
  );
  assert.equal(
    await p
      .locator(".group-workspace")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(255, 255, 255)",
  );
  assert.equal(
    await p
      .locator(".sidebar [data-action=collapse] img")
      .evaluate((el) => getComputedStyle(el).opacity),
    "0.55",
  );
  await p.screenshot({
    path: "/tmp/moa-group-after-desktop.png",
    fullPage: true,
  });
  for (const width of [320, 390, 768, 1440]) {
    await p.setViewportSize({ width, height: 900 });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (width === 390)
      await p.screenshot({
        path: "/tmp/moa-group-after-mobile.png",
        fullPage: true,
      });
  }
  const qrValue = async () => {
    await p.locator(".invite-qr svg").waitFor();
    const pixels = await p.locator(".invite-qr svg").evaluate(async (svg) => {
      const im = new Image();
      im.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await im.decode();
      const c = document.createElement("canvas");
      c.width = c.height = 432;
      const x = c.getContext("2d");
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 432, 432);
      x.drawImage(im, 0, 0, 432, 432);
      return [...x.getImageData(0, 0, 432, 432).data];
    });
    const result = decode(Uint8ClampedArray.from(pixels), 432, 432);
    assert.ok(result, "QR must decode");
    return result.data;
  };
  const openInvite = async () => {
    await p.locator(".resource-title [data-action=invite]").click();
    await p.locator("dialog button[type=submit]").click();
    await p.locator(".invite-qr").waitFor();
  };
  await openInvite();
  const oldLink = await p.locator("dialog [name=link]").inputValue();
  assert.equal(await qrValue(), oldLink);
  const download = p.waitForEvent("download");
  await p.getByRole("link", { name: "QR 저장", exact: true }).click();
  assert.equal((await download).suggestedFilename(), "moa-invitation.svg");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: "/tmp/moa-qr-mobile.png", fullPage: false });
  assert.ok(
    await p.locator("dialog").evaluate((d) => d.scrollWidth <= d.clientWidth),
  );
  await p.locator("[data-action=reissue]").click();
  await p.locator("dialog button[type=submit]").click();
  await p.locator(".invite-qr").waitFor();
  const newLink = await p.locator("dialog [name=link]").inputValue();
  assert.notEqual(oldLink, newLink);
  assert.equal(await qrValue(), newLink);
  const oldToken = oldLink.split("/#join/")[1];
  assert.equal(
    (await context.request.get(base + "/api/invites/" + oldToken)).status(),
    410,
  );
  await p.locator("dialog [data-action=close]").click();
  await p.locator("[data-action=language]").click();
  await p
    .getByRole("button", { name: "Create meeting", exact: true })
    .waitFor();
  const w = await (await context.request.get(base + "/api/workspace")).json();
  const m = w.meetings.find((m) => m.status === "collecting");
  await p.goto(base + "/#meeting/" + m.id + "/overview");
  await p.locator(".meeting-overview").waitFor();
  await openInvite();
  assert.equal(
    await qrValue(),
    await p.locator("dialog [name=link]").inputValue(),
  );
  assert.match(
    await p.locator(".invite-qr figcaption").textContent(),
    /local demo/,
  );
  await p.locator("dialog [data-action=close]").click();
  await p.evaluate(() => (window.qrcode = undefined));
  await p.locator(".resource-title [data-action=invite]").click();
  await p.locator("dialog button[type=submit]").click();
  await p
    .getByText("QR unavailable. Copy and share the invitation URL above.", {
      exact: true,
    })
    .waitFor();
  assert.equal(await p.locator("dialog [name=link]").count(), 1);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS group surface/hierarchy, 320–1440px, local service icons, softer navigation icon, real group/meeting QR decoding, SVG download, token rotation and fallback; no external requests or JS errors",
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
