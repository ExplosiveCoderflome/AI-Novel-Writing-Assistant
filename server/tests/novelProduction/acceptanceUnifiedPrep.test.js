const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const { loadRuntimeSource } = require("./sourceHarness.cjs");

function createUnifiedAcceptanceFixture() {
  const counts = {
    resolveContext: 0,
    preparePrompt: 0,
    resolveModel: 0,
    transportSend: 0,
  };
  const state = {
    content: "第一章正文内容",
    model: "model-v1",
    template: "official-template-v1",
    promptVersion: "v3",
    contextText: "trimmed-context-a",
    unavailable: false,
    traceId: "trace-1",
  };
  const persistedRows = new Map();

  const styleReview = require("../../dist/services/novel/runtime/acceptance/styleReview");
  state.schemaShape = { status: { _def: { typeName: "ZodString" } } };
  const asset = {
    id: "novel.chapter.acceptance_assessment",
    get version() {
      return state.promptVersion;
    },
    get outputSchema() {
      return { _def: { typeName: "ZodObject", shape: () => state.schemaShape } };
    },
    slots: [{}],
    taskType: "review",
  };

  const cacheModule = loadRuntimeSource("acceptance/cacheIdentity.ts", {
    "./styleReview": styleReview,
    "node:crypto": crypto,
    "../../../../llm/factory": {
      resolveLLMClientOptions: async (_provider, options) => {
        counts.resolveModel += 1;
        return {
          provider: options.provider ?? "p1",
          model: options.model ?? state.model,
          baseURL: "http://offline-stub",
          temperature: options.temperature,
          maxTokens: options.automaticMaxTokens,
          reasoningEnabled: false,
          reasoningEffort: null,
          requestProtocol: "openai_compatible",
          structuredStrategy: "prompt_json",
          structuredProfile: { supportsReasoningToggle: true },
        };
      },
    },
    "../../../../prompting/execution": {
      prepareEffectivePromptExecution: async ({ promptInput, contextBlocks }) => {
        counts.preparePrompt += 1;
        return {
          messages: [
            { getType: () => "system", content: state.template },
            { getType: () => "human", content: JSON.stringify({ promptInput, contextBlocks }) },
          ],
          context: {
            blocks: contextBlocks ?? [],
            selectedBlockIds: (contextBlocks ?? []).map((block) => block.id),
            droppedBlockIds: [],
            summarizedBlockIds: [],
            estimatedInputTokens: 0,
          },
        };
      },
    },
    "../../../../prompting/context/promptContextResolution": {
      resolvePromptContextBlocksForAsset: async () => {
        counts.resolveContext += 1;
        return { blocks: [{ id: "review_ctx", group: "review_ctx", content: state.contextText }] };
      },
    },
    "../../../../prompting/prompts/novel/chapterLayeredContext": {
      buildChapterReviewContextBlocks: () => [],
    },
    "../../../../prompting/prompts/novel/chapterAcceptance.prompts": {
      chapterAcceptanceAssessmentPrompt: asset,
      resolveChapterAcceptanceOutputTokens: () => 4096,
    },
  });

  const { ChapterQualityGateService } = loadRuntimeSource("ChapterQualityGateService.ts", {
    "../../../db/prisma": {
      prisma: {
        chapterArtifactSyncCheckpoint: {
          findUnique: async ({ where }) => persistedRows.get(JSON.stringify(where)) ?? null,
          findFirst: async () => [...persistedRows.values()].at(-1) ?? null,
          upsert: async ({ where, create, update }) => {
            const k = JSON.stringify(where);
            persistedRows.set(k, persistedRows.has(k) ? { ...persistedRows.get(k), ...update } : create);
          },
        },
      },
    },
    "./ChapterAcceptanceAssessmentService": {},
    "./chapterRuntimePackageBuilders": {
      hashContent: (v) => crypto.createHash("sha256").update(v).digest("hex"),
      rememberCacheValue: (map, k, v) => map.set(k, v),
    },
  });

  const {
    assessmentService = {
      async prepareExecution(input) {
        return cacheModule.prepareAcceptanceExecution(input);
      },
      async getCacheIdentity(input) {
        // Match production ChapterAcceptanceAssessmentService.getCacheIdentity:
        // short-circuit directly to preparedExecution.cacheIdentity when provided.
        if (input.preparedExecution) {
          return input.preparedExecution.cacheIdentity;
        }
        return cacheModule.buildAcceptanceCacheIdentity(input);
      },
      async assess(input) {
        // Must reuse passed preparedExecution without re-running context/prompt preparation!
        const prepared = input.preparedExecution ?? await cacheModule.prepareAcceptanceExecution(input);
        assert.ok(prepared.cacheIdentity);
        counts.transportSend += 1;
        if (typeof state.onAssess === "function") {
          await state.onAssess(input);
        }
        return {
          assessment: {
            status: state.unavailable ? "needs_manual_review" : "passed",
            riskTags: state.unavailable ? ["acceptance_gate_unavailable"] : [],
            blockingIssues: [],
          },
          score: { overall: 90 },
          issues: [],
          auditReports: [],
        };
      },
    },
  } = {};

  const makeGate = (opts = {}) => new ChapterQualityGateService({
    acceptanceAssessmentService: assessmentService,
    ...opts,
  });

  const makeInput = () => ({
    novelId: "novel-f14",
    chapterId: "chapter-f14",
    content: state.content,
    request: { model: state.model, traceId: state.traceId },
    contextPackage: {
      chapter: { title: "第1章", order: 1 },
      previousChapterContent: "",
      // Volatile metadata that should NOT bust cache
      assembledAt: new Date().toISOString(),
      traceId: state.traceId,
    },
  });

  return { counts, state, persistedRows, makeGate, makeInput };
}

test("F1.4 unified acceptance preparation: first call prepares & sends once; identical second call sends zero", async () => {
  const f = createUnifiedAcceptanceFixture();
  const gate = f.makeGate();

  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 1, "first call sends once");
  // First call runs prepare once before cache check + once after assess for mutation verification;
  // critically assess() itself does NOT trigger a redundant preparation!
  const prepAfterFirst = f.counts.resolveContext;

  // Second call with only volatile traceId changed still hits cache with 0 transport sends
  f.state.traceId = "trace-2-different-id";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 1, "cache hit must send 0 new transport requests");
  assert.equal(f.counts.resolveContext, prepAfterFirst + 1);
});

test("F1.4 unified acceptance preparation: changing prose, model, pruned context, template, or asset version invalidates cache", async () => {
  const f = createUnifiedAcceptanceFixture();
  const gate = f.makeGate();

  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 1);

  // 1. Prose change
  f.state.content = "修改后的正文内容";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 2);

  // 2. Model change
  f.state.model = "model-v2";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 3);

  // 3. Pruned/resolved context change
  f.state.contextText = "trimmed-context-b";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 4);

  // 4. Template override change
  f.state.template = "custom-template-v2";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 5);

  // 5. Prompt asset schema/version change
  f.state.promptVersion = "v4";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 6);

  // 6. outputSchema structural digest change (version unchanged) invalidates cache
  f.state.schemaShape = { status: { _def: { typeName: "ZodString" } }, extra: { _def: { typeName: "ZodNumber" } } };
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 7, "outputSchema digest change must invalidate acceptance cache");
});

test("F1.4 Negative/Positive: outputSchema or template invalidates; trace-only change hits cache with 0 new transports", async () => {
  const f = createUnifiedAcceptanceFixture();
  const gate = f.makeGate();

  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 1);

  f.state.traceId = "trace-only-change";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 1, "trace-only change must hit cache with 0 new transport calls");

  f.state.template = "custom-template-invalidates";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 2, "custom template change must invalidate cache");

  f.state.schemaShape = { verdict: { _def: { typeName: "ZodString" } } };
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 3, "outputSchema structural change must invalidate cache");
});

test("F1.4 unified acceptance preparation: cacheEnabled=false bypasses cache cleanly and unavailable results are never cached", async () => {
  const f = createUnifiedAcceptanceFixture();

  // Unavailable result must never be cached
  const gate = f.makeGate();
  f.state.unavailable = true;
  await gate.runAcceptanceGate(f.makeInput());
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 2);
  assert.equal(f.persistedRows.size, 0);

  // Explicitly disabled cache executes directly every time
  f.state.unavailable = false;
  const uncachedGate = f.makeGate({ cacheEnabled: false });
  await uncachedGate.runAcceptanceGate(f.makeInput());
  await uncachedGate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 4);
  assert.equal(f.persistedRows.size, 0);
});

test("F1.4 regression (B-2): config drift during assess prevents publishing under stale preparedExecution identity", async () => {
  const f = createUnifiedAcceptanceFixture();
  const gate = f.makeGate();

  f.state.onAssess = () => {
    f.state.model = "model-drifted-during-assess";
    f.state.template = "template-drifted-during-assess";
    f.state.onAssess = null;
  };

  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 1);
  assert.equal(f.persistedRows.size, 0, "stale identity must NOT be persisted when config drifted during assess");

  // Re-running with the original config must re-assess rather than hitting a poisoned cache entry.
  f.state.model = "model-v1";
  f.state.template = "official-template-v1";
  await gate.runAcceptanceGate(f.makeInput());
  assert.equal(f.counts.transportSend, 2, "must not reuse uncached/drifted assessment");
  assert.equal(f.persistedRows.size, 1, "clean run after drift persists normally");
});

test("F1.4 zod v4 outputSchema digest changes for optional/array/enum/union/literal inner shape", () => {
  const { z } = require("zod");
  const { digestOutputSchema } = require("../../dist/services/novel/runtime/acceptance/cacheIdentity.js");

  const optionalString = digestOutputSchema(z.object({ status: z.string().optional() }));
  const optionalNumber = digestOutputSchema(z.object({ status: z.number().optional() }));
  assert.notEqual(optionalString, optionalNumber, "optional inner type must change digest");

  const arrayString = digestOutputSchema(z.object({ items: z.array(z.string()) }));
  const arrayNumber = digestOutputSchema(z.object({ items: z.array(z.number()) }));
  assert.notEqual(arrayString, arrayNumber, "array element type must change digest");

  const enumXY = digestOutputSchema(z.object({ kind: z.enum(["x", "y"]) }));
  const enumXZ = digestOutputSchema(z.object({ kind: z.enum(["x", "z"]) }));
  assert.notEqual(enumXY, enumXZ, "enum values must change digest");

  const unionStringNumber = digestOutputSchema(z.object({ value: z.union([z.string(), z.number()]) }));
  const unionStringBoolean = digestOutputSchema(z.object({ value: z.union([z.string(), z.boolean()]) }));
  assert.notEqual(unionStringNumber, unionStringBoolean, "union options must change digest");

  const literalX = digestOutputSchema(z.object({ tag: z.literal("x") }));
  const literalY = digestOutputSchema(z.object({ tag: z.literal("y") }));
  assert.notEqual(literalX, literalY, "literal values must change digest");

  const nullableString = digestOutputSchema(z.object({ note: z.string().nullable() }));
  const nullableNumber = digestOutputSchema(z.object({ note: z.number().nullable() }));
  assert.notEqual(nullableString, nullableNumber, "nullable inner type must change digest");
});

test("F1.4 regression (B-2 / NB-1): chapter_invocation_receipt_log is registered as an auxiliary director artifact", () => {
  const {
    AUXILIARY_DIRECTOR_ARTIFACT_TYPES,
    CHAPTER_INVOCATION_RECEIPT_LOG_TYPE,
    isAuxiliaryDirectorArtifactType,
  } = require("../../dist/modules/director/domain/auxiliaryArtifacts.js");
  assert.equal(CHAPTER_INVOCATION_RECEIPT_LOG_TYPE, "chapter_invocation_receipt_log");
  assert.ok(AUXILIARY_DIRECTOR_ARTIFACT_TYPES.includes("chapter_invocation_receipt_log"));
  assert.equal(isAuxiliaryDirectorArtifactType("chapter_invocation_receipt_log"), true);
});
