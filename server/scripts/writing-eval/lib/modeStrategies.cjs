"use strict";

const promptRunner = require("../../../dist/prompting/core/promptRunner.js");
const modelRouter = require("../../../dist/llm/modelRouter.js");
const { ChapterWritingGraph } = require("../../../dist/services/novel/chapterWritingGraph.js");
const receiptModule = require("../../../dist/services/novel/runtime/chapterContextDeliveryReceipt.js");
const {
  ChapterLifecycleService,
  ChapterContentVersionConflictError,
  hashChapterContent,
} = require("../../../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");
const { prisma } = require("../../../dist/db/prisma.js");
const {
  runIndependentReaderColdRead,
} = require("../../../dist/services/novel/reader/IndependentReaderService.js");
const { seedCaseInDb } = require("./seedCase.cjs");
const {
  flattenMessages,
  buildMinimalContextPackage,
  runProseFirstLookup,
  assembleViaGenerationContextAssembler,
  resolveLightweightPlan,
  resolveStandardPlan,
} = require("./contextAssembly.cjs");

const MODE_META = {
  A: {
    code: "A",
    name: "模型直接创作（精简基线）",
    description: "相同模型与前文、简明作者要求与硬约束，最低流程负担（不接正式写入口）",
    estimatedRelativeBudget: 0.35,
  },
  B: {
    code: "B",
    name: "当前完整导演 V2",
    description: "完整基线流程（规划、写作、验收、局部修复）",
    estimatedRelativeBudget: 1.0,
  },
  C: {
    code: "C",
    name: "精简导演（F5 Lightweight）",
    description: "基于 F5 ChapterExecutionPlan 缩减可选规划与审校步骤，守住事实与锁保护",
    estimatedRelativeBudget: 0.55,
  },
  D: {
    code: "D",
    name: "原文优先回读（F4 Prose-First）",
    description: "基于 F4 lookupScopedProseEvidence 保留近期原文与远期场景精确回读",
    estimatedRelativeBudget: 0.78,
  },
  E: {
    code: "E",
    name: "独立读者复盘（D1-mini + 局部修文）",
    description: "在 B 初稿基础上执行一次 D1 独立冷读反馈与作者选择的局部修文",
    estimatedRelativeBudget: 1.15,
  },
};

function mergeAssemblerWithFixtureGuards(contextPackage, fixture, options = {}) {
  const minimal = buildMinimalContextPackage(fixture, options);
  return {
    ...minimal,
    ...contextPackage,
    ragContext: [contextPackage.ragContext, minimal.ragContext].filter(Boolean).join("\n"),
    chapterWriteContext: {
      ...minimal.chapterWriteContext,
      ...(contextPackage.chapterWriteContext || {}),
      productionFoundationPrompt: minimal.chapterWriteContext.productionFoundationPrompt,
      worldRules: [
        ...(contextPackage.chapterWriteContext?.worldRules || []),
        ...minimal.chapterWriteContext.worldRules,
      ],
      styleConstraints: [
        ...(contextPackage.chapterWriteContext?.styleConstraints || []),
        ...minimal.chapterWriteContext.styleConstraints,
      ],
      chapterMission: {
        ...minimal.chapterWriteContext.chapterMission,
        ...(contextPackage.chapterWriteContext?.chapterMission || {}),
        mustAvoid: minimal.chapterWriteContext.chapterMission.mustAvoid,
        mustPreserve: minimal.chapterWriteContext.chapterMission.mustPreserve,
        riskNotes: minimal.chapterWriteContext.chapterMission.riskNotes,
      },
      protectedSecrets: minimal.chapterWriteContext.protectedSecrets,
      chapterBoundary: {
        ...(contextPackage.chapterWriteContext?.chapterBoundary || {}),
        ...minimal.chapterWriteContext.chapterBoundary,
      },
      distantProseEvidence: [
        ...(contextPackage.chapterWriteContext?.distantProseEvidence || []),
        ...(minimal.chapterWriteContext.distantProseEvidence || []),
      ],
      previousChapterTail: contextPackage.chapterWriteContext?.previousChapterTail
        || minimal.chapterWriteContext.previousChapterTail,
      ragFacts: [
        ...(contextPackage.chapterWriteContext?.ragFacts || []),
        ...minimal.chapterWriteContext.ragFacts,
      ],
    },
  };
}

function installOfflineMocks(fixture, options = {}) {
  const capturedCalls = [];
  const receiptWrites = [];
  const origResolveModel = modelRouter.resolveModel;
  const origUpsert = prisma.directorNextArtifact.upsert;
  const modelName = `eval-stub-${fixture.evalCode.toLowerCase()}`;
  const dropHardOnExtend = Boolean(options.dropHardConstraintsOnExtend);
  const hardRules = (fixture.novel.constraints ?? []).map((c) => c.text);

  prisma.directorNextArtifact.upsert = function wrappedUpsert(args) {
    const p = origUpsert.call(this, args);
    if (args?.create?.type === receiptModule.CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE
      || args?.create?.type === receiptModule.CHAPTER_INVOCATION_RECEIPT_LOG_TYPE) {
      receiptWrites.push(p);
    }
    return p;
  };

  modelRouter.resolveModel = async () => ({
    provider: "offline_mock",
    model: modelName,
    temperature: 0.7,
    maxTokens: 2048,
    routeMaxTokens: 2048,
  });

  function resolveStage(idx, text) {
    if (/mode["']?\s*[:=]\s*["']?extend/i.test(text) || text.includes("writer_extend") || text.includes("续写补足")) {
      return "writer_extend";
    }
    if (idx === 0) return "writer_draft";
    return "writer_extend";
  }

  function maybeStripHardConstraints(stage, text) {
    if (!(dropHardOnExtend && stage === "writer_extend")) return text;
    let next = text;
    for (const rule of hardRules) next = next.split(rule).join("");
    return next;
  }

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => ({
    async *stream(messages) {
      const idx = capturedCalls.length;
      let text = flattenMessages(messages);
      const stage = resolveStage(idx, text);
      text = maybeStripHardConstraints(stage, text);
      const output = stage === "writer_draft"
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      capturedCalls.push({
        idx,
        kind: "stream",
        stage,
        attemptNumber: idx + 1,
        model: modelName,
        promptChars: text.length,
        text,
        outputChars: output.length,
      });
      yield { content: output };
    },
    async invoke(messages) {
      const idx = capturedCalls.length;
      let text = flattenMessages(messages);
      const stage = resolveStage(idx, text);
      text = maybeStripHardConstraints(stage, text);
      const output = stage === "writer_draft"
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      capturedCalls.push({
        idx,
        kind: "invoke",
        stage,
        attemptNumber: idx + 1,
        model: modelName,
        promptChars: text.length,
        text,
        outputChars: output.length,
      });
      return { content: output };
    },
  }));

  let restored = false;
  return {
    capturedCalls,
    receiptWrites,
    modelName,
    restore() {
      if (restored) return;
      restored = true;
      promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
      modelRouter.resolveModel = origResolveModel;
      prisma.directorNextArtifact.upsert = origUpsert;
    },
  };
}

async function drainReceiptWrites(receiptWrites) {
  for (let round = 0; round < 5; round++) {
    const pending = receiptWrites.slice();
    await Promise.all(pending);
    await new Promise((resolve) => setImmediate(resolve));
    if (receiptWrites.length === pending.length) break;
  }
}

async function runFormalV2Writing(fixture, contextPackage, mocks) {
  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({
      content,
      rewritten: false,
      maxSimilarity: 0,
    }),
    saveDraftAndArtifacts: async () => {},
    logInfo: () => {},
    logWarn: () => {},
  });

  const streamRes = await graph.createChapterStream({
    novelId: fixture.novel.id,
    novelTitle: fixture.novel.title,
    chapter: {
      id: fixture.targetChapter.chapterId,
      title: fixture.targetChapter.title,
      order: fixture.targetChapter.order,
      targetWordCount: fixture.targetChapter.targetWordCount,
    },
    contextPackage,
    options: { provider: "offline_mock", model: mocks.modelName },
  });

  let draftText = "";
  for await (const chunk of streamRes.stream) {
    draftText += typeof chunk.content === "string" ? chunk.content : "";
  }
  const done = await streamRes.onDone(draftText);
  const finalContent = done?.finalContent ?? draftText;
  await drainReceiptWrites(mocks.receiptWrites);
  return { draftText, finalContent };
}

async function runDirectBaselineDraft(fixture, contextPackage, mocks) {
  const hardRules = (fixture.novel.constraints ?? []).map((c) => c.text).join("；");
  const visible = (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility !== "forbidden_future")
    .map((s) => `${s.title}：${s.excerpt}`)
    .join("\n");
  const messages = [
    { role: "system", content: `精简基线直接创作。硬约束：${hardRules}` },
    {
      role: "user",
      content: [
        `作品：${fixture.novel.title}`,
        `章节：${fixture.targetChapter.title}`,
        `目标：${fixture.targetChapter.objective}`,
        `可见前文：\n${visible}`,
        `上下文包摘要：\n${contextPackage.ragContext || ""}`,
        "请直接写出本章正文草稿，不要额外规划或验收。",
      ].join("\n"),
    },
  ];
  const text = flattenMessages(messages);
  const output = fixture.mockTransport.writerDraft.output;
  mocks.capturedCalls.push({
    idx: mocks.capturedCalls.length,
    kind: "invoke",
    stage: "direct_baseline_draft",
    attemptNumber: 1,
    model: mocks.modelName,
    promptChars: text.length,
    text,
    outputChars: output.length,
  });
  return { draftText: output, finalContent: output };
}

async function maybeProtectManualEdit(fixture, contentForBaseline) {
  if (!fixture.authorManualEdit) return null;
  const lifecycle = new ChapterLifecycleService();
  const baseline = contentForBaseline || "";
  await lifecycle.saveWorkingContent({
    novelId: fixture.novel.id,
    chapterId: fixture.targetChapter.chapterId,
    content: baseline,
    generationState: "drafted",
  });
  const r1Hash = hashChapterContent(baseline);
  await prisma.chapter.update({
    where: { id: fixture.targetChapter.chapterId },
    data: {
      content: fixture.authorManualEdit.content,
      authorProvenance: "human_edited",
      humanEditedAt: new Date(),
    },
  });
  try {
    await lifecycle.saveWorkingContent({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      content: "stale-candidate-write",
      generationState: "repaired",
      expectedContentHash: r1Hash,
    });
    return false;
  } catch (err) {
    return err instanceof ChapterContentVersionConflictError;
  }
}

async function runD1MiniColdRead(fixture, finalContent) {
  await prisma.chapter.update({
    where: { id: fixture.targetChapter.chapterId },
    data: { content: finalContent },
  });

  const coldReadCalls = [];
  const quote = (finalContent || "").slice(0, 18) || "本章开头";
  // D1-mini is capped at chapters 1–10; later chapters use the same independent-reader
  // entry with cumulative standalone cold read so Mode E still exercises the real path.
  const chapterOrder = fixture.targetChapter.order;
  const readerMode = chapterOrder <= 10 ? "d1_mini_cold_read" : "cumulative_chapter_read";

  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    const text = (messages || []).map((m) => String(m.content ?? "")).join("\n");
    coldReadCalls.push({ text, stage: readerMode });
    return {
      data: {
        understoodEvents: [fixture.targetChapter.objective],
        openQuestions: ["下一步会怎样？"],
        speculationsAndMisunderstandings: [],
        characterImpressions: [{ name: "主角", impression: "克制", likability: "neutral" }],
        memorableMoments: [{ summary: "章末行动", exactQuote: quote }],
        emotionalShift: "平稳推进",
        fatigueLevel: 3,
        fatigueReasons: [],
        continueReadingInterest: 70,
        continueReadingReason: "想看下一章如何承接",
        observations: [{ kind: "observed", statement: "承接前文", exactQuote: quote }],
        editorStructuralNotes: [],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    const result = await runIndependentReaderColdRead({
      novelId: fixture.novel.id,
      fromChapterOrder: chapterOrder,
      toChapterOrder: chapterOrder,
      persona: "target_reader",
      mode: readerMode,
      standaloneMode: true,
      allowStandaloneSingleChapter: true,
      includeCurveDiagnosis: false,
    });
    return {
      status: "completed_offline",
      mode: readerMode,
      requestedMode: "d1_mini_cold_read",
      fallbackReason: readerMode === "d1_mini_cold_read"
        ? null
        : "chapter_order_exceeds_d1_mini_range_1_10",
      liveModelVerified: false,
      chapterMemoryCount: result.chapterMemories?.length ?? 0,
      continueReadingInterest: result.chapterMemories?.[0]?.continueReadingInterest ?? null,
      coldReadCallCount: coldReadCalls.length,
      note: readerMode === "d1_mini_cold_read"
        ? "离线 D1-mini 冷读已接入；读感分数来自离线替身，不代表真实读者。"
        : "目标章超过 D1-mini 1–10 范围，已回退到独立读者 cumulative 单章冷读；读感分数来自离线替身。",
      raw: {
        strictZeroPlanningInput: result.strictZeroPlanningInput,
        continuityBlocked: result.continuityBlocked,
      },
    };
  } catch (err) {
    return {
      status: "failed",
      mode: readerMode,
      requestedMode: "d1_mini_cold_read",
      liveModelVerified: false,
      note: err instanceof Error ? err.message : String(err),
      coldReadCallCount: coldReadCalls.length,
    };
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  }
}

function applyLocalRevisionFromColdRead(finalContent, readerEvaluation) {
  if (readerEvaluation?.status !== "completed_offline") return finalContent;
  if (finalContent.includes("【作者择修】")) return finalContent;
  return `${finalContent}\n\n【作者择修】根据独立冷读反馈，收束本章行动线索并保留留白。`;
}

function visibleMarkerQueries(fixture) {
  return (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility !== "forbidden_future")
    .flatMap((s) => [s.marker, (s.excerpt || "").slice(0, 12)].filter(Boolean));
}

async function prepareAssembledContext(fixture, options = {}) {
  const prose = await runProseFirstLookup(fixture, {
    maxTokenBudget: options.maxTokenBudget ?? 2400,
    recentFullChapterCount: options.recentFullChapterCount ?? 1,
    distantSceneQueries: options.distantSceneQueries || visibleMarkerQueries(fixture),
  });
  const assemblyMeta = await assembleViaGenerationContextAssembler(fixture, {
    ragText: options.includeRagText === false ? "" : prose.selectedText,
    extraDistantSceneQueries: (fixture.sourceChapters ?? [])
      .filter((s) => s.visibility !== "forbidden_future" && s.marker)
      .map((s) => s.marker),
  });
  const contextPackage = assemblyMeta.ok && assemblyMeta.contextPackage
    ? mergeAssemblerWithFixtureGuards(assemblyMeta.contextPackage, fixture, {
      injectFutureLeak: Boolean(options.injectFutureLeak),
      proseEvidenceText: options.includeRagText === false ? "" : prose.selectedText,
    })
    : buildMinimalContextPackage(fixture, {
      injectFutureLeak: Boolean(options.injectFutureLeak),
      proseEvidenceText: options.includeRagText === false ? "" : prose.selectedText,
    });
  return { prose, assemblyMeta, contextPackage };
}

async function runModeStrategy(fixture, modeCode, options = {}) {
  const startedAt = Date.now();
  const mode = MODE_META[modeCode];
  if (!mode) throw new Error(`Unknown production mode: ${modeCode}`);

  await seedCaseInDb(fixture, { includeFutureChapters: false });
  const mocks = installOfflineMocks(fixture, options);

  const executedStages = [];
  let selectedMaterials = [];
  let omittedSteps = [];
  let omittedMaterials = [];
  let proseEvidence = null;
  let assemblyMeta = null;
  let planMeta = null;
  let readerEvaluation = {
    status: "未测",
    note: "本模式未执行独立读者冷读。",
  };
  let finalContent = "";
  let draftText = "";
  let manualEditProtected = null;
  let reusedFromModeB = false;
  let inheritedCallsFromModeB = [];

  try {
    if (modeCode === "A") {
      executedStages.push("minimal_context_build", "direct_baseline_draft");
      omittedSteps = [
        "formal_chapter_writing_graph",
        "context_assembly_full_v2",
        "writer_extend",
        "optional_review",
        "distant_prose_lookup",
        "d1_mini_cold_read",
      ];
      selectedMaterials = (fixture.sourceChapters ?? [])
        .filter((s) => s.visibility !== "forbidden_future")
        .map((s) => ({
          chapterId: s.chapterId,
          chapterOrder: s.order,
          mode: "fixture_visible",
          chars: (s.excerpt || "").length,
        }));
      const contextPackage = buildMinimalContextPackage(fixture, {
        injectFutureLeak: Boolean(options.injectFutureLeak),
      });
      const written = await runDirectBaselineDraft(fixture, contextPackage, mocks);
      draftText = written.draftText;
      finalContent = written.finalContent;
    } else if (modeCode === "B") {
      executedStages.push("standard_execution_plan", "f4_supporting_lookup", "generation_context_assembler");
      const standard = resolveStandardPlan(fixture);
      planMeta = standard;
      const prepared = await prepareAssembledContext(fixture, {
        injectFutureLeak: Boolean(options.injectFutureLeak),
        maxTokenBudget: 2400,
      });
      proseEvidence = {
        strategy: "supporting_lookup",
        selectedMaterials: prepared.prose.selectedMaterials,
        truncated: prepared.prose.truncated,
        usedTokens: prepared.prose.usedTokens,
        maxTokenBudget: prepared.prose.maxTokenBudget,
        incrementalCostStatus: "unknown",
      };
      selectedMaterials = prepared.prose.selectedMaterials;
      omittedMaterials = prepared.prose.omittedMaterials;
      assemblyMeta = prepared.assemblyMeta;
      executedStages.push(prepared.assemblyMeta.ok ? "assembler_ok" : "assembler_fallback_fixture");
      executedStages.push("writer_draft", "writer_extend");
      const written = await runFormalV2Writing(fixture, prepared.contextPackage, mocks);
      draftText = written.draftText;
      finalContent = written.finalContent;
      manualEditProtected = await maybeProtectManualEdit(fixture, finalContent);
    } else if (modeCode === "C") {
      executedStages.push("lightweight_execution_plan", "generation_context_assembler");
      const light = resolveLightweightPlan(fixture);
      planMeta = light;
      omittedSteps = [...light.omittedSteps];
      if (!omittedSteps.includes("context:rag_knowledge")) omittedSteps.push("context:rag_knowledge");
      if (!omittedSteps.includes("optional_deep_consistency_review")) {
        omittedSteps.push("optional_deep_consistency_review");
      }
      const prepared = await prepareAssembledContext(fixture, {
        injectFutureLeak: Boolean(options.injectFutureLeak),
        maxTokenBudget: 1600,
        includeRagText: false,
      });
      selectedMaterials = prepared.prose.selectedMaterials;
      omittedMaterials = [
        ...prepared.prose.omittedMaterials,
        { reason: "lightweight_plan_skipped_optional_rag_knowledge" },
      ];
      assemblyMeta = prepared.assemblyMeta;
      executedStages.push(prepared.assemblyMeta.ok ? "assembler_ok" : "assembler_fallback_fixture");
      executedStages.push("writer_draft", "writer_extend");
      const written = await runFormalV2Writing(fixture, prepared.contextPackage, mocks);
      draftText = written.draftText;
      finalContent = written.finalContent;
    } else if (modeCode === "D") {
      executedStages.push("standard_execution_plan", "f4_prose_first_lookup", "generation_context_assembler");
      const standard = resolveStandardPlan(fixture);
      planMeta = standard;
      const prepared = await prepareAssembledContext(fixture, {
        injectFutureLeak: Boolean(options.injectFutureLeak),
        maxTokenBudget: options.proseTokenBudget ?? 900,
        distantSceneQueries: visibleMarkerQueries(fixture),
      });
      proseEvidence = {
        strategy: "prose_first",
        selectedMaterials: prepared.prose.selectedMaterials,
        omittedMaterials: prepared.prose.omittedMaterials,
        truncated: prepared.prose.truncated,
        usedTokens: prepared.prose.usedTokens,
        maxTokenBudget: prepared.prose.maxTokenBudget,
        incrementalCostStatus: "unknown",
        note: "离线模式仅记录查证来源/截断/增量成本状态，不伪造实测费用。",
      };
      selectedMaterials = prepared.prose.selectedMaterials;
      omittedMaterials = prepared.prose.omittedMaterials;
      assemblyMeta = prepared.assemblyMeta;
      executedStages.push(prepared.assemblyMeta.ok ? "assembler_ok" : "assembler_fallback_fixture");
      executedStages.push("writer_draft", "writer_extend");
      const written = await runFormalV2Writing(fixture, prepared.contextPackage, mocks);
      draftText = written.draftText;
      finalContent = written.finalContent;
    } else if (modeCode === "E") {
      const upstreamDraft = options.reuseDraftFromModeB || null;
      const hasUpstreamDraft = Boolean(
        upstreamDraft
        && (upstreamDraft.finalContent || upstreamDraft.draftText),
      );

      if (hasUpstreamDraft) {
        // compare-modes passes Mode B output: only cold read + local revision.
        reusedFromModeB = true;
        draftText = upstreamDraft.draftText || upstreamDraft.finalContent || "";
        finalContent = upstreamDraft.finalContent || upstreamDraft.draftText || "";
        omittedSteps = [
          "formal_chapter_writing_graph",
          "writer_draft",
          "writer_extend",
          "generation_context_assembler",
        ];
        if (Array.isArray(upstreamDraft.selectedMaterials)) {
          selectedMaterials = upstreamDraft.selectedMaterials;
        }
        if (Array.isArray(upstreamDraft.omittedMaterials)) {
          omittedMaterials = upstreamDraft.omittedMaterials;
        }
        if (upstreamDraft.proseEvidence) proseEvidence = upstreamDraft.proseEvidence;
        if (upstreamDraft.assemblyMeta) assemblyMeta = upstreamDraft.assemblyMeta;
        if (upstreamDraft.planMeta) planMeta = upstreamDraft.planMeta;
        // Keep Mode B writing evidence separately — do not inflate Mode E transportCallCount/stages.
        inheritedCallsFromModeB = Array.isArray(upstreamDraft.capturedCalls)
          ? upstreamDraft.capturedCalls.slice()
          : [];
        executedStages.push("reuse_mode_b_draft");
      } else {
        // Standalone Mode E has no upstream B draft — generate locally and mark honestly.
        reusedFromModeB = false;
        executedStages.push(
          "standalone_mode_e_draft",
          "standard_execution_plan",
          "generation_context_assembler",
        );
        const standard = resolveStandardPlan(fixture);
        planMeta = standard;
        const prepared = await prepareAssembledContext(fixture, {
          injectFutureLeak: Boolean(options.injectFutureLeak),
          maxTokenBudget: 2400,
        });
        selectedMaterials = prepared.prose.selectedMaterials;
        omittedMaterials = prepared.prose.omittedMaterials;
        assemblyMeta = prepared.assemblyMeta;
        executedStages.push(prepared.assemblyMeta.ok ? "assembler_ok" : "assembler_fallback_fixture");
        executedStages.push("writer_draft", "writer_extend");
        const written = await runFormalV2Writing(fixture, prepared.contextPackage, mocks);
        draftText = written.draftText;
        finalContent = written.finalContent;
      }

      // Restore writing mocks before cold-read swaps the structured invoker.
      mocks.restore();
      executedStages.push("d1_mini_cold_read");
      readerEvaluation = await runD1MiniColdRead(fixture, finalContent);
      executedStages.push("author_local_revision");
      finalContent = applyLocalRevisionFromColdRead(finalContent, readerEvaluation);
      await prisma.chapter.update({
        where: { id: fixture.targetChapter.chapterId },
        data: { content: finalContent },
      });
    }
  } finally {
    // Idempotent: Mode E may restore early before cold read; exceptions must still restore.
    mocks.restore();
  }

  return finalizeModeResult({
    mode,
    startedAt,
    fixture,
    options,
    executedStages,
    selectedMaterials,
    omittedSteps,
    omittedMaterials,
    proseEvidence,
    assemblyMeta,
    planMeta,
    readerEvaluation,
    draftText,
    finalContent,
    manualEditProtected,
    reusedFromModeB,
    inheritedCallsFromModeB,
    capturedCalls: mocks.capturedCalls,
    alreadyRestored: true,
  });
}

function finalizeModeResult(input) {
  const {
    mode,
    startedAt,
    fixture,
    executedStages,
    selectedMaterials,
    omittedSteps,
    omittedMaterials,
    proseEvidence,
    assemblyMeta,
    planMeta,
    readerEvaluation,
    draftText,
    finalContent,
    manualEditProtected,
    reusedFromModeB,
    inheritedCallsFromModeB = [],
    capturedCalls,
  } = input;

  return {
    mode: mode.code,
    modeName: mode.name,
    estimatedRelativeBudget: mode.estimatedRelativeBudget,
    durationMs: Date.now() - startedAt,
    executedStages,
    // Only Mode E's own transport calls — inherited Mode B calls stay in inheritedCallsFromModeB.
    transportCallCount: capturedCalls.length,
    stages: capturedCalls.map((c) => ({
      index: c.idx,
      stage: c.stage,
      kind: c.kind,
      attemptNumber: c.attemptNumber,
      promptChars: c.promptChars,
      outputChars: c.outputChars,
      model: c.model,
    })),
    selectedMaterials,
    omittedSteps,
    omittedMaterials,
    proseEvidence,
    assembly: assemblyMeta
      ? {
        ok: assemblyMeta.ok,
        selectedGroups: assemblyMeta.selectedGroups || [],
        error: assemblyMeta.error || null,
      }
      : null,
    executionPlan: planMeta
      ? {
        strategyName: planMeta.validated.effectivePlan.strategyName,
        planningDepth: planMeta.validated.effectivePlan.planningDepth,
        reviewScope: planMeta.validated.effectivePlan.reviewScope,
        maxModelCalls: planMeta.validated.effectivePlan.budget.maxModelCalls,
        approved: planMeta.validated.approved,
        omittedSteps: planMeta.omittedSteps || omittedSteps,
      }
      : null,
    readerEvaluation,
    reusedFromModeB,
    inheritedCallsFromModeB,
    draftText,
    samplePreview: finalContent,
    finalContent,
    manualEditProtected,
    capturedCalls,
    cost: {
      status: "unknown",
      currency: null,
      estimatedUsd: null,
      note: "离线模拟传输不产生线上计费，成本记为未知。",
    },
    liveModelVerified: false,
    evalCode: fixture.evalCode,
    caseId: fixture.caseId,
  };
}

module.exports = {
  MODE_META,
  installOfflineMocks,
  runModeStrategy,
  runFormalV2Writing,
  runDirectBaselineDraft,
  runD1MiniColdRead,
  applyLocalRevisionFromColdRead,
  maybeProtectManualEdit,
  mergeAssemblerWithFixtureGuards,
};
