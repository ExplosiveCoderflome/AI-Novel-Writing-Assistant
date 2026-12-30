"use strict";

const crypto = require("node:crypto");
const { ENDING_VARIANTS, redactSecrets } = require("./manifest.cjs");
const { sha256 } = require("./blindExport.cjs");
const {
  getFixtureAuthorPreferences,
  getFixtureDistantQueries,
} = require("./fixtureProfiles.cjs");
const {
  resolveLiveApiKey,
  seedNativeKernelCase,
  runArmViaNativeKernel,
} = require("./nativeAdapter.cjs");

function configureLiveProviderInMemory(config, localTransport) {
  if (localTransport) return;
  const factory = require("../../../../dist/llm/factory.js");
  const { resolveProviderBaseUrl } = require("../../../../dist/llm/providers.js");
  const apiKey = resolveLiveApiKey(config);
  const baseURL = config.baseUrl || resolveProviderBaseUrl(config.provider);
  factory.setProviderSecretCache(config.provider, {
    key: apiKey,
    model: config.model,
    baseURL,
    authMode: config.provider === "anthropic" ? "x-api-key" : "bearer",
    reasoningEnabled: false,
  });
}

/**
 * 1.3A: Direct baseline drafting using registered PromptAsset
 * `novel.chapter.direct_baseline_writer@v1` with identical model, frozen preceding prose,
 * author intent, and hard constraints — zero V2 planning/review/reader stages.
 */
async function runArmADirectBaseline({
  db,
  fixture,
  config,
  budgetController,
  setCurrentArm,
  localTransport,
}) {
  const { runTextPrompt } = require("../../../../dist/prompting/core/promptRunner.js");
  const { directBaselineWriterPrompt } = require("../../../../dist/prompting/prompts/novel/directBaselineWriter.prompts.js");
  const { withModelRequestGuard } = require("../../../../dist/platform/llm/retries/RequestBudget.js");
  const { runWithInvocationUsageObserver } = require("../../../../dist/platform/llm/usage/index.js");
  const { runWithLlmUsageTracking } = require("../../../../dist/llm/usageTracking.js");

  setCurrentArm("A");
  const runId = `live-eval-${fixture.evalCode.toLowerCase()}-a-${crypto.randomBytes(4).toString("hex")}`;
  const variant = ENDING_VARIANTS[config.endingVariant] || ENDING_VARIANTS.default;
  const effectiveTargetWords = config.targetWordCount || fixture.targetChapter.targetWordCount || 800;

  configureLiveProviderInMemory(config, localTransport);

  const visibleSources = (fixture.sourceChapters || [])
    .filter((s) => s.visibility !== "forbidden_future")
    .sort((a, b) => a.order - b.order);
  const hardConstraints = (fixture.novel.constraints || []).map((c) => c.text);
  const authorPreferences = getFixtureAuthorPreferences(fixture);

  const promptInput = {
    novelTitle: fixture.novel.title,
    genre: fixture.genre || null,
    chapterOrder: fixture.targetChapter.order,
    chapterTitle: fixture.targetChapter.title,
    objective: [
      fixture.targetChapter.objective,
      ...(variant.extraMustHit || []),
    ].join("；"),
    targetWordCount: effectiveTargetWords,
    hardConstraints,
    endingPreference: variant.endingHookPreference || null,
    allowedPrecedingProse: visibleSources.map((s) => ({
      order: s.order,
      title: s.title,
      content: s.excerpt || "",
    })),
    authorPreferences,
  };

  let finalContent = "";
  let errorMessage = null;
  try {
    const res = await withModelRequestGuard(
      () => budgetController.beforePhysicalRequest(),
      () => runWithInvocationUsageObserver(
        (record) => budgetController.observeUsage(record),
        () => runWithLlmUsageTracking(
          { directorNextRunId: runId, novelId: `${fixture.novel.id}-a`, stage: "direct_baseline_draft" },
          () => runTextPrompt({
            asset: directBaselineWriterPrompt,
            promptInput,
            options: {
              provider: config.provider,
              model: config.model,
              temperature: config.temperature,
              maxTokens: config.maxOutputTokensPerCall,
              stage: "direct_baseline_draft",
              triggerReason: "writing_eval_mode_a_direct_baseline",
            },
          }),
        ),
      ),
    );
    finalContent = String(res.output || "").trim();
  } catch (err) {
    budgetController.markInFlightFailure(err);
    errorMessage = redactSecrets(err instanceof Error ? err.message : String(err));
  }

  return {
    arm: "A",
    runId,
    novelId: `${fixture.novel.id}-a`,
    chapterId: `${fixture.novel.id}-a-ch-${fixture.targetChapter.order}`,
    endingVariant: config.endingVariant,
    endingHookPreference: variant.endingHookPreference,
    status: errorMessage ? "failed" : (finalContent ? "completed" : "failed"),
    outcomeStatus: errorMessage ? "error" : "completed",
    outcomeReason: errorMessage ? "direct_baseline_failed" : null,
    error: errorMessage,
    executedStages: errorMessage ? [] : ["direct_baseline_draft"],
    skippedStages: [
      { stage: "chapter_execution_contract", reason: "omitted_by_mode_a_direct_baseline" },
      { stage: "chapter_plan", reason: "omitted_by_mode_a_direct_baseline" },
      { stage: "accept", reason: "omitted_by_mode_a_direct_baseline" },
      { stage: "repair", reason: "omitted_by_mode_a_direct_baseline" },
      { stage: "verify", reason: "omitted_by_mode_a_direct_baseline" },
      { stage: "reconcile", reason: "omitted_by_mode_a_direct_baseline" },
      { stage: "independent_reader", reason: "omitted_by_mode_a_direct_baseline" },
    ],
    omittedSteps: [
      "chapter_execution_contract",
      "chapter_plan",
      "accept",
      "repair",
      "verify",
      "reconcile",
      "independent_reader",
    ],
    materialsDelivered: {
      precedingChapterOrders: visibleSources.map((s) => s.order),
      hardConstraintCount: hardConstraints.length,
      authorPreferenceCount: authorPreferences.length,
      endingPreferenceApplied: Boolean(variant.endingHookPreference),
      excludedDirectorPlanning: true,
    },
    repairTriggered: false,
    draftContent: finalContent,
    finalContent,
    acceptance: null,
    candidateAcceptance: null,
    selectedBranch: "direct_baseline",
    prompts: budgetController.getPromptsForArm("A"),
  };
}

/**
 * 1.3C: Fixed lightweight director — identical input/model/facts/targetWordCount as B,
 * explicitly omits auto-repair (`detect_only`), verify, and reconcile while retaining
 * prepare, draft, necessary acceptance, write protection, and commit.
 */
async function runArmCLightweight({
  db,
  fixture,
  config,
  budgetController,
  setCurrentArm,
  localTransport,
}) {
  const result = await runArmViaNativeKernel({
    db,
    fixture,
    arm: "C",
    config: {
      ...config,
      allowRepair: false,
      skipReconcile: true,
    },
    budgetController,
    setCurrentArm,
    localTransport,
    profileMutator: (unitRequest) => {
      unitRequest.profile.repair.mode = "detect_only";
      unitRequest.profile.stages = ["prepare", "draft", "accept", "commit"];
      unitRequest.profile.reconcile = "deferred";
    },
  });

  return {
    ...result,
    omittedSteps: [
      "repair(auto_repair_disabled:detect_only)",
      "verify",
      "reconcile",
    ],
    lightweightContract: {
      sameModelAsB: true,
      sameTargetWordCountAsB: true,
      sameFactsAndConstraintsAsB: true,
      retainedNecessaryAcceptanceAndWriteProtection: true,
    },
  };
}

/**
 * 1.3D: Prose-first historical lookup — only changes B's preceding-prose lookup strategy
 * via F4 `lookupScopedProseEvidence` under an explicit token budget, with full traceability
 * from query -> recall -> selection -> truncation -> sent prompt -> final prose citations.
 */
async function runArmDProseFirst({
  db,
  fixture,
  config,
  budgetController,
  setCurrentArm,
  localTransport,
}) {
  const { lookupScopedProseEvidence } = require("../../../../dist/services/novel/context/proseEvidenceLookup.js");
  const queries = getFixtureDistantQueries(fixture);
  const proseBudget = Number.isInteger(config.proseLookupBudget) && config.proseLookupBudget > 0
    ? config.proseLookupBudget
    : 1800;

  let lookupSnapshot = null;

  const result = await runArmViaNativeKernel({
    db,
    fixture,
    arm: "D",
    config,
    budgetController,
    setCurrentArm,
    localTransport,
    extraDistantProseQueries: queries,
    afterSeedHook: async (seeded) => {
      const lookup = await lookupScopedProseEvidence({
        scope: {
          novelId: seeded.novelId,
          asOfChapter: seeded.chapterOrder,
          boundary: "before",
          perspective: "reader",
          purpose: "live_eval_mode_d_prose_first",
        },
        distantSceneQueries: queries,
        recentFullChapterCount: 2,
        maxTokenBudget: proseBudget,
        maxMatchesPerChapter: 2,
        includeHardWorldRules: false,
      });

      lookupSnapshot = {
        strategy: "prose_first_f4",
        tokenBudget: proseBudget,
        usedTokens: lookup.usedTokens ?? null,
        queries,
        recalledCount: (lookup.excerpts || []).length,
        selectedExcerpts: (lookup.excerpts || []).map((ex) => ({
          chapterId: ex.chapterId,
          chapterOrder: ex.chapterOrder,
          chapterTitle: ex.chapterTitle,
          mode: ex.mode,
          chars: (ex.text || "").length,
          truncated: Boolean(ex.truncated),
          preview: String(ex.text || "").slice(0, 80),
          fullText: String(ex.text || ""),
        })),
        omittedReasons: lookup.missingReasons || [],
        truncated: (lookup.excerpts || []).some((e) => e.truncated)
          || (lookup.missingReasons || []).some((r) => String(r).includes("预算")),
        containsForbiddenFuture: (lookup.excerpts || []).some((ex) => (
          (fixture.sourceChapters || []).some((s) => s.visibility === "forbidden_future" && s.order === ex.chapterOrder)
        )),
      };
    },
  });

  // Trace whether recalled excerpts were actually delivered in the sent draft prompt
  // and whether key prose phrases/details appear in the final manuscript.
  const draftPromptText = (result.prompts || [])
    .filter((p) => p.promptId === "novel.chapter.writer")
    .flatMap((p) => (p.messages || []).map((m) => String(m.content || "")))
    .join("\n");
  const finalProse = result.finalContent || "";

  const proseLookupTrace = lookupSnapshot
    ? {
        ...lookupSnapshot,
        selectedExcerpts: lookupSnapshot.selectedExcerpts.map(({ fullText, ...meta }) => {
          const probe = fullText.replace(/\[[A-Z0-9_]+\]/g, "").trim().slice(0, 16);
          return {
            ...meta,
            deliveredInDraftPrompt: Boolean(probe && draftPromptText.includes(probe)),
            probeSample: probe,
          };
        }),
        citedQueryHintsInFinalProse: queries.filter((q) => q.length >= 2 && !/^[A-Z0-9_]+$/.test(q) && finalProse.includes(q)),
      }
    : null;

  return {
    ...result,
    proseLookupTrace,
  };
}

function parseESelectionSpec(raw) {
  const text = String(raw || "pending").trim().toLowerCase();
  if (text === "pending") return { mode: "pending", indices: [] };
  if (text === "keep_original") return { mode: "keep_original", indices: [] };
  if (text === "accept_all") return { mode: "accept_all", indices: [] };
  if (text.startsWith("indices:")) {
    const indices = text.slice("indices:".length)
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 0);
    return { mode: "indices", indices };
  }
  return { mode: "pending", indices: [] };
}

/**
 * 1.3E: Independent reader cold-read (D1) + author-selected real second-draft revision (D7).
 * - Copies upstream B manuscript and enforces exact SHA-256 fingerprint match.
 * - Never appends static tail notes and never rewrites without explicit author selection.
 * - Reports upstream B cost, E incremental cost, and combined B+E cost (B counted once).
 */
async function runArmEReaderRevision({
  db,
  fixture,
  config,
  budgetController,
  setCurrentArm,
  upstreamBResult,
  localTransport,
}) {
  const { runIndependentReaderColdRead } = require("../../../../dist/services/novel/reader/IndependentReaderService.js");
  const {
    generateSecondDraftPlan,
    applySecondDraftProposals,
  } = require("../../../../dist/services/novel/editing/SecondDraftService.js");
  const { withModelRequestGuard } = require("../../../../dist/platform/llm/retries/RequestBudget.js");
  const { runWithInvocationUsageObserver } = require("../../../../dist/platform/llm/usage/index.js");
  const { runWithLlmUsageTracking } = require("../../../../dist/llm/usageTracking.js");

  setCurrentArm("E");
  const runId = `live-eval-${fixture.evalCode.toLowerCase()}-e-${crypto.randomBytes(4).toString("hex")}`;

  if (!upstreamBResult || !upstreamBResult.finalContent || !upstreamBResult.finalContent.trim()) {
    return {
      arm: "E",
      runId,
      status: "failed",
      outcomeStatus: "missing_upstream_b",
      outcomeReason: "E 组必须基于同轮已完成的 B/B1/B0 终稿副本执行，但上游终稿不可用。",
      error: "missing_upstream_b_manuscript",
      executedStages: [],
      skippedStages: [
        { stage: "d1_independent_reader", reason: "missing_upstream_b" },
        { stage: "d7_second_draft_revision", reason: "missing_upstream_b" },
      ],
      draftContent: "",
      finalContent: "",
      prompts: [],
    };
  }

  configureLiveProviderInMemory(config, localTransport);

  const sourceProse = String(upstreamBResult.finalContent);
  const upstreamSha = sha256(sourceProse.replace(/\r\n/g, "\n"));

  const seeded = await seedNativeKernelCase(db, {
    fixture,
    arm: "E",
    endingVariant: config.endingVariant,
    runId,
    targetWordCount: config.targetWordCount,
  });

  // Copy exact upstream B manuscript into E's isolated target chapter and verify fingerprint!
  await db.chapter.update({
    where: { id: seeded.chapterId },
    data: {
      content: sourceProse,
      chapterStatus: "completed",
      generationState: "approved",
    },
  });
  const verifiedRow = await db.chapter.findUniqueOrThrow({
    where: { id: seeded.chapterId },
    select: { content: true },
  });
  const copiedSha = sha256(String(verifiedRow.content || "").replace(/\r\n/g, "\n"));
  if (copiedSha !== upstreamSha) {
    throw new Error(`Mode E starting manuscript fingerprint mismatch: expected=${upstreamSha}, actual=${copiedSha}`);
  }

  const executedStages = ["copy_upstream_b_manuscript"];
  const skippedStages = [];
  const selection = parseESelectionSpec(config.eSelection);
  const readerMode = seeded.chapterOrder <= 10 ? "d1_mini_cold_read" : "cumulative_chapter_read";

  let readerResult = null;
  let errorMessage = null;
  try {
    readerResult = await withModelRequestGuard(
      () => budgetController.beforePhysicalRequest(),
      () => runWithInvocationUsageObserver(
        (record) => budgetController.observeUsage(record),
        () => runWithLlmUsageTracking(
          { directorNextRunId: runId, novelId: seeded.novelId, chapterId: seeded.chapterId, stage: "independent_reader" },
          () => runIndependentReaderColdRead({
            novelId: seeded.novelId,
            fromChapterOrder: seeded.chapterOrder,
            toChapterOrder: seeded.chapterOrder,
            persona: "target_reader",
            mode: readerMode,
            standaloneMode: true,
            allowStandaloneSingleChapter: true,
            includeCurveDiagnosis: false,
            provider: config.provider,
            model: config.model,
          }),
        ),
      ),
    );
    executedStages.push("d1_independent_reader");
  } catch (err) {
    budgetController.markInFlightFailure(err);
    errorMessage = redactSecrets(err instanceof Error ? err.message : String(err));
  }

  const readerMemory = readerResult?.chapterMemories?.[0] || null;
  const readerEvaluation = readerResult
    ? {
        status: localTransport ? "completed_local_double" : "completed_live",
        mode: readerMode,
        strictZeroPlanningInput: Boolean(readerResult.strictZeroPlanningInput),
        continueReadingInterest: readerMemory?.continueReadingInterest ?? null,
        fatigueLevel: readerMemory?.fatigueLevel ?? null,
        openQuestions: readerMemory?.openQuestions ?? [],
        understoodEvents: readerMemory?.understoodEvents ?? [],
        observations: readerMemory?.observations ?? [],
      }
    : {
        status: "failed",
        mode: readerMode,
        error: errorMessage,
      };

  const buildCostAttribution = () => {
    const summary = budgetController.getSummary();
    const upstreamBucket = summary.byArm[upstreamBResult.arm] || { actualTokens: 0, actualCost: 0, requestsStarted: 0 };
    const eBucket = summary.byArm.E || { actualTokens: 0, actualCost: 0, requestsStarted: 0 };
    return {
      upstreamArm: upstreamBResult.arm,
      upstreamB: {
        requests: upstreamBucket.requestsStarted,
        actualTokens: upstreamBucket.actualTokens,
        actualCost: upstreamBucket.actualCost,
      },
      eIncremental: {
        requests: eBucket.requestsStarted,
        actualTokens: eBucket.actualTokens,
        actualCost: eBucket.actualCost,
      },
      combinedBPlusE: {
        requests: upstreamBucket.requestsStarted + eBucket.requestsStarted,
        actualTokens: upstreamBucket.actualTokens + eBucket.actualTokens,
        actualCost: Number((upstreamBucket.actualCost + eBucket.actualCost).toFixed(8)),
        note: "组合成本中上游 B 仅计入一次，叠加 E 的独立读者冷读与二稿改写增量。",
      },
      currency: summary.currency,
    };
  };

  if (errorMessage) {
    return {
      arm: "E",
      runId,
      novelId: seeded.novelId,
      chapterId: seeded.chapterId,
      endingVariant: config.endingVariant,
      upstreamArm: upstreamBResult.arm,
      upstreamFinalSha256: upstreamSha,
      copiedStartSha256: copiedSha,
      upstreamFingerprintMatch: true,
      status: "failed",
      outcomeStatus: "reader_failed",
      outcomeReason: errorMessage,
      error: errorMessage,
      executedStages,
      skippedStages: [{ stage: "d7_second_draft_revision", reason: "d1_reader_failed" }],
      readerEvaluation,
      authorDecision: selection.mode,
      draftContent: sourceProse,
      finalContent: "",
      costAttribution: buildCostAttribution(),
      prompts: budgetController.getPromptsForArm("E"),
    };
  }

  // 1.3.3: When author has NOT made a selection yet, halt cleanly in awaiting_author_selection.
  if (selection.mode === "pending") {
    skippedStages.push({
      stage: "d7_second_draft_revision",
      reason: "awaiting_author_selection(pass --e-selection accept_all|keep_original|indices:0,1)",
    });
    return {
      arm: "E",
      runId,
      novelId: seeded.novelId,
      chapterId: seeded.chapterId,
      endingVariant: config.endingVariant,
      upstreamArm: upstreamBResult.arm,
      upstreamFinalSha256: upstreamSha,
      copiedStartSha256: copiedSha,
      upstreamFingerprintMatch: true,
      status: "awaiting_author_selection",
      outcomeStatus: "awaiting_author_selection",
      outcomeReason: "已完成独立读者冷读，等待作者选择采纳反馈或保留原稿。",
      error: null,
      executedStages,
      skippedStages,
      readerEvaluation,
      authorDecision: "pending",
      revisionDetails: null,
      draftContent: sourceProse,
      finalContent: "",
      costAttribution: buildCostAttribution(),
      prompts: budgetController.getPromptsForArm("E"),
    };
  }

  // Author explicitly decided to keep B's original manuscript unchanged (1.3E allows keeping all!).
  if (selection.mode === "keep_original") {
    skippedStages.push({
      stage: "d7_second_draft_revision",
      reason: "author_selected_keep_original",
    });
    return {
      arm: "E",
      runId,
      novelId: seeded.novelId,
      chapterId: seeded.chapterId,
      endingVariant: config.endingVariant,
      upstreamArm: upstreamBResult.arm,
      upstreamFinalSha256: upstreamSha,
      copiedStartSha256: copiedSha,
      upstreamFingerprintMatch: true,
      status: "completed",
      outcomeStatus: "completed",
      outcomeReason: "作者审阅独立读者反馈后选择全部保留原稿。",
      error: null,
      executedStages,
      skippedStages,
      readerEvaluation,
      authorDecision: "keep_original",
      revisionDetails: {
        proposalCount: 0,
        selectedProposalIds: [],
        appliedIds: [],
        skippedIds: [],
        undoReceipt: null,
        proseChanged: false,
      },
      draftContent: sourceProse,
      finalContent: sourceProse,
      costAttribution: buildCostAttribution(),
      prompts: budgetController.getPromptsForArm("E"),
    };
  }

  // Author selected revision: run real D7 SecondDraftService (`generateSecondDraftPlan` + `applySecondDraftProposals`).
  let plan = null;
  let applyResult = null;
  let finalContent = sourceProse;
  try {
    plan = await withModelRequestGuard(
      () => budgetController.beforePhysicalRequest(),
      () => runWithInvocationUsageObserver(
        (record) => budgetController.observeUsage(record),
        () => runWithLlmUsageTracking(
          { directorNextRunId: runId, novelId: seeded.novelId, chapterId: seeded.chapterId, stage: "second_draft_plan" },
          () => generateSecondDraftPlan({
            novelId: seeded.novelId,
            fromChapterOrder: seeded.chapterOrder,
            toChapterOrder: seeded.chapterOrder,
            passes: ["structure", "language"],
            provider: config.provider,
            model: config.model,
          }),
        ),
      ),
    );
    executedStages.push("d7_second_draft_plan");

    const proposals = plan?.proposals || [];
    const selectedProposals = selection.mode === "accept_all"
      ? proposals
      : proposals.filter((_, idx) => selection.indices.includes(idx));
    const excludedIds = proposals
      .filter((p) => !selectedProposals.some((sel) => sel.proposalId === p.proposalId))
      .map((p) => p.proposalId);

    if (selectedProposals.length > 0) {
      applyResult = await applySecondDraftProposals({
        novelId: seeded.novelId,
        proposals,
        excludeProposalIds: excludedIds,
        label: `writing-eval-e-${fixture.evalCode}`,
      });
      executedStages.push("d7_second_draft_apply");
      const updated = await db.chapter.findUniqueOrThrow({
        where: { id: seeded.chapterId },
        select: { content: true },
      });
      finalContent = String(updated.content || sourceProse);
    } else {
      skippedStages.push({
        stage: "d7_second_draft_apply",
        reason: proposals.length === 0 ? "no_proposals_generated" : "no_matching_selected_indices",
      });
    }
  } catch (err) {
    budgetController.markInFlightFailure(err);
    errorMessage = redactSecrets(err instanceof Error ? err.message : String(err));
  }

  return {
    arm: "E",
    runId,
    novelId: seeded.novelId,
    chapterId: seeded.chapterId,
    endingVariant: config.endingVariant,
    upstreamArm: upstreamBResult.arm,
    upstreamFinalSha256: upstreamSha,
    copiedStartSha256: copiedSha,
    upstreamFingerprintMatch: true,
    status: errorMessage ? "failed" : "completed",
    outcomeStatus: errorMessage ? "revision_failed" : "completed",
    outcomeReason: errorMessage || null,
    error: errorMessage,
    executedStages,
    skippedStages,
    readerEvaluation,
    authorDecision: selection.mode,
    revisionDetails: {
      planId: plan?.planId || null,
      proposalCount: plan?.proposals?.length || 0,
      proposals: (plan?.proposals || []).map((p) => ({
        proposalId: p.proposalId,
        pass: p.pass,
        priority: p.priority,
        chapterOrder: p.chapterOrder,
        reason: p.reason,
        targetQuote: p.targetQuote,
        replacementText: p.replacementText,
      })),
      appliedIds: applyResult?.appliedIds || [],
      skippedIds: applyResult?.skippedIds || [],
      failedItems: applyResult?.failedItems || [],
      undoReceipt: applyResult?.undoReceipt || null,
      proseChanged: finalContent !== sourceProse,
      beforeSha256: upstreamSha,
      afterSha256: sha256(finalContent.replace(/\r\n/g, "\n")),
    },
    draftContent: sourceProse,
    finalContent,
    costAttribution: buildCostAttribution(),
    prompts: budgetController.getPromptsForArm("E"),
  };
}

module.exports = {
  runArmADirectBaseline,
  runArmCLightweight,
  runArmDProseFirst,
  runArmEReaderRevision,
  parseESelectionSpec,
};
