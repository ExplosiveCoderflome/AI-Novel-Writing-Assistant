"use strict";

const { lookupScopedProseEvidence } = require("../../../dist/services/novel/context/proseEvidenceLookup.js");
const {
  GenerationContextAssembler,
} = require("../../../dist/services/novel/runtime/GenerationContextAssembler.js");
const { ragServices } = require("../../../dist/services/rag/index.js");
const {
  LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN,
  STANDARD_CHAPTER_EXECUTION_PLAN,
  validateAndNormalizeChapterExecutionPlan,
} = require("../../../dist/services/novel/runtime/executionPlanGuard.js");

function flattenMessages(messages) {
  return (messages ?? [])
    .map((m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "")))
    .join("\n---\n");
}

function buildMinimalContextPackage(fixture, { injectFutureLeak = false, proseEvidenceText = "" } = {}) {
  const visibleSources = (fixture.sourceChapters ?? []).filter((item) => item.visibility !== "forbidden_future");
  const forbiddenSources = (fixture.sourceChapters ?? []).filter((item) => item.visibility === "forbidden_future");
  const primarySource = visibleSources[0] ?? { title: "前章", excerpt: "" };
  const hardRules = (fixture.novel.constraints ?? []).map((c) => c.text);
  const hardRuleText = hardRules.join("；");
  const ragParts = visibleSources.map((s) => `${s.title}：${s.excerpt}`);
  if (proseEvidenceText) ragParts.push(proseEvidenceText);
  if (injectFutureLeak && forbiddenSources[0]) {
    ragParts.push(`LEAKED_TEST_ONLY:${forbiddenSources[0].excerpt}`);
  }
  const ragContext = ragParts.join("\n");

  return {
    chapter: {
      id: fixture.targetChapter.chapterId,
      title: fixture.targetChapter.title,
      order: fixture.targetChapter.order,
      targetWordCount: fixture.targetChapter.targetWordCount,
      expectation: fixture.targetChapter.objective,
    },
    ragContext,
    continuation: {
      enabled: false,
      sourceType: null,
      sourceId: null,
      sourceTitle: "",
      systemRule: "",
      humanBlock: "",
      antiCopyCorpus: [],
    },
    chapterWriteContext: {
      bookTitle: fixture.novel.title,
      writingLanguage: fixture.novel.writingLanguage,
      productionFoundationPrompt: hardRuleText,
      chapterMission: {
        chapterOrder: fixture.targetChapter.order,
        chapterTitle: fixture.targetChapter.title,
        objective: fixture.targetChapter.objective,
        expectation: fixture.targetChapter.objective,
        planRole: "transition",
        targetWordCount: fixture.targetChapter.targetWordCount,
        mustAvoid: hardRules,
        mustAdvance: [fixture.targetChapter.objective],
        mustPreserve: hardRules,
        riskNotes: hardRules,
        hookTarget: "自然承接并保留后续行动线索",
      },
      bookContract: {
        title: fixture.novel.title,
        genre: fixture.genre,
        sellingPoint: fixture.genre,
        first30ChapterPromise: hardRuleText,
        narrativePov: "limited-third-person",
        readingPromise: hardRuleText,
        protagonistFantasy: fixture.targetChapter.objective,
        coreSellingPoint: fixture.genre,
        chapter3Payoff: "",
        chapter10Payoff: "",
        chapter30Payoff: "",
        escalationLadder: "",
        relationshipMainline: "",
        activeMilestonePayoffs: [],
      },
      participants: [
        {
          id: `${fixture.novel.id}-protagonist`,
          name: fixture.businessSpec?.protagonistName || "主角",
          role: "主角",
          currentGoal: fixture.targetChapter.objective,
          currentState: primarySource.excerpt,
          personality: "克制",
        },
      ],
      openConflictSummaries: [],
      payoffDirectives: [],
      recentChapterSummaries: ragParts,
      previousChapterTail: primarySource.excerpt,
      previousChapterContent: null,
      ragFacts: ragParts,
      characterHardFacts: [
        {
          name: fixture.businessSpec?.protagonistName || "主角",
          role: "主角",
          currentState: primarySource.excerpt,
          prohibitions: hardRules,
        },
      ],
      characterBehaviorGuides: [],
      activeRelationStages: [],
      pendingCandidateGuards: [],
      worldRules: hardRules,
      styleConstraints: hardRules,
      continuationConstraints: [],
      completedMilestones: [],
      recentScenePatterns: [],
      volumeWindow: null,
      styleContract: null,
      ledgerSummary: null,
      ledgerUrgentItems: [],
      ledgerOverdueItems: [],
      ledgerPendingItems: [],
      characterResourceContext: null,
      characterDynamics: null,
      protectedSecrets: forbiddenSources.map((s) => `不得提前揭露第${s.order}章内容`),
      chapterBoundary: {
        exclusiveEvent: fixture.targetChapter.objective,
        entryState: primarySource.excerpt,
        endingState: fixture.targetChapter.objective,
        nextChapterEntryState: "延续本章结果",
        allowedRevealLevel: 1,
        doNotCross: hardRules,
        protectedReveals: forbiddenSources.map((s) => `第${s.order}章未发生内容`),
      },
      chapterStateGoal: {
        summary: fixture.targetChapter.objective,
        targetConflicts: [],
        targetRelationships: [],
        targetPayoffs: hardRules,
        stateChanges: [fixture.targetChapter.objective],
      },
      distantProseEvidence: proseEvidenceText ? [proseEvidenceText] : [],
    },
  };
}

function listOmittedSteps(standardPlan, lightPlan) {
  const omitted = [];
  const lightKinds = new Set((lightPlan.contextRequirements || []).map((r) => r.kind));
  for (const req of standardPlan.contextRequirements || []) {
    if (!lightKinds.has(req.kind)) {
      omitted.push(`context:${req.kind}`);
    }
  }
  if (standardPlan.planningDepth !== lightPlan.planningDepth) {
    omitted.push(`planning:${standardPlan.planningDepth}->${lightPlan.planningDepth}`);
  }
  if (standardPlan.reviewScope !== lightPlan.reviewScope) {
    omitted.push(`review:${standardPlan.reviewScope}->${lightPlan.reviewScope}`);
  }
  if ((standardPlan.budget?.maxModelCalls || 0) > (lightPlan.budget?.maxModelCalls || 0)) {
    omitted.push(`budget:maxModelCalls_${standardPlan.budget.maxModelCalls}->${lightPlan.budget.maxModelCalls}`);
  }
  if ((standardPlan.budget?.maxTotalChapterTokens || 0) > (lightPlan.budget?.maxTotalChapterTokens || 0)) {
    omitted.push(`budget:maxTotalChapterTokens_${standardPlan.budget.maxTotalChapterTokens}->${lightPlan.budget.maxTotalChapterTokens}`);
  }
  return omitted;
}

function buildGuardContext(fixture) {
  return {
    novelId: fixture.novel.id,
    chapterId: fixture.targetChapter.chapterId,
    chapterOrder: fixture.targetChapter.order,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 1,
    expectedDirectorEpoch: 1,
    isManualLocked: false,
    hasHumanEdits: Boolean(fixture.authorManualEdit),
    authorizedTokenCap: 60_000,
    authorizedModelCallCap: 6,
    allowModelSwitch: false,
  };
}

async function runProseFirstLookup(fixture, options = {}) {
  const maxTokenBudget = options.maxTokenBudget ?? 1800;
  const visible = (fixture.sourceChapters ?? []).filter((s) => s.visibility !== "forbidden_future");
  const queries = [
    ...(options.distantSceneQueries || []),
    ...visible.map((s) => s.marker).filter(Boolean),
    ...visible.map((s) => (s.excerpt || "").slice(0, 24)).filter(Boolean),
  ].filter(Boolean);

  const result = await lookupScopedProseEvidence({
    scope: {
      novelId: fixture.novel.id,
      asOfChapter: fixture.targetChapter.order,
      boundary: "before",
      perspective: "reader",
      purpose: "writing_eval_prose_first",
    },
    distantSceneQueries: queries,
    recentFullChapterCount: options.recentFullChapterCount ?? 1,
    maxTokenBudget,
    maxMatchesPerChapter: 2,
    includeHardWorldRules: false,
  });

  const selected = (result.excerpts || []).map((ex) => ({
    chapterId: ex.chapterId,
    chapterOrder: ex.chapterOrder,
    mode: ex.mode,
    chars: (ex.text || "").length,
    truncated: Boolean(ex.truncated),
  }));
  const selectedText = (result.excerpts || []).map((ex) => `第${ex.chapterOrder}章 ${ex.chapterTitle}：${ex.text}`).join("\n");

  return {
    selectedMaterials: selected,
    omittedMaterials: (result.missingReasons || []).map((reason) => ({ reason })),
    truncated: selected.some((s) => s.truncated) || (result.missingReasons || []).some((r) => String(r).includes("预算")),
    usedTokens: result.usedTokens ?? null,
    maxTokenBudget,
    incrementalCostStatus: "unknown",
    selectedText,
    raw: result,
  };
}

async function assembleViaGenerationContextAssembler(fixture, options = {}) {
  const origBuildRag = ragServices.hybridRetrievalService.buildContextBlockWithStatus;
  ragServices.hybridRetrievalService.buildContextBlockWithStatus = async () => ({
    text: options.ragText || "",
    status: options.ragText ? "ok" : "empty",
    hitCount: options.ragText ? 1 : 0,
  });
  try {
    const assembler = new GenerationContextAssembler();
    const assembled = await assembler.assemble(
      fixture.novel.id,
      fixture.targetChapter.chapterId,
      {},
      options.extraDistantSceneQueries
        ? { extraDistantSceneQueries: options.extraDistantSceneQueries }
        : {},
    );
    return {
      ok: true,
      contextPackage: assembled.contextPackage,
      novelTitle: assembled.novel.title,
      selectedGroups: Object.keys(assembled.contextPackage || {}).filter((k) => {
        const v = assembled.contextPackage[k];
        return Array.isArray(v) ? v.length > 0 : Boolean(v);
      }),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      contextPackage: null,
      selectedGroups: [],
    };
  } finally {
    ragServices.hybridRetrievalService.buildContextBlockWithStatus = origBuildRag;
  }
}

function resolveLightweightPlan(fixture) {
  const guard = buildGuardContext(fixture);
  const validated = validateAndNormalizeChapterExecutionPlan(LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN, guard);
  const omittedSteps = listOmittedSteps(STANDARD_CHAPTER_EXECUTION_PLAN, validated.effectivePlan);
  return { validated, omittedSteps, guard };
}

function resolveStandardPlan(fixture) {
  const guard = buildGuardContext(fixture);
  const validated = validateAndNormalizeChapterExecutionPlan(STANDARD_CHAPTER_EXECUTION_PLAN, guard);
  return { validated, omittedSteps: [], guard };
}

module.exports = {
  flattenMessages,
  buildMinimalContextPackage,
  listOmittedSteps,
  buildGuardContext,
  runProseFirstLookup,
  assembleViaGenerationContextAssembler,
  resolveLightweightPlan,
  resolveStandardPlan,
  LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN,
  STANDARD_CHAPTER_EXECUTION_PLAN,
};
