"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { configuredPolicy, validatePatch } = require("./policy.cjs");

const visitorColumns = "id, directory, databasePath, createdAt, expiresAt, status";
const digest = value => createHash("sha256").update(value).digest("hex");

class GatewayError extends Error {
  constructor(statusCode, code, message, retryAfter) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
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
      CREATE TABLE IF NOT EXISTS policy (id INTEGER PRIMARY KEY CHECK (id = 1), settings TEXT NOT NULL);
    `);
    this.db.prepare("INSERT OR IGNORE INTO policy(id,settings) VALUES(1,?)").run(JSON.stringify(configuredPolicy(config)));
    Object.assign(config, this.getPolicy());
  }

  getPolicy() {
    const stored = JSON.parse(this.db.prepare("SELECT settings FROM policy WHERE id=1").get().settings);
    const merged = { ...configuredPolicy(this.config), ...stored };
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

  reserve(token, ip) {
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
      // Expired and failed sandboxes still occupy disk until explicitly retired.
      if (this.db.prepare("SELECT count(*) AS n FROM visitors").get().n >= config.maxSandboxes) {
        throw new GatewayError(503, "DEMO_CAPACITY_FULL", "体验名额已满，请稍后再试。", 60);
      }
      const now = Date.now();
      const ipHash = digest(ip);
      const recent = this.db.prepare("SELECT count(*) AS n, min(createdAt) AS oldest FROM visitors WHERE creationIpHash = ? AND createdAt > ?")
        .get(ipHash, now - config.creationWindowMs);
      if (recent.n >= config.maxCreatesPerIp) {
        const seconds = Math.max(1, Math.ceil((recent.oldest + config.creationWindowMs - now) / 1000));
        throw new GatewayError(429, "DEMO_CREATION_RATE", "已达到此网络的体验创建上限，请稍后再试。", seconds);
      }
      const id = randomUUID();
      const directory = path.join(config.dataDir, "sandboxes", id);
      const visitor = { id, directory, databasePath: path.join(directory, "workspace.db"), createdAt: now,
        expiresAt: now + config.sessionTtlMs, status: "provisioning" };
      this.db.prepare(`INSERT INTO visitors(id,tokenHash,directory,databasePath,createdAt,expiresAt,status,creationIpHash)
        VALUES(?,?,?,?,?,?,?,?)`).run(id, tokenHash, directory, visitor.databasePath, now, visitor.expiresAt, visitor.status, ipHash);
      this.db.exec("COMMIT");
      return { visitor, created: true };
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

  close() { this.db.close(); }
}

module.exports = { Registry, GatewayError };
