const Database = require("better-sqlite3");
const { randomUUID } = require("node:crypto");
const seed = require("./demo-fixture");
const { fail } = require("./validation");
module.exports = function createDemoSessions({
  clock = Date.now,
  idleMs = 30 * 60 * 1000,
  maxMs = 2 * 60 * 60 * 1000,
  limit = 50,
  onEnd = () => {},
} = {}) {
  const sessions = new Map();
  const close = (entry) => {
    if (!entry.activeRequests && entry.db.open) entry.db.close();
  };
  const end = (id) => {
    const entry = sessions.get(id);
    if (!entry) return false;
    sessions.delete(id);
    entry.ended = true;
    require("./helper-memory").forget(entry.db);
    onEnd(entry);
    close(entry);
    return true;
  };
  const expired = (entry, now) =>
    now - entry.lastSeen >= idleMs || now - entry.createdAt >= maxMs;
  const sweep = (now = clock()) => {
    for (const [id, entry] of sessions) if (expired(entry, now)) end(id);
  };
  function get(id, { touch = false } = {}) {
    const entry = sessions.get(id);
    if (!entry) return null;
    const now = clock();
    if (expired(entry, now)) {
      end(id);
      return null;
    }
    if (touch) entry.lastSeen = now;
    return entry;
  }
  function create() {
    sweep();
    if (sessions.size >= limit)
      fail(
        503,
        "현재 체험 공간이 모두 사용 중입니다. 잠시 후 다시 시도하세요.",
        "All demo spaces are currently in use. Try again shortly.",
      );
    const db = new Database(":memory:");
    try {
      const now = clock(),
        user = seed(db, now),
        id = randomUUID();
      seed.startPlaceHelper(db, user, now);
      const entry = {
        id,
        namespace: randomUUID(),
        db,
        user,
        createdAt: now,
        lastSeen: now,
        activeRequests: 0,
        ended: false,
        sessionIds: new Set(),
      };
      sessions.set(id, entry);
      return entry;
    } catch (error) {
      require("./helper-memory").forget(db);
      db.close();
      throw error;
    }
  }
  function acquire(id) {
    const entry = get(id, { touch: true });
    if (!entry) return null;
    entry.activeRequests++;
    let released = false;
    return {
      entry,
      release() {
        if (released) return;
        released = true;
        entry.activeRequests--;
        if (entry.ended) close(entry);
      },
    };
  }
  const info = (entry) => ({
    active: true,
    namespace: entry.namespace,
    group_order: seed.groupOrder,
    idle_minutes: idleMs / 60000,
    max_minutes: maxMs / 60000,
    expires_at: Math.min(entry.lastSeen + idleMs, entry.createdAt + maxMs),
  });
  return {
    create,
    get,
    acquire,
    end,
    sweep,
    info,
    get size() {
      return sessions.size;
    },
    closeAll() {
      for (const id of sessions.keys()) end(id);
    },
  };
};
