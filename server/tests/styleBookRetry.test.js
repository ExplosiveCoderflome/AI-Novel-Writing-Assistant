require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const factory = require("../dist/llm/factory");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings");
const { invokeStructuredLlmDetailed } = require("../dist/llm/structuredInvoke");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput");
const { StyleProfileService } = require("../dist/services/styleEngine/StyleProfileService");
const seed = require("../dist/services/styleEngine/StyleEngineSeedService");
const runner = require("../dist/prompting/core/promptRunner");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry");
const { styleProfileFromBookAnalysisPrompt } = require("../dist/prompting/prompts/style/style.prompts");
const { readCreationFlowTemplate } = require("../dist/prompting/workbench/creationFlow");
const { StructuredOutputError } = require("../dist/llm/structuredOutput");
const { AppError, errorHandler } = require("../dist/middleware/errorHandler");
const { withModelRequestBudget } = require("../dist/platform/llm/retries");
const { prisma } = require("../dist/db/prisma");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts");

const rules = ["narrativeRules", "characterRules", "languageRules", "rhythmRules"];
const failure = (category = "output_budget_exhausted", cause, diagnostics = {}) =>
  new StructuredOutputError({ category, cause, message: "fixture", diagnostics });

const EXPECTED_ZH_MESSAGES = {
  truncated: "模型达到单次输出上限，写法被截断。请重试或调高输出上限。",
  empty: "模型返回了空内容，未生成写法。请重试，或检查思考设置、切换模型后再试。",
  invalid: "模型返回的写法 JSON 不完整或格式有误，请重试。",
};

function setup(t, errors, onCall) {
  const service = new StyleProfileService();
  const calls = [];
  const writes = [];
  t.mock.method(seed, "ensureStyleEngineSeedData", async () => {});
  stubDatabaseMethod(t, prisma.bookAnalysisSection, "findFirst", async () => ({
    analysis: { title: "测试原书" },
    editedContent: "测试原文",
  }));
  stubDatabaseMethod(t, prisma.styleProfile, "create", async ({ data }) => {
    writes.push(data);
    return { ...data, id: "saved", createdAt: new Date(), updatedAt: new Date(), antiAiBindings: [] };
  });
  t.mock.method(service, "generateStyleMetadata", async () => ({ tags: [], applicableGenres: [] }));
  t.mock.method(service, "selectAntiAiRuleKeys", async () => []);
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput, options }) => {
    const callIndex = calls.length;
    calls.push({
      ...options,
      prompt: asset.render(promptInput).map((message) => message.content).join("\n"),
      version: asset.version,
    });
    if (onCall) {
      await onCall(callIndex, { asset, promptInput, options });
    }
    if (errors.length) {
      throw errors.shift();
    }
    return {
      output: {
        name: "写法",
        description: "简短",
        analysisMarkdown: "分析",
        ...Object.fromEntries(rules.map((key) => [key, { summary: "动作带出情绪" }])),
      },
    };
  });
  return {
    calls,
    writes,
    run: (options = {}) => service.createFromBookAnalysis({
      name: "写法",
      bookAnalysisId: "a",
      temperature: 0.8,
      ...options,
    }),
  };
}

for (const category of ["output_budget_exhausted", "malformed_json", "incomplete_json", "empty_response"]) {
  test("拆书写法输出异常时低温精简重试一次并保留默认传输重试配置：" + category, async (t) => {
    const { run, calls, writes } = setup(t, [failure(category)]);
    const result = await run();
    assert.equal(result.id, "saved");
    for (const key of rules) {
      assert.equal(result[key].summary, "动作带出情绪");
    }
    assert.equal(writes.length, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].version, "v4");
    assert.equal(calls[0].temperature, 0.8);
    assert.equal(calls[0].structuredTransportRetryCount, undefined);
    assert.equal(calls[0].maxTokens, undefined);
    assert.doesNotMatch(calls[0].prompt, /4–6/);
    assert.equal(calls[1].version, "v4");
    assert.ok(calls[1].temperature <= 0.25);
    assert.equal(calls[1].structuredTransportRetryCount, undefined);
    assert.equal(calls[1].maxTokens, undefined);
    assert.match(calls[1].prompt, /4–6.*重复.*analysisMarkdown/);
    assert.match(calls[1].prompt, /测试原文/);
  });
}

test("拆书写法连续输出失败按类别返回干净的 422 AppError 与结构化 uiMessage", async (t) => {
  const cases = [
    {
      name: "output_budget_exhausted -> output_budget_exhausted",
      firstCategory: "output_budget_exhausted",
      secondCategory: "output_budget_exhausted",
      uiKey: "serviceErrors:styleBookOutputTruncated",
      message: EXPECTED_ZH_MESSAGES.truncated,
      temperature: 0.1,
      expectedRetryTemp: 0.1,
    },
    {
      name: "malformed_json -> malformed_json",
      firstCategory: "malformed_json",
      secondCategory: "malformed_json",
      uiKey: "serviceErrors:styleBookOutputInvalid",
      message: EXPECTED_ZH_MESSAGES.invalid,
    },
    {
      name: "incomplete_json -> incomplete_json",
      firstCategory: "incomplete_json",
      secondCategory: "incomplete_json",
      uiKey: "serviceErrors:styleBookOutputInvalid",
      message: EXPECTED_ZH_MESSAGES.invalid,
    },
    {
      name: "empty_response -> empty_response",
      firstCategory: "empty_response",
      secondCategory: "empty_response",
      uiKey: "serviceErrors:styleBookOutputEmpty",
      message: EXPECTED_ZH_MESSAGES.empty,
      forbidJson: true,
    },
    {
      name: "output_budget_exhausted -> empty_response",
      firstCategory: "output_budget_exhausted",
      secondCategory: "empty_response",
      uiKey: "serviceErrors:styleBookOutputEmpty",
      message: EXPECTED_ZH_MESSAGES.empty,
      forbidJson: true,
    },
    {
      name: "empty_response -> incomplete_json",
      firstCategory: "empty_response",
      secondCategory: "incomplete_json",
      uiKey: "serviceErrors:styleBookOutputInvalid",
      message: EXPECTED_ZH_MESSAGES.invalid,
    },
    {
      name: "malformed_json -> output_budget_exhausted",
      firstCategory: "malformed_json",
      secondCategory: "output_budget_exhausted",
      uiKey: "serviceErrors:styleBookOutputTruncated",
      message: EXPECTED_ZH_MESSAGES.truncated,
    },
  ];

  const origFindFirst = prisma.bookAnalysisSection.findFirst;
  const origCreate = prisma.styleProfile.create;

  for (const item of cases) {
    await t.test(item.name, async (subtest) => {
      const first = failure(item.firstCategory);
      const second = failure(item.secondCategory);
      const { run, calls, writes } = setup(subtest, [first, second]);
      await assert.rejects(
        run(item.temperature != null ? { temperature: item.temperature } : undefined),
        (error) => {
          assert.ok(error instanceof AppError);
          assert.equal(error.statusCode, 422);
          assert.equal(error.details?.uiMessage?.key, item.uiKey);
          assert.equal(error.details?.reason, item.secondCategory);
          assert.equal(error.cause, second);
          assert.equal(error.message, item.message);
          assert.doesNotMatch(error.message, /[。！？][A-Za-z]/);
          if (item.forbidJson) {
            assert.doesNotMatch(error.message, /JSON/i);
          }
          return true;
        },
      );
      assert.equal(calls.length, 2);
      if (item.expectedRetryTemp != null) {
        assert.equal(calls[1].temperature, item.expectedRetryTemp);
      }
      assert.deepEqual(calls.map((call) => call.structuredTransportRetryCount), [undefined, undefined]);
      assert.equal(writes.length, 0);
    });
  }

  assert.equal(prisma.bookAnalysisSection.findFirst, origFindFirst);
  assert.equal(prisma.styleProfile.create, origCreate);
});

test("拆书写法提示词版本已升至 v4 并同步注册表与工作台样例", () => {
  assert.equal(styleProfileFromBookAnalysisPrompt.version, "v4");
  assert.equal(
    getRegisteredPromptAsset("style.profile.from_book_analysis", "v4"),
    styleProfileFromBookAnalysisPrompt,
  );
  const template = readCreationFlowTemplate("style.profile.from_book_analysis@v4");
  assert.ok(template);
  assert.equal(template.version, "v4");
  assert.ok(template.messages.some((message) => message.role === "system" && message.content.trim()));
  assert.ok(template.messages.some((message) => message.role === "human" && message.content.trim()));
});

test("拆书写法不可重试错误立即失败且不触发额外调用且不泄漏 stub", async (t) => {
  const origFindFirst = prisma.bookAnalysisSection.findFirst;
  const origCreate = prisma.styleProfile.create;
  const causes = [
    400,
    401,
    403,
    429,
    "AbortError",
    "TimeoutError",
    "APITimeoutError",
    "APIConnectionError",
    "ECONNRESET",
    "EPIPE",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_BODY_TIMEOUT",
  ];

  for (const cause of causes) {
    const error = Object.assign(
      new Error(String(cause)),
      typeof cause === "number" ? { status: cause } : { name: cause, code: cause },
    );
    for (const [label, errors] of [
      ["首轮直接抛出", [error]],
      ["JSON 异常封装原因", [failure("malformed_json", error)]],
      ["截断后精简重试抛出", [failure(), error]],
    ]) {
      await t.test(`${cause} / ${label}`, async (subtest) => {
        const expected = errors.at(-1);
        const count = errors.length;
        const { run, calls, writes } = setup(subtest, [...errors]);
        await assert.rejects(run(), (thrown) => thrown === expected);
        assert.equal(calls.length, count);
        assert.equal(writes.length, 0);
      });
    }
  }

  assert.equal(prisma.bookAnalysisSection.findFirst, origFindFirst);
  assert.equal(prisma.styleProfile.create, origCreate);
});

test("拆书写法响应证据显示拒答、限流、鉴权、超时、网络或中止时不重试", async (t) => {
  const origFindFirst = prisma.bookAnalysisSection.findFirst;
  const origCreate = prisma.styleProfile.create;
  const cases = [
    ["rate_limited 429", { failureReason: "rate_limited", httpStatus: 429 }],
    ["http 401", { httpStatus: 401 }],
    ["cancelled", { failureReason: "cancelled" }],
    ["timeout", { failureReason: "timeout" }],
    ["network", { failureReason: "network" }],
    ["blocked", { failureReason: "blocked" }],
    ["refused true", { refused: true }],
    ["finishReason content_filter", { finishReason: "content_filter" }],
    ["finishReason refusal", { finishReason: "refusal" }],
    ["errorChain AbortError", { errorChain: [{ name: "AbortError", code: null, status: null }] }],
    ["errorChain TimeoutError", { errorChain: [{ name: "TimeoutError", code: null, status: null }] }],
    ["errorChain APITimeoutError", { errorChain: [{ name: "APITimeoutError", code: null, status: null }] }],
    ["errorChain APIConnectionTimeoutError", { errorChain: [{ name: "APIConnectionTimeoutError", code: null, status: null }] }],
    ["errorChain APIConnectionError", { errorChain: [{ name: "APIConnectionError", code: null, status: null }] }],
    ["errorChain ETIMEDOUT", { errorChain: [{ name: "Error", code: "ETIMEDOUT", status: null }] }],
    ["errorChain UND_ERR_CONNECT_TIMEOUT", { errorChain: [{ name: "Error", code: "UND_ERR_CONNECT_TIMEOUT", status: null }] }],
    ["errorChain UND_ERR_HEADERS_TIMEOUT", { errorChain: [{ name: "Error", code: "UND_ERR_HEADERS_TIMEOUT", status: null }] }],
    ["errorChain UND_ERR_BODY_TIMEOUT", { errorChain: [{ name: "Error", code: "UND_ERR_BODY_TIMEOUT", status: null }] }],
    ["errorChain ECONNRESET", { errorChain: [{ name: "Error", code: "ECONNRESET", status: null }] }],
    ["errorChain EPIPE", { errorChain: [{ name: "Error", code: "EPIPE", status: null }] }],
    ["errorChain status 503", { errorChain: [{ name: "Error", code: null, status: 503 }] }],
  ];

  for (const [label, response] of cases) {
    await t.test(label, async (subtest) => {
      const error = failure("output_budget_exhausted", undefined, { response });
      const { run, calls, writes } = setup(subtest, [error]);
      await assert.rejects(run(), (thrown) => thrown === error);
      assert.equal(calls.length, 1);
      assert.equal(writes.length, 0);
    });
  }

  assert.equal(prisma.bookAnalysisSection.findFirst, origFindFirst);
  assert.equal(prisma.styleProfile.create, origCreate);
});

test("拆书写法备用模型链路按结构化证据区分输出失败与非输出失败", async (t) => {
  const cleanOutputFallbackCases = [
    [
      "主截断 + 备截断返回 422 styleBookOutputTruncated 且不重试",
      "output_budget_exhausted",
      "output_budget_exhausted",
      "serviceErrors:styleBookOutputTruncated",
      EXPECTED_ZH_MESSAGES.truncated,
    ],
    [
      "主截断 + 备空响应返回 422 styleBookOutputEmpty 且不重试",
      "output_budget_exhausted",
      "empty_response",
      "serviceErrors:styleBookOutputEmpty",
      EXPECTED_ZH_MESSAGES.empty,
    ],
    [
      "主截断 + 备 JSON 异常返回 422 styleBookOutputInvalid 且不重试",
      "output_budget_exhausted",
      "malformed_json",
      "serviceErrors:styleBookOutputInvalid",
      EXPECTED_ZH_MESSAGES.invalid,
    ],
  ];

  for (const [label, primaryCategory, fallbackCategory, uiKey, message] of cleanOutputFallbackCases) {
    await t.test(label, async (subtest) => {
      const error = failure(primaryCategory, undefined, {
        fallbackUsed: true,
        fallback_error: {
          provider: "openai",
          model: "gpt-4o",
          stage: "invoke",
          reason: "fixture fallback output failure",
          primarySummary: "primary truncated",
          errorCategory: fallbackCategory,
          response: { failureReason: null, finishReason: "length", refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
        },
        fallbackErrors: [{
          provider: "openai",
          model: "gpt-4o",
          stage: "invoke",
          reason: "fixture fallback output failure",
          errorCategory: fallbackCategory,
          response: { failureReason: null, finishReason: "length", refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
        }],
      });
      const { run, calls, writes } = setup(subtest, [error]);
      await assert.rejects(run(), (thrown) => thrown instanceof AppError
        && thrown.statusCode === 422
        && thrown.details?.uiMessage?.key === uiKey
        && thrown.details?.reason === fallbackCategory
        && thrown.message === message
        && thrown.cause === error);
      assert.equal(calls.length, 1);
      assert.equal(writes.length, 0);
    });
  }

  const nonOutputFallbackDiagnostics = [
    ["fallbackUsed true 但无结构化明细", { fallbackUsed: true }],
    ["fallback stage 为 resolve", {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "resolve",
        reason: "missing key",
        primarySummary: "truncated",
        errorCategory: null,
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "resolve",
        reason: "missing key",
        errorCategory: null,
      }],
    }],
    ["fallback 为 401 鉴权错误", {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "401 Unauthorized",
        primarySummary: "truncated",
        errorCategory: "transport_error",
        response: { failureReason: "unknown", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 401, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "401 Unauthorized",
        errorCategory: "transport_error",
        response: { failureReason: "unknown", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 401, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      }],
    }],
    ["fallback 为 429 限流错误", {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "429 rate limited",
        primarySummary: "truncated",
        errorCategory: "transport_error",
        response: { failureReason: "rate_limited", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 429, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "429 rate limited",
        errorCategory: "transport_error",
        response: { failureReason: "rate_limited", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 429, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      }],
    }],
    ["fallback 为超时或网络错误", {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "timeout",
        primarySummary: "truncated",
        errorCategory: "transport_error",
        response: { failureReason: "timeout", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [{ name: "TimeoutError", code: null, status: null }] },
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "timeout",
        errorCategory: "transport_error",
        response: { failureReason: "timeout", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [{ name: "TimeoutError", code: null, status: null }] },
      }],
    }],
    ["fallback 类别为截断但 response 含 refused 或 TimeoutError", {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "blocked",
        primarySummary: "truncated",
        errorCategory: "output_budget_exhausted",
        response: { failureReason: null, finishReason: null, refused: true, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [{ name: "TimeoutError", code: null, status: null }] },
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "blocked",
        errorCategory: "output_budget_exhausted",
        response: { failureReason: null, finishReason: null, refused: true, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [{ name: "TimeoutError", code: null, status: null }] },
      }],
    }],
    ["fallbackErrors 混合 429 与截断（fail-closed 不误报 422）", {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o-mini",
        stage: "invoke",
        reason: "truncated",
        primarySummary: "truncated",
        errorCategory: "output_budget_exhausted",
        response: { failureReason: null, finishReason: "length", refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      },
      fallbackErrors: [
        {
          provider: "deepseek",
          model: "deepseek-chat",
          stage: "invoke",
          reason: "429",
          errorCategory: "transport_error",
          response: { failureReason: "rate_limited", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 429, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
        },
        {
          provider: "openai",
          model: "gpt-4o-mini",
          stage: "invoke",
          reason: "truncated",
          errorCategory: "output_budget_exhausted",
          response: { failureReason: null, finishReason: "length", refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
        },
      ],
    }],
  ];

  for (const [label, diagnostics] of nonOutputFallbackDiagnostics) {
    await t.test(label, async (subtest) => {
      const error = failure("output_budget_exhausted", undefined, diagnostics);
      const { run, calls, writes } = setup(subtest, [error]);
      await assert.rejects(run(), (thrown) => thrown === error);
      assert.equal(calls.length, 1);
      assert.equal(writes.length, 0);
    });
  }

  await t.test("精简重试阶段触发备用模型且仍因输出异常失败时返回 422", async (subtest) => {
    const first = failure("output_budget_exhausted");
    const second = failure("output_budget_exhausted", undefined, {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "empty",
        primarySummary: "truncated",
        errorCategory: "empty_response",
        response: { failureReason: "empty_response", finishReason: "stop", refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "empty",
        errorCategory: "empty_response",
        response: { failureReason: "empty_response", finishReason: "stop", refused: false, contentChars: 0, reasoningChars: 0, httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      }],
    });
    const { run, calls, writes } = setup(subtest, [first, second]);
    await assert.rejects(run(), (error) => error instanceof AppError
      && error.statusCode === 422
      && error.details?.uiMessage?.key === "serviceErrors:styleBookOutputEmpty"
      && error.details?.reason === "empty_response"
      && error.message === EXPECTED_ZH_MESSAGES.empty
      && error.cause === second);
    assert.equal(calls.length, 2);
    assert.equal(writes.length, 0);
  });

  await t.test("精简重试阶段触发备用模型但备用因 401/429/超时失败时透传原错误", async (subtest) => {
    const first = failure("output_budget_exhausted");
    const second = failure("output_budget_exhausted", undefined, {
      fallbackUsed: true,
      fallback_error: {
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "401 Unauthorized",
        primarySummary: "truncated",
        errorCategory: "transport_error",
        response: { failureReason: "unknown", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 401, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      },
      fallbackErrors: [{
        provider: "openai",
        model: "gpt-4o",
        stage: "invoke",
        reason: "401 Unauthorized",
        errorCategory: "transport_error",
        response: { failureReason: "unknown", finishReason: null, refused: false, contentChars: 0, reasoningChars: 0, httpStatus: 401, providerCode: null, retryAfterMs: null, durationMs: 0, maxTokens: null, tokenUsage: null, errorChain: [] },
      }],
    });
    const { run, calls, writes } = setup(subtest, [first, second]);
    await assert.rejects(run(), (thrown) => thrown === second && !(thrown instanceof AppError));
    assert.equal(calls.length, 2);
    assert.equal(writes.length, 0);
  });

  await t.test("fallbackAvailable true 且 fallbackUsed false 时允许精简重试", async (subtest) => {
    const error = failure("output_budget_exhausted", undefined, {
      fallbackAvailable: true,
      fallbackUsed: false,
    });
    const { run, calls, writes } = setup(subtest, [error]);
    const result = await run();
    assert.equal(result.id, "saved");
    assert.equal(calls.length, 2);
    assert.equal(writes.length, 1);
  });
});

test("拆书写法尊重请求预算 remaining 且不丢失明确 422 提示", async (t) => {
  for (const [category, uiKey, message] of [
    ["output_budget_exhausted", "serviceErrors:styleBookOutputTruncated", EXPECTED_ZH_MESSAGES.truncated],
    ["empty_response", "serviceErrors:styleBookOutputEmpty", EXPECTED_ZH_MESSAGES.empty],
    ["malformed_json", "serviceErrors:styleBookOutputInvalid", EXPECTED_ZH_MESSAGES.invalid],
  ]) {
    await t.test(`首轮 ${category} 且预算耗尽时不发起精简重试但仍返回 422`, async (subtest) => {
      const error = failure(category);
      const { run, calls, writes } = setup(subtest, [error]);
      await assert.rejects(
        withModelRequestBudget({ beforeRequest: async () => {}, remaining: () => 0 }, () => run()),
        (thrown) => thrown instanceof AppError
          && thrown.statusCode === 422
          && thrown.details?.uiMessage?.key === uiKey
          && thrown.details?.reason === category
          && thrown.message === message
          && thrown.cause === error,
      );
      assert.equal(calls.length, 1);
      assert.equal(writes.length, 0);
    });
  }

  await t.test("首轮 401/transport_error 且预算耗尽时仍原样透传", async (subtest) => {
    const error = failure("transport_error", Object.assign(new Error("401 Unauthorized"), { status: 401 }));
    const { run, calls, writes } = setup(subtest, [error]);
    await assert.rejects(
      withModelRequestBudget({ beforeRequest: async () => {}, remaining: () => 0 }, () => run()),
      (thrown) => thrown === error && !(thrown instanceof AppError),
    );
    assert.equal(calls.length, 1);
    assert.equal(writes.length, 0);
  });

  await t.test("允许两次调用且第二次耗尽预算后失败仍映射为 422 AppError", async (subtest) => {
    const first = failure("output_budget_exhausted");
    const second = failure("empty_response");
    let remaining = 2;
    const { run, calls, writes } = setup(subtest, [first, second], async () => {
      remaining -= 1;
    });
    await assert.rejects(
      withModelRequestBudget({ beforeRequest: async () => {}, remaining: () => remaining }, () => run()),
      (error) => error instanceof AppError
        && error.statusCode === 422
        && error.details?.uiMessage?.key === "serviceErrors:styleBookOutputEmpty"
        && error.cause === second,
    );
    assert.equal(calls.length, 2);
    assert.equal(remaining, 0);
    assert.equal(writes.length, 0);
  });
});

test("真实 invokeStructuredLlmDetailed 联动：备用输出失败返回 422，备用鉴权失败原样透传", async (t) => {
  const setupLinkedInvoke = (subtest, fallbackHandler) => {
    const originalResolve = factory.resolveLLMClientOptions;
    const originalCreate = factory.createLLMFromResolvedOptions;
    const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
    const llmCalls = [];
    const profile = resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      baseURL: "https://api.deepseek.com/v1",
      executionMode: "structured",
    });

    factory.resolveLLMClientOptions = async (provider, options = {}) => ({
      provider,
      providerName: provider,
      model: options.model ?? (provider === "openai" ? "gpt-4o" : "deepseek-chat"),
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL: provider === "openai" ? "https://api.openai.com/v1" : "https://api.deepseek.com/v1",
      maxTokens: options.maxTokens,
      requestProtocol: options.requestProtocol ?? "openai_compatible",
      reasoningEnabled: false,
      reasoningForcedOff: true,
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile: options.executionMode === "structured" ? profile : null,
      structuredStrategy: options.structuredStrategy ?? "prompt_json",
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    });
    factory.createLLMFromResolvedOptions = (resolved) => ({
      stream: async function* () {
        llmCalls.push(resolved.provider);
        if (resolved.provider === "openai") {
          for (const chunk of await fallbackHandler()) yield chunk;
          return;
        }
        yield { content: "{\"name\":\"unfinished", response_metadata: { finish_reason: "length" } };
      },
    });
    structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
      enabled: true,
      provider: "openai",
      model: "gpt-4o",
      temperature: 0.2,
      maxTokens: null,
      retryCount: 0,
      requestProtocol: "openai_compatible",
      structuredResponseFormat: "prompt_json",
      reasoningEffort: null,
    });
    subtest.after(() => {
      factory.resolveLLMClientOptions = originalResolve;
      factory.createLLMFromResolvedOptions = originalCreate;
      structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
    });

    const service = new StyleProfileService();
    const promptCalls = [];
    subtest.mock.method(seed, "ensureStyleEngineSeedData", async () => {});
    stubDatabaseMethod(subtest, prisma.bookAnalysisSection, "findFirst", async () => ({
      analysis: { title: "测试原书" },
      editedContent: "测试原文",
    }));
    stubDatabaseMethod(subtest, prisma.styleProfile, "create", async () => {
      assert.fail("should not persist failed style profile");
    });
    subtest.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput, options }) => {
      promptCalls.push(options);
      return invokeStructuredLlmDetailed({
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
        structuredStrategy: "prompt_json",
        label: asset.id,
        taskType: asset.taskType,
        schema: asset.outputSchema,
        systemPrompt: "只返回 JSON。",
        userPrompt: asset.render(promptInput).map((m) => m.content).join("\n"),
        maxRepairAttempts: 0,
        transportRetryCount: 0,
      });
    });

    return {
      llmCalls,
      promptCalls,
      run: () => service.createFromBookAnalysis({ name: "写法", bookAnalysisId: "a", provider: "deepseek", model: "deepseek-chat" }),
    };
  };

  await t.test("主截断 + 备截断：保留结构化备用证据，不发起精简重试并返回 422", async (subtest) => {
    const { llmCalls, promptCalls, run } = setupLinkedInvoke(subtest, async () => [
      { content: "{\"name\":\"still-unfinished", response_metadata: { finish_reason: "length" } },
    ]);
    await assert.rejects(run(), (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 422);
      assert.equal(error.details?.uiMessage?.key, "serviceErrors:styleBookOutputTruncated");
      assert.equal(error.details?.reason, "output_budget_exhausted");
      assert.equal(error.message, EXPECTED_ZH_MESSAGES.truncated);
      assert.ok(error.cause instanceof StructuredOutputError);
      assert.equal(error.cause.diagnostics.fallback_error?.stage, "invoke");
      assert.equal(error.cause.diagnostics.fallback_error?.errorCategory, "output_budget_exhausted");
      assert.equal(error.cause.diagnostics.fallbackErrors?.[0]?.errorCategory, "output_budget_exhausted");
      return true;
    });
    assert.equal(promptCalls.length, 1);
    assert.deepEqual(llmCalls, ["deepseek", "openai"]);
  });

  await t.test("主截断 + 备 401：保留 401 诊断，不发起精简重试且原样透传", async (subtest) => {
    const { llmCalls, promptCalls, run } = setupLinkedInvoke(subtest, async () => {
      throw Object.assign(new Error("401 Unauthorized"), { status: 401 });
    });
    await assert.rejects(run(), (error) => {
      assert.ok(error instanceof StructuredOutputError);
      assert.ok(!(error instanceof AppError));
      assert.equal(error.diagnostics.fallback_error?.stage, "invoke");
      assert.equal(error.diagnostics.fallback_error?.errorCategory, "transport_error");
      assert.equal(error.diagnostics.fallback_error?.response?.httpStatus, 401);
      return true;
    });
    assert.equal(promptCalls.length, 1);
    assert.deepEqual(llmCalls, ["deepseek", "openai"]);
  });
});

for (const category of ["schema_mismatch", "unsupported_native_json", "transport_error"]) {
  test("拆书写法非截断结构化错误不重试：" + category, async (t) => {
    const error = failure(category);
    const { run, calls, writes } = setup(t, [error]);
    await assert.rejects(run(), (thrown) => thrown === error);
    assert.equal(calls.length, 1);
    assert.equal(writes.length, 0);
  });
}

test("调用方已取消信号或在精简重试阶段取消时透传原错误", async (t) => {
  await t.test("首轮失败前已取消", async (subtest) => {
    const error = failure();
    const { run, calls } = setup(subtest, [error]);
    await assert.rejects(run({ signal: AbortSignal.abort() }), (thrown) => thrown === error);
    assert.equal(calls.length, 1);
  });

  await t.test("精简重试调用期间触发取消", async (subtest) => {
    const controller = new AbortController();
    const first = failure("output_budget_exhausted");
    const second = failure("empty_response");
    const { run, calls, writes } = setup(subtest, [first, second], async (callIndex) => {
      if (callIndex === 1) {
        controller.abort();
      }
    });
    await assert.rejects(
      run({ signal: controller.signal }),
      (thrown) => thrown === second && !(thrown instanceof AppError),
    );
    assert.equal(calls.length, 2);
    assert.equal(writes.length, 0);
  });
});

test("拆书写法正常路径保持默认温度、单次调用、无硬编码 maxTokens 与默认传输重试", async (t) => {
  const { run, calls, writes } = setup(t, []);
  const result = await run({ temperature: undefined });
  assert.equal(result.sourceType, "from_book_analysis");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].version, "v4");
  assert.equal(calls[0].temperature, 0.5);
  assert.equal(calls[0].structuredTransportRetryCount, undefined);
  assert.equal(calls[0].maxTokens, undefined);
  assert.doesNotMatch(calls[0].prompt, /4–6/);
  assert.equal(writes.length, 1);
});

test("HTTP 路由与 errorHandler 透出 422 uiMessage 并过滤内部 reason 字段", async (t) => {
  const styleEngineRouter = require("../dist/routes/styleEngine").default;
  const app = express();
  app.use(express.json());
  app.use("/api", styleEngineRouter);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  const headers = { "Content-Type": "application/json" };
  if (process.env.AI_NOVEL_ACCESS_TOKEN?.trim()) {
    headers.Authorization = `Bearer ${process.env.AI_NOVEL_ACCESS_TOKEN.trim()}`;
  }

  for (const [category, uiKey, expectedMessage] of [
    ["output_budget_exhausted", "serviceErrors:styleBookOutputTruncated", EXPECTED_ZH_MESSAGES.truncated],
    ["empty_response", "serviceErrors:styleBookOutputEmpty", EXPECTED_ZH_MESSAGES.empty],
    ["incomplete_json", "serviceErrors:styleBookOutputInvalid", EXPECTED_ZH_MESSAGES.invalid],
  ]) {
    await t.test(`HTTP 422 / ${category}`, async (subtest) => {
      const errors = [failure(category), failure(category)];
      subtest.mock.method(seed, "ensureStyleEngineSeedData", async () => {});
      stubDatabaseMethod(subtest, prisma.bookAnalysisSection, "findFirst", async () => ({
        analysis: { title: "测试原书" },
        editedContent: "测试原文",
      }));
      stubDatabaseMethod(subtest, prisma.styleProfile, "create", async () => {
        assert.fail("should not persist failed style profile");
      });
      subtest.mock.method(runner, "runStructuredPrompt", async () => {
        throw errors.shift();
      });

      const response = await fetch(`http://127.0.0.1:${port}/api/style-profiles/from-book-analysis`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          bookAnalysisId: "a",
          name: "写法",
        }),
      });
      const body = await response.json();
      assert.equal(response.status, 422);
      assert.equal(body.success, false);
      assert.equal(body.uiMessage?.key, uiKey);
      assert.equal(body.error, expectedMessage);
      assert.equal("reason" in body, false);
    });
  }
});
