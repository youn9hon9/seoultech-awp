module.exports = function lifecycle(db) {
  const purge = () =>
    db.prepare("DELETE FROM meetings WHERE expires_at<=?").run(Date.now())
      .changes;
  return { purge };
};
