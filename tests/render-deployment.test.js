const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test(
  "Render production: actual entrypoint, proxy HTTPS cookies, CSRF and isolated demo",
  { timeout: 30000 },
  async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "moa-render-"));
    // Run outside the checkout so dotenv cannot load a developer's real credentials.
    const child = spawn(
      process.execPath,
      [path.resolve(__dirname, "../server.js")],
      {
        cwd: temp,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          RENDER: "true",
          PORT: "0",
          DB_PATH: path.join(temp, "preview.db"),
          SESSION_SECRET:
            "render-smoke-test-only-secret-at-least-32-characters",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let logs = "";
    child.stderr.on("data", (data) => {
      logs += data;
    });
    const exited = once(child, "exit");
    try {
      const port = await new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error(`Startup timeout: ${logs}`)),
          10000,
        );
        const fail = (error) => {
          clearTimeout(timeout);
          reject(error);
        };
        child.once("error", fail);
        child.once("exit", (code) =>
          fail(new Error(`Server exited ${code}: ${logs}`)),
        );
        let output = "";
        child.stdout.on("data", (data) => {
          output += data;
          const match = output.match(/Server listening on port (\d+)/);
          if (match) {
            clearTimeout(timeout);
            resolve(Number(match[1]));
          }
        });
      });
      const base = `http://127.0.0.1:${port}`;
      const request = (
        route,
        {
          method = "GET",
          body,
          cookie = "",
          origin = `https://127.0.0.1:${port}`,
          csrf = true,
        } = {},
      ) =>
        fetch(base + route, {
          method,
          headers: {
            "X-Forwarded-Proto": "https",
            Origin: origin,
            Cookie: cookie,
            ...(csrf ? { "X-Moa-Request": "1" } : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(8000),
        });
      let response = await request("/api/health");
      assert.deepEqual(await response.json(), { status: "ok" });
      for (const resource of [
        "/",
        "/js/app.js",
        "/css/tokens.css",
        "/vendor/qrcode.js",
        "/app-config.js",
      ]) {
        response = await request(resource);
        assert.equal(response.status, 200, resource);
        assert.ok((await response.text()).length > 0, resource);
      }
      const user = {
        name: "배포 확인",
        email: "render@example.test",
        password: "RenderTest2026!",
      };
      response = await request("/api/register", { method: "POST", body: user });
      assert.equal(response.status, 201);
      response = await request("/api/login", { method: "POST", body: user });
      assert.equal(response.status, 200);
      const setCookie = response.headers.get("set-cookie");
      assert.match(setCookie, /; Secure/i);
      assert.match(setCookie, /; HttpOnly/i);
      assert.match(setCookie, /; SameSite=Lax/i);
      const cookie = setCookie.split(";")[0];
      response = await request("/api/me", { cookie });
      assert.equal((await response.json()).user.email, user.email);
      response = await request("/api/projects", {
        method: "POST",
        cookie,
        body: { name: "배포 확인 그룹" },
      });
      assert.equal(response.status, 201);
      response = await request("/api/projects", {
        method: "POST",
        cookie,
        origin: "https://another.example",
        body: { name: "차단" },
      });
      assert.equal(response.status, 403);
      response = await request("/api/projects", {
        method: "POST",
        cookie,
        csrf: false,
        body: { name: "차단" },
      });
      assert.equal(response.status, 403);
      response = await request("/api/demo/start", { method: "POST", body: {} });
      assert.equal(response.status, 201);
      const demoCookie = response.headers.get("set-cookie").split(";")[0];
      assert.equal((await response.json()).user.name, "데모 사용자");
      response = await request("/api/workspace", { cookie: demoCookie });
      const demo = await response.json();
      assert.equal(demo.projects.length, 5);
      assert.ok(
        demo.projects.every((group) => group.name !== "배포 확인 그룹"),
      );
      response = await request("/api/workspace", { cookie });
      const normal = await response.json();
      assert.equal(normal.projects.length, 1);
      assert.equal(normal.projects[0].name, "배포 확인 그룹");
      response = await request("/api/logout", {
        method: "POST",
        cookie,
        body: {},
      });
      assert.equal(response.status, 200);
      response = await request("/api/me", { cookie });
      assert.equal(response.status, 401);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
      fs.rmSync(temp, { recursive: true, force: true });
    }
  },
);
