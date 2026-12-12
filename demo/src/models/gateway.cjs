"use strict";

const { randomUUID } = require("node:crypto");
const { StringDecoder } = require("node:string_decoder");
const { ModelLedger } = require("./ledger.cjs");
const { textRequest } = require("./contract.cjs");
const { ModelAdmission } = require("./admission.cjs");
const { BrowserBroker, keyRequired } = require("./browserBroker.cjs");
const { resolveEndpoint, sendPinned } = require("./endpoint.cjs");
const { responseGuard } = require("./responseGuard.cjs");
const {
  createContentFilter,
  assertRequestCompliant,
  createSseOutputFilter,
  assertJsonResponseCompliant,
} = require("./contentFilter.cjs");
const { HostedModelPool } = require("./hostedPool.cjs");
const { TurnstileVerifier } = require("./turnstile.cjs");

function json(res, status, message, code) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: { message, type: "demo_limit", code } }));
}

function upstreamError(status, hosted = false) {
  if (status === 401 || status === 403) {
    return hosted
      ? { status: 502, message: "当前免费体验模型服务暂不可用，请填写自己的 API Key 继续创作。", code: "DEMO_HOSTED_UNAVAILABLE" }
      : { status: 502, message: "API Key 未被模型服务接受，请检查 Key 及权限。", code: "DEMO_UPSTREAM_AUTH" };
  }
  if (status === 400 || status === 404) {
    return { status: 502, message: "模型服务未接受请求，请核对服务地址、模型名称和请求参数。", code: "DEMO_UPSTREAM_REQUEST" };
  }
  if (status === 429) {
    return hosted
      ? { status: 429, message: "免费体验通道当前较繁忙，请稍后重试或填写自己的 API Key 继续创作。", code: "DEMO_HOSTED_QUOTA_EXHAUSTED" }
      : { status: 429, message: "模型服务已限流，请稍后重试或检查供应商额度。", code: "DEMO_UPSTREAM_ERROR" };
  }
  return { status: 502, message: "模型服务暂时无法完成请求，请从作品页检查结果后重试。", code: "DEMO_UPSTREAM_ERROR" };
}

function usageTokens(value) {
  const usage = value?.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const count = usage.total_tokens
    ?? (Number.isFinite(usage.input_tokens) && Number.isFinite(usage.output_tokens)
      ? usage.input_tokens + usage.output_tokens
      : undefined)
    ?? (Number.isFinite(usage.prompt_tokens) && Number.isFinite(usage.completion_tokens)
      ? usage.prompt_tokens + usage.completion_tokens
      : undefined);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

function parseSseDataPayload(line) {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function extractSseOutputChars(value) {
  if (!value || typeof value !== "object") return 0;
  let chars = 0;
  if (Array.isArray(value.choices)) {
    for (const choice of value.choices) {
      if (typeof choice?.delta?.content === "string") chars += choice.delta.content.length;
      if (typeof choice?.delta?.reasoning_content === "string") chars += choice.delta.reasoning_content.length;
      if (typeof choice?.message?.content === "string") chars += choice.message.content.length;
      if (typeof choice?.text === "string") chars += choice.text.length;
      if (Array.isArray(choice?.delta?.tool_calls)) {
        for (const call of choice.delta.tool_calls) {
          if (typeof call?.function?.arguments === "string") chars += call.function.arguments.length;
        }
      }
    }
  }
  if (typeof value.delta === "string") chars += value.delta.length;
  if (typeof value.output_text === "string") chars += value.output_text.length;
  return chars;
}

function estimateCompletedHostedTokens(inputChars, outputChars) {
  return Math.max(1, Math.ceil(Math.max(0, inputChars) * 0.55) + Math.ceil(Math.max(0, outputChars) * 0.65));
}

function createModelGateway(config, registry, { transport = sendPinned, resolveHost, turnstileFetch } = {}) {
  const ledger = new ModelLedger(config);
  const admission = new ModelAdmission(config);
  const hostedPool = new HostedModelPool(config);
  const turnstile = new TurnstileVerifier(config, { fetchImpl: turnstileFetch });
  const contentFilter = createContentFilter({
    enabled: config.contentFilterEnabled,
    extraWords: config.sensitiveWords,
    wordsFile: config.sensitiveWordsFile,
  });

  async function testConnection(_visitor, profile, apiKey) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeoutMs = Math.min(config.modelTimeoutMs ?? 15000, 12000);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let key = apiKey;
    try {
      const url = profile.baseURL + "/chat/completions";
      const addresses = await resolveEndpoint(url, resolveHost, controller.signal);
      const body = JSON.stringify({
        model: profile.model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        stream: false,
      });
      const upstreamPromise = transport(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "accept-encoding": "identity",
          authorization: "Bearer " + key,
        },
        body,
        signal: controller.signal,
        redirect: "error",
      }, addresses);
      key = undefined;
      const upstream = await upstreamPromise;
      await upstream.body?.cancel().catch(() => {});
      if (!upstream.ok) {
        const failure = upstreamError(upstream.status);
        return { ok: false, status: upstream.status, code: failure.code, error: failure.message };
      }
      return { ok: true, latencyMs: Math.max(1, Date.now() - startedAt) };
    } catch (error) {
      if (error && (error.statusCode === 400 || error.status === 400)) throw error;
      const failure = upstreamError(502);
      return { ok: false, status: 502, code: failure.code, error: failure.message };
    } finally {
      key = undefined;
      clearTimeout(timer);
    }
  }

  const broker = new BrowserBroker(config, registry, resolveHost, { testConnection, hostedPool, ledger, turnstile });
  const controllers = new Set();
  const idleWaiters = new Set();
  let totalActive = 0;
  let closing = false;
  let stopPromise;
  let baseURL;

  function modelAccess(visitor) {
    return broker.modelAccess(visitor, baseURL);
  }

  async function writeChunk(res, chunk, controller) {
    if (!chunk.length) return;
    if (!res.write(chunk)) await new Promise((resolve, reject) => {
      const cleanup = () => {
        res.off("drain", drain);
        res.off("close", closed);
        controller.signal.removeEventListener("abort", closed);
      };
      const drain = () => { cleanup(); resolve(); };
      const closed = () => { cleanup(); reject(new Error("Client closed.")); };
      res.once("drain", drain);
      res.once("close", closed);
      controller.signal.addEventListener("abort", closed, { once: true });
      if (controller.signal.aborted || res.destroyed) closed();
    });
  }

  async function pipeUpstream({ upstream, res, guard, controller, record, feedback, isHosted, providerId, inputChars = 0 }) {
    let observed;
    let received = 0;
    let outputChars = 0;
    let pending = "";
    const isStream = (upstream.headers.get("content-type") || "").includes("text/event-stream");

    const consumeSseLine = (line) => {
      const value = parseSseDataPayload(line);
      if (!value) return;
      outputChars += extractSseOutputChars(value);
      observed = usageTokens(value) ?? usageTokens(value.response) ?? observed;
    };

    const guardPush = (raw) => {
      try {
        return guard.push(raw);
      } catch (error) {
        error.code = "DEMO_SECRET_LEAK";
        res.destroy();
        throw error;
      }
    };
    const guardTail = () => {
      try {
        return guard.tail();
      } catch (error) {
        error.code = "DEMO_SECRET_LEAK";
        res.destroy();
        throw error;
      }
    };

    if (!isStream) {
      const safeChunks = [];
      for await (const raw of upstream.body || []) {
        received += raw.length;
        if (received > config.maxResponseBytes) throw new Error("Model response limit exceeded.");
        const chunk = guardPush(raw);
        if (chunk.length) safeChunks.push(Buffer.from(chunk));
      }
      const tail = guardTail();
      if (tail.length) safeChunks.push(Buffer.from(tail));
      const fullBuffer = Buffer.concat(safeChunks);
      const fullText = fullBuffer.toString("utf8");
      try {
        assertJsonResponseCompliant(fullText, contentFilter);
      } catch (error) {
        broker.recordOutcome(record, feedback, { status: 422, code: "DEMO_CONTENT_BLOCKED", message: error.message });
        throw error;
      }
      try {
        const parsed = JSON.parse(fullText);
        observed = usageTokens(parsed) ?? usageTokens(parsed?.response);
        outputChars = extractSseOutputChars(parsed) || fullText.length;
      } catch {
        outputChars = fullText.length;
      }
      if (observed === undefined && isHosted) {
        observed = estimateCompletedHostedTokens(inputChars, outputChars);
      }
      if (isHosted && providerId) hostedPool.markSuccess(providerId);
      broker.recordOutcome(record, feedback, null);
      res.writeHead(upstream.status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      });
      res.end(fullBuffer);
      return observed;
    }

    const sseFilter = createSseOutputFilter(contentFilter);
    const sseDecoder = new StringDecoder("utf8");
    let headersWritten = false;
    const ensureStreamHeaders = () => {
      if (headersWritten) return;
      headersWritten = true;
      res.writeHead(upstream.status, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      });
    };

    for await (const raw of upstream.body || []) {
      received += raw.length;
      if (received > config.maxResponseBytes) throw new Error("Model response limit exceeded.");
      const chunk = guardPush(raw);
      if (!chunk.length) continue;
      let readyChunks;
      try {
        readyChunks = sseFilter.push(chunk);
      } catch (error) {
        await upstream.body?.cancel().catch(() => {});
        broker.recordOutcome(record, feedback, { status: 422, code: "DEMO_CONTENT_BLOCKED", message: error.message });
        throw error;
      }
      for (const out of readyChunks) {
        ensureStreamHeaders();
        await writeChunk(res, out, controller);
        pending += sseDecoder.write(Buffer.from(out));
        const lines = pending.split("\n");
        pending = lines.pop() || "";
        for (const line of lines) consumeSseLine(line);
        if (pending.length > 262144) pending = "";
      }
    }
    const tail = guardTail();
    let finalChunks = [];
    try {
      if (tail.length) finalChunks.push(...sseFilter.push(tail));
      finalChunks.push(...sseFilter.flush());
    } catch (error) {
      broker.recordOutcome(record, feedback, { status: 422, code: "DEMO_CONTENT_BLOCKED", message: error.message });
      throw error;
    }
    ensureStreamHeaders();
    for (const out of finalChunks) {
      await writeChunk(res, out, controller);
      pending += sseDecoder.write(Buffer.from(out));
      const lines = pending.split("\n");
      pending = lines.pop() || "";
      for (const line of lines) consumeSseLine(line);
    }
    const decodedTail = sseDecoder.end();
    if (decodedTail) pending += decodedTail;
    if (pending.trim()) {
      for (const line of pending.split("\n")) consumeSseLine(line);
      pending = "";
    }
    if (observed === undefined && isHosted) {
      observed = estimateCompletedHostedTokens(inputChars, outputChars);
    }
    if (isHosted && providerId) hostedPool.markSuccess(providerId);
    broker.recordOutcome(record, feedback, null);
    res.end();
    return observed;
  }

  async function handleHostedCall({ req, res, record, visitor, input, responses, controller, abort }) {
    if (!hostedPool.isEnabled()) {
      const failure = { status: 503, code: "DEMO_HOSTED_DISABLED", message: "免费体验通道已暂停，请填写自己的 API Key 继续创作。" };
      broker.recordOutcome(record, record.feedback, failure);
      json(res, failure.status, failure.message, failure.code);
      return;
    }
    const tried = new Set();
    const poolTotals = hostedPool.totals();
    const feedback = record.feedback;

    // Pre-flight admission reserves an approximate input token count plus a 2048-token output floor
    // so long Chinese/JSON prompts are not blocked prematurely. Post-call settlement reconciles to
    // actual upstream total_tokens (or falls back to actual input + output text length on 200 OK).
    const estimateHostedTokens = (encodedJson, outputTokens) =>
      Math.max(1, Math.ceil(encodedJson.length * 0.55)) + Math.min(outputTokens ?? 2048, 2048);

    for (let attempt = 0; attempt < 2; attempt++) {
      const probe = textRequest(input, responses, record.profile.model, null);
      const estimatedTokens = estimateHostedTokens(JSON.stringify(probe.body), probe.output);
      const provider = hostedPool.selectProvider(ledger, estimatedTokens, tried);
      if (!provider) {
        const failure = {
          status: 429,
          code: "DEMO_HOSTED_QUOTA_EXHAUSTED",
          message: "今日免费体验额度已用完，请填入自己的 API Key 继续创作，或等待次日 00:00 重置。",
        };
        broker.recordOutcome(record, feedback, failure);
        json(res, failure.status, failure.message, failure.code);
        return;
      }
      tried.add(provider.id);

      const { body, output } = textRequest(input, responses, provider.model, null);
      // When failing over to a different upstream host than the primary profile used by the
      // server to derive capability kwargs, drop primary-vendor thinking keys so incompatible
      // parameters are not forwarded to the backup provider.
      if (provider.baseURL !== record.profile.baseURL) {
        delete body.enable_thinking;
        delete body.thinking;
        delete body.reasoning_effort;
      }
      if (provider.defaultParams) {
        for (const [key, value] of Object.entries(provider.defaultParams)) {
          if (body[key] === undefined) body[key] = value;
        }
      }
      const encoded = JSON.stringify(body);
      const tokens = estimateHostedTokens(encoded, output);
      const url = provider.baseURL + (responses ? "/responses" : "/chat/completions");
      const addresses = await resolveEndpoint(url, resolveHost, controller.signal);
      broker.active(record);

      const reservationId = randomUUID();
      try {
        ledger.reserveHosted({
          id: reservationId,
          visitorId: visitor.id,
          networkKey: visitor.creationIpHash,
          provider,
          tokens,
          poolDailyRequests: poolTotals.dailyRequests,
          poolDailyTokens: poolTotals.dailyTokens,
        });
      } catch (error) {
        if (error.code === "DEMO_HOSTED_PROVIDER_EXHAUSTED" && attempt === 0) {
          continue;
        }
        const status = error.status || 429;
        const code = error.code || "DEMO_HOSTED_QUOTA_EXHAUSTED";
        broker.recordOutcome(record, feedback, { status, code, message: error.message });
        json(res, status, error.message, code);
        return;
      }

      let chargedId = reservationId;
      let apiKey = provider.apiKey;
      let guard;
      let timer;
      let observed;
      try {
        if (closing || controller.signal.aborted) {
          ledger.releaseHosted(chargedId);
          chargedId = undefined;
          throw keyRequired();
        }
        guard = responseGuard(apiKey);
        timer = setTimeout(() => { abort(); res.destroy(); }, config.modelTimeoutMs);
        const upstreamPromise = transport(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "accept-encoding": "identity",
            authorization: "Bearer " + apiKey,
          },
          body: encoded,
          signal: controller.signal,
          redirect: "error",
        }, addresses);
        apiKey = undefined;
        const upstream = await upstreamPromise.catch((error) => {
          if (!controller.signal.aborted) {
            hostedPool.markFailure(provider.id, 502);
          }
          throw error;
        });
        if (!upstream.ok) {
          await upstream.body?.cancel().catch(() => {});
          hostedPool.markFailure(provider.id, upstream.status);
          ledger.releaseHosted(chargedId);
          chargedId = undefined;
          const retryableFailover = (upstream.status === 429 || upstream.status >= 500 || upstream.status === 401 || upstream.status === 403)
            && attempt === 0
            && hostedPool.selectProvider(ledger, estimatedTokens, tried);
          if (retryableFailover) {
            continue;
          }
          const failure = upstreamError(upstream.status, true);
          broker.recordOutcome(record, feedback, failure);
          json(res, failure.status, failure.message, failure.code);
          return;
        }
        observed = await pipeUpstream({
          upstream,
          res,
          guard,
          controller,
          record,
          feedback,
          isHosted: true,
          providerId: provider.id,
          inputChars: encoded.length,
        });
        return;
      } catch (error) {
        if (chargedId) { ledger.settleHosted(chargedId, undefined); chargedId = undefined; }
        if (error?.code === "DEMO_CONTENT_BLOCKED" || error?.code === "DEMO_SECRET_LEAK") throw error;
        const canFailover = attempt === 0 && !res.headersSent && !controller.signal.aborted
          && hostedPool.selectProvider(ledger, estimatedTokens, tried);
        if (canFailover) {
          continue;
        }
        if (!controller.signal.aborted) broker.recordOutcome(record, feedback, upstreamError(502, true));
        throw error;
      } finally {
        apiKey = undefined;
        clearTimeout(timer);
        guard?.dispose();
        if (chargedId) { ledger.settleHosted(chargedId, observed); chargedId = undefined; }
      }
    }
  }

  async function handler(req, res) {
    let chargedId;
    let visitorId;
    let acquired = false;
    let releaseSlot;
    let guard;
    let clearController;
    try {
      if (closing) { json(res, 503, "体验服务正在关闭。", "DEMO_CLOSING"); return; }
      if (req.method !== "POST" || !["/internal/model/v1/chat/completions", "/internal/model/v1/responses"].includes(req.url)) {
        json(res, 404, "接口不可用。", "DEMO_MODEL_ROUTE"); return;
      }
      const token = /^Bearer (\S+)$/i.exec(req.headers.authorization || "")?.[1] || "";
      const record = broker.runtimeTokens.get(token);
      if (!record) {
        json(res, 401, "体验会话无效或已到期。", "DEMO_SESSION_EXPIRED"); return;
      }
      visitorId = record.visitorId;
      broker.active(record);
      const controller = new AbortController();
      const abort = () => { controller.abort(); if (!req.complete) req.destroy(); };
      controllers.add(abort);
      res.once("close", abort);
      clearController = () => { controllers.delete(abort); res.off("close", abort); };
      releaseSlot = await admission.acquire(visitorId, controller.signal);
      if (closing || res.destroyed) return;
      broker.active(record);
      totalActive++; acquired = true;
      let size = 0; const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > config.maxRequestBytes) { const error = new Error("本次写作上下文过大。"); error.status = 413; throw error; }
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const responses = req.url.endsWith("/responses");
      const visitor = broker.current(visitorId);
      await config.assertModelStorage?.(visitor);
      try {
        assertRequestCompliant(input, contentFilter);
      } catch (error) {
        broker.recordOutcome(record, record.feedback, { status: 422, code: "DEMO_CONTENT_BLOCKED", message: error.message });
        json(res, 422, error.message, "DEMO_CONTENT_BLOCKED");
        return;
      }

      if (record.mode === "hosted") {
        await handleHostedCall({ req, res, record, visitor, input, responses, controller, abort });
        return;
      }

      const { body, output } = textRequest(input, responses, record.profile.model, config.maxOutputTokens);
      const url = record.profile.baseURL + (responses ? "/responses" : "/chat/completions");
      const addresses = await resolveEndpoint(url, resolveHost, controller.signal);
      broker.active(record);
      const encoded = JSON.stringify(body);
      let apiKey = await broker.waitForKey(record, controller.signal);
      let timer;
      let observed;
      try {
        broker.active(record);
        if (closing || controller.signal.aborted) throw keyRequired();
        guard = responseGuard(apiKey);
        const reservationId = randomUUID();
        ledger.reserve(reservationId, visitorId, Buffer.byteLength(encoded) + output);
        chargedId = reservationId;
        const feedback = record.feedback;
        timer = setTimeout(() => { abort(); res.destroy(); }, config.modelTimeoutMs);
        const upstreamPromise = transport(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "accept-encoding": "identity",
            authorization: "Bearer " + apiKey,
          },
          body: encoded,
          signal: controller.signal,
          redirect: "error",
        }, addresses);
        apiKey = undefined;
        const upstream = await upstreamPromise.catch((error) => {
          if (!controller.signal.aborted) broker.recordOutcome(record, feedback, upstreamError(502));
          throw error;
        });
        if (!upstream.ok) {
          await upstream.body?.cancel().catch(() => {});
          const failure = upstreamError(upstream.status);
          broker.recordOutcome(record, feedback, failure);
          json(res, failure.status, failure.message, failure.code);
          return;
        }
        observed = await pipeUpstream({ upstream, res, guard, controller, record, feedback, isHosted: false });
      } finally {
        apiKey = undefined; clearTimeout(timer);
        if (chargedId) { ledger.settle(chargedId, observed); chargedId = undefined; }
      }
    } catch (error) {
      if (chargedId) ledger.settle(chargedId, undefined);
      const status = error.statusCode || error.status;
      json(res, status || 502, status ? error.message : "模型连接中断，请从作品页检查已保存结果。", error.code || "DEMO_MODEL_ERROR");
    } finally {
      clearController?.(); guard?.dispose();
      if (acquired) { totalActive--; if (!totalActive) for (const resolve of idleWaiters) resolve(); }
      releaseSlot?.();
    }
  }

  function close() {
    return stopPromise ??= (async () => {
      closing = true; broker.close(); admission.close(); for (const abort of controllers) abort();
      if (totalActive) await new Promise((resolve) => idleWaiters.add(resolve));
      idleWaiters.clear(); ledger.close();
    })();
  }

  return {
    handler,
    modelAccess,
    browserHandler: broker.browserHandler.bind(broker),
    isBusy: (id) => admission.busy(id),
    hostedAdminSummary: () => hostedPool.adminSummary(ledger),
    resetHostedCooldown: (providerId) => hostedPool.resetCooldown(providerId),
    clearVisitor: (id) => broker.clearVisitor(id),
    clearAllVisitors: () => broker.clearAllVisitors(),
    setAddress: (origin) => { baseURL = origin + "/internal/model/v1"; },
    close,
  };
}

module.exports = { createModelGateway, usageTokens };
