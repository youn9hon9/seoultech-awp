require("dotenv").config();

const path = require("node:path");
const express = require("express");
const session = require("express-session");
const authRoutes = require("./routes/auth");
const limitAuth = require("./lib/auth-rate-limit");

const secret = process.env.SESSION_SECRET;
if (!secret || secret.length < 32) {
  console.error(
    "SESSION_SECRET must be at least 32 characters. See .env.example.",
  );
  process.exit(1);
}

const app = express();
const db = require("./database");
const sessionStore = new session.MemoryStore();
app.locals.sessionStore = sessionStore;
app.locals.demoSessions = require("./lib/demo-sessions")({
  onEnd(entry) {
    require("./lib/helper-memory").forget(entry.db);
    for (const id of entry.sessionIds) sessionStore.destroy(id, () => {});
  },
});
if (process.env.RENDER || process.env.VERCEL) app.set("trust proxy", 1);
app.use(express.json({ limit: "100kb" }));
app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  if (
    req.path.startsWith("/api/") &&
    !["GET", "HEAD", "OPTIONS"].includes(req.method)
  ) {
    const deny = (message, english) =>
      res.status(403).json({
        message: req.get("Accept-Language")?.startsWith("en")
          ? english
          : message,
      });
    // A cross-site form cannot set this custom header; cross-origin fetch
    // needs a CORS preflight, which this server does not allow.
    if (req.get("X-Moa-Request") !== "1")
      return deny(
        "요청을 확인할 수 없습니다. 화면을 새로고침하세요.",
        "Request could not be verified. Refresh the page.",
      );
    if (req.get("Sec-Fetch-Site") === "cross-site")
      return deny(
        "다른 사이트에서 보낸 요청은 허용하지 않습니다.",
        "Requests from another site are not allowed.",
      );
    const origin = req.get("origin");
    if (origin) {
      try {
        const source = new URL(origin);
        if (
          source.host !== req.get("host") ||
          source.protocol !== `${req.protocol}:`
        )
          return deny(
            "다른 사이트에서 보낸 요청은 허용하지 않습니다.",
            "Requests from another site are not allowed.",
          );
      } catch {
        return deny("올바르지 않은 요청입니다.", "Invalid request.");
      }
    }
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.use(
  session({
    secret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure:
        Boolean(process.env.RENDER) || process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 1000,
    },
  }),
);

app.get("/app-config.js", (req, res) => {
  res.type("application/javascript");
  res.setHeader("Cache-Control", "no-store");
  res.send(
    `window.APP_CONFIG = Object.freeze({ googleOauthClientId: ${JSON.stringify(process.env.GOOGLE_OAUTH_CLIENT_ID || "")}, googleMapsBrowserKey: ${JSON.stringify(process.env.GOOGLE_MAPS_BROWSER_API_KEY || "")}, googleMapId: ${JSON.stringify(process.env.GOOGLE_MAP_ID || "DEMO_MAP_ID")} });`,
  );
});
app.get("/api/health", (req, res) => res.json({ status: "ok" }));
app.get("/vendor/qrcode.js", (req, res) =>
  res.sendFile(
    path.join(__dirname, "node_modules/qrcode-generator/dist/qrcode.js"),
  ),
);
// A cookie identifies the server session. Neither a header nor a request body
// can choose another visitor's connection. Expired demo sessions never fall back
// to the normal database, even when their numeric user IDs happen to match.
app.use("/api", (req, res, next) => {
  const publicAccount = [
    "/login",
    "/login/google",
    "/register",
    "/logout",
    "/demo/start",
    "/health",
  ].includes(req.path);
  if (!req.session.demoId || publicAccount)
    return db.withConnection(db.persistent, next);
  const lease = app.locals.demoSessions.acquire(req.session.demoId);
  if (!lease) {
    return req.session.destroy(() => {
      res.clearCookie("connect.sid");
      res.status(401).json({
        code: "demo_expired",
        message: req.get("Accept-Language")?.startsWith("en")
          ? "This demo has ended. Start a new demo to continue."
          : "체험이 종료되었습니다. 새 체험을 시작하세요.",
      });
    });
  }
  req.demo = lease.entry;
  const release = () => {
    // An in-flight request must not save an expired session back into the store.
    if (lease.entry.ended) sessionStore.destroy(req.sessionID, () => {});
    lease.release();
  };
  res.once("finish", release);
  res.once("close", release);
  db.withConnection(lease.entry.db, next);
});
app.use("/api", require("./lib/api-feedback"));
app.use("/api", limitAuth);
app.post("/api/demo/start", (req, res, next) => {
  const manager = app.locals.demoSessions;
  const existing =
    req.session.demoId && manager.get(req.session.demoId, { touch: true });
  if (existing) {
    const user = existing.db
      .prepare("SELECT id,name,email,password_hash FROM users WHERE id=?")
      .get(req.session.userId);
    if (
      user &&
      req.session.authStamp ===
        require("./lib/session-identity")(user.password_hash)
    ) {
      const { id, name, email } = user;
      return res.json({
        user: { id, name, email },
        demo: manager.info(existing),
      });
    }
    manager.end(existing.id);
  }
  if (req.session.userId && !req.session.demoId)
    return res.status(409).json({ message: "Log out before starting a demo." });
  let entry;
  try {
    entry = manager.create();
  } catch (error) {
    return next(error);
  }
  req.session.regenerate((error) => {
    if (error) {
      manager.end(entry.id);
      return next(error);
    }
    req.session.demoId = entry.id;
    entry.sessionIds.add(req.sessionID);
    req.session.userId = entry.user.id;
    req.session.authStamp = require("./lib/session-identity")(
      entry.user.password_hash,
    );
    // Browser-session cookie; server-side idle and absolute deadlines are authoritative.
    req.session.cookie.maxAge = null;
    req.session.save((error) => {
      if (error) {
        manager.end(entry.id);
        return next(error);
      }
      const { id, name, email } = entry.user;
      res
        .status(201)
        .json({ user: { id, name, email }, demo: manager.info(entry) });
    });
  });
});
app.use("/api", authRoutes);
app.use("/api", require("./routes/moa"));
const lifecycle = require("./lib/lifecycle")(require("./database"));
lifecycle.purge();
const cleanupTimer = setInterval(() => {
  lifecycle.purge();
  app.locals.demoSessions.sweep();
}, 60000);
cleanupTimer.unref();
app.use("/api", (req, res) => res.status(404).json({ message: "Not found" }));
app.use(express.static(path.join(__dirname, "public")));
app.use((err, req, res, next) => {
  if (err.status && err.status < 500)
    return res.status(err.status).json({
      code: err.code,
      field: err.field,
      message: req.get("Accept-Language")?.startsWith("en")
        ? err.english || err.message
        : err.message,
    });
  if (err.code?.startsWith("SQLITE_CONSTRAINT"))
    return res.status(409).json({
      message: req.get("Accept-Language")?.startsWith("en")
        ? "This value already exists or conflicts with the data rules."
        : "이미 등록된 값이거나 데이터 조건과 충돌합니다.",
    });
  console.error(err);
  res.status(500).json({
    message: req.get("Accept-Language")?.startsWith("en")
      ? "Something went wrong. Please try again."
      : "처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
  });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  const server = app.listen(port, "0.0.0.0", () =>
    console.log(`Server listening on port ${server.address().port}`),
  );
}

module.exports = app;
