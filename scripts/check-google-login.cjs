// The SDK and signature verifier are replaced only inside this test process.
// The real API, database, cookies, navigation and DOM rendering remain in use.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-google-ui-"));
process.env.DB_PATH = path.join(tmp, "test.db");
process.env.SESSION_SECRET =
  "google-ui-test-only-at-least-thirty-two-characters";
process.env.NODE_ENV = "test";
process.env.GOOGLE_OAUTH_CLIENT_ID = "";
process.env.RENDER = "";
process.env.VERCEL = "";
const clientId = "ui-test.apps.googleusercontent.com";
const libraryPath = require.resolve("google-auth-library");
const library = require(libraryPath);
const name = '<img src=x onerror="window.injected=true">';
const profiles = {
  valid: { sub: "google-ui-1", email: "google@example.test", name },
  other: {
    sub: "google-ui-2",
    email: "other@example.test",
    name: "다른 사용자",
  },
  collision: {
    sub: "google-ui-local",
    email: "local@example.test",
    name: "기존 계정",
  },
};
require.cache[libraryPath].exports = {
  ...library,
  OAuth2Client: class {
    async verifyIdToken({ idToken, audience }) {
      assert.equal(audience, clientId);
      if (!profiles[idToken]) throw new Error("Invalid signature");
      return {
        getPayload: () => ({ ...profiles[idToken], email_verified: true }),
      };
    }
  },
};
const app = require("../server");
const db = require("../database");
const server = app.listen(0, "127.0.0.1");
const sdk = `
window.sdkInitializations = 0;
window.google = { accounts: { id: {
  initialize(options) { window.sdkInitializations++; window.googleOptions = options; },
  disableAutoSelect() { window.googleSignedOut = true; },
  renderButton(container, options) {
    window.lastGoogleOptions = options;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = options.locale === 'en' ? 'Continue with Google' : 'Google 계정으로 계속하기';
    button.style.width = options.width + 'px';
    button.onclick = () => window.googleOptions.callback({credential: window.testCredential || 'valid'});
    container.append(button);
  }
}}};`;
(async () => {
  let browser;
  try {
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({
      headless: true,
      channel: "chromium",
      args: ["--disable-gpu", "--disable-software-rasterizer"],
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
    });
    let blockSdk = false,
      sdkRequests = 0;
    await context.route(
      "https://accounts.google.com/gsi/client",
      async (route) => {
        sdkRequests++;
        if (blockSdk) return route.abort();
        return route.fulfill({
          contentType: "application/javascript",
          body: sdk,
        });
      },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const ready = () => page.locator(".auth-shell").waitFor();
    const googleButton = () => page.locator("#google-login button");
    const send = async (url, body) => {
      const response = await context.request.post(base + "/api" + url, {
        data: body,
        headers: { "X-Moa-Request": "1" },
      });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const logout = async () => {
      await page.locator("#account-menu summary").click();
      await page.locator('[data-action="logout"]').click();
      await ready();
    };
    const language = async (code) => {
      await page.locator('[data-action="language"]').click();
      // Support the deployed language toggle as well as the pending menu UI.
      const option = page.locator(`[data-language="${code}"]`);
      if (await option.count()) await option.click();
      await googleButton().waitFor();
    };
    // No configuration: preserve email and demo, do not contact Google.
    await page.goto(base);
    await ready();
    assert.equal(await page.locator("#google-login").count(), 0);
    assert.equal(sdkRequests, 0);
    await send("/register", {
      name: "기존 사용자",
      email: "local@example.test",
      password: "GoogleTest123!",
    });
    await page.getByLabel("이메일", { exact: true }).fill("local@example.test");
    await page.getByLabel("비밀번호", { exact: true }).fill("GoogleTest123!");
    await page.locator("form button[type=submit]").click();
    await page.locator("#account-menu").waitFor();
    const project = await send("/projects", { name: "Google 초대 검증" });
    const invitation = await send("/invites", {
      scope: "project",
      id: project.id,
    });
    await logout();
    process.env.GOOGLE_OAUTH_CLIENT_ID = clientId;
    // Script failure is recoverable; email inputs survive a retry.
    blockSdk = true;
    await page.reload();
    await page.locator("#google-login-retry").waitFor();
    await page.getByLabel("이메일", { exact: true }).fill("local@example.test");
    blockSdk = false;
    await page.locator("#google-login-retry").click();
    await googleButton().waitFor();
    assert.equal(
      await page.getByLabel("이메일", { exact: true }).inputValue(),
      "local@example.test",
    );
    assert.equal(
      await page.evaluate(() => window.googleOptions.auto_select),
      false,
    );
    // Missing callback credentials and network errors leave email input intact.
    await page.evaluate(() => window.googleOptions.callback({}));
    await page
      .getByText("Google 계정을 다시 선택하세요.", { exact: true })
      .waitFor();
    await page.route("**/api/login/google", (route) => route.abort());
    await googleButton().click();
    await page
      .getByText("연결하지 못했습니다. 입력은 유지됩니다. 다시 시도하세요.", {
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page.getByLabel("이메일", { exact: true }).inputValue(),
      "local@example.test",
    );
    await page.unroute("**/api/login/google");
    // Failed server verification and account collision remain on the login screen.
    await page.evaluate(() => {
      window.testCredential = "invalid";
    });
    await googleButton().click();
    await page
      .getByText("Google 인증을 확인하지 못했습니다. 다시 로그인하세요.", {
        exact: true,
      })
      .waitFor();
    await page.evaluate(() => {
      window.testCredential = "collision";
    });
    await googleButton().click();
    await page
      .getByText(
        "이 이메일로 만든 계정이 있습니다. 기존 방식으로 로그인해 주세요.",
        { exact: true },
      )
      .waitFor();
    assert.equal((await context.request.get(base + "/api/me")).status(), 401);
    await language("en");
    await googleButton().click();
    await page
      .getByText(
        "An account with this email already exists. Use your original sign-in method.",
        { exact: true },
      )
      .waitFor();
    await language("ko");
    assert.equal(await page.evaluate(() => window.sdkInitializations), 1);
    await page.locator('[data-action="auth-switch"]').click();
    await googleButton().waitFor();
    await page.getByLabel("이름", { exact: true }).waitFor();
    // Responsive button survives changing viewport without a reload.
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      await page.waitForFunction(() => {
        const host = document.querySelector("#google-login");
        return (
          host.querySelector("button").getBoundingClientRect().width <=
          host.getBoundingClientRect().width
        );
      });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await page.goto(base + "#join/" + invitation.token);
    await googleButton().waitFor();
    await page.getByText("Google 초대 검증", { exact: true }).waitFor();
    await page.evaluate(() => {
      window.testCredential = "valid";
    });
    await googleButton().click();
    await page.locator("#account-menu").waitFor();
    assert.equal(new URL(page.url()).hash, "#join/" + invitation.token);
    assert.equal(
      (await (await context.request.get(base + "/api/workspace")).json())
        .projects.length,
      0,
    );
    assert.equal(
      await page.locator(".account-menu summary").textContent(),
      "<" + name,
    );
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.equal(await page.locator(".account-menu img").count(), 0);
    assert.match(await page.locator("#toast").textContent(), /로그인했습니다/);
    const user = (await (await context.request.get(base + "/api/me")).json())
      .user;
    await page.reload();
    await page.locator("#account-menu").waitFor();
    assert.equal(
      (await (await context.request.get(base + "/api/me")).json()).user.id,
      user.id,
    );
    await page.evaluate(() => {
      location.hash = "#account/password";
    });
    await page
      .getByText("Google 계정의 비밀번호는 Google에서 변경하세요.", {
        exact: true,
      })
      .waitFor();
    // Deletion reuses the SDK but verifies the same account on the server.
    await page.evaluate(() => {
      location.hash = "#account/delete";
    });
    await page.locator("#google-reauth button").waitFor();
    await page.getByLabel("가입 이메일 확인 *").fill("google@example.test");
    await page.evaluate(() => {
      window.testCredential = "other";
    });
    await page.locator("#google-reauth button").click();
    await page.locator("#delete-account-form button[type=submit]").click();
    await page
      .locator("#delete-account-form .error")
      .filter({ hasText: /./ })
      .waitFor();
    assert.equal((await context.request.get(base + "/api/me")).status(), 200);
    await page.evaluate(() => {
      location.hash = "#groups";
    });
    await page.locator(".page").waitFor();
    await logout();
    await googleButton().waitFor();
    assert.equal(await page.evaluate(() => window.googleSignedOut), true);
    assert.equal((await context.request.get(base + "/api/me")).status(), 401);
    // Late Google callbacks cannot replace an active demo session.
    await page.locator('[data-action="demo-login"]').click();
    await page.locator(".demo-session-note").waitFor();
    const demo = (
      await (await context.request.get(base + "/api/workspace")).json()
    ).demo.namespace;
    await page.evaluate(() =>
      window.googleOptions.callback({ credential: "valid" }),
    );
    assert.equal(
      (await (await context.request.get(base + "/api/workspace")).json()).demo
        .namespace,
      demo,
    );
    await logout();
    await googleButton().waitFor();
    await page.evaluate(() => {
      window.testCredential = "valid";
    });
    await googleButton().click();
    await page.locator("#account-menu").waitFor();
    assert.equal(
      (await (await context.request.get(base + "/api/me")).json()).user.id,
      user.id,
    );
    assert.equal(
      db
        .prepare("SELECT count(*) n FROM users WHERE google_sub=?")
        .get("google-ui-1").n,
      1,
    );
    assert.equal(
      db
        .prepare("SELECT google_sub FROM users WHERE email=?")
        .get("local@example.test").google_sub,
      null,
    );
    await page.evaluate(() => {
      location.hash = "#account/delete";
    });
    await page.locator("#google-reauth button").waitFor();
    await page.locator("#google-reauth button").click();
    await page.getByLabel("가입 이메일 확인 *").fill("google@example.test");
    await page.locator("#delete-account-form button[type=submit]").click();
    await ready();
    assert.equal((await context.request.get(base + "/api/me")).status(), 401);
    assert.equal(
      db
        .prepare("SELECT count(*) n FROM users WHERE google_sub=?")
        .get("google-ui-1").n,
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS Google UI: config absent, email login, SDK failure/retry, ko/en, invalid token, email collision, signup, 320/390/1440px, invite retained without joining, literal profile text, refresh/logout, demo isolation, account reuse and deletion reauthentication",
    );
    console.log(
      "Google SDK and token verifier are mocked; real Google account consent remains a deployed manual check.",
    );
  } finally {
    if (browser) await browser.close();
    app.locals.demoSessions.closeAll();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    require.cache[libraryPath].exports = library;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
