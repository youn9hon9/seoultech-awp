const db = require("../database");
const stamp = require("../lib/session-identity");
function requireAuth(req, res, next) {
  const user =
    req.session.userId &&
    db
      .prepare("SELECT password_hash FROM users WHERE id=?")
      .get(req.session.userId);
  if (!user || req.session.authStamp !== stamp(user.password_hash)) {
    req.session.destroy(() => {});
    return res.status(401).json({ message: "Authentication required" });
  }
  next();
}
module.exports = requireAuth;
