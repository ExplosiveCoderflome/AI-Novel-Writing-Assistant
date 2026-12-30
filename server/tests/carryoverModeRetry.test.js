const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { CreativeCarryoverContractService } = require("../dist/services/novel/director/reference/CreativeCarryoverContractService");
const { bookAnalysisService } = require("../dist/services/bookAnalysis/BookAnalysisService");
const { setPromptRunnerStructuredInvokerForTests } = require("../dist/prompting/core/promptRunner");
const {
  getPromptQualitySnapshot,
  resetPromptQualityTelemetryForTests,
} = require("../dist/prompting/core/promptQualityTelemetry");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry");
const { readCreationFlowTemplate } = require("../dist/prompting/workbench/creationFlow");
const {
  CarryoverValidationError,
  creativeCarryoverContractPrompt,
} = require("../dist/prompting/prompts/novel/creativeCarryoverContract.prompts");
const {
  createCreativeCarryoverContractsRouter,
  runWithCarryoverRequestAbort,
} = require("../dist/services/novel/director/http/creativeCarryoverContracts");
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
  let evaluateCalls = 0;
  let microCalls = 0;
  t.mock.method(service, "evaluateMaterials", async () => {
    evaluateCalls += 1;
    return {
      analysis: { id: "a", title: "拆书", documentTitle: "书", documentId: "d", documentVersionId: "v", documentVersionNumber: 1 },
      sections: [],
      missingSectionTitles: [],
      usedSectionKeys: ["overview"],
      sourceCoverage: { kind: "full" },
      coverageWarning: null,
    };
  });
  t.mock.method(bookAnalysisService, "listChapterMicroAnalyses", async () => {
    microCalls += 1;
    return [];
  });
  const calls = [];
  const queue = [...responses];
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls.push({
      prompt: input.messages.map((message) => String(message.content)).join("\n"),
      signal: input.signal,
      maxTokens: input.maxTokens,
      automaticMaxTokens: input.automaticMaxTokens,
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
    getEvaluateCalls: () => evaluateCalls,
    getMicroCalls: () => microCalls,
    generate: (mode = "adaptation", closenessMode, extra = {}) => service.generate({
      mode,
      closenessMode,
      bookAnalysisId: "a",
      ...extra,
    }),
  };
}

test("承接方案提示词升级至 v2 并同步注册与工作台样例，保留修复预算且不强制 maxTokens", () => {
  assert.equal(creativeCarryoverContractPrompt.version, "v2");
  assert.equal(
    getRegisteredPromptAsset("novel.creative_carryover.contract", "v2"),
    creativeCarryoverContractPrompt,
  );
  const template = readCreationFlowTemplate("novel.creative_carryover.contract@v2");
  assert.ok(template, "readCreationFlowTemplate should resolve v2");
  assert.equal(template.id, "novel.creative_carryover.contract");
  assert.equal(template.version, "v2");
  for (const role of ["system", "human"]) {
    assert.ok(template.messages.some((message) => message.role === role), role);
  }
  for (const message of template.messages) {
    assert.ok(message.content.trim());
    assert.doesNotMatch(message.content, /\bundefined\b|\[object Object\]/);
  }
  assert.equal(creativeCarryoverContractPrompt.repairPolicy?.maxAttempts, 2);
  assert.ok(creativeCarryoverContractPrompt.repairPolicy?.guidance);
  assert.equal(creativeCarryoverContractPrompt.semanticRetryPolicy?.maxAttempts, 1);
  assert.equal(typeof creativeCarryoverContractPrompt.semanticRetryPolicy?.shouldRetry, "function");
  assert.equal(new CarryoverValidationError("missing fields").name, "CarryoverValidationError");

  const fallbackExample = creativeCarryoverContractPrompt.structuredOutputHint.example(undefined);
  assert.equal(fallbackExample.openingChapters.length, 3);
  assert.ok(fallbackExample.adaptationFocus);
  assert.equal(fallbackExample.continuationFocus, null);
});

for (const closenessMode of ["same_genre_skeleton", "structure_only"]) {
  test(`参考创作模式示例与校验覆盖 ${closenessMode}`, async (t) => {
    const { calls, generate } = setup(t, [payload({ adaptationFocus })]);
    const result = await generate("adaptation", closenessMode);
    assert.equal(result.status, "ready");
    assert.deepEqual(result.contract.adaptationFocus, adaptationFocus);
    assert.equal(result.contract.continuationFocus, null);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].maxTokens, undefined);
    assert.equal(calls[0].automaticMaxTokens, undefined);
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
  assert.equal(calls[0].maxTokens, undefined);
  assert.doesNotMatch(calls[0].prompt, /"continuationFocus":\s*null/);
  assert.match(calls[0].prompt, /"adaptationFocus":\s*null/);
  for (const key of Object.keys(continuationFocus)) {
    assert.ok(calls[0].prompt.includes(`"${key}"`), key);
  }
});

test("参考创作遗漏 adaptationFocus 时触发一次语义重试并回传上一轮 parsedOutput", async (t) => {
  const firstDraft = payload({
    sourceTraits: ["独有原书特点-保留"],
    bookRealization: ["独有落地要求-保留"],
    basis: [{ sectionKey: "overview", summary: "独有依据摘要-保留" }],
    openingChapters: [1, 2, 3].map((chapterNumber) => ({
      chapterNumber,
      direction: `独有第${chapterNumber}章方向-保留`,
    })),
  });
  const { calls, generate } = setup(t, [firstDraft, payload({ adaptationFocus })]);
  const result = await generate("adaptation");
  assert.deepEqual(result.contract.adaptationFocus, adaptationFocus);
  assert.equal(calls.length, 2);
  const [baseAndExample, retryFeedback] = calls[1].prompt.split("上一次的 JSON 输出：");
  assert.ok(retryFeedback, "retry prompt should include previous JSON output section");
  assert.doesNotMatch(baseAndExample, /"adaptationFocus":\s*null/);
  assert.match(baseAndExample, /"continuationFocus":\s*null/);
  assert.match(retryFeedback, /独有原书特点-保留/);
  assert.match(retryFeedback, /独有落地要求-保留/);
  assert.match(retryFeedback, /独有依据摘要-保留/);
  assert.match(retryFeedback, /独有第2章方向-保留/);
  assert.match(retryFeedback, /失败原因：.*钩子/);
  assert.match(retryFeedback, /adaptationFocus/);
});

test("续写模式误填参考创作字段时触发一次语义重试", async (t) => {
  const { calls, generate } = setup(t, [payload({ adaptationFocus }), payload({ continuationFocus })]);
  const result = await generate("continuation");
  assert.deepEqual(result.contract.continuationFocus, continuationFocus);
  assert.equal(result.contract.adaptationFocus, null);
  assert.equal(calls.length, 2);
  const [baseAndExample, retryFeedback] = calls[1].prompt.split("上一次的 JSON 输出：");
  assert.ok(retryFeedback, "retry prompt should include previous JSON output section");
  assert.doesNotMatch(baseAndExample, /"continuationFocus":\s*null/);
  assert.match(baseAndExample, /"adaptationFocus":\s*null/);
  assert.match(retryFeedback, /失败原因：.*终局人物状态/);
  assert.match(retryFeedback, /continuationFocus/);
});

test("参考创作模式误填 continuationFocus（跨模式污染）时触发一次语义重试并恢复", async (t) => {
  const contaminated = payload({ adaptationFocus, continuationFocus });
  const { calls, generate } = setup(t, [contaminated, payload({ adaptationFocus })]);
  const result = await generate("adaptation");
  assert.equal(result.status, "ready");
  assert.deepEqual(result.contract.adaptationFocus, adaptationFocus);
  assert.equal(result.contract.continuationFocus, null);
  assert.equal(calls.length, 2);
  assert.match(calls[1].prompt, /上一次的 JSON 输出/);
  assert.match(calls[1].prompt, /离开/);
  assert.match(calls[1].prompt, /失败原因：.*续写终局/);
});

test("openingChapters 编号重复或非法时触发语义重试，连续两次失败返回 422", async (t) => {
  const duplicateChapters = [
    { chapterNumber: 1, direction: "第一章" },
    { chapterNumber: 1, direction: "重复第一章" },
    { chapterNumber: 3, direction: "第三章" },
  ];
  const recovered = setup(t, [
    payload({ adaptationFocus, openingChapters: duplicateChapters }),
    payload({ adaptationFocus }),
  ]);
  const result = await recovered.generate("adaptation");
  assert.equal(result.status, "ready");
  assert.equal(recovered.calls.length, 2);
  assert.match(recovered.calls[1].prompt, /失败原因：.*第 1、2、3 章/);
  assert.match(recovered.calls[1].prompt, /重复第一章/);

  const failedTwice = setup(t, [
    payload({ continuationFocus, openingChapters: duplicateChapters }),
    payload({ continuationFocus, openingChapters: duplicateChapters }),
  ]);
  await assert.rejects(
    failedTwice.generate("continuation"),
    (error) => error instanceof AppError
      && error.statusCode === 422
      && error.details?.uiMessage?.key === "serviceErrors:carryoverInvalidContinuationPlan",
  );
  assert.equal(failedTwice.calls.length, 2);
});

test("连续两次参考创作遗漏给出 serviceErrors 双语 uiMessage 的 422 且有重试上限", async (t) => {
  const { calls, generate } = setup(t, [payload(), payload()]);
  await assert.rejects(generate("adaptation"), (error) => error instanceof AppError
    && error.statusCode === 422
    && error.details?.uiMessage?.key === "serviceErrors:carryoverInvalidAdaptationPlan"
    && /钩子/.test(error.message)
    && /重新生成/.test(error.message));
  assert.equal(calls.length, 2);
});

test("连续两次续写遗漏给出 serviceErrors 双语 uiMessage 的 422 且有重试上限", async (t) => {
  const { calls, generate } = setup(t, [payload(), payload()]);
  await assert.rejects(generate("continuation"), (error) => error instanceof AppError
    && error.statusCode === 422
    && error.details?.uiMessage?.key === "serviceErrors:carryoverInvalidContinuationPlan"
    && /续写方案/.test(error.message)
    && /重新生成/.test(error.message));
  assert.equal(calls.length, 2);
});

test("结构化字段不完整映射为带 serviceErrors 提示的 422，非 schema_mismatch 原样透传", async (t) => {
  const schemaError = new StructuredOutputError({ category: "schema_mismatch", message: "fixture", diagnostics: {} });
  const mapped = setup(t, [schemaError]);
  await assert.rejects(mapped.generate("adaptation"), (caught) => caught instanceof AppError
    && caught.statusCode === 422
    && caught.details?.uiMessage?.key === "serviceErrors:carryoverIncompletePlan");
  assert.equal(mapped.calls.length, 1);

  const emptyError = new StructuredOutputError({ category: "empty_response", message: "empty fixture", diagnostics: {} });
  const passthrough = setup(t, [emptyError]);
  await assert.rejects(passthrough.generate("adaptation"), (caught) => caught === emptyError);
  assert.equal(passthrough.calls.length, 1);
});

test("模型调用抛出 AbortError 时原样透传且不重试", async (t) => {
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  const { calls, generate } = setup(t, [abort]);
  await assert.rejects(generate("adaptation"), (error) => error === abort);
  assert.equal(calls.length, 1);
});

test("预取消信号快速失败（0 次 DB / 0 次 LLM），中途取消不记入 post_validate_failed 遥测", async (t) => {
  resetPromptQualityTelemetryForTests();
  const abortedController = new AbortController();
  abortedController.abort();
  const preAborted = setup(t, [payload({ adaptationFocus })]);
  await assert.rejects(
    preAborted.generate("adaptation", undefined, { signal: abortedController.signal }),
    (error) => error instanceof Error && error.name === "AbortError",
  );
  assert.equal(preAborted.getEvaluateCalls(), 0);
  assert.equal(preAborted.getMicroCalls(), 0);
  assert.equal(preAborted.calls.length, 0);

  const controller = new AbortController();
  const duringCall = setup(t, [() => {
    controller.abort();
    return payload();
  }]);
  await assert.rejects(
    duringCall.generate("adaptation", undefined, { signal: controller.signal }),
    (error) => error instanceof Error && error.name === "AbortError",
  );
  assert.equal(duringCall.calls.length, 1);
  const snapshot = getPromptQualitySnapshot().filter(
    (entry) => entry.promptId === "novel.creative_carryover.contract",
  );
  for (const entry of snapshot) {
    assert.equal(entry.failuresByKind.post_validate_failed, 0);
  }
});

function createMockReqRes() {
  const req = Object.assign(new EventEmitter(), {
    method: "POST",
    url: "/",
    body: { mode: "adaptation", bookAnalysisId: "analysis-1" },
    headers: {},
  });
  let statusCode = 200;
  let jsonBody = undefined;
  const res = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    status(code) {
      statusCode = code;
      return res;
    },
    json(payloadBody) {
      jsonBody = payloadBody;
      res.writableEnded = true;
      return res;
    },
  });
  return { req, res, getStatus: () => statusCode, getJson: () => jsonBody };
}

function invokeRouterPost(router, req, res) {
  return new Promise((resolve) => {
    const nextCalls = [];
    const next = (error) => {
      nextCalls.push(error);
      resolve({ nextCalls });
    };
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      const out = originalJson(body);
      resolve({ nextCalls });
      return out;
    };
    router.handle(req, res, (error) => next(error));
    // Also allow aborted branch (which returns without res.json or next) to settle.
    setImmediate(() => resolve({ nextCalls }));
  });
}

test("runWithCarryoverRequestAbort 在断连时触发中止并始终移除事件监听", async () => {
  const { req, res } = createMockReqRes();
  let capturedSignal;
  let capturedIsAborted;
  await assert.rejects(
    runWithCarryoverRequestAbort(req, res, async (signal, isAborted) => {
      capturedSignal = signal;
      capturedIsAborted = isAborted;
      res.emit("close");
      assert.equal(signal.aborted, true);
      assert.equal(isAborted(), true);
      throw signal.reason;
    }),
    (error) => error instanceof Error && error.name === "AbortError",
  );
  assert.equal(capturedSignal.aborted, true);
  assert.equal(capturedIsAborted(), true);
  assert.equal(req.listenerCount("aborted"), 0);
  assert.equal(res.listenerCount("close"), 0);

  const second = createMockReqRes();
  await runWithCarryoverRequestAbort(second.req, second.res, async (signal) => {
    assert.equal(signal.aborted, false);
    second.req.emit("aborted");
    assert.equal(signal.aborted, true);
  });
  assert.equal(second.req.listenerCount("aborted"), 0);
  assert.equal(second.res.listenerCount("close"), 0);
});

test("HTTP 路由转发 AbortSignal，断连中止不调用 next(error)，正常请求返回 200，业务错误透传 next", async () => {
  let receivedSignal;
  const okRouter = createCreativeCarryoverContractsRouter({
    generate: async (input) => {
      receivedSignal = input.signal;
      return {
        status: "insufficient_material",
        bookAnalysisId: "analysis-1",
        analysisTitle: "拆书",
        missingSectionKeys: ["overview"],
        missingSectionTitles: ["概览"],
        sourceVersionReadable: true,
      };
    },
  });
  const okCase = createMockReqRes();
  const okOutcome = await invokeRouterPost(okRouter, okCase.req, okCase.res);
  assert.equal(okOutcome.nextCalls.length, 0);
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(receivedSignal.aborted, false);
  assert.equal(okCase.getStatus(), 200);
  assert.equal(okCase.getJson().success, true);

  let disconnectSignal;
  let releaseGenerate;
  const generateStarted = new Promise((resolve) => {
    releaseGenerate = resolve;
  });
  const abortRouter = createCreativeCarryoverContractsRouter({
    generate: async (input) => {
      disconnectSignal = input.signal;
      releaseGenerate();
      await new Promise((_, reject) => {
        input.signal.addEventListener("abort", () => reject(input.signal.reason), { once: true });
      });
    },
  });
  const abortCase = createMockReqRes();
  const nextCalls = [];
  const routeDone = new Promise((resolve) => {
    abortRouter.handle(abortCase.req, abortCase.res, (error) => {
      nextCalls.push(error);
      resolve();
    });
    setTimeout(resolve, 30);
  });
  await generateStarted;
  abortCase.res.emit("close");
  await routeDone;
  assert.equal(disconnectSignal.aborted, true);
  assert.equal(nextCalls.length, 0);
  assert.equal(abortCase.req.listenerCount("aborted"), 0);
  assert.equal(abortCase.res.listenerCount("close"), 0);

  const boom = new AppError("校验失败", 422, {
    uiMessage: { key: "serviceErrors:carryoverInvalidAdaptationPlan" },
  });
  const errorRouter = createCreativeCarryoverContractsRouter({
    generate: async () => {
      throw boom;
    },
  });
  const errorCase = createMockReqRes();
  const errorOutcome = await new Promise((resolve) => {
    errorRouter.handle(errorCase.req, errorCase.res, (error) => resolve(error));
  });
  assert.equal(errorOutcome, boom);
});
