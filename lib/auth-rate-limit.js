const { createHash } = require("node:crypto");

const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_IP = 120;
const MAX_FAILED_PER_IP = 30;
const MAX_FAILED_PER_ACCOUNT_AND_IP = 5;
const requests = new Map();
const failedIps = new Map();
const failedAccounts = new Map();

function bucket(map, key, now) {
  const current = map.get(key);
  if (current && current.expires > now) return current;
  const fresh = { count: 0, expires: now + WINDOW_MS };
  map.set(key, fresh);
  return fresh;
}

function accountKey(ip, email) {
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase().slice(0, 254);
  if (!normalized) return null;
  return createHash("sha256").update(`${ip}\0${normalized}`).digest("hex");
}

function tooMany(req, res, expires) {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil((expires - Date.now()) / 1000))));
  return res.status(429).json({
    message: req.get("Accept-Language")?.startsWith("en")
      ? "Too many attempts. Try again later."
      : "요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
  });
}

module.exports = function limitAuth(req, res, next) {
  if (req.method !== "POST" || !["/login", "/login/google", "/register"].includes(req.path))
    return next();

  const now = Date.now();
  const ip = req.ip;
  const group = req.path === "/register" ? "register" : "login";
  const requestBucket = bucket(requests, `${group}:${ip}`, now);
  if (requestBucket.count >= MAX_REQUESTS_PER_IP)
    return tooMany(req, res, requestBucket.expires);

  const login = group === "login";
  const failedIp = login ? bucket(failedIps, ip, now) : null;
  if (failedIp && failedIp.count >= MAX_FAILED_PER_IP)
    return tooMany(req, res, failedIp.expires);
  const key = req.path === "/login" ? accountKey(ip, req.body?.email) : null;
  const failedAccount = key ? bucket(failedAccounts, key, now) : null;
  if (failedAccount && failedAccount.count >= MAX_FAILED_PER_ACCOUNT_AND_IP)
    return tooMany(req, res, failedAccount.expires);

  requestBucket.count++;
  if (login) {
    res.once("finish", () => {
      if (res.statusCode === 401) {
        bucket(failedIps, ip, Date.now()).count++;
        if (key) bucket(failedAccounts, key, Date.now()).count++;
      } else if (res.statusCode >= 200 && res.statusCode < 300 && key) {
        failedAccounts.delete(key);
      }
    });
  }
  next();
};

const sweep = setInterval(() => {
  const now = Date.now();
  for (const map of [requests, failedIps, failedAccounts])
    for (const [key, value] of map)
      if (value.expires <= now) map.delete(key);
}, WINDOW_MS);
sweep.unref();
