const express = require("express");
const bcrypt = require("bcryptjs");
const { randomBytes } = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const db = require("../database");
const requireAuth = require("../middleware/requireAuth");
const stamp = require("../lib/session-identity");
const { fail } = require("../lib/validation");

const router = express.Router();

const BCRYPT_COST = 12; // R7: 10 이상
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID_LOGIN = "Invalid email or password"; // R8: 존재하지 않는 이메일과 잘못된 비밀번호에 같은 메시지
const googleClient = new OAuth2Client();

function establishSession(req, res, next, user) {
  const demoId = req.demo?.id;
  const previousSessionId = req.sessionID;
  if (!demoId && req.session.demoId)
    req.app.locals.demoSessions.end(req.session.demoId);
  req.session.regenerate((error) => {
    if (error) return next(error);
    if (req.demo?.ended) {
      return req.session.destroy(() => {
        res.clearCookie("connect.sid");
        res
          .status(401)
          .json({
            code: "demo_expired",
            message: "체험이 종료되었습니다. 새 체험을 시작하세요.",
          });
      });
    }
    req.session.userId = user.id;
    if (demoId) {
      req.demo.sessionIds.delete(previousSessionId);
      req.demo.sessionIds.add(req.sessionID);
      req.session.demoId = demoId;
      req.session.cookie.maxAge = null;
    }
    req.session.authStamp = stamp(
      db.prepare("SELECT password_hash FROM users WHERE id=?").get(user.id)
        .password_hash,
    );
    req.session.save((saveError) => {
      if (saveError) return next(saveError);
      return res.json({
        message: "Logged in",
        user: { id: user.id, name: user.name, email: user.email },
      });
    });
  });
}

// POST /api/register (R6)
router.post("/register", (req, res) => {
  if (req.session.demoId)
    return res
      .status(409)
      .json({
        message: req.get("Accept-Language")?.startsWith("en")
          ? "End the demo before creating an account."
          : "체험을 종료한 뒤 회원가입하세요.",
      });
  const { name, email, password } = req.body || {};

  if (typeof name !== "string" || !name.trim() || name.trim().length > 50) {
    return res
      .status(400)
      .json({ message: "Name is required (max 50 characters)" });
  }
  if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim())) {
    return res.status(400).json({ message: "A valid email is required" });
  }
  // bcrypt는 72바이트까지만 사용하므로 바이트 길이로 검사합니다.
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return res
      .status(400)
      .json({ message: "Password must be 8+ characters and at most 72 bytes" });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = db
    .prepare("SELECT id FROM users WHERE email = ?")
    .get(normalizedEmail);
  if (existing) {
    return res.status(409).json({ message: "Email already registered" });
  }

  const passwordHash = bcrypt.hashSync(password, BCRYPT_COST);
  const result = db
    .prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)")
    .run(name.trim(), normalizedEmail, passwordHash);

  return res.status(201).json({
    message: "Registered",
    user: {
      id: result.lastInsertRowid,
      name: name.trim(),
      email: normalizedEmail,
    },
  });
});

// POST /api/login (R8)
router.post("/login", (req, res, next) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string") {
    return res.status(400).json({ message: "Email and password are required" });
  }

  const user = db
    .prepare("SELECT id, name, email, password_hash FROM users WHERE email = ?")
    .get(email.trim().toLowerCase());

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ message: INVALID_LOGIN });
  }

  return establishSession(req, res, next, user);
});

// Google Identity Services 버튼의 ID 토큰을 서버에서 검증합니다.
router.post("/login/google", async (req, res, next) => {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  if (!clientId)
    return res.status(503).json({ message: "Google login is not configured" });
  const credential = req.body?.credential;
  if (
    typeof credential !== "string" ||
    credential.length > 8192 ||
    !credential
  ) {
    return res.status(400).json({ message: "Google credential is required" });
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: clientId,
    });
    payload = ticket.getPayload();
  } catch {
    return res.status(401).json({ message: "Invalid Google credential" });
  }

  const sub = payload?.sub;
  const email =
    typeof payload?.email === "string"
      ? payload.email.trim().toLowerCase()
      : "";
  if (
    typeof sub !== "string" ||
    !sub ||
    sub.length > 255 ||
    typeof email !== "string" ||
    !EMAIL_PATTERN.test(email) ||
    payload.email_verified !== true
  ) {
    return res.status(401).json({ message: "Invalid Google credential" });
  }

  try {
    let user = db
      .prepare("SELECT id, name, email FROM users WHERE google_sub = ?")
      .get(sub);
    if (!user) {
      if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
        return res.status(409).json({
          message:
            "이 이메일로 만든 계정이 있습니다. 기존 방식으로 로그인해 주세요.",
        });
      }
      const name =
        String(payload.name || email.split("@")[0])
          .trim()
          .slice(0, 50) || "사용자";
      // 기존 비밀번호 컬럼은 필수값입니다. 무작위 비밀번호를 해시해 Google 계정에 저장합니다.
      const passwordHash = bcrypt.hashSync(
        randomBytes(32).toString("hex"),
        BCRYPT_COST,
      );
      const result = db
        .prepare(
          "INSERT INTO users (name, email, password_hash, google_sub) VALUES (?, ?, ?, ?)",
        )
        .run(name, email, passwordHash, sub);
      user = { id: Number(result.lastInsertRowid), name, email };
    }
    return establishSession(req, res, next, user);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({
        message: "이미 등록된 Google 계정입니다. 다시 시도해 주세요.",
      });
    }
    return next(error);
  }
});

// POST /api/logout (R8)
router.post("/logout", (req, res, next) => {
  if (req.session.demoId) req.app.locals.demoSessions.end(req.session.demoId);
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("connect.sid");
    return res.json({ message: "Logged out" });
  });
});

// GET /api/me
router.get("/me", requireAuth, (req, res) => {
  const user = db
    .prepare("SELECT id, name, email FROM users WHERE id = ?")
    .get(req.session.userId);
  if (!user) {
    return res.status(401).json({ message: "Authentication required" });
  }
  return res.json({ user });
});

function ownedResources(uid) {
  return {
    groups: db
      .prepare("SELECT id,name FROM projects WHERE owner_id=?")
      .all(uid),
    meetings: db
      .prepare("SELECT id,name FROM meetings WHERE host_id=?")
      .all(uid),
  };
}
router.get("/account", requireAuth, (req, res) => {
  const user = db
    .prepare("SELECT id,name,email,google_sub FROM users WHERE id=?")
    .get(req.session.userId);
  res.json({
    name: user.name,
    email: user.email,
    provider: user.google_sub ? "google" : "password",
    google_client_id: user.google_sub
      ? process.env.GOOGLE_OAUTH_CLIENT_ID || ""
      : "",
    owned: ownedResources(user.id),
  });
});
router.patch("/account/password", requireAuth, (req, res, next) => {
  const user = db
    .prepare("SELECT * FROM users WHERE id=?")
    .get(req.session.userId);
  if (user.google_sub)
    fail(
      409,
      "Google 계정의 비밀번호는 Google에서 변경하세요.",
      "Manage your Google password with Google.",
    );
  const { current_password, new_password } = req.body || {};
  if (
    typeof current_password !== "string" ||
    !bcrypt.compareSync(current_password, user.password_hash)
  )
    fail(403, "현재 비밀번호를 확인하세요.", "Check your current password.");
  if (
    typeof new_password !== "string" ||
    new_password.length < 8 ||
    Buffer.byteLength(new_password, "utf8") > 72
  )
    fail(
      400,
      "새 비밀번호는 8자 이상, 72바이트 이내로 입력하세요.",
      "Use at least 8 characters and at most 72 bytes for the new password.",
    );
  if (new_password === current_password)
    fail(
      400,
      "현재 비밀번호와 다른 비밀번호를 입력하세요.",
      "Choose a different password.",
    );
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(
    bcrypt.hashSync(new_password, BCRYPT_COST),
    user.id,
  );
  // Rotate this session; password fingerprint invalidates every older session.
  establishSession(req, res, next, user);
});
router.delete("/account", requireAuth, async (req, res, next) => {
  try {
    const user = db
      .prepare("SELECT * FROM users WHERE id=?")
      .get(req.session.userId);
    if (req.body?.confirm_email !== user.email)
      fail(
        400,
        "가입 이메일을 정확히 입력하세요.",
        "Type your account email exactly.",
      );
    if (user.google_sub) {
      if (!process.env.GOOGLE_OAUTH_CLIENT_ID)
        fail(
          503,
          "Google 재인증 연결이 필요합니다.",
          "Google reauthentication is not configured.",
        );
      let profile;
      try {
        profile = (
          await googleClient.verifyIdToken({
            idToken: req.body.credential,
            audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
          })
        ).getPayload();
      } catch {
        fail(
          403,
          "Google 계정을 다시 확인하세요.",
          "Verify your Google account again.",
        );
      }
      if (profile?.sub !== user.google_sub || profile.email_verified !== true)
        fail(
          403,
          "동일한 Google 계정으로 확인하세요.",
          "Verify the same Google account.",
        );
    } else if (
      typeof req.body?.password !== "string" ||
      !bcrypt.compareSync(req.body.password, user.password_hash)
    )
      fail(403, "비밀번호를 확인하세요.", "Check your password.");
    db.transaction(() => {
      const owned = ownedResources(user.id);
      if (owned.groups.length || owned.meetings.length)
        fail(
          409,
          "운영 중인 그룹과 약속을 먼저 삭제하세요. 다른 참여자의 자료는 자동 삭제하지 않습니다.",
          "Delete the groups and meetings you host first. Other participants’ resources are not deleted automatically.",
        );
      db.prepare("DELETE FROM presets WHERE user_id=?").run(user.id);
      for (const table of [
        "meeting_members",
        "project_members",
        "meeting_exclusions",
        "project_exclusions",
      ])
        db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(user.id);
      db.prepare("DELETE FROM users WHERE id=?").run(user.id);
    })();
    if (req.session.demoId) req.app.locals.demoSessions.end(req.session.demoId);
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("connect.sid");
      res.json({ ok: true });
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
