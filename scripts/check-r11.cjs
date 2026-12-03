const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-r11-"));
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
      DB_PATH: path.join(tmp, "test.db"),
      SESSION_SECRET: "r11-browser-isolation-secret-more-than-32-characters",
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
  const c = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    p = await c.newPage(),
    errors = [],
    badRequests = [];
  p.setDefaultTimeout(10000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url().endsWith("/x")) badRequests.push(r.url());
  });
  await c.addInitScript(() => {
    window.__xss = 0;
    window.__sinkAudit = { html: [], text: [], value: [] };
    function observe(proto, key, bucket) {
      const d = Object.getOwnPropertyDescriptor(proto, key);
      Object.defineProperty(proto, key, {
        ...d,
        set(v) {
          if (String(v).includes("R11_"))
            window.__sinkAudit[bucket].push(String(v));
          return d.set.call(this, v);
        },
      });
    }
    observe(Element.prototype, "innerHTML", "html");
    observe(Node.prototype, "textContent", "text");
    observe(HTMLInputElement.prototype, "value", "value");
    observe(HTMLTextAreaElement.prototype, "value", "value");
  });
  const api = async (route, method = "GET", data, status = 200) => {
    const r = await c.request.fetch(base + "/api" + route, {
      method,
      data,
      headers: { "X-Moa-Request": "1" },
    });
    const body = await r.json();
    assert.equal(r.status(), status, JSON.stringify(body));
    return body;
  };
  const user = "R11_U<img src=x onerror=window.__xss=1>";
  const group = 'R11_G"><svg onload=window.__xss=1>';
  const description =
    "R11_D</textarea><img src=x onerror=window.__xss=1> &amp; \" '\n새 줄";
  const meetingName = "R11_M<script>window.__xss=1</script>";
  const linkTitle = "R11_L<img src=x onerror=window.__xss=1>";
  const scheduleTitle = "R11_S<svg onload=window.__xss=1>";
  const place = "R11_P<img src=x onerror=window.__xss=1>";
  const linkUrl = "https://example.com/?q=%22%3E%3Csvg%20onload%3Dalert(1)%3E";
  await api(
    "/register",
    "POST",
    { name: user, email: "r11@example.test", password: "R11Password123!" },
    201,
  );
  await api("/login", "POST", {
    email: "r11@example.test",
    password: "R11Password123!",
  });
  const g = await api("/projects", "POST", { name: group, description }, 201);
  const m = await api(
    `/projects/${g.id}/meetings`,
    "POST",
    {
      name: meetingName,
      start_date: "2026-12-07",
      end_date: "2026-12-08",
      day_start: 540,
      day_end: 660,
    },
    201,
  );
  const invitation = await api(
    "/invites",
    "POST",
    { scope: "meeting", id: m.id },
    201,
  );
  const anonymous = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const visitorPage = await anonymous.newPage();
  await visitorPage.goto(base + "/#join/" + invitation.token);
  await visitorPage.locator("#auth-invitation strong").waitFor();
  assert.equal(
    await visitorPage.locator("#auth-invitation strong").textContent(),
    meetingName,
  );
  assert.ok(
    (await visitorPage.locator("#auth-invitation").textContent()).includes(
      group,
    ),
  );
  assert.equal(
    await visitorPage
      .locator("#auth-invitation script, #auth-invitation svg")
      .count(),
    0,
  );
  assert.equal(await visitorPage.evaluate(() => window.__xss), undefined);
  await anonymous.close();
  const link = await api(
    "/shortcuts",
    "POST",
    {
      scope: "project",
      scope_id: g.id,
      title: linkTitle,
      url: linkUrl,
      description,
    },
    201,
  );
  const preset = await api(
    "/presets",
    "POST",
    { academic_year: 2026, semester: "2" },
    201,
  );
  await api(
    `/presets/${preset.id}/entries`,
    "POST",
    { title: scheduleTitle, weekday: 1, start_min: 540, end_min: 600, place },
    201,
  );
  await p.goto(base + `/#group/${g.id}`);
  await p.getByRole("heading", { name: group, exact: true }).waitFor();
  assert.equal(
    await p.locator(".group-description").textContent(),
    description,
  );
  assert.equal(
    await p.locator(".account-menu summary").textContent(),
    Array.from(user)[0] + user,
  );
  assert.equal(await p.locator(".shortcut-title").textContent(), linkTitle);
  await p.locator("[data-action=edit-project]").click();
  assert.equal(await p.locator("dialog input[name=name]").inputValue(), group);
  assert.equal(await p.locator("dialog textarea").inputValue(), description);
  assert.equal(
    await p.locator("dialog input[name=name]").getAttribute("value"),
    null,
  );
  // Display the actual localized server success message after UI save.
  await p.locator("dialog input[name=name]").fill(group + " 수정");
  const savedResponse = p.waitForResponse(
    (r) =>
      r.url() === base + `/api/projects/${g.id}` &&
      r.request().method() === "PATCH",
  );
  await p.locator("dialog button[type=submit]").click();
  const success = await (await savedResponse).json();
  await p.waitForFunction(
    (message) => document.querySelector("#toast").textContent === message,
    success.message,
  );
  await p
    .getByRole("heading", { name: group + " 수정", exact: true })
    .waitFor();
  await p.locator("[data-action=edit-project]").click();
  await p.locator("dialog input[name=name]").fill("   ");
  const failedResponse = p.waitForResponse(
    (r) =>
      r.url() === base + `/api/projects/${g.id}` &&
      r.request().method() === "PATCH",
  );
  await p.locator("dialog button[type=submit]").click();
  const failure = await (await failedResponse).json();
  await p.waitForFunction(
    (message) =>
      document.querySelector("dialog .error").textContent === message,
    failure.message,
  );
  assert.equal(await p.locator("dialog input[name=name]").inputValue(), "   ");
  // Treat server-supplied messages as text, on both failure and success.
  const errorMessage = "R11_ERR<img src=x onerror=window.__xss=1>";
  await p.route("**/api/projects/" + g.id, async (route) => {
    if (route.request().method() === "PATCH")
      await route.fulfill({ status: 500, json: { message: errorMessage } });
    else await route.continue();
  });
  await p.locator("dialog input[name=name]").fill(group);
  await p.locator("dialog button[type=submit]").click();
  await p.waitForFunction(
    (msg) => document.querySelector("dialog .error").textContent === msg,
    errorMessage,
  );
  assert.equal(await p.locator("dialog input[name=name]").inputValue(), group);
  await p.unroute("**/api/projects/" + g.id);
  const successMessage = "R11_OK<svg onload=window.__xss=1>";
  await p.route("**/api/projects/" + g.id, async (route) => {
    if (route.request().method() === "PATCH") {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), message: successMessage },
      });
    } else await route.continue();
  });
  await p.locator("dialog button[type=submit]").click();
  await p.waitForFunction(
    (msg) => document.querySelector("#toast").textContent === msg,
    successMessage,
  );
  await p.unroute("**/api/projects/" + g.id);
  await p.goto(base + `/#group-links/${g.id}`);
  await p.locator("[data-action=edit-link]").click();
  await p.locator("#link-form").waitFor();
  assert.equal(await p.locator("input[name=title]").inputValue(), linkTitle);
  assert.equal(await p.locator("input[name=url]").inputValue(), linkUrl);
  await p.goto(base + `/#group-members/${g.id}`);
  await p.locator(".members-list strong").waitFor();
  assert.equal(await p.locator(".members-list strong").textContent(), user);
  await p.goto(base + "/#presets");
  await p.locator(".week-event").waitFor();
  assert.equal(
    await p.locator(".week-event strong").textContent(),
    scheduleTitle,
  );
  await p.locator(".week-event").click();
  assert.equal(
    await p.locator("dialog input[name=title]").inputValue(),
    scheduleTitle,
  );
  assert.equal(await p.locator("dialog input[name=place]").inputValue(), place);
  await p.locator("dialog [data-action=close]").click();
  await api(`/meetings/${m.id}/response`, "PUT", {
    time_revision: 0,
    slots: [{ date: "2026-12-07", minute: 540 }],
  });
  await p.goto(base + `/#meeting/${m.id}/results`);
  const availableCell = p.locator('[data-result="2026-12-07|540"]');
  await availableCell.hover();
  assert.ok(
    (await p.locator("#heatmap-detail").textContent()).includes(
      "가능: " + user,
    ),
  );
  await p.mouse.move(0, 0);
  await p.locator('[data-result="2026-12-07|570"]').focus();
  assert.ok(
    (await p.locator("#heatmap-detail").textContent()).includes(
      "불가능: " + user,
    ),
    JSON.stringify(await p.locator("#heatmap-detail").textContent()) +
      " / " +
      (await p
        .locator('[data-result="2026-12-07|570"]')
        .getAttribute("data-detail")),
  );
  assert.equal(
    await p.locator("#heatmap-detail img, #heatmap-detail script").count(),
    0,
  );
  await api(`/meetings/${m.id}/confirm-time`, "POST", {
    date: "2026-12-07",
    start_min: 540,
    end_min: 600,
  });
  await api(`/meetings/${m.id}/confirm-place`, "POST", {
    name: place,
    region: description,
    description,
    time_revision: 1,
    url: linkUrl,
  });
  await p.goto(base + `/#meeting/${m.id}/overview`);
  await p.getByRole("heading", { name: meetingName, exact: true }).waitFor();
  assert.ok(
    (await p.locator(".overview-details").textContent()).includes(place),
  );
  await p.goto(base + `/#meeting/${m.id}/share`);
  await p.locator("#share-text").waitFor();
  assert.ok(
    (await p.locator("#share-text").inputValue()).includes(meetingName),
  );
  assert.ok((await p.locator("#share-text").inputValue()).includes(place));
  await p.goto(base + `/#meeting/${m.id}/edit-final`);
  await p.locator("#final-edit-form").waitFor();
  assert.equal(
    await p.locator("#final-edit-form input[name=name]").inputValue(),
    place,
  );
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator("[data-action=language]").click();
  await p
    .getByRole("heading", {
      name: "Edit confirmed place",
      exact: true,
    })
    .waitFor();
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await p.screenshot({ path: "/tmp/moa-r11-mobile.png", fullPage: true });
  // The binder handles entities, quote breakouts, URLs and token-looking text.
  const probes = await p.evaluate(() => {
    const { bindValue, render } = MoaView,
      root = document.createElement("div");
    const cases = [
      "R11_<img src=x onerror=window.__xss=1>",
      "R11_</textarea><script>window.__xss=1</script>",
      'R11_" autofocus onfocus=window.__xss=1 x="',
      "R11_&lt;svg/onload=window.__xss=1&gt; &amp; ` '${x}",
    ];
    for (const value of cases) {
      render(
        root,
        `<p>${bindValue(value)}</p><input value="${bindValue(value)}"><textarea>${bindValue(value)}</textarea><button title="${bindValue(value)}">ok</button>`,
      );
      if (
        root.querySelector("p").textContent !== value ||
        root.querySelector("input").value !== value ||
        root.querySelector("textarea").value !== value ||
        root.querySelector("button").title !== value ||
        root.querySelector("img,script,svg")
      )
        throw Error("Literal binding failed");
    }
    const marker = bindValue("secret");
    render(root, `<p>${bindValue(marker)}</p>`);
    if (root.textContent !== marker) throw Error("Bindings must not recurse");
    render(
      root,
      `<a href="${bindValue("javascript:window.__xss=1")}">link</a>`,
    );
    if (root.querySelector("a").hasAttribute("href"))
      throw Error("Unsafe URL accepted");
    return cases.length;
  });
  assert.equal(probes, 4);
  const audit = await p.evaluate(() => ({
    xss: window.__xss,
    ...window.__sinkAudit,
  }));
  assert.equal(audit.xss, 0);
  assert.deepEqual(audit.html, []);
  assert.ok(audit.text.length > 0);
  assert.ok(audit.value.length > 0);
  assert.deepEqual(badRequests, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS R11: persisted malicious names/descriptions/schedules/places/shortcuts, literal textContent/value, user data absent from HTML sink, unsafe URL blocked, actual server success/400/500 messages, failed edits retained, KO/EN mobile, no XSS or JS errors",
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
