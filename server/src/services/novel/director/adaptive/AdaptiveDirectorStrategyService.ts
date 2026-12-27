import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  AdaptiveDirectorWindowPlan,
  GuardedAdaptiveChapterDecision,
} from "@ai-novel/shared/types/novel/adaptiveDirector";
import type { ChapterExecutionPlan } from "@ai-novel/shared/types/novel/executionPlan";
import { prisma } from "../../../../db/prisma";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { adaptiveWindowStrategyPrompt } from "../../../../prompting/prompts/novel/director/adaptiveStrategy.prompts";
import {
  STANDARD_CHAPTER_EXECUTION_PLAN,
  validateAndNormalizeChapterExecutionPlan,
} from "../../runtime/executionPlanGuard";

/**
 * Adaptive Director Window Strategy inside V2 (D4 P1).
 *
 * - AI proposes risk-weighted `ChapterExecutionPlan` across a chapter window
 *   (e.g., deep consistency + distant prose lookup on milestone chapters, lightweight
 *   strategy on routine/quiet transition chapters).
 * - Every proposed chapter plan is programmatically verified through F5's
 *   `validateAndNormalizeChapterExecutionPlan` enforcing director version/epoch,
 *   manual lock, human-edit protection, and authorized per-chapter & window budget caps!
 * - Reuses the single existing chapter production pipeline (ZERO V3 parallel rewrite).
 */
export async function planAdaptiveDirectorWindow(input: {
  novelId: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  directorEpoch: number;
  authorizedPerChapterTokenCap?: number;
  authorizedWindowTokenCap?: number;
  authorizedPerChapterCallCap?: number;
  recentReaderFeedbackSummary?: string | null;
  provider?: LLMProvider;
  model?: string;
  taskId?: string;
  runId?: string;
  chapterId?: string;
  stage?: string;
  entrypoint?: string;
  signal?: AbortSignal;
  runModelCall?: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<AdaptiveDirectorWindowPlan> {
  const fromOrder = Math.max(1, Math.floor(input.fromChapterOrder));
  const toOrder = Math.max(fromOrder, Math.floor(input.toChapterOrder));
  const perChapterCap = Math.max(5_000, Math.floor(input.authorizedPerChapterTokenCap ?? 60_000));
  const perChapterCallCap = Math.max(1, Math.floor(input.authorizedPerChapterCallCap ?? 6));
  const windowCap = Math.max(perChapterCap, Math.floor(input.authorizedWindowTokenCap ?? perChapterCap * (toOrder - fromOrder + 1)));

  const [novel, chapters] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { title: true, directorVersion: true, directorEpoch: true } }),
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        order: { gte: fromOrder, lte: toOrder },
      },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
        expectation: true,
        authorProvenance: true,
        humanEditedAt: true,
      },
    }),
  ]);

  const chapterByOrder = new Map(chapters.map((c) => [c.order, c]));
  const plannedChapters: Array<{ order: number; title: string; summary: string | null }> = [];
  for (let order = fromOrder; order <= toOrder; order += 1) {
    const ch = chapterByOrder.get(order);
    plannedChapters.push({
      order,
      title: ch?.title ?? `第 ${order} 章`,
      summary: ch?.expectation ?? null,
    });
  }

  const invoke = () => runStructuredPrompt({
    asset: adaptiveWindowStrategyPrompt,
    promptInput: {
      bookTitle: novel?.title ?? "当前作品",
      fromChapterOrder: fromOrder,
      toChapterOrder: toOrder,
      authorizedTotalBudgetTokens: windowCap,
      recentReaderFeedbackSummary: input.recentReaderFeedbackSummary ?? null,
      plannedChapters,
    },
    options: {
      novelId: input.novelId,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.runId ? { runId: input.runId } : {}),
      ...(input.chapterId ? { chapterId: input.chapterId } : {}),
      stage: input.stage ?? "experimental_adaptive_window",
      entrypoint: input.entrypoint ?? "director_v2",
      ...(input.signal ? { signal: input.signal } : {}),
      provider: input.provider,
      model: input.model,
      temperature: 0.25,
    },
  });
  const aiResult = input.runModelCall ? await input.runModelCall(invoke) : await invoke();

  const proposalByOrder = new Map(aiResult.output.chapterPlans.map((p) => [p.chapterOrder, p]));
  const decisions: GuardedAdaptiveChapterDecision[] = [];
  let remainingWindowBudget = windowCap;
  let totalAllocatedTokens = 0;
  let fallbackUsedCount = 0;

  for (let order = fromOrder; order <= toOrder; order += 1) {
    const ch = chapterByOrder.get(order);
    const raw = proposalByOrder.get(order);
    const proposedPlan: ChapterExecutionPlan = raw
      ? {
        strategyName: raw.riskLevel === "routine" ? "lightweight" : "risk_focused",
        planningDepth: raw.planningDepth,
        contextRequirements: [
          { kind: "recent_prose", required: true, maxTokens: raw.planningDepth === "lightweight" ? 3000 : 4500, reason: "保留近期正文衔接" },
          { kind: "world_facts", required: true, maxTokens: 1500, reason: "遵守硬性世界规则与禁区" },
          { kind: "character_knowledge", required: true, maxTokens: 2000, reason: "遵守人物认知边界" },
          ...(raw.distantProseQueries.length > 0
            ? [{ kind: "distant_prose" as const, required: false, maxTokens: 2500, reason: `回读关键远期铺垫：${raw.distantProseQueries.join("、")}` }]
            : []),
        ],
        reviewScope: raw.reviewScope,
        repairPolicy: {
          enabled: true,
          maxAttempts: raw.riskLevel === "milestone_climax" ? 2 : 1,
          allowFullRewrite: false,
        },
        budget: {
          maxTotalChapterTokens: raw.recommendedTokenBudget,
          maxModelCalls: raw.recommendedModelCalls,
        },
        rationale: raw.rationale,
      }
      : { ...STANDARD_CHAPTER_EXECUTION_PLAN };

    const budgetExhausted = remainingWindowBudget < 1_000;
    const effectiveCap = budgetExhausted ? 1_000 : Math.min(perChapterCap, remainingWindowBudget);
    const rawValidation = validateAndNormalizeChapterExecutionPlan(proposedPlan, {
      novelId: input.novelId,
      chapterId: ch?.id ?? `${input.novelId}-planned-${order}`,
      chapterOrder: order,
      directorVersion: "v2",
      expectedDirectorVersion: novel?.directorVersion === "v1" ? "v1" : "v2",
      directorEpoch: input.directorEpoch,
      expectedDirectorEpoch: novel?.directorEpoch ?? 0,
      isManualLocked: ch?.authorProvenance === "human_locked",
      hasHumanEdits: Boolean(ch?.humanEditedAt || ch?.authorProvenance === "human_edited"),
      authorizedTokenCap: effectiveCap,
      authorizedModelCallCap: perChapterCallCap,
      allowModelSwitch: false,
    });
    const validation = budgetExhausted
      ? {
        ...rawValidation,
        approved: false,
        fallbackToStandard: true,
        blockingErrors: [
          ...rawValidation.blockingErrors,
          `窗口授权总预算已耗尽（剩余 ${remainingWindowBudget} tokens < 1000），暂停为第 ${order} 章分配额外预算`,
        ],
        effectivePlan: {
          ...rawValidation.effectivePlan,
          budget: {
            ...rawValidation.effectivePlan.budget,
            maxTotalChapterTokens: 0,
            maxModelCalls: 0,
          },
        },
      }
      : rawValidation;

    if (validation.fallbackToStandard || !raw) {
      fallbackUsedCount += 1;
    }
    const allocated = validation.approved
      ? Math.min(remainingWindowBudget, validation.effectivePlan.budget.maxTotalChapterTokens)
      : 0;
    remainingWindowBudget = Math.max(0, remainingWindowBudget - allocated);
    totalAllocatedTokens += allocated;

    decisions.push({
      chapterOrder: order,
      riskLevel: raw?.riskLevel ?? "turning_point",
      allowQuietChapter: raw?.allowQuietChapter ?? false,
      distantProseQueries: raw?.distantProseQueries ?? [],
      proposedPlan,
      validation,
    });
  }

  return {
    novelId: input.novelId,
    fromChapterOrder: fromOrder,
    toChapterOrder: toOrder,
    windowSummary: aiResult.output.windowSummary,
    keyMilestones: aiResult.output.keyMilestones,
    decisions,
    totalAuthorizedBudgetTokens: windowCap,
    totalAllocatedTokens,
    remainingWindowBudgetTokens: remainingWindowBudget,
    fallbackUsedCount,
  };
}
