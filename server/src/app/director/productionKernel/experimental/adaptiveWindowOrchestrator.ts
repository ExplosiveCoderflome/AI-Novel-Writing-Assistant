import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  DirectorAdaptiveWindowDecisionSnapshot,
  DirectorAdaptiveWindowSnapshot,
} from "@ai-novel/shared/types/director/experimentalOptions";
import { ProductionSnapshotConflictError } from "../../../../modules/production";
import { ProductionVersionConflictError } from "../../../../modules/production/common";
import { PrismaEventLog, type EventLog, type StepContext } from "../../../../modules/director";
import { defineProfile, type ProductionProfile } from "../../../../modules/production";
import { checkModelRouteCompatibility } from "../../../../llm/modelCapabilities";
import { planAdaptiveDirectorWindow } from "../../../../services/novel/director/adaptive";
import type { KernelModelPolicy } from "../modelPolicy/types";
import { readManualChapterRequest } from "../manual/contract";
import { safeAppendExperimentalEvent, safeListExperimentalEvents } from "./safeEventLog";

export interface AdaptiveWindowResolution {
  snapshot: DirectorAdaptiveWindowSnapshot;
  decisionByOrder: Map<number, DirectorAdaptiveWindowDecisionSnapshot>;
}

const DEFAULT_ADAPTIVE_PER_CHAPTER_TOKEN_CAP = 60_000;
const DEFAULT_ADAPTIVE_PER_CHAPTER_CALL_CAP = 6;

function describeAdaptiveProfileActualBehavior(input: {
  approved: boolean;
  fallbackToStandard: boolean;
  planningDepth: DirectorAdaptiveWindowDecisionSnapshot["planningDepth"];
  reviewScope: DirectorAdaptiveWindowDecisionSnapshot["reviewScope"];
}): { actualBehaviorNote: string; deferredWork: string[] } {
  if (!input.approved || input.fallbackToStandard) {
    return {
      actualBehaviorNote: "已回退至标准生产配置（完整准备、起草、验收、按需修复与资料同步）。",
      deferredWork: [],
    };
  }
  if (
    input.planningDepth === "lightweight"
    && (input.reviewScope === "light" || input.reviewScope === "skip_optional")
  ) {
    return {
      actualBehaviorNote: "轻量配置：保留验收，自动修复切为仅检测（repair=detect_only），并延后资料同步（reconcile=deferred）。",
      deferredWork: ["reconcile_deferred"],
    };
  }
  if (input.planningDepth === "deep" || input.reviewScope === "deep_consistency") {
    return {
      actualBehaviorNote: "深度配置：当前主要收紧资料同步（reconcile=strict），未额外增加独立文学审校步骤。",
      deferredWork: [],
    };
  }
  return {
    actualBehaviorNote: "沿用标准生产配置。",
    deferredWork: [],
  };
}

export interface AdaptiveChapterExecutionReceipt {
  chapterOrder: number;
  chapterId: string;
  decisionRationale: string | null;
  planningDepth: DirectorAdaptiveWindowDecisionSnapshot["planningDepth"] | "standard";
  reviewScope: DirectorAdaptiveWindowDecisionSnapshot["reviewScope"] | "standard";
  approved: boolean;
  fallbackToStandard: boolean;
  fallbackReason: string | null;
  actualBehaviorNote: string;
  profileId: string;
  actualStages: string[];
  deferredWork: string[];
  budget: {
    authorizedTokenLimit: number;
    usedTokens: number;
    rawTokens: number;
    promptTokens: number;
    completionTokens: number;
    coreModelCallsUsed: number;
    modelCallLimit: number | null;
    windowRemainingTokens: number | null;
  };
  completedAt: string | null;
}

export function buildAdaptiveChapterExecutionReceipt(input: {
  chapterOrder: number;
  chapterId: string;
  decision?: DirectorAdaptiveWindowDecisionSnapshot | null;
  snapshotFallbackReason?: string | null;
  profileId: string;
  actualStages: ReadonlyArray<string>;
  budget: {
    limit: number;
    used: number;
    rawTokens: number;
    promptTokens: number;
    completionTokens: number;
    usedModelCalls: number;
    modelCallLimit?: number;
    windowRemainingTokens?: number;
  };
  completedAt?: string | null;
}): AdaptiveChapterExecutionReceipt {
  const decision = input.decision ?? null;
  const approved = Boolean(decision?.approved && !decision.fallbackToStandard);
  const fallbackToStandard = decision ? Boolean(decision.fallbackToStandard || !decision.approved) : true;
  const behavior = decision
    ? describeAdaptiveProfileActualBehavior(decision)
    : {
      actualBehaviorNote: "未启用或已回退至标准生产配置。",
      deferredWork: [] as string[],
    };
  const fallbackReason = !fallbackToStandard
    ? null
    : (decision?.blockingErrors?.[0] || decision?.rejectedOverrides?.[0] || input.snapshotFallbackReason || null);

  return {
    chapterOrder: input.chapterOrder,
    chapterId: input.chapterId,
    decisionRationale: decision?.rationale ?? null,
    planningDepth: decision?.planningDepth ?? "standard",
    reviewScope: decision?.reviewScope ?? "standard",
    approved,
    fallbackToStandard,
    fallbackReason,
    actualBehaviorNote: decision?.actualBehaviorNote ?? behavior.actualBehaviorNote,
    profileId: input.profileId,
    actualStages: [...input.actualStages],
    deferredWork: decision?.deferredWork ? [...decision.deferredWork] : behavior.deferredWork,
    budget: {
      authorizedTokenLimit: input.budget.limit,
      usedTokens: input.budget.used,
      rawTokens: input.budget.rawTokens,
      promptTokens: input.budget.promptTokens,
      completionTokens: input.budget.completionTokens,
      coreModelCallsUsed: input.budget.usedModelCalls,
      modelCallLimit: input.budget.modelCallLimit ?? null,
      windowRemainingTokens: input.budget.windowRemainingTokens ?? null,
    },
    completedAt: input.completedAt ?? null,
  };
}

function buildDecisionMap(
  decisions: readonly DirectorAdaptiveWindowDecisionSnapshot[],
): Map<number, DirectorAdaptiveWindowDecisionSnapshot> {
  return new Map(decisions.map((decision) => [decision.chapterOrder, decision]));
}

/**
 * Resolves the opt-in D4 adaptive strategy for the current Director V2 chapter batch.
 *
 * Safeguards:
 * - Immediately returns `null` when the experimental switch is off or for manual single-chapter edits.
 * - Reuses any saved snapshot matching this run & chapter range so worker resumes never double-call AI.
 * - Runs F5 model capability preflight before invoking D4.
 * - Every decision passes through F5 `validateAndNormalizeChapterExecutionPlan` inside `planAdaptiveDirectorWindow`.
 * - Any preflight incompatibility or runtime error degrades cleanly to standard plans without interrupting production.
 */
export async function resolveAdaptiveWindowForBatch(input: {
  db: PrismaClient;
  context: StepContext;
  modelPolicy: Pick<KernelModelPolicy, "provider" | "model">;
  eventLog?: Pick<EventLog, "list" | "append">;
  planWindow?: typeof planAdaptiveDirectorWindow;
  checkCompatibility?: typeof checkModelRouteCompatibility;
  chapterId?: string;
  runModelCall?: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<AdaptiveWindowResolution | null> {
  const { context, modelPolicy } = input;
  const contract = context.contract;
  const range = contract.chapterRange;
  if (!contract.launchInput?.experimental?.adaptiveWindowStrategy || readManualChapterRequest(contract) || !range) {
    return null;
  }

  const chapterCount = Math.max(1, range.to - range.from + 1);
  const perChapterCap = Math.max(
    5_000,
    Math.floor(contract.launchInput.chapterTokenLimit ?? DEFAULT_ADAPTIVE_PER_CHAPTER_TOKEN_CAP),
  );
  const windowCap = perChapterCap * chapterCount;
  const evaluatedAt = new Date().toISOString();

  const eventLog = input.eventLog ?? new PrismaEventLog(input.db);
  const listed = await safeListExperimentalEvents(eventLog, context.runId, "D4");
  if (!listed.ok) {
    const snapshot: DirectorAdaptiveWindowSnapshot = {
      status: "fallback",
      fromChapterOrder: range.from,
      toChapterOrder: range.to,
      windowSummary: "实验事件日志读取失败，已安全回退至标准执行策略并继续主链。",
      summaryCode: "event_log_failed",
      keyMilestones: [],
      totalAuthorizedBudgetTokens: windowCap,
      totalAllocatedTokens: 0,
      fallbackUsedCount: chapterCount,
      fallbackReason: listed.error,
      fallbackReasonCode: "event_log_failed",
      decisions: [],
      evaluatedAt,
    };
    return { snapshot, decisionByOrder: new Map() };
  }
  const existingEvents = listed.events;
  const reused = existingEvents
    .filter((event) => event.type === "experimental_adaptive_window")
    .map((event) => event.payload as DirectorAdaptiveWindowSnapshot)
    .reverse()
    .find((payload) => (
      payload
      && typeof payload === "object"
      && payload.fromChapterOrder === range.from
      && payload.toChapterOrder === range.to
    ));
  if (reused) {
    return {
      snapshot: reused,
      decisionByOrder: buildDecisionMap(reused.decisions ?? []),
    };
  }

  const preflight = (input.checkCompatibility ?? checkModelRouteCompatibility)({
    provider: modelPolicy.provider as LLMProvider,
    model: modelPolicy.model,
    requirements: { structuredOutput: true },
  });
  if (!preflight.compatible) {
    const blockingReason = preflight.blockingIssues.join("；");
    const snapshot: DirectorAdaptiveWindowSnapshot = {
      status: "preflight_degraded",
      fromChapterOrder: range.from,
      toChapterOrder: range.to,
      windowSummary: "当前模型路由能力预检未通过，已安全回退至标准执行策略。",
      summaryCode: "preflight_degraded",
      keyMilestones: [],
      totalAuthorizedBudgetTokens: windowCap,
      totalAllocatedTokens: 0,
      fallbackUsedCount: chapterCount,
      fallbackReason: blockingReason || "模型路由不支持结构化输出。",
      fallbackReasonCode: blockingReason ? "preflight_incompatible" : "structured_output_unsupported",
      preflightWarnings: preflight.warnings,
      decisions: [],
      evaluatedAt,
    };
    await safeAppendExperimentalEvent(eventLog, {
      runId: context.runId,
      type: "experimental_adaptive_window",
      payload: snapshot,
    }, "D4");
    return { snapshot, decisionByOrder: new Map() };
  }

  try {
    const windowPlan = await (input.planWindow ?? planAdaptiveDirectorWindow)({
      novelId: contract.novelId,
      fromChapterOrder: range.from,
      toChapterOrder: range.to,
      directorEpoch: contract.executionEpoch ?? 0,
      authorizedPerChapterTokenCap: perChapterCap,
      authorizedWindowTokenCap: windowCap,
      authorizedPerChapterCallCap: DEFAULT_ADAPTIVE_PER_CHAPTER_CALL_CAP,
      provider: modelPolicy.provider as LLMProvider,
      model: modelPolicy.model,
      taskId: context.runId,
      runId: context.runId,
      ...(input.chapterId ? { chapterId: input.chapterId } : {}),
      stage: "experimental_adaptive_window",
      entrypoint: "director_v2",
      ...(input.runModelCall ? { runModelCall: input.runModelCall } : {}),
    });
    const decisions: DirectorAdaptiveWindowDecisionSnapshot[] = windowPlan.decisions.map((decision) => {
      const behavior = describeAdaptiveProfileActualBehavior({
        approved: decision.validation.approved,
        fallbackToStandard: decision.validation.fallbackToStandard,
        planningDepth: decision.validation.effectivePlan.planningDepth,
        reviewScope: decision.validation.effectivePlan.reviewScope,
      });
      return {
        chapterOrder: decision.chapterOrder,
        riskLevel: decision.riskLevel,
        allowQuietChapter: decision.allowQuietChapter,
        planningDepth: decision.validation.effectivePlan.planningDepth,
        reviewScope: decision.validation.effectivePlan.reviewScope,
        distantProseQueries: decision.distantProseQueries,
        approved: decision.validation.approved,
        fallbackToStandard: decision.validation.fallbackToStandard,
        clampedFields: decision.validation.clampedFields,
        blockingErrors: decision.validation.blockingErrors,
        rejectedOverrides: decision.validation.rejectedOverrides,
        effectiveTokenCap: decision.validation.effectivePlan.budget.maxTotalChapterTokens,
        effectiveModelCalls: decision.validation.effectivePlan.budget.maxModelCalls,
        replayFingerprint: decision.validation.replayFingerprint,
        rationale: decision.validation.effectivePlan.rationale,
        ...(decision.validation.fallbackToStandard ? { rationaleCode: "standard_fallback" as const } : {}),
        actualBehaviorNote: behavior.actualBehaviorNote,
        deferredWork: behavior.deferredWork,
      };
    });
    const snapshot: DirectorAdaptiveWindowSnapshot = {
      status: decisions.length > 0 && decisions.every((d) => d.approved && !d.fallbackToStandard)
        ? "applied"
        : windowPlan.fallbackUsedCount >= chapterCount
          ? "fallback"
          : "applied",
      fromChapterOrder: windowPlan.fromChapterOrder,
      toChapterOrder: windowPlan.toChapterOrder,
      windowSummary: windowPlan.windowSummary,
      keyMilestones: windowPlan.keyMilestones,
      totalAuthorizedBudgetTokens: windowPlan.totalAuthorizedBudgetTokens,
      totalAllocatedTokens: windowPlan.totalAllocatedTokens,
      ...(windowPlan.remainingWindowBudgetTokens !== undefined
        ? { remainingWindowBudgetTokens: windowPlan.remainingWindowBudgetTokens }
        : {}),
      fallbackUsedCount: windowPlan.fallbackUsedCount,
      preflightWarnings: preflight.warnings.length > 0 ? preflight.warnings : undefined,
      decisions,
      evaluatedAt,
    };
    const appended = await safeAppendExperimentalEvent(eventLog, {
      runId: context.runId,
      type: "experimental_adaptive_window",
      payload: snapshot,
    }, "D4");
    if (!appended) {
      // Keep runtime decisions aligned with persisted events so readKernelChapterBudget never split-brains.
      const fallbackSnapshot: DirectorAdaptiveWindowSnapshot = {
        status: "fallback",
        fromChapterOrder: range.from,
        toChapterOrder: range.to,
        windowSummary: "实验事件日志写入失败，已安全回退至标准执行策略并继续主链。",
        summaryCode: "event_log_failed",
        keyMilestones: [],
        totalAuthorizedBudgetTokens: windowCap,
        totalAllocatedTokens: 0,
        fallbackUsedCount: chapterCount,
        fallbackReason: "实验事件日志写入失败。",
        fallbackReasonCode: "event_log_failed",
        preflightWarnings: preflight.warnings.length > 0 ? preflight.warnings : undefined,
        decisions: [],
        evaluatedAt,
      };
      return { snapshot: fallbackSnapshot, decisionByOrder: new Map() };
    }
    return { snapshot, decisionByOrder: buildDecisionMap(decisions) };
  } catch (error) {
    if (error instanceof ProductionVersionConflictError || error instanceof ProductionSnapshotConflictError) {
      throw error;
    }
    const fallbackReason = error instanceof Error ? error.message : String(error);
    console.warn("[director-v2][D4] adaptive window planning failed, falling back to standard plan", {
      runId: context.runId,
      novelId: contract.novelId,
      range,
      error: fallbackReason,
    });
    const snapshot: DirectorAdaptiveWindowSnapshot = {
      status: "fallback",
      fromChapterOrder: range.from,
      toChapterOrder: range.to,
      windowSummary: "自适应窗口规划失败，已安全回退至标准执行策略并继续主链。",
      summaryCode: "planning_failed",
      keyMilestones: [],
      totalAuthorizedBudgetTokens: windowCap,
      totalAllocatedTokens: 0,
      fallbackUsedCount: chapterCount,
      fallbackReason,
      preflightWarnings: preflight.warnings.length > 0 ? preflight.warnings : undefined,
      decisions: [],
      evaluatedAt,
    };
    await safeAppendExperimentalEvent(eventLog, {
      runId: context.runId,
      type: "experimental_adaptive_window",
      payload: snapshot,
    }, "D4");
    return { snapshot, decisionByOrder: new Map() };
  }
}

/**
 * Applies a validated D4 adaptive decision to a detached copy of the batch `ProductionProfile`.
 * Never overrides `outputBudgets` from `captureKernelTaskOutputBudgets`.
 */
export function applyAdaptiveDecisionToProfile(
  baseProfile: ProductionProfile,
  decision: DirectorAdaptiveWindowDecisionSnapshot | undefined,
): ProductionProfile {
  if (!decision || !decision.approved || decision.fallbackToStandard) {
    return structuredClone(baseProfile);
  }
  if (
    decision.planningDepth === "lightweight"
    && (decision.reviewScope === "light" || decision.reviewScope === "skip_optional")
  ) {
    return defineProfile({
      ...structuredClone(baseProfile),
      id: "long_chapter_adaptive_lightweight@1",
      stages: ["prepare", "draft", "accept", "commit", "reconcile"],
      repair: { maxAttempts: 0, mode: "detect_only" },
      reconcile: "deferred",
    });
  }
  if (decision.planningDepth === "deep" || decision.reviewScope === "deep_consistency") {
    return defineProfile({
      ...structuredClone(baseProfile),
      id: "long_chapter_adaptive_deep@1",
      reconcile: "strict",
    });
  }
  return structuredClone(baseProfile);
}

/**
 * Collects F4-compatible distant prose queries ONLY from approved, non-fallback D4 decisions.
 */
export function buildAdaptiveDistantProseQueriesMap(
  resolution: AdaptiveWindowResolution | null,
): Map<number, string[]> | undefined {
  if (!resolution) return undefined;
  const map = new Map<number, string[]>();
  for (const decision of resolution.decisionByOrder.values()) {
    if (!decision.approved || decision.fallbackToStandard) continue;
    const queries = decision.distantProseQueries.map((item) => item.trim()).filter(Boolean);
    if (queries.length > 0) {
      map.set(decision.chapterOrder, queries);
    }
  }
  return map.size > 0 ? map : undefined;
}

/**
 * Merges caller-supplied explicit distant prose queries with D4 adaptive queries per chapter
 * without overwriting either source and while deduplicating identical queries in insertion order.
 */
export function mergeDistantProseQueriesMaps(
  base?: ReadonlyMap<number, string[]>,
  adaptive?: ReadonlyMap<number, string[]>,
): Map<number, string[]> | undefined {
  if (!base && !adaptive) return undefined;
  const merged = new Map<number, string[]>();
  if (base) {
    for (const [order, queries] of base.entries()) {
      const cleaned = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));
      if (cleaned.length > 0) merged.set(order, cleaned);
    }
  }
  if (adaptive) {
    for (const [order, queries] of adaptive.entries()) {
      const existing = merged.get(order) ?? [];
      const combined = Array.from(new Set([...existing, ...queries.map((q) => q.trim()).filter(Boolean)]));
      if (combined.length > 0) merged.set(order, combined);
    }
  }
  return merged.size > 0 ? merged : undefined;
}

/**
 * Collects per-chapter model call caps ONLY from approved, non-fallback D4 decisions.
 */
export function buildAdaptiveModelCallCapMap(
  resolution: AdaptiveWindowResolution | null,
): Map<number, number> | undefined {
  if (!resolution) return undefined;
  const map = new Map<number, number>();
  for (const decision of resolution.decisionByOrder.values()) {
    if (!decision.approved || decision.fallbackToStandard) continue;
    if (Number.isSafeInteger(decision.effectiveModelCalls) && decision.effectiveModelCalls >= 1) {
      map.set(decision.chapterOrder, Math.floor(decision.effectiveModelCalls));
    }
  }
  return map.size > 0 ? map : undefined;
}
