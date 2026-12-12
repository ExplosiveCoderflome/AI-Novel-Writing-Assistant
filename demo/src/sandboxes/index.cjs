"use strict";

const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { verifyDatabase, verifyTemplate } = require("../build/template.cjs");
const { ownedPaths, directoryBytes, checkStorage, createVisitorFiles, unavailable } = require("./files.cjs");
const { launch, response, isIdle } = require("./runtime.cjs");
const {
  msUntilNextBeijingHour,
  nextBeijingHourTimestamp,
  removeSandboxDirectorySafe,
  purgeOrphanSandboxDirectories,
} = require("./cleanup.cjs");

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
    this.wiping = false;
    this.lastWipeAt = null;
    this.scheduleSweep();
    this.scheduleExpiredPurge();
    this.scheduleNightlyWipe();
  }

  scheduleSweep() {
    if (this.closed) return;
    this.timer = setTimeout(() => {
      this.sweepIdle().catch(() => {}).finally(() => this.scheduleSweep());
    }, Math.min(30000, Math.max(50, this.config.idleMs)));
    this.timer.unref();
  }

  scheduleExpiredPurge() {
    if (this.closed || !this.config.expiredPurgeIntervalMs) return;
    this.purgeTimer = setTimeout(() => {
      this.purgeExpired().catch(() => {}).finally(() => this.scheduleExpiredPurge());
    }, Math.max(1000, this.config.expiredPurgeIntervalMs));
    this.purgeTimer.unref();
  }

  scheduleNightlyWipe() {
    if (this.closed || this.config.nightlyWipeEnabled === false) return;
    const delayMs = msUntilNextBeijingHour(this.config.nightlyWipeHourUtc8 ?? 4);
    this.nightlyTimer = setTimeout(() => {
      this.wipeAllSandboxes().catch(() => {}).finally(() => this.scheduleNightlyWipe());
    }, delayMs);
    this.nightlyTimer.unref();
  }

  wipeStatus() {
    const enabled = this.config.nightlyWipeEnabled !== false;
    const hourUtc8 = this.config.nightlyWipeHourUtc8 ?? 4;
    return {
      enabled,
      hourUtc8,
      lastWipeAt: this.lastWipeAt,
      nextWipeAt: enabled ? new Date(nextBeijingHourTimestamp(hourUtc8)).toISOString() : null,
    };
  }

  async purgeExpired(now = Date.now()) {
    if (this.closed || this.wiping) return { purgedVisitors: 0, removedDirs: 0 };
    const expired = this.registry.purgeExpiredVisitors?.(now) ?? [];
    let removedDirs = 0;
    for (const visitor of expired) {
      this.config.clearVisitorModel?.(visitor.id);
      const entry = this.entries.get(visitor.id);
      if (entry) {
        await this.stop(entry).catch(() => {});
      }
      if (await removeSandboxDirectorySafe(this.config, visitor.directory)) {
        removedDirs += 1;
      }
    }
    if (this.registry.listVisitorIds) {
      removedDirs += await purgeOrphanSandboxDirectories(this.config, this.registry.listVisitorIds());
    }
    return { purgedVisitors: expired.length, removedDirs };
  }

  async wipeAllSandboxes() {
    if (this.wiping) throw unavailable("正在清空体验数据，请稍后再试。", 409);
    this.wiping = true;
    try {
      this.config.clearAllVisitorModels?.();
      await Promise.allSettled([...this.provisions.values()]);
      const activeEntries = [...this.entries.values()];
      await Promise.allSettled(activeEntries.map((entry) => this.stop(entry)));
      const wiped = this.registry.wipeAllVisitors?.() ?? [];
      let removedDirs = 0;
      for (const visitor of wiped) {
        if (await removeSandboxDirectorySafe(this.config, visitor.directory)) {
          removedDirs += 1;
        }
      }
      removedDirs += await purgeOrphanSandboxDirectories(this.config, this.registry.listVisitorIds?.() ?? new Set());
      this.lastWipeAt = new Date().toISOString();
      return {
        wipedVisitors: wiped.length,
        removedDirs,
        wipedAt: this.lastWipeAt,
      };
    } finally {
      this.wiping = false;
    }
  }

  reservedGrowth() {
    let total = this.reservedBytes;
    for (const entry of this.entries.values()) {
      total += Math.max(0, entry.directoryBudget - directoryBytes(entry.directory));
    }
    return total;
  }

  assertRegistrationStorage() {
    const stat = fs.statfsSync(this.config.dataDir);
    const required = this.reservedGrowth() + 64 * 1024;
    if (directoryBytes(this.config.dataDir) + required > this.config.maxStorageBytes
        || stat.bavail * stat.bsize < this.config.minFreeBytes + required) {
      throw unavailable("体验存储空间已满，请稍后再试。", 507);
    }
  }

  runtimeBudget(visitor) {
    const current = directoryBytes(visitor.directory);
    const reserved = this.reservedGrowth();
    const stat = fs.statfsSync(this.config.dataDir);
    const headroom = Math.max(0, Math.min(
      this.config.maxStorageBytes - directoryBytes(this.config.dataDir) - reserved,
      stat.bavail * stat.bsize - this.config.minFreeBytes - reserved
    ));
    return Math.min(this.config.maxSandboxBytes, current + headroom);
  }

  assertStorage(visitor, additionalBytes = 0) {
    const own = this.entries.get(visitor.id);
    const reservedForOthers = this.reservedGrowth() - (own ? Math.max(0, own.directoryBudget - directoryBytes(own.directory)) : 0);
    checkStorage(this.config, visitor, additionalBytes, reservedForOthers);
  }

  async updatePolicy(patch) {
    if (this.policyChanging) throw unavailable("容量设置正在保存，请稍后再试。", 409);
    const storageChanged = ["maxStorageBytes", "maxSandboxBytes", "minFreeBytes"]
      .some(key => patch[key] !== undefined && this.config[key] !== patch[key]);
    if (!storageChanged) return this.registry.setPolicy(patch);
    this.policyChanging = true;
    try {
      const entries = [...this.entries.values()];
      const busy = () => unavailable("请在创作请求结束后保存存储限额。", 409);
      if (this.provisions.size || entries.some(e => e.refs || !e.ready || this.config.isModelBusy?.(e.id))) throw busy();
      const idle = await Promise.all(entries.map(e => isIdle(e.child, 5000)));
      if (idle.includes(false) || entries.some(e => e.refs || this.config.isModelBusy?.(e.id))) throw busy();
      // New connections must receive the new ceiling. Stop only confirmed idle workers.
      await Promise.all(entries.map(e => this.stop(e)));
      return this.registry.setPolicy(patch);
    } finally { this.policyChanging = false; }
  }

  async provision(visitor) {
    if (this.wiping) throw unavailable("正在清空体验数据，请稍后再试。");
    if (this.policyChanging) throw unavailable("正在保存容量设置，请稍后再试。");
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

  async releaseIdleSeat(network, networkFull) {
    const candidates = [...this.entries.values()]
      .filter(e => (!networkFull || e.network === network) && e.ready && !e.refs && !e.stopping && !e.checking)
      .sort((a,b) => a.lastUsed - b.lastUsed);
    for (const entry of candidates) {
      if (this.config.isModelBusy?.(entry.id)) continue;
      const generation = entry.generation;
      entry.checking = true;
      try {
        if (await isIdle(entry.child, Math.min(5000, this.config.shutdownTimeoutMs))
            && !entry.refs && entry.generation === generation && !this.config.isModelBusy?.(entry.id)) {
          await this.stop(entry);
          return true;
        }
      } finally { entry.checking = false; }
    }
    return false;
  }

  async acquire(visitor) {
    if (this.wiping) throw unavailable("正在清空体验数据，请稍后再试。");
    if (this.policyChanging) throw unavailable("正在保存容量设置，请稍后再试。");
    if (this.closed) throw unavailable("体验服务正在关闭。");
    const saved = this.readyVisitor(visitor.id);
    if (this.changingModel.has(saved.id)) throw modelChangeBusy();
    // A visitor without a registered profile gets the same database with no model access or workers.
    const model = this.config.modelAccess(saved);
    const profile = model ? { baseURL: model.profileBaseURL, model: model.model, contextWindow: model.contextWindow } : null;
    let entry = this.entries.get(saved.id);
    if (entry?.stopping) { await entry.stopping; return this.acquire(visitor); }
    if (entry && (!sameModelProfile(entry.profile, profile) || entry.proxyToken !== model?.key)) {
      await this.retireForModelChange(saved.id);
      return this.acquire(visitor);
    }
    if (!entry) {
      const network = saved.creationIpHash;
      const networkFull = [...this.entries.values()].filter(e => e.network === network).length >= this.config.maxRuntimesPerNetwork;
      if (networkFull || this.entries.size >= this.config.maxActiveRuntimes) {
        if (await this.releaseIdleSeat(network, networkFull)) return this.acquire(visitor);
        throw unavailable("活跃体验已满，请稍后再试。");
      }
      verifyDatabase(saved.databasePath, this.manifest.schemaHash);
      const directoryBudget = this.runtimeBudget(saved);
      const databaseSize = fs.statSync(saved.databasePath).size;
      // Leave room for SQLite rollback journals, the process lease and existing non-database files.
      const ancillary = directoryBytes(saved.directory) - databaseSize;
      const databaseBudget = Math.max(1, Math.floor((directoryBudget - ancillary - 64 * 1024) / 3));
      entry = { id: saved.id, network, directory: saved.directory, directoryBudget, databaseBudget, profile, proxyToken: model?.key, refs: 0, generation: 0,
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
      const child = launch(this.config, visitor, model, entry.accessToken, entry.databaseBudget);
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
    clearTimeout(this.purgeTimer);
    clearTimeout(this.nightlyTimer);
    this.closing = (async () => {
      const work = [...this.provisions.values()];
      for (const entry of this.entries.values()) work.push(entry.opening, this.stop(entry));
      await Promise.allSettled(work);
    })();
    return this.closing;
  }
}

module.exports = { SandboxManager };
