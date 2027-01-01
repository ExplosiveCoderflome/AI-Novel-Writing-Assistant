"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { configuredPolicy, validatePatch } = require("./policy.cjs");

const visitorColumns = "id, directory, databasePath, createdAt, expiresAt, status, creationIpHash";
const digest = value => createHash("sha256").update(value).digest("hex");

class GatewayError extends Error {
  constructor(statusCode, code, message, retryAfter) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.uiMessage = {key: `demo:gateway.${code}`, fallback: message};
    this.retryAfter = retryAfter;
  }
}

class Registry {
  constructor(config) {
    this.config = config;
    mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(config.dataDir, "control.sqlite"));
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS visitors (
        id TEXT PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE,
        directory TEXT NOT NULL UNIQUE, databasePath TEXT NOT NULL UNIQUE,
        createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('provisioning','ready','failed')),
        creationIpHash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS visitors_ip_time ON visitors(creationIpHash, createdAt);
      CREATE TABLE IF NOT EXISTS unopened_spaces (visitorId TEXT PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS visitors_expiry ON visitors(expiresAt);
      CREATE TABLE IF NOT EXISTS policy (id INTEGER PRIMARY KEY CHECK (id = 1), settings TEXT NOT NULL);
    `);
    this.db.prepare("INSERT OR IGNORE INTO policy(id,settings) VALUES(1,?)").run(JSON.stringify(configuredPolicy(config)));
    Object.assign(config, this.getPolicy());
  }

  getPolicy() {
    const defaults = configuredPolicy(this.config);
    const stored = JSON.parse(this.db.prepare("SELECT settings FROM policy WHERE id=1").get().settings);
    // Drop retired hosted-trial and BYOK quota keys cleanly when upgrading an existing control.sqlite.
    const retained = Object.fromEntries(
      Object.entries(stored).filter(([key]) => Object.hasOwn(defaults, key)),
    );
    const merged = { ...defaults, ...retained };
    if (!validatePatch(merged)) throw new Error("Demo 存储的限额策略无效。");
    return merged;
  }

  setPolicy(patch) {
    if (!validatePatch(patch)) throw new GatewayError(400, "DEMO_INVALID_POLICY", "请检查限额名称及数值范围。");
    this.db.exec("BEGIN IMMEDIATE");
    let updated;
    try {
      updated = { ...this.getPolicy(), ...patch };
      this.db.prepare("UPDATE policy SET settings = ? WHERE id = 1").run(JSON.stringify(updated));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    Object.assign(this.config, updated);
    return updated;
  }

  getVisitor(id) {
    return this.db.prepare(`SELECT ${visitorColumns} FROM visitors WHERE id = ?`).get(id) ?? null;
  }

  lookup(token) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return this.db.prepare(`SELECT ${visitorColumns} FROM visitors WHERE tokenHash = ? AND expiresAt > ?`)
      .get(digest(token), Date.now()) ?? null;
  }

  reserve(token, ip, checkStorage) {
    const config = this.config;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const tokenHash = digest(token);
      const existing = this.db.prepare(`SELECT ${visitorColumns} FROM visitors WHERE tokenHash = ?`).get(tokenHash);
      if (existing) {
        if (existing.expiresAt <= Date.now()) {
          throw new GatewayError(409, "DEMO_BOOTSTRAP_EXPIRED", "工作区准备时间已到期，请重新开始体验。");
        }
        this.db.exec("COMMIT");
        return { visitor: existing, created: false };
      }
      // Disk accounting includes retained files. An expired identity no longer reserves a live seat.
      const now = Date.now();
      const live = "expiresAt > ? AND status IN ('ready','provisioning')";
      // Bound the lightweight identities too, independently of provisioned databases.
      if (this.db.prepare("SELECT count(*) AS n FROM visitors WHERE " + live).get(now).n >= Math.max(100, config.maxSandboxes * 4)) {
        throw new GatewayError(503, "DEMO_SESSION_LIMIT", "体验人数较多，请稍后再试。", 60);
      }
      const ipHash = digest(ip);
      const recent = this.db.prepare("SELECT count(*) AS n, min(createdAt) AS oldest FROM visitors WHERE creationIpHash = ? AND createdAt > ?")
        .get(ipHash, now - config.creationWindowMs);
      if (recent.n >= config.maxCreatesPerIp) {
        const seconds = Math.max(1, Math.ceil((recent.oldest + config.creationWindowMs - now) / 1000));
        throw new GatewayError(429, "DEMO_CREATION_RATE", "已达到此网络的体验创建上限，请稍后再试。", seconds);
      }
      const own = this.db.prepare("SELECT count(*) AS n FROM visitors WHERE creationIpHash = ? AND " + live).get(ipHash, now).n;
      if (own >= config.maxSpacesPerNetwork) {
        throw new GatewayError(429, "DEMO_NETWORK_CAPACITY", "此网络的体验空间已满，请使用已有空间或在会话到期后重试。");
      }
      checkStorage?.();
      const id = randomUUID();
      const directory = path.join(config.dataDir, "sandboxes", id);
      const visitor = { id, directory, databasePath: path.join(directory, "workspace.db"), createdAt: now,
        expiresAt: now + config.sessionTtlMs, status: "ready" };
      this.db.prepare(`INSERT INTO visitors(id,tokenHash,directory,databasePath,createdAt,expiresAt,status,creationIpHash)
        VALUES(?,?,?,?,?,?,?,?)`).run(id, tokenHash, directory, visitor.databasePath, now, visitor.expiresAt, visitor.status, ipHash);
      this.db.prepare("INSERT INTO unopened_spaces VALUES (?)").run(id);
      this.db.exec("COMMIT");
      return { visitor, created: true };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  needsWorkspace(id) {
    return Boolean(this.db.prepare("SELECT 1 FROM unopened_spaces WHERE visitorId=?").get(id));
  }

  claimWorkspace(id) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const active = this.db.prepare(`SELECT count(*) AS n FROM visitors v
        WHERE expiresAt > ? AND status IN ('ready','provisioning')
        AND NOT EXISTS (SELECT 1 FROM unopened_spaces u WHERE u.visitorId=v.id)`).get(Date.now()).n;
      if (active >= this.config.maxSandboxes) throw new GatewayError(503, "DEMO_CAPACITY_FULL", "体验名额已满，请稍后再试。", 60);
      this.db.prepare("DELETE FROM unopened_spaces WHERE visitorId=?").run(id);
      this.db.prepare("UPDATE visitors SET status='provisioning' WHERE id=?").run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  deferProvisioning(id) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT OR IGNORE INTO unopened_spaces VALUES (?)").run(id);
      this.db.prepare("UPDATE visitors SET status='ready' WHERE id=? AND status='provisioning'").run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  finishProvisioning(id, success) {
    this.db.prepare("UPDATE visitors SET status = ? WHERE id = ? AND status = 'provisioning'")
      .run(success ? "ready" : "failed", id);
    return this.getVisitor(id);
  }

  listVisitorIds() {
    return new Set(this.db.prepare("SELECT id FROM visitors").all().map((row) => row.id));
  }

  purgeExpiredVisitors(now = Date.now()) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const expired = this.db.prepare(`SELECT ${visitorColumns} FROM visitors WHERE expiresAt <= ?`).all(now);
      if (expired.length > 0) {
        this.db.prepare("DELETE FROM unopened_spaces WHERE visitorId IN (SELECT id FROM visitors WHERE expiresAt <= ?)").run(now);
        this.db.prepare("DELETE FROM visitors WHERE expiresAt <= ?").run(now);
      }
      this.db.exec("COMMIT");
      return expired;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  wipeAllVisitors() {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const all = this.db.prepare(`SELECT ${visitorColumns} FROM visitors`).all();
      this.db.prepare("DELETE FROM unopened_spaces").run();
      this.db.prepare("DELETE FROM visitors").run();
      this.db.exec("COMMIT");
      return all;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close() { this.db.close(); }
}

module.exports = { Registry, GatewayError };
