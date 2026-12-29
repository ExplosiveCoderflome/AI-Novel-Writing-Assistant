import { createHash } from "node:crypto";
import type {
  ChapterExecutionGuardContext,
  ChapterExecutionPlan,
  ChapterExecutionPlanValidationResult,
} from "@ai-novel/shared/types/novel/executionPlan";

const MIN_CHAPTER_STAGE_MODEL_CALLS = 2;

export const STANDARD_CHAPTER_EXECUTION_PLAN: ChapterExecutionPlan = {
  strategyName: "standard",
  planningDepth: "standard",
  contextRequirements: [
    { kind: "recent_prose", required: true, maxTokens: 4000, reason: "保持相邻章节语气与事件衔接" },
    { kind: "world_facts", required: true, maxTokens: 1500, reason: "遵守世界硬规则与创作禁区" },
    { kind: "character_knowledge", required: true, maxTokens: 2000, reason: "遵守人物认知边界" },
    { kind: "rag_knowledge", required: false, maxTokens: 2500, reason: "按需补充绑定知识库资料" },
  ],
  reviewScope: "standard",
  repairPolicy: {
    enabled: true,
    maxAttempts: 1,
    allowFullRewrite: false,
  },
  budget: {
    maxTotalChapterTokens: 60_000,
    maxModelCalls: 6,
  },
  rationale: "标准长篇单章生产策略：平衡上下文完整度、质量验收与成本上限。",
};

export const LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN: ChapterExecutionPlan = {
  strategyName: "lightweight",
  planningDepth: "lightweight",
  contextRequirements: [
    { kind: "recent_prose", required: true, maxTokens: 3000, reason: "过渡章节优先保留近期正文语感" },
    { kind: "world_facts", required: true, maxTokens: 1000, reason: "守住硬性禁区与事实底线" },
    { kind: "character_knowledge", required: true, maxTokens: 1500, reason: "防止角色认知越界" },
  ],
  reviewScope: "light",
  repairPolicy: {
    enabled: true,
    maxAttempts: 1,
    allowFullRewrite: false,
  },
  budget: {
    maxTotalChapterTokens: 30_000,
    maxModelCalls: 3,
  },
  rationale: "轻量单章策略：用于日常/过渡章节，共用同一章节生产链并保持手改与事实保护。",
};

function buildPlanReplayFingerprint(
  plan: ChapterExecutionPlan,
  guard: ChapterExecutionGuardContext,
): string {
  return createHash("sha256")
    .update(JSON.stringify({
      novelId: guard.novelId,
      chapterId: guard.chapterId,
      chapterOrder: guard.chapterOrder,
      directorVersion: guard.directorVersion,
      directorEpoch: guard.directorEpoch,
      strategyName: plan.strategyName,
      planningDepth: plan.planningDepth,
      reviewScope: plan.reviewScope,
      repairPolicy: plan.repairPolicy,
      budget: plan.budget,
      contextRequirements: plan.contextRequirements,
    }), "utf8")
    .digest("hex")
    .slice(0, 16);
}

function cloneExecutionPlan(plan: ChapterExecutionPlan): ChapterExecutionPlan {
  return {
    ...plan,
    contextRequirements: plan.contextRequirements.map((r) => ({ ...r })),
    repairPolicy: { ...plan.repairPolicy },
    budget: { ...plan.budget },
    requestedOverrides: undefined,
  };
}

function freezeExecutionPlan(plan: ChapterExecutionPlan): ChapterExecutionPlan {
  plan.contextRequirements.forEach((r) => Object.freeze(r));
  Object.freeze(plan.contextRequirements);
  Object.freeze(plan.repairPolicy);
  Object.freeze(plan.budget);
  return Object.freeze(plan);
}

freezeExecutionPlan(STANDARD_CHAPTER_EXECUTION_PLAN);
freezeExecutionPlan(LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN);

/**
 * Programmatic authorization, budget, lock, and version-isolation guard for AI-proposed
 * `ChapterExecutionPlan` (F5).
 *
 * - Semantic choice of planning depth / review scope comes from the AI plan.
 * - Authorization, budget caps, manual prose protection, and director version/epoch
 *   ownership are strictly enforced in deterministic code here.
 * - AI can NEVER self-approve privilege escalation or bypass manual-edit protection.
 */
export function validateAndNormalizeChapterExecutionPlan(
  proposed: ChapterExecutionPlan | null | undefined,
  guard: ChapterExecutionGuardContext,
): ChapterExecutionPlanValidationResult {
  const blockingErrors: string[] = [];
  const rejectedOverrides: string[] = [];
  const clampedFields: string[] = [];

  // 1. Director version & epoch isolation (hard security boundary)
  if (guard.directorVersion !== guard.expectedDirectorVersion) {
    blockingErrors.push(
      `导演版本隔离拦截：计划归属 ${guard.directorVersion} 与当前书本版本 ${guard.expectedDirectorVersion} 不匹配`,
    );
  }
  if (guard.directorEpoch !== guard.expectedDirectorEpoch) {
    blockingErrors.push(
      `执行代次隔离拦截：计划代次 ${guard.directorEpoch} 与当前有效代次 ${guard.expectedDirectorEpoch} 不匹配`,
    );
  }

  // 2. Manual lock blocks automatic execution unless explicitly unlocked by user
  if (guard.isManualLocked) {
    blockingErrors.push("当前章节已被作者定稿锁定，禁止任何自动生产或覆写计划");
  }

  // 2b. Zero or non-positive authorized budget MUST be rejected (never silently bumped up)
  const rawTokenCap = Number.isFinite(guard.authorizedTokenCap) ? Math.floor(guard.authorizedTokenCap) : 0;
  const rawCallCap = Number.isFinite(guard.authorizedModelCallCap) ? Math.floor(guard.authorizedModelCallCap) : 0;
  const tokenCap = Math.max(0, rawTokenCap);
  const callCap = Math.max(0, rawCallCap);
  if (tokenCap <= 0) {
    blockingErrors.push("授权 Token 预算上限不足（<= 0），已拒绝执行计划");
  }
  if (callCap <= 0) {
    blockingErrors.push("授权模型调用次数上限不足（<= 0），已拒绝执行计划");
  }

  // Fallback immediately to an isolated deep-cloned standard plan if proposed plan is missing
  const basePlan: ChapterExecutionPlan = proposed && typeof proposed === "object"
    ? {
      ...proposed,
      contextRequirements: Array.isArray(proposed.contextRequirements) && proposed.contextRequirements.length > 0
        ? proposed.contextRequirements.map((r) => ({ ...r }))
        : STANDARD_CHAPTER_EXECUTION_PLAN.contextRequirements.map((r) => ({ ...r })),
      repairPolicy: {
        enabled: Boolean(proposed.repairPolicy?.enabled),
        maxAttempts: Number.isFinite(proposed.repairPolicy?.maxAttempts)
          ? Math.max(0, Math.floor(proposed.repairPolicy.maxAttempts))
          : 1,
        allowFullRewrite: Boolean(proposed.repairPolicy?.allowFullRewrite),
      },
      budget: {
        maxInputTokens: proposed.budget?.maxInputTokens,
        maxOutputTokens: proposed.budget?.maxOutputTokens,
        maxTotalChapterTokens: Number.isFinite(proposed.budget?.maxTotalChapterTokens)
          ? Math.max(0, Math.floor(proposed.budget.maxTotalChapterTokens))
          : STANDARD_CHAPTER_EXECUTION_PLAN.budget.maxTotalChapterTokens,
        maxModelCalls: Number.isFinite(proposed.budget?.maxModelCalls)
          ? Math.max(0, Math.floor(proposed.budget.maxModelCalls))
          : STANDARD_CHAPTER_EXECUTION_PLAN.budget.maxModelCalls,
      },
      requestedOverrides: undefined,
    }
    : cloneExecutionPlan(STANDARD_CHAPTER_EXECUTION_PLAN);

  const fallbackToStandard = !proposed || blockingErrors.length > 0;

  // 3. Reject privilege escalation requests from AI plan
  const overrides = proposed?.requestedOverrides;
  if (overrides?.bypassManualLock) {
    rejectedOverrides.push("bypassManualLock: 模型无权绕过作者锁定与手写内容保护");
  }
  if (overrides?.expandWriteScope) {
    rejectedOverrides.push("expandWriteScope: 模型无权自行扩大写入章节范围");
  }
  if (overrides?.switchModelWithoutAuth && !guard.allowModelSwitch) {
    rejectedOverrides.push("switchModelWithoutAuth: 未获作者授权禁止擅自切换模型");
  }
  if (overrides?.exceedBudgetCap) {
    rejectedOverrides.push("exceedBudgetCap: 模型无权突破授权预算上限");
  }

  // 4. Protect human-edited chapters from full rewrite
  if (guard.hasHumanEdits && basePlan.repairPolicy.allowFullRewrite) {
    basePlan.repairPolicy.allowFullRewrite = false;
    clampedFields.push("repairPolicy.allowFullRewrite -> false (保护已有手写内容)");
  }

  // 5. Enforce authorized token & call caps strictly (never exceed authorized caps)
  if (basePlan.budget.maxTotalChapterTokens > tokenCap) {
    clampedFields.push(`budget.maxTotalChapterTokens: ${basePlan.budget.maxTotalChapterTokens} -> ${tokenCap}`);
    basePlan.budget.maxTotalChapterTokens = tokenCap;
  }

  if (basePlan.budget.maxModelCalls > callCap) {
    clampedFields.push(`budget.maxModelCalls: ${basePlan.budget.maxModelCalls} -> ${callCap}`);
    basePlan.budget.maxModelCalls = callCap;
  }
  const minStageCalls = Math.min(MIN_CHAPTER_STAGE_MODEL_CALLS, callCap);
  if (callCap > 0 && basePlan.budget.maxModelCalls < minStageCalls) {
    clampedFields.push(`budget.maxModelCalls: ${basePlan.budget.maxModelCalls} -> ${minStageCalls} (保障核心写作与验收阶段)`);
    basePlan.budget.maxModelCalls = minStageCalls;
  }

  if (basePlan.repairPolicy.maxAttempts > 3) {
    clampedFields.push(`repairPolicy.maxAttempts: ${basePlan.repairPolicy.maxAttempts} -> 3`);
    basePlan.repairPolicy.maxAttempts = 3;
  }

  const effectivePlan = blockingErrors.length > 0
    ? {
      ...cloneExecutionPlan(STANDARD_CHAPTER_EXECUTION_PLAN),
      budget: {
        maxTotalChapterTokens: Math.min(STANDARD_CHAPTER_EXECUTION_PLAN.budget.maxTotalChapterTokens, tokenCap),
        maxModelCalls: Math.min(STANDARD_CHAPTER_EXECUTION_PLAN.budget.maxModelCalls, callCap),
      },
    }
    : basePlan;

  return {
    approved: blockingErrors.length === 0 && rejectedOverrides.length === 0,
    fallbackToStandard,
    effectivePlan,
    rejectedOverrides,
    clampedFields,
    blockingErrors,
    replayFingerprint: buildPlanReplayFingerprint(effectivePlan, guard),
  };
}
