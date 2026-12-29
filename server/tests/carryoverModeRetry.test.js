const test = require("node:test");
const assert = require("node:assert/strict");
const { CreativeCarryoverContractService } = require("../dist/services/novel/director/reference/CreativeCarryoverContractService");
const { bookAnalysisService } = require("../dist/services/bookAnalysis/BookAnalysisService");
const { setPromptRunnerStructuredInvokerForTests } = require("../dist/prompting/core/promptRunner");
const { creativeCarryoverContractPrompt } = require("../dist/prompting/prompts/novel/creativeCarryoverContract.prompts");
const { StructuredOutputError } = require("../dist/llm/structuredOutput");
const { AppError } = require("../dist/middleware/errorHandler");

const adaptationFocus = {
  hooks: ["钩子"],
  conflictLoops: ["冲突"],
  payoffRhythm: ["回报"],
  conversionPlan: "转换",
  targetGenreCue: "历史",
  mainlineSkeleton: ["入局"],
  forbiddenSourceProperNouns: [],
};
const continuationFocus = { finalCharacterStates: ["离开"], unfinishedThreads: ["去向"] };

function payload(overrides = {}) {
  return {
    sourceTraits: ["紧迫"],
    bookRealization: ["追赶"],
    basis: [{ sectionKey: "overview", summary: "依据" }],
    openingChapters: [1, 2, 3].map((chapterNumber) => ({ chapterNumber, direction: "入局" })),
    continuationFocus: null,
    adaptationFocus: null,
    ...overrides,
  };
}

function setup(t, responses) {
  const service = new CreativeCarryoverContractService();
  t.mock.method(service, "evaluateMaterials", async () => ({
    analysis: { id: "a", title: "拆书", documentTitle: "书", documentId: "d", documentVersionId: "v", documentVersionNumber: 1 },
    sections: [],
    missingSectionTitles: [],
    usedSectionKeys: ["overview"],
    sourceCoverage: { kind: "full" },
    coverageWarning: null,
  }));
  t.mock.method(bookAnalysisService, "listChapterMicroAnalyses", async () => []);
  const calls = [];
  const queue = [...responses];
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls.push({
      prompt: input.messages.map((message) => String(message.content)).join("\n"),
      signal: input.signal,
    });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    const data = typeof next === "function" ? next(input) : next;
    if (data instanceof Error) {
      throw data;
    }
    return { repairAttempts: 0, repairUsed: false, diagnostics: {}, data };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());
  return {
    calls,
    generate: (mode = "adaptation", closenessMode, extra = {}) => service.generate({
      mode,
      closenessMode,
      bookAnalysisId: "a",
      ...extra,
    }),
  };
}

test("承接方案提示词保留上游修复预算并叠加受控语义重试", () => {
  assert.equal(creativeCarryoverContractPrompt.repairPolicy?.maxAttempts, 2);
  assert.ok(creativeCarryoverContractPrompt.repairPolicy?.guidance);
  assert.equal(creativeCarryoverContractPrompt.semanticRetryPolicy?.maxAttempts, 1);
  assert.equal(typeof creativeCarryoverContractPrompt.semanticRetryPolicy?.shouldRetry, "function");
});

for (const closenessMode of ["same_genre_skeleton", "structure_only"]) {
  test(`参考创作模式示例与校验覆盖 ${closenessMode}`, async (t) => {
    const { calls, generate } = setup(t, [payload({ adaptationFocus })]);
    const result = await generate("adaptation", closenessMode);
    assert.equal(result.status, "ready");
    assert.deepEqual(result.contract.adaptationFocus, adaptationFocus);
    assert.equal(result.contract.continuationFocus, null);
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0].prompt, /"adaptationFocus":\s*null/);
    assert.match(calls[0].prompt, /"continuationFocus":\s*null/);
    for (const key of Object.keys(adaptationFocus)) {
      assert.ok(calls[0].prompt.includes(`"${key}"`), key);
    }
  });
}

test("续写模式示例与校验只要求 continuationFocus", async (t) => {
  const { calls, generate } = setup(t, [payload({ continuationFocus })]);
  const result = await generate("continuation");
  assert.equal(result.status, "ready");
  assert.deepEqual(result.contract.continuationFocus, continuationFocus);
  assert.equal(result.contract.adaptationFocus, null);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].prompt, /"continuationFocus":\s*null/);
  assert.match(calls[0].prompt, /"adaptationFocus":\s*null/);
  for (const key of Object.keys(continuationFocus)) {
    assert.ok(calls[0].prompt.includes(`"${key}"`), key);
  }
});

test("参考创作遗漏 adaptationFocus 时触发一次语义重试并返回完整方案", async (t) => {
  const { calls, generate } = setup(t, [payload(), payload({ adaptationFocus })]);
  const result = await generate("adaptation");
  assert.deepEqual(result.contract.adaptationFocus, adaptationFocus);
  assert.equal(calls.length, 2);
  assert.match(calls[1].prompt, /失败原因：.*钩子/);
  assert.match(calls[1].prompt, /adaptationFocus/);
  assert.doesNotMatch(calls[1].prompt, /"adaptationFocus":\s*null/);
});

test("续写模式误填参考创作字段时触发一次语义重试", async (t) => {
  const { calls, generate } = setup(t, [payload({ adaptationFocus }), payload({ continuationFocus })]);
  const result = await generate("continuation");
  assert.deepEqual(result.contract.continuationFocus, continuationFocus);
  assert.equal(result.contract.adaptationFocus, null);
  assert.equal(calls.length, 2);
  assert.match(calls[1].prompt, /失败原因：.*终局人物状态/);
  assert.match(calls[1].prompt, /continuationFocus/);
  assert.doesNotMatch(calls[1].prompt, /"continuationFocus":\s*null/);
});

test("连续两次参考创作遗漏给出双语 uiMessage 的 422 且有重试上限", async (t) => {
  const { calls, generate } = setup(t, [payload(), payload()]);
  await assert.rejects(generate("adaptation"), (error) => error instanceof AppError
    && error.statusCode === 422
    && error.details?.uiMessage?.key === "writingFormula:presentation.invalidAdaptationPlan"
    && /钩子/.test(error.message)
    && /重新生成/.test(error.message));
  assert.equal(calls.length, 2);
});

test("连续两次续写遗漏给出双语 uiMessage 的 422 且有重试上限", async (t) => {
  const { calls, generate } = setup(t, [payload(), payload()]);
  await assert.rejects(generate("continuation"), (error) => error instanceof AppError
    && error.statusCode === 422
    && error.details?.uiMessage?.key === "writingFormula:presentation.invalidContinuationPlan"
    && /续写方案/.test(error.message)
    && /重新生成/.test(error.message));
  assert.equal(calls.length, 2);
});

test("结构化字段不完整映射为带完整提示的 422", async (t) => {
  const error = new StructuredOutputError({ category: "schema_mismatch", message: "fixture", diagnostics: {} });
  const { calls, generate } = setup(t, [error]);
  await assert.rejects(generate("adaptation"), (caught) => caught instanceof AppError
    && caught.statusCode === 422
    && caught.details?.uiMessage?.key === "writingFormula:presentation.incompleteCarryoverPlan");
  assert.equal(calls.length, 1);
});

test("模型调用抛出 AbortError 时原样透传且不重试", async (t) => {
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  const { calls, generate } = setup(t, [abort]);
  await assert.rejects(generate("adaptation"), (error) => error === abort);
  assert.equal(calls.length, 1);
});

test("取消信号透传给模型调用且中止后不再语义重试", async (t) => {
  const abortedController = new AbortController();
  abortedController.abort();
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  const preAborted = setup(t, [abort]);
  await assert.rejects(preAborted.generate("adaptation", undefined, { signal: abortedController.signal }), (error) => error === abort);
  assert.equal(preAborted.calls.length, 1);

  const controller = new AbortController();
  const duringCall = setup(t, [() => {
    controller.abort();
    return payload();
  }]);
  await assert.rejects(duringCall.generate("adaptation", undefined, { signal: controller.signal }), (error) =>
    error instanceof Error && error.name === "AbortError");
  assert.equal(duringCall.calls.length, 1);
});
