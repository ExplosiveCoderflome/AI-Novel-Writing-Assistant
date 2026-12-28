const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "short-story-diagnostics-"));
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(fixtureDir, "diagnostics.db", { autoCleanup: true });
process.env.AI_NOVEL_APP_DATA_DIR = fixtureDir;
process.env.NODE_ENV = "test";
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma");
const factory = require("../dist/llm/factory");
const settings = require("../dist/llm/structuredFallbackSettings");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput");
const { invokeStructuredLlmDetailed } = require("../dist/llm/structuredInvoke");
const originalResolve = factory.resolveLLMClientOptions;
const originalCreate = factory.createLLMFromResolvedOptions;
const originalSettings = settings.getStructuredFallbackSettings;
const originalGetLLM = factory.getLLM;
test.after(async () => {
  factory.resolveLLMClientOptions = originalResolve;
  factory.createLLMFromResolvedOptions = originalCreate;
  settings.getStructuredFallbackSettings = originalSettings;
  factory.getLLM = originalGetLLM;
  await prisma.$disconnect();
  assert.equal(fs.realpathSync(path.dirname(fixtureDir)), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(fixtureDir).startsWith("short-story-diagnostics-"));
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});

async function invoke(chunks, { fail, retries = 0, repair = 0, failOnce = false, repairChunks, repairError } = {}) {
  const task = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: "离线诊断" } });
  let calls = 0;
  factory.resolveLLMClientOptions = async (provider, options = {}) => ({
    ...options, provider: provider ?? "deepseek", model: "offline-model",
    temperature: 0.3, requestProtocol: "openai_compatible",
    structuredProfile: resolveStructuredOutputProfile({ provider: "deepseek", model: "offline-model", executionMode: "structured" }),
  });
  factory.createLLMFromResolvedOptions = (resolved) => ({ stream: async function* () {
    calls++;
    if (fail && (!failOnce || calls === 1)) throw fail;
    for (const chunk of chunks) yield resolved.structuredStrategy === "tool_calling"
      ? { ...chunk, content: "", tool_call_chunks: [{ args: chunk.content }] }
      : chunk;
  } });
  if (repairChunks || repairError) factory.getLLM = async () => ({ stream: async function* () {
    if (repairError) throw repairError;
    for (const chunk of repairChunks ?? []) yield chunk;
  } });
  settings.getStructuredFallbackSettings = async () => ({ enabled: false, provider: "deepseek", model: "", retryCount: retries });
  let result, error;
  try {
    result = await invokeStructuredLlmDetailed({
      provider: "deepseek", model: "offline-model", structuredStrategy: "prompt_json",
      label: "novel.short_story.plan@v2", schema: z.object({ value: z.string() }),
      systemPrompt: "只返回JSON", userPrompt: "测试内容不应进入诊断",
      maxRepairAttempts: repair, disableFallbackModel: false,
      promptMeta: { taskId: task.id, promptId: "novel.short_story.plan", promptVersion: "v2",
        stage: "short_story_plan", itemKey: "short_story_plan", entrypoint: "creation_studio" },
    });
  } catch (caught) { error = caught; }
  return { task, result, error, calls };
}

test("empty stop preserves observed finish reason and differs from a network failure", async () => {
  const { error } = await invoke([{ content: "", response_metadata: { finish_reason: "stop" } }]);
  assert.equal(error?.diagnostics?.response?.failureReason, "empty_response");
  assert.equal(error.diagnostics.response.finishReason, "stop");
});
test("reasoning-only length is diagnosed from response evidence rather than guessed as timeout", async () => {
  const { error } = await invoke([{ content: "", additional_kwargs: { reasoning_content: "推理示例" },
    response_metadata: { finish_reason: "length" }, usage_metadata: { input_tokens: 3, output_tokens: 10, total_tokens: 13 } }]);
  assert.equal(error?.diagnostics?.response?.failureReason, "reasoning_budget_exhausted");
  assert.equal(error.diagnostics.response.tokenUsage.totalTokens, 13);
});
test("explicit filtering is terminal even when transport retries are configured", async () => {
  const { error, calls } = await invoke([{ content: "", response_metadata: { finish_reason: "content_filter" } }], { retries: 2 });
  assert.equal(error?.diagnostics?.response?.failureReason, "blocked");
  assert.equal(calls, 1);
});

test("rate limiting keeps the provider code and wait instruction and never records message contents", async () => {
  const sdk = Object.assign(new Error("private novel paragraph and Bearer secret-key"), {
    status: 429, code: "rate_limit_exceeded", headers: { "retry-after": "120" },
  });
  const { task, error, calls } = await invoke([], { fail: sdk, retries: 2 });
  assert.equal(calls, 1, "long provider delay must not be shortened");
  assert.equal(error.cause, sdk);
  assert.equal(error.diagnostics.response.httpStatus, 429);
  assert.equal(error.diagnostics.response.failureReason, "rate_limited");
  assert.equal(error.diagnostics.response.retryAfterMs, 120000);
  const rows = await prisma.structuredInvocationDiagnostic.findMany({ where: { taskId: task.id } });
  assert.equal(rows.length, 1);
  assert.doesNotMatch(JSON.stringify(rows), /private novel|secret-key|Bearer|测试内容不应进入诊断/);
});

test("an explicitly transient network error retries within the configured bound and retains both attempts", async () => {
  const sdk = Object.assign(new Error("socket reset"), { code: "ECONNRESET" });
  const { task, result, calls } = await invoke([{ content: '{"value":"ok"}', response_metadata: { finish_reason: "stop" } }],
    { fail: sdk, retries: 1, failOnce: true });
  assert.equal(calls, 2);
  assert.equal(result.data.value, "ok");
  const rows = await prisma.structuredInvocationDiagnostic.findMany({ where: { taskId: task.id }, orderBy: { attempt: "asc" } });
  assert.equal(rows.length, 2);
  assert.equal(JSON.parse(rows[0].detailsJson).failureReason, "network");
  assert.equal(rows[1].status, "succeeded");
  assert.equal(rows[0].invocationId, rows[1].invocationId);
});

for (const [name, chunk, reason] of [
  ["truncated output", { content: '{"value":', response_metadata: { finish_reason: "length" } }, "output_budget_exhausted"],
  ["wrong JSON syntax", { content: "{bad-json}", response_metadata: { finish_reason: "stop" } }, "invalid_json"],
  ["missing required fields", { content: "{}", response_metadata: { finish_reason: "stop" } }, "schema_validation"],
]) test(name + " remains a failure and cannot produce a fake plan", async () => {
  const { error, result } = await invoke([chunk]);
  assert.equal(result, undefined);
  assert.equal(error?.diagnostics?.response?.failureReason, reason);
});

test("unknown upstream failure stays unknown instead of being labelled network timeout", async () => {
  const { error } = await invoke([], { fail: new Error("unclassified upstream failure") });
  assert.equal(error.diagnostics.response.failureReason, "unknown");
  assert.equal(error.diagnostics.response.httpStatus, null);
});

test("a valid structured response has a successful attempt with observed usage", async () => {
  const { task, result } = await invoke([{ content: '{"value":"ok"}',
    response_metadata: { finish_reason: "stop" }, usage_metadata: { input_tokens: 5, output_tokens: 4, total_tokens: 9 } }]);
  assert.equal(result.data.value, "ok");
  const row = await prisma.structuredInvocationDiagnostic.findFirst({ where: { taskId: task.id } });
  assert.equal(row.status, "succeeded");
  assert.equal(JSON.parse(row.detailsJson).tokenUsage.totalTokens, 9);
});

test("an SDK timeout keeps the observed cause and is not inferred from an empty reply", async () => {
  const sdk = new Error("timed out"); sdk.name = "TimeoutError";
  const { error } = await invoke([], { fail: sdk });
  assert.equal(error.diagnostics.response.failureReason, "timeout");
  assert.equal(error.cause, sdk);
  assert.equal(error.diagnostics.response.finishReason, null);
});

test("JSON repair requests have their own sanitized attempt and token evidence", async () => {
  const { task, result } = await invoke([{ content: "{bad-json}" }], { repair: 1,
    repairChunks: [{ content: '{"value":"fixed"}', usage_metadata: { input_tokens: 7, output_tokens: 5, total_tokens: 12 } }] });
  assert.equal(result.data.value, "fixed");
  const rows = await prisma.structuredInvocationDiagnostic.findMany({ where: { taskId: task.id }, orderBy: { attempt: "asc" } });
  assert.deepEqual(rows.map((row) => row.kind), ["generate", "repair"]);
  assert.equal(rows[0].invocationId, rows[1].invocationId);
  assert.equal(JSON.parse(rows[1].detailsJson).tokenUsage.totalTokens, 12);
  assert.equal(rows[1].status, "succeeded");
});

test("a failed repair preserves the original SDK status through parser and invocation wrapping", async () => {
  const sdk = Object.assign(new Error("limited"), { status: 429, code: "rate_limit", headers: { "retry-after": "120" } });
  const { error } = await invoke([{ content: "{bad-json}" }], { repair: 1, repairError: sdk });
  assert.equal(error.diagnostics.response.httpStatus, 429);
  assert.equal(error.diagnostics.response.failureReason, "rate_limited");
  assert.equal(error.cause, sdk);
});

test("business validation failure is recorded without storing the rejected story", async () => {
  const { task } = await invoke([{ content: '{"value":"valid-json"}' }]);
  const { runStructuredPrompt } = require("../dist/prompting/core/promptRunner");
  const { shortStoryPlanPrompt } = require("../dist/prompting/prompts/shortStory/shortStory.prompts");
  const { HumanMessage, SystemMessage } = require("@langchain/core/messages");
  await assert.rejects(runStructuredPrompt({
    asset: { ...shortStoryPlanPrompt, outputSchema: z.object({ value: z.string() }),
      repairPolicy: { maxAttempts: 0 }, semanticRetryPolicy: { maxAttempts: 0 },
      render: () => [new SystemMessage("只返回JSON"), new HumanMessage("private rejected story")],
      postValidate: () => { throw new Error("business rule failed"); } },
    promptInput: {}, options: { taskId: task.id, provider: "deepseek", model: "offline-model", stage: "short_story_plan", entrypoint: "creation_studio" },
  }));
  const row = await prisma.structuredInvocationDiagnostic.findFirst({ where: { taskId: task.id }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] });
  assert.equal(JSON.parse(row.detailsJson).failureReason, "business_validation");
  assert.doesNotMatch(row.detailsJson, /private rejected story/);
});

test("short story repair debug logs omit story text and raw provider errors", () => {
  const file = require("../dist/llm/sessionLogFile");
  const previous = file.appendLlmRepairSessionLog;
  const rows = [];
  file.appendLlmRepairSessionLog = (value) => rows.push(value);
  try {
    require("../dist/llm/repairLogging").logStructuredRepairSession({
      event: "repair_error", label: "short story", repairAttempt: 1,
      promptMeta: { promptId: "novel.short_story.plan", taskId: "fixture" },
      repairSystem: "PRIVATE_STORY", repairHuman: "PRIVATE_STORY", rawOutput: "PRIVATE_STORY",
      validationError: "PRIVATE_STORY", error: new Error("Bearer PRIVATE_KEY"),
    });
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_STORY|PRIVATE_KEY/);
    assert.equal(rows[0].repairAttempt, 1);
  } finally { file.appendLlmRepairSessionLog = previous; }
});

test("accepted bounded quality recovery clears the failed diagnostic instead of asking users to retry forever", async () => {
  const { task } = await invoke([{ content: '{"value":"usable"}', response_metadata: { finish_reason: "stop" } }]);
  const { runStructuredPrompt } = require("../dist/prompting/core/promptRunner");
  const { latestStructuredDiagnostic } = require("../dist/platform/llm/diagnostics/StructuredDiagnosticStore");
  const { shortStoryPlanPrompt } = require("../dist/prompting/prompts/shortStory/shortStory.prompts");
  const { HumanMessage } = require("@langchain/core/messages");
  const result = await runStructuredPrompt({
    asset: { ...shortStoryPlanPrompt, outputSchema: z.object({ value: z.string() }),
      repairPolicy: { maxAttempts: 0 }, semanticRetryPolicy: { maxAttempts: 0 },
      render: () => [new HumanMessage("测试")],
      postValidate: () => { throw new Error("篇幅偏差"); },
      postValidateFailureRecovery: ({ rawOutput }) => rawOutput },
    promptInput: {}, options: {taskId: task.id, provider: "deepseek", model: "offline-model"},
  });
  assert.equal(result.output.value, "usable");
  assert.equal(await latestStructuredDiagnostic(task.id), null);
});

test("short story planning records both real resolved allowances under one diagnostic", async (t) => {
  const { runShortStoryPlan } = require("../dist/modules/novel/short-story/application/shortStoryOutputBudget");
  const { latestStructuredDiagnostic } = require("../dist/platform/llm/diagnostics/StructuredDiagnosticStore");
  const task = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: "短篇预算诊断" } });
  const provider = "deepseek";
  const model = "deepseek-chat";
  factory.setProviderSecretCache(provider, { key: "offline-key", model });
  t.after(() => factory.setProviderSecretCache(provider, null));
  factory.resolveLLMClientOptions = originalResolve;
  settings.getStructuredFallbackSettings = async () => ({ enabled: false, provider, model: "", retryCount: 0 });
  factory.createLLMFromResolvedOptions = (options) => ({ stream: async function* () {
    yield { content: '{"title":', response_metadata: { finish_reason: "length" },
      usage_metadata: { input_tokens: 300, output_tokens: options.maxTokens, total_tokens: 300 + options.maxTokens } };
  } });

  await assert.rejects(runShortStoryPlan({
    promptInput: { originalIdea: "追查秘密", understanding: "保持原创", direction: {
      id: "original", title: "短篇示例", premise: "主人公追查一封信的来源",
      coreExperience: "揭露秘密", protagonist: "小林", centralConflict: "证据被隐瞒",
      endingPromise: "揭开真相", styleKeywords: ["直接"],
    }, targetWordCount: 3000 },
    options: { provider, model, taskId: task.id, stage: "short_story_plan" },
  }), /32,768 Token/);

  const latest = await latestStructuredDiagnostic(task.id);
  assert.equal(latest.attempts, 2);
  assert.match(latest.message, /32,768 Token.*大纲策划/);
  const attempts = await prisma.structuredInvocationDiagnostic.findMany({ where: { taskId: task.id }, orderBy: { attempt: "asc" } });
  assert.deepEqual(attempts.map(row => JSON.parse(row.detailsJson).budgetTrace.finalMaxTokens), [16384, 32768]);
});

test("four-segment repair raises only an automatic limit and keeps one diagnostic group", async t => {
  const { ShortStoryProductionService } = require("../dist/modules/novel/short-story/application/ShortStoryProductionService");
  const { latestStructuredDiagnostic } = require("../dist/platform/llm/diagnostics/StructuredDiagnosticStore");
  const novel = await prisma.novel.create({ data: { title: "短篇修整测试", narrativeForm: "short_story" } });
  const provider = "deepseek", model = "deepseek-flash";
  factory.setProviderSecretCache(provider, { key: "offline-key", model });
  t.after(() => factory.setProviderSecretCache(provider, null));
  factory.resolveLLMClientOptions = originalResolve;
  settings.getStructuredFallbackSettings = async () => ({ enabled: false, provider, model: "", retryCount: 0 });
  await prisma.modelRouteConfig.create({ data: { taskType: "repair", provider, model, temperature: 0.45,
    maxTokens: null, requestProtocol: "openai_compatible", structuredResponseFormat: "json_object" } });
  const service = new ShortStoryProductionService();
  const segments = [5400, 5400, 5453, 5400].map((length, index) => ({ order: index + 1, content: "甲".repeat(length) }));
  const plan = { contract: { targetWordCount: 20000, segments: segments.map(({ order }) => ({ order, targetWordCount: 5000 })) } };
  const orders = [1, 2, 3, 4];
  const audit = { decision: "patchable", issues: [{ code: "WORD_COUNT_OVER_TARGET", affectedSegmentOrders: orders }] };
  const calls = [];
  let succeedOnRetry = false;
  let finishWithoutUsage;
  factory.createLLMFromResolvedOptions = options => ({ stream: async function* () {
    calls.push([options.taskType, options.maxTokens, options.budgetTrace.source]);
    const success = succeedOnRetry && calls.length === 2;
    const content = success ? JSON.stringify({
      patches: orders.map(segmentOrder => ({ segmentOrder, content: "乙".repeat(5000) })), residualQualityDebt: [],
    }) : '{"patches":[';
    if (!success && finishWithoutUsage) {
      yield { content, response_metadata: { finish_reason: finishWithoutUsage } };
      return;
    }
    yield { content, response_metadata: { finish_reason: success ? "stop" : "length" },
      usage_metadata: { input_tokens: 44203, output_tokens: options.maxTokens, total_tokens: 44203 + options.maxTokens } };
  } });
  async function run(task) {
    return service.generateSingleRepair({ task, novel, intent: { direction: {} }, platform: null },
      plan, segments, audit, segments.map(s => s.content).join("\n\n"), orders);
  }
  const task = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", status: "running", title: "四段全修" } });
  await assert.rejects(run(task), /49,152 Token.*自动分配.*章节修复/);
  assert.deepEqual(calls, [["repair", 34528, "automatic"], ["repair", 49152, "automatic"]]);
  const failure = await latestStructuredDiagnostic(task.id);
  assert.equal(failure.attempts, 2);
  assert.match(failure.message, /49,152 Token.*章节修复/);

  calls.length = 0;
  succeedOnRetry = true;
  const result = await run(task);
  assert.equal(result.patches.length, 4);
  assert.equal(await latestStructuredDiagnostic(task.id), null);
  for (const reason of ["length", "max_tokens"]) {
    calls.length = 0;
    finishWithoutUsage = reason;
    assert.equal((await run(task)).patches.length, 4);
    assert.deepEqual(calls, [["repair", 34528, "automatic"], ["repair", 49152, "automatic"]]);
    assert.equal(await latestStructuredDiagnostic(task.id), null);
  }
  finishWithoutUsage = undefined;
  calls.length = 0;
  await prisma.modelRouteConfig.update({ where: { taskType: "repair" }, data: { maxTokens: 24576 } });
  await assert.rejects(run(task), /24,576 Token.*章节修复路由设置/);
  assert.deepEqual(calls, [["repair", 24576, "route"]]);
});
