"use strict";

const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { verifyDatabase, verifyTemplate } = require("../build/template.cjs");
const { ownedPaths, checkStorage, createVisitorFiles, unavailable } = require("./files.cjs");
const { launch, response, isIdle } = require("./runtime.cjs");

function sameModelProfile(left, right) {
  return left?.baseURL === right?.baseURL && left?.model === right?.model && left?.contextWindow === right?.contextWindow;
}

function modelChangeBusy() {
  return Object.assign(new Error("当前作品仍在处理请求，请等待任务结束后更改模型配置。"),
    { statusCode: 409, code: "DEMO_MODEL_BUSY" });
}

class SandboxManager {
  constructor({ config, registry }) {
    this.config = config;
    this.registry = registry;
    this.manifest = verifyTemplate(config);
    this.entries = new Map();
    this.provisions = new Map();
    this.changingModel = new Set();
    this.reservedBytes = 0;
    this.closed = false;
    this.scheduleSweep();
  }

  scheduleSweep() {
    if (this.closed) return;
    this.timer = setTimeout(() => {
      this.sweepIdle().catch(() => {}).finally(() => this.scheduleSweep());
    }, Math.min(30000, Math.max(50, this.config.idleMs)));
    this.timer.unref();
  }

  assertStorage(visitor, additionalBytes = 0) {
    checkStorage(this.config, visitor, additionalBytes, this.reservedBytes);
  }

  async provision(visitor) {
    if (this.closed) return Promise.reject(unavailable("体验服务正在关闭。"));
    const saved = this.registry.getVisitor(visitor.id);
    if (!saved || saved.expiresAt <= Date.now() || !["provisioning", "ready"].includes(saved.status)) {
      return Promise.reject(unavailable("体验创建记录已失效。", 409));
    }
    const current = this.provisions.get(visitor.id);
    if (current) return current;
    if (this.provisions.size >= this.config.maxConcurrentProvisions) return Promise.reject(unavailable("正在创建其他体验，请稍后再试。"));
    const { database } = ownedPaths(this.config, saved);
    const bytes = fs.existsSync(database) ? 0 : fs.statSync(this.config.templatePath).size;
    this.assertStorage(saved, bytes);
    this.reservedBytes += bytes;
    const provision = createVisitorFiles(this.config, saved, this.manifest).finally(() => {
      this.provisions.delete(saved.id);
      this.reservedBytes -= bytes;
    });
    this.provisions.set(saved.id, provision);
    return provision;
  }

  readyVisitor(id) {
    const visitor = this.registry.getVisitor(id);
    if (!visitor || visitor.status !== "ready" || visitor.expiresAt <= Date.now()) {
      throw unavailable("体验已过期，请重新开始。", 401);
    }
    ownedPaths(this.config, visitor);
    return visitor;
  }

  async beforeModelChange(visitor, next, old) {
    if (sameModelProfile(next, old)) return;
    return this.retireForModelChange(this.readyVisitor(visitor.id).id);
  }

  async retireForModelChange(id) {
    if (this.changingModel.has(id) || this.config.isModelBusy?.(id)) throw modelChangeBusy();
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.refs || !entry.ready) throw modelChangeBusy();
    this.changingModel.add(id);
    try {
      if (entry.stopping) { await entry.stopping; return; }
      const idle = await isIdle(entry.child, Math.min(5000, this.config.shutdownTimeoutMs));
      if (!idle || entry.refs || this.config.isModelBusy?.(id)) throw modelChangeBusy();
      await this.stop(entry);
    } finally { this.changingModel.delete(id); }
  }

  async acquire(visitor) {
    if (this.closed) throw unavailable("体验服务正在关闭。");
    const saved = this.readyVisitor(visitor.id);
    if (this.changingModel.has(saved.id)) throw modelChangeBusy();
    // The gateway resolves this visitor's current profile synchronously and blocks access while changing it.
    // Check on both cold start and reuse so a cleared profile can never use a surviving worker.
    const model = this.config.modelAccess(saved);
    const profile = { baseURL: model.profileBaseURL, model: model.model, contextWindow: model.contextWindow };
    let entry = this.entries.get(saved.id);
    if (entry?.stopping) { await entry.stopping; return this.acquire(visitor); }
    if (entry && (!sameModelProfile(entry.profile, profile) || entry.proxyToken !== model.key)) {
      await this.retireForModelChange(saved.id);
      return this.acquire(visitor);
    }
    if (!entry) {
      if (this.entries.size >= this.config.maxActiveRuntimes) throw unavailable("活跃体验已满，请稍后再试。");
      verifyDatabase(saved.databasePath, this.manifest.schemaHash);
      entry = { id: saved.id, profile, proxyToken: model.key, refs: 0, generation: 0,
        lastUsed: Date.now(), accessToken: randomBytes(32).toString("base64url") };
      this.entries.set(saved.id, entry);
      entry.opening = this.open(entry, saved, model);
    }
    entry.refs++;
    entry.generation++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      entry.refs--;
      entry.lastUsed = Date.now();
    };
    try {
      const port = await entry.opening;
      if (this.closed || entry.stopping || this.entries.get(saved.id) !== entry) throw unavailable("体验运行时已关闭。");
      this.readyVisitor(saved.id);
      return { port, accessToken: entry.accessToken, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  async open(entry, visitor, model) {
    try {
      if (this.closed) throw unavailable("体验服务正在关闭。");
      const child = launch(this.config, visitor, model, entry.accessToken);
      entry.child = child;
      entry.exited = new Promise(resolve => {
        const onExit = () => {
          if (this.entries.get(entry.id) === entry) this.entries.delete(entry.id);
          resolve();
        };
        child.once("close", onExit);
        child.on("error", () => {}); // Opening and shutdown handle errors through IPC/close.
      });
      const ready = await response(child,
        m => m?.type === "ready" && Number.isInteger(m.port) && m.port > 0 && m.port <= 65535,
        this.config.startupTimeoutMs ?? 60000);
      entry.ready = true;
      return ready.port;
    } catch (error) {
      if (entry.child) await this.stop(entry);
      else if (this.entries.get(entry.id) === entry) this.entries.delete(entry.id);
      throw error;
    }
  }

  stop(entry) {
    if (entry.stopping) return entry.stopping;
    if (!entry.child) return Promise.resolve();
    const { child } = entry;
    entry.stopping = (async () => {
      if (child.connected) child.send({ type: "shutdown" }, () => {});
      const force = setTimeout(() => child.kill("SIGKILL"), this.config.shutdownTimeoutMs);
      try { await entry.exited; } finally { clearTimeout(force); }
    })();
    return entry.stopping;
  }

  async sweepIdle() {
    if (this.closed) return;
    await Promise.all([...this.entries.values()].map(async entry => {
      if (!entry.ready || entry.refs || entry.stopping || entry.checking
          || Date.now() - entry.lastUsed < this.config.idleMs || this.config.isModelBusy?.(entry.id)) return;
      entry.checking = true;
      const generation = entry.generation;
      try {
        const idle = await isIdle(entry.child, Math.min(5000, this.config.shutdownTimeoutMs));
        if (idle && !this.closed && !entry.refs && entry.generation === generation && !this.config.isModelBusy?.(entry.id)) {
          await this.stop(entry);
        }
      } finally { entry.checking = false; }
    }));
  }

  close() {
    if (this.closing) return this.closing;
    this.closed = true;
    clearTimeout(this.timer);
    this.closing = (async () => {
      const work = [...this.provisions.values()];
      for (const entry of this.entries.values()) work.push(entry.opening, this.stop(entry));
      await Promise.allSettled(work);
    })();
    return this.closing;
  }
}

module.exports = { SandboxManager };
