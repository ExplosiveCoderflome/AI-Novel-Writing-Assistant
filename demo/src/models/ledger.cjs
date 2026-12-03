const {DatabaseSync} = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

/** Reservations survive crashes. Unknown supplier usage is never silently refunded. */
class ModelLedger {
  constructor(config) {
    this.config = config;
    fs.mkdirSync(config.dataDir, {recursive: true});
    this.db = new DatabaseSync(path.join(config.dataDir, 'usage.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS ModelReservation (
        id TEXT PRIMARY KEY, visitorId TEXT NOT NULL, reserved INTEGER NOT NULL,
        settled INTEGER, status TEXT NOT NULL, createdAt INTEGER NOT NULL
      ); CREATE INDEX IF NOT EXISTS model_visitor ON ModelReservation(visitorId);`);
  }
  reserve(id, visitorId, tokens) {
    const limits = this.config;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const totals = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM ModelReservation WHERE status != 'not_dispatched'`).get();
      const own = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM ModelReservation WHERE visitorId=? AND status != 'not_dispatched'`).get(visitorId);
      if (totals.requests >= limits.maxGlobalRequests || own.requests >= limits.maxVisitorRequests ||
          totals.tokens + tokens > limits.maxGlobalTokens || own.tokens + tokens > limits.maxVisitorTokens) {
        const error = new Error('体验调用额度不足，请保存并导出作品。');
        error.status = 429; error.code = 'DEMO_MODEL_QUOTA'; throw error;
      }
      this.db.prepare('INSERT INTO ModelReservation VALUES (?,?,?,?,?,?)').run(id, visitorId, tokens, null, 'reserved', Date.now());
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  settle(id, usage) {
    if (Number.isSafeInteger(usage) && usage >= 0) {
      this.db.prepare("UPDATE ModelReservation SET settled=?,status='settled' WHERE id=? AND status='reserved'").run(usage, id);
    } else this.db.prepare("UPDATE ModelReservation SET status='unknown' WHERE id=? AND status='reserved'").run(id);
  }
  close() { this.db.close(); }
}
module.exports = {ModelLedger};
