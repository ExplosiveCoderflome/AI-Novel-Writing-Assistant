"use strict";

const http = require("node:http");
const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { Registry, GatewayError } = require("./registry.cjs");
const { proxyRequest } = require("./proxy.cjs");
const { serveStatic } = require("./static.cjs");

const {RequestLimits, readBusinessBody, resolveBusinessBodyLimit} = require("./requestLimits.cjs");
const {validatePatch} = require("./policy.cjs");
const {visitorNetwork} = require("./network.cjs");
const {captureDemoGatewayError, sendDemoSentryTestEvent} = require("./diagnostics.cjs");
const authCookie = "ai_novel_demo";
const bootCookie = "ai_novel_demo_boot";
const bootSeconds = 600;
const ready = visitor => visitor?.status === "ready" && visitor.expiresAt > Date.now();

function readCookie(req, name) {
  const matches = (req.headers.cookie ?? "").split(";").map(piece => piece.trim())
    .filter(piece => piece.startsWith(name + "="));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : "";
}

function cookie(config, name, value, seconds) {
  return name + "=" + value + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + seconds + (config.cookieSecure ? "; Secure" : "");
}

function equalSecrets(a, b) {
  const hash = value => createHash("sha256").update(value).digest();
  return typeof a === "string" && typeof b === "string" && timingSafeEqual(hash(a), hash(b));
}

function writeJson(req, res, code, value) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
  res.end(req.method === "HEAD" ? undefined : JSON.stringify(value));
}

function pathOf(req) {
  const raw = (req.url ?? "").split("?")[0];
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { decoded = ""; }
  if (!decoded.startsWith("/") || decoded.includes("//") || /[\\#?%\x00-\x1f\x7f:]/.test(decoded)
    || /%2f/i.test(raw) || decoded.split("/").some(segment => segment.startsWith("."))
    || raw.includes("#") || (req.url ?? "").includes("#")) {
    throw new GatewayError(400, "INVALID_PATH", "请求路径无效。");
  }
  return decoded;
}

function sameOrigin(req, config) {
  const origin = req.headers.origin;
  if (!origin || req.headers["sec-fetch-site"] === "cross-site") return false;
  const expected = config.publicOrigin ?? ((config.cookieSecure ? "https://" : "http://") + req.headers.host);
  try { return new URL(expected).origin === origin; } catch { return false; }
}

async function readPolicy(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new GatewayError(413, "DEMO_POLICY_TOO_LARGE", "设置内容过大。");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new GatewayError(400, "DEMO_INVALID_POLICY", "设置内容格式无效。"); }
}

function createGateway({ config, registry, manager, modelHandler, modelBrowserHandler, hostedAdmin }) {
  const limits = new RequestLimits(config);
  const modelLimits = new RequestLimits(config);
  const adminFailures = new Map();
  let nextAdminSweep = 0;
  function checkAdminRate(network) {
    const now = Date.now();
    if (now >= nextAdminSweep) {
      for (const [key, state] of adminFailures) if (now >= state.reset) adminFailures.delete(key);
      nextAdminSweep = now + 60000;
    }
    const state = adminFailures.get(network);
    if (state && now < state.reset && state.count >= 5) {
      throw new GatewayError(429, "DEMO_ADMIN_RATE_LIMIT", "管理凭据尝试过多，请稍后再试。", Math.max(1, Math.ceil((state.reset - now) / 1000)));
    }
  }
  function recordAdminFailure(network) {
    const now = Date.now();
    const state = adminFailures.get(network);
    if (!state || now >= state.reset) adminFailures.set(network, { count: 1, reset: now + 60000 });
    else state.count++;
  }
  const pending = new Map();
  const bootKey = randomBytes(32);
  const sign = (purpose, value) => createHmac("sha256", bootKey).update(purpose + ":" + value).digest("base64url");
  function bootstrap(req, res) {
    const [nonce, stamp, signature] = readCookie(req, bootCookie).split(".");
    const now = Math.floor(Date.now() / 1000);
    if (nonce && /^[\w-]{32}$/.test(nonce) && /^\d+$/.test(stamp) && Number(stamp) <= now &&
      Number(stamp) + bootSeconds >= now && equalSecrets(signature, sign("boot", nonce + "." + stamp))) {
      return sign("visitor", nonce + "." + stamp);
    }
    const seed = randomBytes(24).toString("base64url") + "." + now;
    res.setHeader("set-cookie", cookie(config, bootCookie, seed + "." + sign("boot", seed), bootSeconds));
    return sign("visitor", seed);
  }
  const liveSession = visitor => ready(visitor) || (visitor?.status === "provisioning" && visitor.expiresAt > Date.now() && pending.has(visitor.id));
  function status(visitor) {
    const limits = { sessionTtlMs: config.sessionTtlMs, maxSandboxBytes: config.maxSandboxBytes,
      maxVisitorRequests: config.maxVisitorRequests, maxVisitorTokens: config.maxVisitorTokens };
    const wipe = manager.wipeStatus?.() ?? null;
    const compliance = {
      reportUrl: config.reportUrl || null,
      allowedProviderHosts: Array.isArray(config.allowedProviderHosts) ? config.allowedProviderHosts : [],
      contentFilterEnabled: config.contentFilterEnabled !== false,
      nightlyWipeEnabled: wipe ? wipe.enabled : config.nightlyWipeEnabled !== false,
      nightlyWipeHourUtc8: wipe ? wipe.hourUtc8 : (config.nightlyWipeHourUtc8 ?? 4),
      nextWipeAt: wipe?.nextWipeAt ?? null,
    };
    return { demo: true, hasSession: Boolean(liveSession(visitor)), limits, compliance,
      ...(liveSession(visitor) ? { visitorId: visitor.id, expiresAt: new Date(visitor.expiresAt).toISOString() } : {}) };
  }
  async function sessions(req, res, visitor) {
    if (liveSession(visitor)) { writeJson(req, res, 200, status(visitor)); return; }
    const token = bootstrap(req, res);
    let reservation;
    try {
      reservation = registry.reserve(token, visitorNetwork(req, config), () => manager.assertRegistrationStorage?.());
    }
    catch (error) {
      if (error.code === "DEMO_BOOTSTRAP_EXPIRED") res.setHeader("set-cookie", cookie(config, bootCookie, "", 0));
      throw error;
    }
    const {visitor: result, created} = reservation;
    if (!ready(result)) throw new GatewayError(503, "DEMO_SANDBOX_NOT_READY", "体验空间暂不可用，请稍后重试。", 5);
    res.setHeader("set-cookie", [cookie(config, authCookie, token, Math.ceil((result.expiresAt - Date.now()) / 1000)),
      cookie(config, bootCookie, "", 0)]);
    writeJson(req, res, created ? 201 : 200, status(result));
  }
  function prepareWorkspace(visitor) {
    const running = pending.get(visitor.id);
    if (running) return running;
    if (!registry.needsWorkspace(visitor.id)) return;
    if (pending.size >= config.maxConcurrentProvisions) {
      throw new GatewayError(503, "DEMO_PROVISIONING_BUSY", "体验工作区正在准备中，请稍后再试。", 2);
    }
    registry.claimWorkspace(visitor.id);
    const work = Promise.resolve().then(() => manager.provision(visitor))
      .then(() => registry.finishProvisioning(visitor.id, true), error => {
        if ([503, 507].includes(error.statusCode)) registry.deferProvisioning(visitor.id);
        else registry.finishProvisioning(visitor.id, false);
        throw error;
      }).finally(() => pending.delete(visitor.id));
    pending.set(visitor.id, work);
    return work;
  }
  async function handle(req, res) {
    const pathname = pathOf(req);
    const resource = pathname.toLowerCase().replace(/\/$/, "");
    const read = req.method === "GET" || req.method === "HEAD";
    if (pathname.startsWith("/internal/model/") && modelHandler) { await modelHandler(req, res); return; }
    if (resource === "/internal" || resource.startsWith("/internal/")) throw new GatewayError(404, "NOT_FOUND", "接口不存在。");
    if (resource !== "/api" && !resource.startsWith("/api/")) { await serveStatic(config, req, res, pathname); return; }
    if (req.headers["sec-fetch-site"] === "cross-site" || ((!read || req.headers.origin) && !sameOrigin(req, config))) {
      throw new GatewayError(403, "DEMO_ORIGIN_REQUIRED", "请从本体验站点打开操作页面。");
    }
    if (resource === "/api/health" && read) {
      writeJson(req, res, 200, {
        success: true,
        demo: true,
        status: "ok",
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
      });
      return;
    }
    if (
      resource === "/api/demo/admin/policy"
      || resource === "/api/demo/admin/hosted/reset-cooldown"
      || resource === "/api/demo/admin/wipe"
      || resource === "/api/demo/admin/sentry-test"
    ) {
      const network = visitorNetwork(req, config);
      checkAdminRate(network);
      const presented = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1];
      if (!config.adminToken || !equalSecrets(config.adminToken, presented)) {
        recordAdminFailure(network);
        throw new GatewayError(403, "DEMO_ADMIN_REQUIRED", "需要有效的管理凭据。");
      }
      adminFailures.delete(network);
      if (resource === "/api/demo/admin/sentry-test") {
        if (req.method !== "POST") throw new GatewayError(405, "METHOD_NOT_ALLOWED", "此操作不支持。");
        const result = await sendDemoSentryTestEvent();
        if (!result) throw new GatewayError(503, "DEMO_SENTRY_NOT_CONFIGURED", "当前 Demo 网关未配置 SENTRY_DSN。");
        writeJson(req, res, 200, { success: true, ...result });
        return;
      }
      if (resource === "/api/demo/admin/wipe") {
        if (req.method !== "POST") throw new GatewayError(405, "METHOD_NOT_ALLOWED", "此操作不支持。");
        if (!manager.wipeAllSandboxes) throw new GatewayError(503, "DEMO_UNAVAILABLE", "数据清空能力暂不可用。");
        const result = await manager.wipeAllSandboxes();
        writeJson(req, res, 200, { wipeResult: result, wipe: manager.wipeStatus?.() ?? null });
        return;
      }
      if (resource === "/api/demo/admin/hosted/reset-cooldown") {
        if (req.method !== "POST") throw new GatewayError(405, "METHOD_NOT_ALLOWED", "此操作不支持。");
        const body = await readPolicy(req).catch(() => ({}));
        const providerId = typeof body?.providerId === "string" && body.providerId.trim() ? body.providerId.trim() : undefined;
        hostedAdmin?.resetCooldown(providerId);
        writeJson(req, res, 200, { hosted: hostedAdmin?.summary() ?? null });
        return;
      }
      if (!read && req.method !== "PUT") throw new GatewayError(405, "METHOD_NOT_ALLOWED", "此操作不支持。");
      let policy = registry.getPolicy();
      if (!read) {
        const patch = await readPolicy(req);
        if (!validatePatch(patch)) throw new GatewayError(400, "DEMO_INVALID_POLICY", "请检查限额名称及数值范围。");
        policy = manager.updatePolicy ? await manager.updatePolicy(patch) : registry.setPolicy(patch);
      }
      writeJson(req, res, 200, {
        policy,
        ...(hostedAdmin ? { hosted: hostedAdmin.summary() } : {}),
        ...(manager.wipeStatus ? { wipe: manager.wipeStatus() } : {}),
      });
      return;
    }
    let visitor = registry.lookup(readCookie(req, authCookie));
    if (resource === "/api/demo/status" && read) {
      if (!liveSession(visitor)) bootstrap(req, res);
      writeJson(req, res, 200, status(visitor));
      return;
    }
    if (resource === "/api/demo/sessions" && req.method === "POST") { await sessions(req, res, visitor); return; }
    if (!liveSession(visitor)) throw new GatewayError(401, "DEMO_SESSION_REQUIRED", "请先开始体验。");
    const modelRequest = resource === "/api/demo/model" || resource.startsWith("/api/demo/model/");
    (modelRequest ? modelLimits : limits).enter(visitor.id, res);
    if (pending.has(visitor.id)) {
      await pending.get(visitor.id);
      visitor = registry.getVisitor(visitor.id);
    }
    if (!ready(visitor)) throw new GatewayError(401, "DEMO_SESSION_REQUIRED", "请先开始体验。");
    const expected = req.headers["x-demo-visitor"];
    const upstreamUrl = new URL(req.url, "http://gateway.invalid");
    const queryVisitors = upstreamUrl.searchParams.getAll("demoVisitorId");
    if ((expected !== undefined && expected !== visitor.id) || queryVisitors.some(id => id !== visitor.id)) {
      throw new GatewayError(409, "DEMO_SESSION_CHANGED", "体验空间已切换，请刷新后再继续。");
    }
    if (queryVisitors.length) upstreamUrl.searchParams.delete("demoVisitorId");
    if (modelRequest) {
      if (modelBrowserHandler && await modelBrowserHandler(req, res, visitor)) return;
      throw new GatewayError(404, "NOT_FOUND", "接口不存在。");
    }
    if (resource === "/api/runtime/capabilities" && read) {
      writeJson(req,res,200,{success:true,data:{demo:true,features:{rag:false,images:false,
        externalChannels:false,providerSettings:false,visitorModelSettings:true,marketRadar:false,
        manuscript:false,drama:false,comic:false}}});return;
    }
    if (resource === "/api/demo" || resource.startsWith("/api/demo/") ||
        resource === "/api/access" || resource.startsWith("/api/access/"))
      throw new GatewayError(404, "NOT_FOUND", "接口不存在。");
    const body = await readBusinessBody(req, read, resolveBusinessBodyLimit(config, req.method, resource));
    if (res.destroyed || !ready(visitor)) throw new GatewayError(401, "DEMO_SESSION_EXPIRED", "本次体验已到期。");
    if (pending.has(visitor.id)) await pending.get(visitor.id);
    if (registry.needsWorkspace(visitor.id)) {
      config.modelAccess?.(visitor); // Resolve the current profile policy, including read-only access.
      await prepareWorkspace(visitor);
    }
    if (!read) await manager.assertStorage?.(visitor, Math.max(4096, body.length));
    const lease = await manager.acquire(visitor);
    if (!ready(visitor)) {
      lease.release();
      throw new GatewayError(401, "DEMO_SESSION_EXPIRED", "本次体验已到期。");
    }
    proxyRequest(req, res, lease, visitor.expiresAt, queryVisitors.length ? upstreamUrl.pathname + upstreamUrl.search : req.url, body);
  }
  const server = http.createServer((req, res) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (config.cookieSecure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    handle(req, res).catch(error => {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      if (!req.complete) res.setHeader("connection", "close");
      if (error.retryAfter) res.setHeader("retry-after", error.retryAfter);
      const statusCode = Number(error.statusCode ?? error.status);
      const known = [400, 401, 403, 404, 405, 409, 412, 413, 422, 429, 502, 503, 507].includes(statusCode);
      const responseCode = known ? statusCode : 503;
      if (responseCode >= 500 && !(error instanceof GatewayError)) {
        captureDemoGatewayError(error, { method: req.method, statusCode: responseCode });
      }
      if (responseCode === 503 && !res.hasHeader("retry-after")) res.setHeader("retry-after", 5);
      const explanation = statusCode === 507 ? "体验存储空间已达上限，请稍后再试。" : statusCode === 412 ? "请在当前浏览器标签页配置自己的模型 API Key。" : "体验工作区暂时不可用，请稍后再试。";
      writeJson(req, res, responseCode, { success: false,
        code: known && typeof error.code === "string" ? error.code : "DEMO_UNAVAILABLE",
        error: error instanceof GatewayError ? error.message : explanation,
        uiMessage: error instanceof GatewayError ? error.uiMessage : {
          key: `demo:gateway.${known && typeof error.code === "string" ? error.code : "DEMO_UNAVAILABLE"}`, fallback: explanation} });
    });
  });
  server.on("upgrade", (_req, socket) => socket.destroy());
  server.on("connect", (_req, socket) => socket.destroy());
  server.waitForProvisions = () => Promise.allSettled([...pending.values()]);
  return server;
}

async function startGateway(config, { registry: supplied, manager, modelHandler, modelBrowserHandler, hostedAdmin } = {}) {
  const registry = supplied ?? new Registry(config);
  const server = createGateway({ config, registry, manager, modelHandler, modelBrowserHandler, hostedAdmin });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => { server.off("error", reject); resolve(); });
    });
  } catch (error) {
    if (!supplied) registry.close();
    throw error;
  }
  const address = server.address();
  const host = address.address.includes(":") ? "[" + address.address + "]" : address.address;
  let closing;
  function close() {
    if (!closing) closing = (async () => {
      const stopped = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await stopped;
      await server.waitForProvisions();
      try { await manager.close(); } finally { if (!supplied) registry.close(); }
    })();
    return closing;
  }
  return { server, url: "http://" + host + ":" + address.port, registry, close };
}

module.exports = { Registry, createGateway, startGateway };
