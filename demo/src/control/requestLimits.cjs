"use strict";

const { GatewayError } = require("./registry.cjs");

class RequestLimits {
  constructor(config) {
    this.config = config;
    this.visitors = new Map();
    this.active = 0;
    this.nextSweep = 0;
  }

  enter(id, res) {
    const now = Date.now();
    if (now >= this.nextSweep) {
      for (const [key, state] of this.visitors) {
        if (!state.active && now >= state.reset) this.visitors.delete(key);
      }
      this.nextSweep = now + 60000;
    }
    const state = this.visitors.get(id) ?? {active: 0, count: 0, reset: 0};
    if (now >= state.reset) {
      state.reset = now + 60000;
      state.count = 0;
    }
    if (state.active >= this.config.concurrentRequests || state.count >= this.config.requestsPerMinute
        || this.active >= Math.min(128, this.config.concurrentRequests * this.config.maxActiveRuntimes)) {
      throw new GatewayError(429, "DEMO_REQUEST_LIMIT", "请求较多，请稍后继续。", 2);
    }
    state.count++;
    state.active++;
    this.active++;
    this.visitors.set(id, state);
    res.once("close", () => { state.active--; this.active--; });
  }
}

const ASSISTANT_TURN_ROUTE_PATTERNS = Object.freeze([
  /^\/api\/director-next\/book-opening-agent\/sessions\/[^/]+\/messages$/,
  /^\/api\/director-next\/novels\/[^/]+\/book-edit-agent\/messages$/,
  /^\/api\/outlines\/[^/]+\/conversation\/turns$/,
  /^\/api\/outlines\/[^/]+\/volumes\/[^/]+\/conversation\/turns$/,
  /^\/api\/outlines\/[^/]+\/chapters\/[^/]+\/conversation\/turns$/,
]);

function isAssistantTurnRequest(method, resource) {
  return method === "POST" && typeof resource === "string"
    && ASSISTANT_TURN_ROUTE_PATTERNS.some((pattern) => pattern.test(resource));
}

function resolveBusinessBodyLimit(config, method, resource) {
  if (isAssistantTurnRequest(method, resource)) {
    return Math.max(config.maxBusinessBytes, config.maxAssistantTurnBytes ?? config.maxBusinessBytes);
  }
  return config.maxBusinessBytes;
}

async function readBusinessBody(req, reading, maxBytes) {
  const length = Number(req.headers["content-length"] ?? 0);
  const chunked = req.headers["transfer-encoding"] !== undefined;
  if (!chunked && !length) return Buffer.alloc(0);
  if (reading || (req.headers["content-encoding"] ?? "identity") !== "identity") {
    throw new GatewayError(400, "DEMO_REQUEST_ENCODING", "请使用未压缩的写入请求。");
  }
  const tooLarge = () => new GatewayError(413, "DEMO_BODY_LIMIT", "这次保存的内容过大，请分段保存。");
  if (length > maxBytes) throw tooLarge();
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
module.exports = { RequestLimits, readBusinessBody, isAssistantTurnRequest, resolveBusinessBodyLimit };
