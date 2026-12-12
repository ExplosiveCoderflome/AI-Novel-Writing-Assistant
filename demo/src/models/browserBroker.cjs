"use strict";

const { randomBytes, randomUUID } = require("node:crypto");
const { normalizeProfile, resolveEndpoint, problem } = require("./endpoint.cjs");
const { visitorNetwork } = require("../control/network.cjs");

const keyRequired = () => problem(412, "DEMO_KEY_REQUIRED", "请打开体验页，使用本浏览器的模型密钥授权本次调用。");
const changing = () => problem(409, "DEMO_MODEL_CHANGING", "模型配置正在切换，请稍后重试。");
const missing = () => problem(404, "DEMO_REQUEST_GONE", "这次模型授权已结束。");

function emptyFeedback(profileVersion) {
  return { profileVersion, lastSuccessAt: null, lastFailure: null };
}

function json(res, status, payload) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store",
    "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(payload));
}

async function smallJson(req) {
  const chunks = [];
  let total = 0, joined;
  try {
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 8192) throw problem(413, "DEMO_SETTINGS_TOO_LARGE", "请求内容过大。");
      chunks.push(chunk);
    }
    joined = Buffer.concat(chunks);
    const text = joined.toString("utf8").trim();
    if (!text) return {};
    try { return JSON.parse(text); }
    catch { throw problem(400, "DEMO_INVALID_JSON", "请求格式无效。"); }
  } finally {
    joined?.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
}

class BrowserBroker {
  constructor(config, registry, resolveHost, { testConnection, hostedPool, ledger, turnstile } = {}) {
    this.config = config;
    this.registry = registry;
    this.resolveHost = resolveHost;
    this.testConnection = testConnection;
    this.hostedPool = hostedPool;
    this.ledger = ledger;
    this.turnstile = turnstile;
    this.profiles = new Map();
    this.runtimeTokens = new Map();
    this.changes = new Set();
    this.pending = new Map();
    this.polls = new Map();
    this.stopping = false;
  }

  current(visitorId) {
    const visitor = this.registry.getVisitor(visitorId);
    if (!visitor || visitor.status !== "ready" || visitor.expiresAt <= Date.now())
      throw problem(401, "DEMO_SESSION_EXPIRED", "体验会话无效或已到期。");
    return visitor;
  }

  describe(id, visitorOverride) {
    const record = this.profiles.get(id);
    const visitor = visitorOverride ?? this.registry.getVisitor(id);
    const hosted = this.hostedPool && this.ledger
      ? this.hostedPool.publicSummary({
        ledger: this.ledger,
        visitorId: id,
        networkKey: visitor?.creationIpHash ?? "",
        turnstile: this.turnstile,
      })
      : undefined;
    return {
      configured: Boolean(record),
      ...(record
        ? {
          mode: record.mode ?? "byok",
          profile: record.profile,
          profileVersion: record.version,
          feedback: record.feedback,
        }
        : { mode: null }),
      ...(hosted ? { hosted } : {}),
      pendingCount: this.requests(id).length,
    };
  }

  requests(id) {
    return [...this.pending.values()].filter((entry) => entry.visitorId === id).map((entry) => entry.description);
  }

  modelAccess(visitor, internalURL) {
    this.current(visitor.id);
    if (this.changes.has(visitor.id)) throw changing();
    const record = this.profiles.get(visitor.id);
    if (this.stopping) throw problem(503, "DEMO_CLOSING", "体验模型服务暂不可用。");
    if (!record) return null;
    if (record.mode === "hosted" && this.hostedPool && !this.hostedPool.isEnabled()) {
      return null;
    }
    if (!internalURL) throw problem(503, "DEMO_CLOSING", "体验模型服务暂不可用。");
    return {
      key: record.token,
      baseURL: internalURL,
      provider: "openai",
      model: record.profile.model,
      profileBaseURL: record.profile.baseURL,
      contextWindow: record.profile.contextWindow,
      mode: record.mode ?? "byok",
    };
  }

  active(record) {
    this.current(record.visitorId);
    if (this.profiles.get(record.visitorId) !== record) throw keyRequired();
  }

  recordOutcome(record, feedback, failure) {
    if (this.profiles.get(record.visitorId) !== record || record.feedback !== feedback) return;
    const at = Date.now();
    if (failure) feedback.lastFailure = { code: failure.code, message: failure.message, at };
    else { feedback.lastSuccessAt = at; feedback.lastFailure = null; }
    this.notify(record.visitorId);
  }

  notify(id) {
    const waiters = this.polls.get(id);
    if (waiters) for (const finish of [...waiters]) finish();
  }

  cancelPending(id) {
    for (const entry of this.pending.values()) if (entry.visitorId === id) entry.cancel();
  }

  clearVisitor(id) {
    this.cancelPending(id);
    const old = this.profiles.get(id);
    if (old) {
      this.runtimeTokens.delete(old.token);
      this.profiles.delete(id);
    }
    this.notify(id);
  }

  clearAllVisitors() {
    for (const entry of this.pending.values()) entry.cancel();
    for (const id of this.polls.keys()) this.notify(id);
    this.runtimeTokens.clear();
    this.profiles.clear();
  }

  async change(visitor, value, mode = "byok") {
    const id = visitor.id;
    if (this.changes.has(id) || this.stopping) throw changing();
    const old = this.profiles.get(id);
    const allowedHosts = mode === "hosted" ? null : this.config.allowedProviderHosts;
    const profile = value === null ? null : normalizeProfile(value, { allowedHosts });
    if (!old && !profile) return;
    if (
      old
      && profile
      && (old.mode ?? "byok") === mode
      && Object.keys(profile).every((key) => old.profile[key] === profile[key])
    ) {
      // Re-entering a key can keep the same endpoint and model. Ignore results from earlier dispatches.
      old.feedback = emptyFeedback(old.version);
      this.notify(id);
      return;
    }
    this.changes.add(id);
    try {
      if (profile) await resolveEndpoint(profile.baseURL, this.resolveHost);
      // Forgetting credentials revokes future model traffic even if the old process is still saving results.
      if (!profile && old) {
        this.cancelPending(id); this.runtimeTokens.delete(old.token); this.profiles.delete(id); this.notify(id);
      }
      try { await this.config.beforeModelChange?.(visitor, profile, old?.profile ?? null); }
      catch (error) {
        // The profile and its local proxy token are already revoked. A busy old
        // child can finish saving its dispatched result without restoring them.
        if (profile) throw error;
      }
      if (this.stopping) throw changing();
      this.current(id);
      if (profile) {
        this.cancelPending(id);
        if (old) this.runtimeTokens.delete(old.token);
        for (const saved of this.profiles.values()) {
          if (saved.expiresAt <= Date.now()) {
            this.cancelPending(saved.visitorId);
            this.runtimeTokens.delete(saved.token);
            this.profiles.delete(saved.visitorId);
          }
        }
        const version = randomUUID();
        const record = {
          visitorId: id,
          expiresAt: visitor.expiresAt,
          mode,
          profile,
          version,
          token: randomBytes(32).toString("hex"),
          feedback: emptyFeedback(version),
        };
        this.profiles.set(id, record);
        this.runtimeTokens.set(record.token, record);
      }
      this.notify(id);
    } finally { this.changes.delete(id); }
  }

  async activateHosted(visitor, turnstileToken, remoteIp) {
    if (!this.hostedPool || !this.ledger || !this.hostedPool.isEnabled()) {
      throw problem(503, "DEMO_HOSTED_DISABLED", "免费体验通道当前未开启，请填写自己的模型 API Key 继续创作。");
    }
    if (this.turnstile) {
      await this.turnstile.verifyForVisitor(visitor, turnstileToken, remoteIp);
    }
    const summary = this.hostedPool.publicSummary({
      ledger: this.ledger,
      visitorId: visitor.id,
      networkKey: visitor.creationIpHash,
      turnstile: this.turnstile,
    });
    if (!summary.available) {
      if (summary.exhaustedReason === "hourly_limit") {
        throw problem(429, "DEMO_HOSTED_HOURLY_LIMIT", "当前时段免费体验人数较多，请稍后重试或直接填入自己的 API Key 继续创作。");
      }
      throw problem(429, "DEMO_HOSTED_QUOTA_EXHAUSTED", "今日免费体验额度已用完，请填入自己的 API Key 继续创作，或等待次日 00:00 重置。");
    }
    const profile = this.hostedPool.primaryProfile();
    if (!profile) {
      throw problem(503, "DEMO_HOSTED_DISABLED", "免费体验通道暂不可用，请填写自己的模型 API Key。");
    }
    await this.change(visitor, profile, "hosted");
  }

  waitForKey(record, signal) {
    this.active(record);
    if (this.stopping || signal.aborted) throw keyRequired();
    const visitor = this.current(record.visitorId);
    const deadline = Math.min(visitor.expiresAt, Date.now() + (this.config.keyWaitMs ?? 30000));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (key) => {
        this.pending.delete(id);
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (key === undefined) reject(keyRequired()); else resolve(key);
      };
      const cancel = () => finish(undefined);
      const timer = setTimeout(cancel, Math.max(1, deadline - Date.now()));
      this.pending.set(id, {
        visitorId: record.visitorId, record, finish, cancel,
        description: { id, model: record.profile.model, baseURL: record.profile.baseURL, profileVersion: record.version, deadline },
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.notify(record.visitorId);
    });
  }

  async poll(visitor, res) {
    if (!this.profiles.has(visitor.id) || this.requests(visitor.id).length || this.stopping) return;
    const waiters = this.polls.get(visitor.id) ?? new Set();
    if (waiters.size >= 8) throw problem(429, "DEMO_POLL_LIMIT", "打开的授权页面过多。");
    this.polls.set(visitor.id, waiters);
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        res.off("close", finish);
        waiters.delete(finish);
        if (!waiters.size) this.polls.delete(visitor.id);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(1, Math.min(visitor.expiresAt - Date.now(), this.config.modelPollMs ?? 20000)));
      waiters.add(finish);
      res.once("close", finish);
      if (res.destroyed) finish();
    });
  }

  async browserHandler(req, res, visitor) {
    const pathname = req.url.split("?")[0];
    const root = "/api/demo/model";
    if (pathname !== root && !pathname.startsWith(root + "/")) return false;
    try {
      const currentVisitor = this.current(visitor.id);
      if (pathname === root) {
        if (req.method === "PUT") {
          const input = await smallJson(req);
          if (!input || !Object.keys(input).length) throw problem(400, "DEMO_INVALID_PROFILE", "请填写完整的模型配置。");
          await this.change(currentVisitor, input, "byok");
        } else if (req.method === "DELETE") await this.change(currentVisitor, null);
        else if (req.method !== "GET") throw missing();
        json(res, 200, this.describe(visitor.id, currentVisitor));
      } else if (pathname === root + "/hosted" && req.method === "POST") {
        const body = await smallJson(req);
        const turnstileToken = body && typeof body === "object" ? body.turnstileToken : undefined;
        await this.activateHosted(currentVisitor, turnstileToken, visitorNetwork(req, this.config));
        json(res, 200, this.describe(visitor.id, currentVisitor));
      } else if (pathname === root + "/test" && req.method === "POST") {
        if (typeof this.testConnection !== "function") throw missing();
        const body = await smallJson(req);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw problem(400, "DEMO_INVALID_PROFILE", "请填写完整的模型配置。");
        }
        const profile = normalizeProfile(
          {
            baseURL: body.baseURL,
            model: body.model,
            contextWindow: body.contextWindow,
          },
          { allowedHosts: this.config.allowedProviderHosts },
        );
        const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        delete body.apiKey;
        if (!/^[\x21-\x7e]{1,4096}$/.test(apiKey)) {
          throw problem(400, "DEMO_INVALID_KEY", "请输入有效的模型密钥。");
        }
        const result = await this.testConnection(currentVisitor, profile, apiKey);
        json(res, 200, result);
      } else if (pathname === root + "/requests" && req.method === "GET") {
        await this.poll(currentVisitor, res);
        this.current(visitor.id);
        const record = this.profiles.get(visitor.id);
        json(res, 200, {
          configured: Boolean(record),
          ...(record ? { mode: record.mode ?? "byok", profileVersion: record.version, feedback: record.feedback } : { mode: null }),
          requests: this.requests(visitor.id),
        });
      } else {
        const match = /^\/api\/demo\/model\/requests\/([a-f0-9-]{36})\/authorize$/.exec(pathname);
        if (!match || req.method !== "POST") throw missing();
        const entry = this.pending.get(match[1]);
        if (!entry || entry.visitorId !== visitor.id) throw missing();
        const body = await smallJson(req);
        if (!body || Object.keys(body).length !== 1 || typeof body.apiKey !== "string" ||
            !/^[\x21-\x7e]{1,4096}$/.test(body.apiKey)) throw problem(400, "DEMO_INVALID_KEY", "请输入有效的模型密钥。");
        if (this.pending.get(match[1]) !== entry || entry.description.deadline <= Date.now()) throw missing();
        this.active(entry.record);
        entry.finish(body.apiKey);
        delete body.apiKey;
        json(res, 200, { authorized: true });
      }
    } catch (error) {
      const status = error.statusCode ?? error.status ?? 503;
      json(res, status, {
        success: false,
        code: error.code ?? "DEMO_MODEL_UNAVAILABLE",
        error: error.statusCode || error.status ? error.message : "模型授权暂不可用。",
      });
    }
    return true;
  }

  close() {
    this.stopping = true;
    for (const entry of this.pending.values()) entry.cancel();
    for (const id of this.polls.keys()) this.notify(id);
    this.runtimeTokens.clear();
    this.profiles.clear();
  }
}

module.exports = { BrowserBroker, keyRequired };
