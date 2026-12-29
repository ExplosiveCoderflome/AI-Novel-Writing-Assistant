require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");
const { explainModelError, formatModelError } = require("@ai-novel/shared/errors");

const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const { isRetryableModelOutputError } = require("../dist/modules/production/common/index.js");
const { StructuredOutputError, resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const { invokeStructuredLlmDetailed } = require("../dist/llm/structuredInvoke.js");
const {
  describeStructuredTransportFailure,
  emptyResponseEvidence,
} = require("../dist/platform/llm/diagnostics/structuredEvidence.js");

const schema = z.object({ value: z.string() });
const NETWORK_MESSAGE = "连接模型服务时发生网络错误（网络连接失败或中断），请检查网络、渠道地址和服务状态后重试。";

function evidence(overrides = {}) {
  return { ...emptyResponseEvidence(4096), ...overrides };
}

test("describeStructuredTransportFailure formats idle, total timeout, HTTP status, network and empty/unknown branches without leaking secrets", () => {
  const secret = "sk-test-secret-9f3a Authorization: Bearer sk-live-secret https://api.example.com/v1?api_key=sk-query-secret";
  const named = (message, name) => Object.assign(new Error(message), { name });

  assert.equal(
    describeStructuredTransportFailure({
      error: named(`[label] Request stalled with no response for 180000ms. ${secret}`, "TimeoutError"),
      response: evidence({ failureReason: "timeout" }),
      failureReason: "timeout",
    }),
    "模型连续 180 秒未返回任何内容（流响应超时），请稍后重试或切换模型。",
  );
  assert.equal(
    describeStructuredTransportFailure({
      error: named("Request stalled with no response for 1500ms.", "TimeoutError"),
      failureReason: "timeout",
    }),
    "模型连续 1.5 秒未返回任何内容（流响应超时），请稍后重试或切换模型。",
  );
  assert.equal(
    describeStructuredTransportFailure({
      error: named("Request stalled with no response.", "TimeoutError"),
      failureReason: "timeout",
    }),
    "模型长时间未返回任何内容（流响应超时），请稍后重试或切换模型。",
  );
  assert.equal(
    describeStructuredTransportFailure({
      error: named(`[label] Request timed out after 300000ms. ${secret}`, "TimeoutError"),
      response: evidence({ failureReason: "timeout" }),
      failureReason: "timeout",
    }),
    "模型生成总耗时超过 300 秒（请求总超时），请稍后重试或适当缩短范围。",
  );
  assert.equal(
    describeStructuredTransportFailure({
      error: new Error("outer", { cause: named("inner Request timed out after 60000ms.", "TimeoutError") }),
      failureReason: "timeout",
    }),
    "模型生成总耗时超过 60 秒（请求总超时），请稍后重试或适当缩短范围。",
  );
  assert.equal(
    describeStructuredTransportFailure({
      error: new Error("opaque timeout"),
      response: evidence({ failureReason: "timeout", errorChain: [{ name: "TimeoutError", code: null, status: null }] }),
      failureReason: "timeout",
      timeoutMs: 420_000,
    }),
    "模型生成总耗时超过 420 秒（请求总超时），请稍后重试或适当缩短范围。",
  );
  assert.equal(
    describeStructuredTransportFailure({
      error: new Error("opaque timeout"),
      response: evidence({ failureReason: "timeout", errorChain: [{ name: "TimeoutError", code: null, status: null }] }),
      failureReason: "timeout",
    }),
    "模型请求超时（请求总超时），请稍后重试或适当缩短范围。",
  );

  for (const [httpStatus, failureReason, expected] of [
    [429, "rate_limited", "模型服务请求频率受限（HTTP 429），请稍后重试或切换模型。"],
    [401, "unknown", "模型服务鉴权失败（HTTP 401），请检查 API Key 或渠道凭证。"],
    [403, "unknown", "模型服务拒绝访问（HTTP 403），请检查账号权限或渠道配置。"],
    [404, "unknown", "模型或 API 地址不可用（HTTP 404），请检查模型名称或渠道地址配置。"],
    [408, "timeout", "模型请求超时（HTTP 408，请求总超时），请稍后重试或适当缩短范围。"],
    [500, "unknown", "上游模型网关异常（HTTP 500），请稍后重试或切换模型。"],
    [502, "unknown", "上游模型网关异常（HTTP 502），请稍后重试或切换模型。"],
    [504, "unknown", "上游模型网关异常（HTTP 504），请稍后重试或切换模型。"],
    [400, "unknown", "模型服务返回错误（HTTP 400），请检查模型配置或稍后重试。"],
    [422, "unknown", "模型服务返回错误（HTTP 422），请检查模型配置或稍后重试。"],
  ]) {
    const message = describeStructuredTransportFailure({
      error: named(`HTTP ${httpStatus} ${secret}`, "Error"),
      response: evidence({ httpStatus, failureReason }),
      failureReason,
    });
    assert.equal(message, expected, `HTTP ${httpStatus}`);
    assert.doesNotMatch(message ?? "", /sk-|Authorization|api_key|secret/i, `HTTP ${httpStatus} leaks secrets`);
  }

  for (const [label, error, response, failureReason] of [
    ["HTTP 402", Object.assign(new Error("402 Payment Required"), { status: 402 }), evidence({ httpStatus: 402, failureReason: "unknown" }), "unknown"],
    ["HTTP 400 response_format", Object.assign(new Error("400 response_format is not supported"), { status: 400 }), evidence({ httpStatus: 400, failureReason: "unknown" }), "unknown"],
    ["HTTP 422 json_schema", Object.assign(new Error("422 json_schema is not supported"), { status: 422 }), evidence({ httpStatus: 422, failureReason: "unknown" }), "unknown"],
    ["HTTP 429 insufficient_quota", Object.assign(new Error("429 insufficient_quota"), { status: 429, error: { code: "insufficient_quota" } }), evidence({ httpStatus: 429, providerCode: "insufficient_quota", failureReason: "rate_limited" }), "rate_limited"],
    ["HTTP 400 context_length_exceeded", Object.assign(new Error("400 maximum context length exceeded"), { status: 400, error: { code: "context_length_exceeded" } }), evidence({ httpStatus: 400, providerCode: "context_length_exceeded", failureReason: "unknown" }), "unknown"],
    ["HTTP 403 content_policy_violation", Object.assign(new Error("403 content policy violation"), { status: 403, error: { code: "content_policy_violation" } }), evidence({ httpStatus: 403, providerCode: "content_policy_violation", failureReason: "unknown" }), "unknown"],
    ["HTTP 400 insufficient_balance", Object.assign(new Error("400 insufficient balance"), { status: 400, error: { code: "insufficient_balance" } }), evidence({ httpStatus: 400, providerCode: "insufficient_balance", failureReason: "unknown" }), "unknown"],
  ]) {
    assert.equal(describeStructuredTransportFailure({ error, response, failureReason }), null, `${label} must return null`);
  }

  for (const error of [
    Object.assign(new Error(`socket hang up ${secret}`), { code: "ECONNRESET" }),
    Object.assign(new Error("connect ECONNREFUSED", { cause: new Error("connect ECONNREFUSED 127.0.0.1:443") }), { code: "ECONNREFUSED" }),
    Object.assign(new Error("getaddrinfo ENOTFOUND host"), { code: "ENOTFOUND" }),
    Object.assign(new Error("lookup failed"), { code: "EAI_AGAIN" }),
    Object.assign(new Error("connection aborted"), { code: "ECONNABORTED" }),
    Object.assign(new Error("connection error"), { name: "APIConnectionError" }),
    new TypeError(`fetch failed ${secret}`),
    new Error(`socket hang up ${secret}`),
    new Error("connection closed"),
    new Error("ECONNRESET"),
  ]) {
    const message = describeStructuredTransportFailure({
      error,
      response: evidence({ failureReason: "network" }),
      failureReason: "network",
    });
    assert.equal(message, NETWORK_MESSAGE, error.message);
    assert.doesNotMatch(message ?? "", /sk-|Authorization|api_key|secret/i, `${error.message} leaks secrets`);
  }

  const abort = named(`Request timed out after 300000ms. ${secret}`, "AbortError");
  assert.equal(describeStructuredTransportFailure({ error: abort, failureReason: "unknown" }), null);
  assert.equal(describeStructuredTransportFailure({ error: named("user aborted", "APIUserAbortError"), failureReason: "unknown" }), null);
  assert.equal(describeStructuredTransportFailure({
    error: new Error("fetch failed", { cause: named("This operation was aborted", "AbortError") }),
    response: evidence({ failureReason: "network" }),
    failureReason: "network",
  }), null);
  assert.equal(describeStructuredTransportFailure({
    error: named("Request stalled with no response for 180000ms.", "TimeoutError"),
    failureReason: "cancelled",
  }), null);
  assert.equal(describeStructuredTransportFailure({
    error: Object.assign(new Error("aborted", { cause: named("Request timed out after 12000ms.", "TimeoutError") }), { name: "AbortError" }),
    failureReason: "unknown",
  }), "模型生成总耗时超过 12 秒（请求总超时），请稍后重试或适当缩短范围。");

  assert.equal(describeStructuredTransportFailure({ error: undefined, response: evidence(), failureReason: null }), null);
  assert.equal(describeStructuredTransportFailure({
    error: new Error("mystery upstream failure"),
    response: evidence({ failureReason: "unknown", errorChain: [{ name: "Error", code: null, status: null }] }),
    failureReason: "unknown",
  }), null);
  assert.equal(describeStructuredTransportFailure({
    error: new Error("unknown with empty chain"),
    response: evidence({ failureReason: null, errorChain: [] }),
    failureReason: null,
  }), null);
});

function mockStructuredInvoke(t, handler) {
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolve;
    factory.createLLMFromResolvedOptions = originalCreate;
    structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
  });
  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const resolvedProvider = provider ?? "deepseek";
    const resolvedModel = options.model ?? "deepseek-chat";
    const baseURL = options.baseURL ?? "https://api.deepseek.com/v1";
    const requestProtocol = options.requestProtocol ?? "openai_compatible";
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      baseURL,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      authMode: "bearer",
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      maxTokens: options.maxTokens,
      reasoningEnabled: false,
      reasoningForcedOff: true,
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      requestProtocol,
      structuredStrategy: options.structuredStrategy ?? null,
      structuredProfile: options.executionMode === "structured"
        ? resolveStructuredOutputProfile({
          provider: resolvedProvider,
          model: resolvedModel,
          baseURL,
          requestProtocol,
          executionMode: "structured",
        })
        : null,
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = () => ({
    stream: async (...args) => handler(...args),
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });
}

function invokeInput(label, extra = {}) {
  return {
    provider: "deepseek",
    model: "deepseek-chat",
    structuredStrategy: "prompt_json",
    schema,
    label,
    systemPrompt: "只返回 JSON。",
    userPrompt: "返回 value。",
    transportRetryCount: 0,
    maxRepairAttempts: 0,
    disableFallbackModel: true,
    ...extra,
  };
}

test("invokeStructuredLlmDetailed maps transport branches to precise transport_error messages and preserves error metadata", async (t) => {
  const secret = "sk-integration-secret Authorization: Bearer sk-bearer-secret https://api.example.com/v1?api_key=sk-query-secret";
  let scenario;
  mockStructuredInvoke(t, () => {
    if (scenario.chunks) {
      return (async function* () {
        for (const chunk of scenario.chunks) yield chunk;
        throw scenario.error;
      })();
    }
    return (async function* () {
      throw scenario.error;
    })();
  });

  const cases = [
    {
      name: "idle stall",
      error: Object.assign(new Error(`[label] Request stalled with no response for 180000ms. ${secret}`), { name: "TimeoutError" }),
      failureReason: "timeout",
      message: "模型连续 180 秒未返回任何内容（流响应超时），请稍后重试或切换模型。",
      uiKey: "errors:modelService.model_request_timeout",
    },
    {
      name: "total timeout",
      error: Object.assign(new Error(`[label] Request timed out after 300000ms. ${secret}`), { name: "TimeoutError" }),
      failureReason: "timeout",
      message: "模型生成总耗时超过 300 秒（请求总超时），请稍后重试或适当缩短范围。",
      uiKey: "errors:modelService.model_request_timeout",
    },
    {
      name: "HTTP 429",
      error: Object.assign(new Error(`429 Too Many Requests ${secret}`), { status: 429 }),
      failureReason: "rate_limited",
      httpStatus: 429,
      message: "模型服务请求频率受限（HTTP 429），请稍后重试或切换模型。",
      uiKey: "errors:modelService.model_rate_limitedWithStatus",
      chunks: [{ content: "", usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }],
    },
    {
      name: "HTTP 401",
      error: Object.assign(new Error(`401 Unauthorized ${secret}`), { status: 401 }),
      failureReason: "unknown",
      httpStatus: 401,
      message: "模型服务鉴权失败（HTTP 401），请检查 API Key 或渠道凭证。",
      uiKey: "errors:modelService.model_authentication_failedWithStatus",
    },
    {
      name: "HTTP 403",
      error: Object.assign(new Error(`403 Forbidden ${secret}`), { status: 403 }),
      failureReason: "unknown",
      httpStatus: 403,
      message: "模型服务拒绝访问（HTTP 403），请检查账号权限或渠道配置。",
      uiKey: "errors:modelService.model_permission_deniedWithStatus",
    },
    {
      name: "HTTP 404",
      error: Object.assign(new Error(`404 Not Found ${secret}`), { status: 404 }),
      failureReason: "unknown",
      httpStatus: 404,
      message: "模型或 API 地址不可用（HTTP 404），请检查模型名称或渠道地址配置。",
      uiKey: "errors:modelService.model_endpoint_not_foundWithStatus",
    },
    {
      name: "HTTP 408",
      error: Object.assign(new Error(`408 Request Timeout ${secret}`), { status: 408 }),
      failureReason: "timeout",
      httpStatus: 408,
      message: "模型请求超时（HTTP 408，请求总超时），请稍后重试或适当缩短范围。",
      uiKey: "errors:modelService.model_request_timeoutWithStatus",
    },
    {
      name: "HTTP 502",
      error: Object.assign(new Error(`502 Bad Gateway ${secret}`), { status: 502 }),
      failureReason: "unknown",
      httpStatus: 502,
      message: "上游模型网关异常（HTTP 502），请稍后重试或切换模型。",
      uiKey: "errors:modelService.model_service_unavailableWithStatus",
    },
    {
      name: "HTTP 400",
      error: Object.assign(new Error(`400 Bad Request ${secret}`), { status: 400 }),
      failureReason: "unknown",
      httpStatus: 400,
      message: "模型服务返回错误（HTTP 400），请检查模型配置或稍后重试。",
      uiKey: "errors:modelService.model_request_rejectedWithStatus",
    },
    {
      name: "network ECONNRESET",
      error: Object.assign(new Error(`socket hang up ${secret}`), { code: "ECONNRESET" }),
      failureReason: "network",
      message: NETWORK_MESSAGE,
      uiKey: "errors:modelService.model_connection_failed",
    },
    {
      name: "network ECONNREFUSED",
      error: Object.assign(new Error(`connect ECONNREFUSED ${secret}`), { code: "ECONNREFUSED" }),
      failureReason: "network",
      message: NETWORK_MESSAGE,
      uiKey: "errors:modelService.model_connection_failed",
    },
    {
      name: "network fetch failed",
      error: new TypeError(`fetch failed ${secret}`),
      failureReason: "network",
      message: NETWORK_MESSAGE,
      uiKey: "errors:modelService.model_connection_failed",
    },
    {
      name: "network connection closed",
      error: new Error(`connection closed ${secret}`),
      failureReason: "network",
      message: NETWORK_MESSAGE,
      uiKey: "errors:modelService.model_connection_failed",
    },
    {
      name: "undici headers timeout wrapped in fetch failed",
      error: new TypeError(`fetch failed ${secret}`, {
        cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }),
      }),
      failureReason: "timeout",
      message: "模型请求超时（请求总超时），请稍后重试或适当缩短范围。",
      uiKey: "errors:modelService.model_request_timeout",
    },
  ];

  for (const current of cases) {
    scenario = current;
    await assert.rejects(
      () => invokeStructuredLlmDetailed(invokeInput(`structured.transport.${current.name.replace(/\s+/g, ".")}`)),
      (error) => {
        assert.ok(error instanceof StructuredOutputError, `${current.name} keeps StructuredOutputError class`);
        assert.equal(error.category, "transport_error", current.name);
        assert.equal(error.diagnostics.errorCategory, "transport_error", current.name);
        assert.equal(error.diagnostics.response.failureReason, current.failureReason, current.name);
        assert.equal(error.cause, current.error, `${current.name} keeps cause`);
        assert.equal(error.diagnostics.response.errorChain.length > 0, true, `${current.name} keeps errorChain`);
        if (current.httpStatus !== undefined) {
          assert.equal(error.diagnostics.response.httpStatus, current.httpStatus, `${current.name} keeps httpStatus`);
        }
        assert.equal(
          error.message,
          `[STRUCTURED_OUTPUT:transport_error] [structured.transport.${current.name.replace(/\s+/g, ".")}] ${current.message}`,
          current.name,
        );
        assert.doesNotMatch(error.message, /sk-|Authorization|api_key|secret/i, `${current.name} leaks secrets`);
        const explanation = explainModelError(error);
        assert.equal(explanation?.uiMessage?.key, current.uiKey, `${current.name} preserves uiMessage`);
        if (current.httpStatus !== undefined) {
          assert.deepEqual(explanation?.uiMessage?.params, { status: current.httpStatus });
        }
        if (["idle stall", "total timeout", "network fetch failed", "network connection closed", "undici headers timeout wrapped in fetch failed"].includes(current.name)) {
          assert.equal(explainModelError(error.message)?.uiMessage?.key, current.uiKey, `${current.name} string-only uiMessage`);
        }
        if (current.chunks) {
          assert.equal(error.diagnostics.tokenUsage?.totalTokens, 15, `${current.name} keeps tokenUsage`);
        }
        return true;
      },
    );
  }
  assert.equal(formatModelError(formatModelError("connect ETIMEDOUT")), null);
  assert.equal(formatModelError(formatModelError("connect ECONNREFUSED")), null);
});

test("HTTP 402 and unsupported native JSON errors keep category, claim semantics and strategy fallback", async (t) => {
  let scenario;
  const calls = [];
  mockStructuredInvoke(t, () => {
    calls.push(scenario.name);
    if (scenario.succeedOnCall && calls.length >= scenario.succeedOnCall) {
      return (async function* () {
        yield { content: '{"value":"recovered"}' };
      })();
    }
    return (async function* () {
      throw scenario.error;
    })();
  });

  const preservedCases = [
    {
      name: "HTTP 402 status object",
      error: Object.assign(new Error("402 Payment Required"), { status: 402 }),
      category: "model_unavailable",
      httpStatus: 402,
      retryable: false,
      uiKey: "errors:modelService.model_balance_insufficientWithStatus",
      pattern: /402 Payment Required/,
    },
    {
      name: "HTTP 402 message only",
      error: new Error("402 Insufficient Balance"),
      category: "model_unavailable",
      httpStatus: 402,
      retryable: false,
      uiKey: "errors:modelService.model_balance_insufficientWithStatus",
      pattern: /402 Insufficient Balance/,
    },
    {
      name: "HTTP 400 response_format",
      error: Object.assign(new Error("400 response_format is not supported"), { status: 400 }),
      category: "unsupported_native_json",
      httpStatus: 400,
      retryable: true,
      uiKey: "errors:modelService.model_request_rejectedWithStatus",
      pattern: /response_format is not supported/,
    },
    {
      name: "HTTP 422 json_schema",
      error: Object.assign(new Error("422 json_schema is not supported"), { status: 422 }),
      category: "unsupported_native_json",
      httpStatus: 422,
      retryable: true,
      uiKey: "errors:modelService.model_request_rejectedWithStatus",
      pattern: /json_schema is not supported/,
    },
  ];

  for (const current of preservedCases) {
    scenario = current;
    calls.length = 0;
    await assert.rejects(
      () => invokeStructuredLlmDetailed(invokeInput(`structured.preserved.${current.name.replace(/\s+/g, ".")}`)),
      (error) => {
        assert.ok(error instanceof StructuredOutputError, current.name);
        assert.equal(error.category, current.category, current.name);
        assert.equal(error.diagnostics.errorCategory, current.category, current.name);
        assert.equal(error.diagnostics.response.httpStatus, current.httpStatus, current.name);
        assert.equal(isRetryableModelOutputError(error), current.retryable, current.name);
        assert.match(error.message, current.pattern, current.name);
        assert.equal(explainModelError(error)?.uiMessage?.key, current.uiKey, current.name);
        return true;
      },
    );
  }

  for (const [model, err] of [
    ["gpt-4o-mini-pr725-fallback-400", Object.assign(new Error("400 response_format is not supported"), { status: 400 })],
    ["gpt-4o-mini-pr725-fallback-500", Object.assign(new Error("500 json_schema is not supported"), { status: 500 })],
  ]) {
    scenario = { name: model, error: err, succeedOnCall: 2 };
    calls.length = 0;
    const result = await invokeStructuredLlmDetailed(invokeInput(`structured.fallback.${model}`, {
      provider: "openai",
      model,
      baseURL: "https://api.openai.com/v1",
      structuredStrategy: undefined,
    }));
    assert.deepEqual(result.data, { value: "recovered" }, model);
    assert.equal(calls.length, 2, `${model} should fall back to next strategy`);
  }
});

test("semantic provider errors on HTTP 429/400/403 are not overwritten by generic transport wording", async (t) => {
  let scenario;
  mockStructuredInvoke(t, () => (async function* () {
    throw scenario.error;
  })());

  const semanticCases = [
    {
      name: "HTTP 429 insufficient_quota",
      error: Object.assign(new Error("429 You exceeded your current quota"), { status: 429, error: { code: "insufficient_quota" } }),
      httpStatus: 429,
      uiKey: "errors:modelService.model_quota_exhaustedWithStatus",
      pattern: /exceeded your current quota/,
    },
    {
      name: "HTTP 400 context_length_exceeded",
      error: Object.assign(new Error("400 maximum context length exceeded"), { status: 400, error: { code: "context_length_exceeded" } }),
      httpStatus: 400,
      uiKey: "errors:modelService.model_context_too_longWithStatus",
      pattern: /maximum context length exceeded/,
    },
    {
      name: "HTTP 403 content_policy_violation",
      error: Object.assign(new Error("403 rejected by safety system"), { status: 403, error: { code: "content_policy_violation" } }),
      httpStatus: 403,
      uiKey: "errors:modelService.model_content_rejectedWithStatus",
      pattern: /rejected by safety system/,
    },
  ];

  for (const current of semanticCases) {
    scenario = current;
    await assert.rejects(
      () => invokeStructuredLlmDetailed(invokeInput(`structured.semantic.${current.name.replace(/\s+/g, ".")}`)),
      (error) => {
        assert.ok(error instanceof StructuredOutputError, current.name);
        assert.equal(error.diagnostics.response.httpStatus, current.httpStatus, current.name);
        assert.match(error.message, current.pattern, current.name);
        assert.equal(explainModelError(error)?.uiMessage?.key, current.uiKey, current.name);
        assert.equal(explainModelError(error.message)?.uiMessage?.key, current.uiKey, `${current.name} string-only`);
        return true;
      },
    );
  }
});

test("invokeStructuredLlmDetailed keeps unknown errors as upstream fallback without inventing network/timeout wording", async (t) => {
  mockStructuredInvoke(t, () => (async function* () {
    throw new Error("mystery upstream failure");
  })());
  await assert.rejects(
    () => invokeStructuredLlmDetailed(invokeInput("structured.transport.unknown")),
    (error) => {
      assert.ok(error instanceof StructuredOutputError);
      assert.equal(error.category, "transport_error");
      assert.equal(error.diagnostics.response.failureReason, "unknown");
      assert.equal(error.message, "[STRUCTURED_OUTPUT:transport_error] mystery upstream failure");
      assert.doesNotMatch(error.message, /网络错误|请求总耗时|流响应超时/);
      return true;
    },
  );
});

test("AbortError and user cancellation are never converted into network or timeout transport errors", async (t) => {
  let mode = "abort-without-signal";
  mockStructuredInvoke(t, () => (async function* () {
    if (mode === "abort-without-signal") {
      const abortError = new Error("This operation was aborted");
      abortError.name = "AbortError";
      throw abortError;
    }
    if (mode === "api-user-abort") {
      const abortError = new Error("Request was aborted.");
      abortError.name = "APIUserAbortError";
      throw abortError;
    }
    if (mode === "abort-code") {
      throw Object.assign(new Error("aborted by caller"), { code: "ABORT_ERR" });
    }
    if (mode === "abort-wrapping-timeout") {
      const timeoutError = Object.assign(new Error("Request timed out after 15000ms."), { name: "TimeoutError" });
      throw Object.assign(new Error("aborted", { cause: timeoutError }), { name: "AbortError" });
    }
    throw Object.assign(new Error("socket hang up timeout"), { code: "ECONNRESET", name: "AbortError" });
  })());

  const controller = new AbortController();
  controller.abort("user cancelled");
  await assert.rejects(
    () => invokeStructuredLlmDetailed(invokeInput("structured.transport.cancelled", { signal: controller.signal })),
    (error) => {
      assert.ok(error instanceof StructuredOutputError);
      assert.equal(error.diagnostics.response.failureReason, "cancelled");
      assert.equal(explainModelError(error), null);
      assert.doesNotMatch(error.message, /网络错误|请求总耗时|流响应超时|HTTP \d{3}/);
      return true;
    },
  );

  for (const currentMode of ["abort-without-signal", "api-user-abort", "abort-code", "abort-shaped-network-error"]) {
    mode = currentMode;
    await assert.rejects(
      () => invokeStructuredLlmDetailed(invokeInput(`structured.transport.${currentMode}`)),
      (error) => {
        assert.ok(error instanceof StructuredOutputError);
        assert.equal(error.diagnostics.response.failureReason, "cancelled", currentMode);
        assert.equal(explainModelError(error), null, `${currentMode} explainModelError`);
        assert.doesNotMatch(error.message, /网络错误|请求总耗时|流响应超时/, currentMode);
        return true;
      },
    );
  }

  mode = "abort-wrapping-timeout";
  await assert.rejects(
    () => invokeStructuredLlmDetailed(invokeInput("structured.transport.abort-wrapping-timeout")),
    (error) => {
      assert.ok(error instanceof StructuredOutputError);
      assert.equal(error.diagnostics.response.failureReason, "timeout");
      assert.match(error.message, /15 秒.*请求总超时/);
      assert.equal(explainModelError(error)?.uiMessage?.key, "errors:modelService.model_request_timeout");
      return true;
    },
  );
});
