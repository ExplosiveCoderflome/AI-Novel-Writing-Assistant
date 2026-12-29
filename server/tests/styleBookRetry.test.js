const test = require("node:test");
const assert = require("node:assert/strict");
const { StyleProfileService } = require("../dist/services/styleEngine/StyleProfileService");
const seed = require("../dist/services/styleEngine/StyleEngineSeedService");
const runner = require("../dist/prompting/core/promptRunner");
const { StructuredOutputError } = require("../dist/llm/structuredOutput");
const { AppError } = require("../dist/middleware/errorHandler");
const { prisma } = require("../dist/db/prisma");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts");

const rules = ["narrativeRules", "characterRules", "languageRules", "rhythmRules"];
const failure = (category = "output_budget_exhausted", cause, diagnostics = {}) =>
  new StructuredOutputError({ category, cause, message: "fixture", diagnostics });

function setup(t, errors) {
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
    calls.push({
      ...options,
      prompt: asset.render(promptInput).map((message) => message.content).join("\n"),
    });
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
  test("拆书写法输出异常时低温精简重试一次：" + category, async (t) => {
    const { run, calls, writes } = setup(t, [failure(category)]);
    const result = await run();
    assert.equal(result.id, "saved");
    for (const key of rules) {
      assert.equal(result[key].summary, "动作带出情绪");
    }
    assert.equal(writes.length, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].temperature, 0.8);
    assert.equal(calls[0].structuredTransportRetryCount, 0);
    assert.doesNotMatch(calls[0].prompt, /4–6/);
    assert.ok(calls[1].temperature <= 0.25);
    assert.equal(calls[1].structuredTransportRetryCount, 0);
    assert.match(calls[1].prompt, /4–6.*重复.*analysisMarkdown/);
    assert.match(calls[1].prompt, /测试原文/);
  });
}

test("拆书写法连续截断返回带双语 uiMessage 的 422 且保留底层原因", async (t) => {
  const first = failure();
  const second = failure();
  const { run, calls, writes } = setup(t, [first, second]);
  await assert.rejects(run({ temperature: 0.1 }), (error) => error instanceof AppError
    && error.statusCode === 422
    && error.details?.uiMessage?.key === "serviceErrors:styleBookOutputTruncated"
    && error.details?.reason === "output_budget_exhausted"
    && error.cause === second
    && /上限.*截断.*retry.*limit/i.test(error.message));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].temperature, 0.1);
  assert.equal(writes.length, 0);
});

test("拆书写法连续 JSON 异常返回带双语 uiMessage 的 422 且保留底层原因", async (t) => {
  const first = failure("malformed_json");
  const second = failure("malformed_json");
  const { run, calls, writes } = setup(t, [first, second]);
  await assert.rejects(run(), (error) => error instanceof AppError
    && error.statusCode === 422
    && error.details?.uiMessage?.key === "serviceErrors:styleBookOutputInvalid"
    && error.details?.reason === "malformed_json"
    && error.cause === second
    && /JSON.*重试.*retry/i.test(error.message));
  assert.equal(calls.length, 2);
  assert.equal(writes.length, 0);
});

for (const cause of [400, 401, 403, 429, "AbortError", "TimeoutError", "ECONNRESET"]) {
  test("拆书写法不可重试错误立即失败且不触发二次调用：" + cause, async (t) => {
    const error = Object.assign(
      new Error(String(cause)),
      typeof cause === "number" ? { status: cause } : { name: cause, code: cause },
    );
    for (const errors of [[error], [failure("malformed_json", error)], [failure(), error]]) {
      const expected = errors.at(-1);
      const count = errors.length;
      const { run, calls, writes } = setup(t, errors);
      await assert.rejects(run(), (thrown) => thrown === expected);
      assert.equal(calls.length, count);
      assert.equal(writes.length, 0);
    }
  });
}

test("拆书写法响应证据显示限流或鉴权失败时不重试", async (t) => {
  for (const response of [
    { failureReason: "rate_limited", httpStatus: 429 },
    { httpStatus: 401 },
    { failureReason: "cancelled" },
    { failureReason: "timeout" },
    { failureReason: "network" },
    { failureReason: "blocked" },
    { errorChain: [{ name: "AbortError", status: null }] },
  ]) {
    const error = failure("output_budget_exhausted", undefined, { response });
    const { run, calls, writes } = setup(t, [error]);
    await assert.rejects(run(), (thrown) => thrown === error);
    assert.equal(calls.length, 1);
    assert.equal(writes.length, 0);
  }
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

test("调用方已取消信号时不触发二次模型调用", async (t) => {
  const error = failure();
  const { run, calls } = setup(t, [error]);
  await assert.rejects(run({ signal: AbortSignal.abort() }), (thrown) => thrown === error);
  assert.equal(calls.length, 1);
});

test("拆书写法正常路径保持默认温度与单次调用", async (t) => {
  const { run, calls, writes } = setup(t, []);
  const result = await run({ temperature: undefined });
  assert.equal(result.sourceType, "from_book_analysis");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].temperature, 0.5);
  assert.equal(calls[0].structuredTransportRetryCount, 0);
  assert.doesNotMatch(calls[0].prompt, /4–6/);
  assert.equal(writes.length, 1);
});

test("拆书写法禁用隐藏传输重放并在二次仍异常时准确提示 JSON 错误", async (t) => {
  const { run, calls, writes } = setup(t, [failure("malformed_json"), failure("malformed_json")]);
  await assert.rejects(run(), (error) => error instanceof AppError && error.statusCode === 422 && /JSON/.test(error.message));
  assert.deepEqual(calls.map((call) => call.structuredTransportRetryCount), [0, 0]);
  assert.equal(writes.length, 0);
});
