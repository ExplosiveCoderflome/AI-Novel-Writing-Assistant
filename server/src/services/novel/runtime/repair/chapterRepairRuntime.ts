import type { ChapterRepairContext, ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StyleRewriteGuard, StyleRewriteBaseline } from "@ai-novel/shared/types/styleEngine";
import { runTextPrompt } from "../../../../prompting/core/promptRunner";
import { buildChapterRepairContextBlocks } from "../../../../prompting/prompts/novel/chapterLayeredContext";
import { chapterRepairPrompt } from "../../../../prompting/prompts/novel/review.prompts";
import {
  ChapterPatchRepairService,
  type PatchRepairMode,
} from "../../chapterPatchRepairService";

export interface ChapterRepairExecutionOptions {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  repairMode?: PatchRepairMode;
}

export interface PrepareChapterRepairExecutionInput {
  novelId: string;
  chapterId: string;
  novelTitle: string;
  chapterTitle: string;
  content: string;
  issues: ReviewIssue[];
  runtimePackage?: ChapterRuntimePackage | null;
  repairContext?: ChapterRepairContext | null;
  bibleContent?: string | null;
  options: ChapterRepairExecutionOptions;
}

export interface ChapterHeavyRepairPromptRequest {
  promptInput: {
    novelTitle: string;
    bibleContent: string;
    chapterTitle: string;
    chapterContent: string;
    issuesJson: string;
    ragContext: string;
    modeHint: string;
    promptConstraintMode?: import("@ai-novel/shared/types/novel").PromptConstraintMode;
  };
  contextBlocks?: ReturnType<typeof buildChapterRepairContextBlocks>;
  options: {
    provider?: LLMProvider;
    model?: string;
    temperature: number;
    novelId: string;
    chapterId: string;
    stage: "chapter_repair";
    triggerReason: PatchRepairMode;
  };
  fallbackContent: string;
}

export type PreparedChapterRepairExecution =
  | {
      kind: "no_change";
      noChange: true;
      content: string;
      reason: string;
      issues: ReviewIssue[];
      finalRepairMode: PatchRepairMode;
      modeHint: string;
    }
  | {
      kind: "patched";
      content: string;
      issues: ReviewIssue[];
      finalRepairMode: PatchRepairMode;
      modeHint: string;
      rewriteGuard?: StyleRewriteGuard;
      styleRewriteBaseline?: StyleRewriteBaseline;
    }
  | {
      kind: "heavy_repair";
      issues: ReviewIssue[];
      finalRepairMode: "heavy_repair";
      modeHint: string;
      prompt: ChapterHeavyRepairPromptRequest;
    };

export interface ExecutedChapterRepair {
  content: string;
  noChange?: boolean;
  noChangeReason?: string;
  finalRepairMode: PatchRepairMode;
  rewriteGuard?: StyleRewriteGuard;
  styleRewriteBaseline?: StyleRewriteBaseline;
}

function normalizeRepairIssues(issues: ReviewIssue[]): ReviewIssue[] {
  return issues.length > 0
    ? issues
    : [{
        severity: "medium",
        category: "coherence",
        evidence: "Pipeline quality threshold not met.",
        fixSuggestion: "Tighten continuity, sharpen conflict progression, and improve readability.",
      }];
}

function resolveIssueCodes(runtimePackage: ChapterRuntimePackage | null | undefined): string[] {
  return runtimePackage?.audit.openIssues
    ?.map((issue) => issue.code)
    .filter((code): code is string => typeof code === "string" && code.trim().length > 0)
    ?? [];
}

/**
 * 构建修复 prompt 所用的结构化 issuesJson。
 *
 * Root A 修复：在 ReviewIssue 列表之外，额外透传：
 *  - missingObligations：本章未兑现的义务（kind/summary/evidence），修复器可据此定向补写
 *  - blockingIssueCodes：审计层给出的精确 code（如 OBLIGATION_UNMET / LENGTH_OVER_HARD_MAX），
 *    避免修复器只看压扁文本猜问题类型
 */
function buildRepairIssuesPayload(
  issues: ReviewIssue[],
  runtimePackage: ChapterRuntimePackage | null | undefined,
): string {
  const missingObligations = runtimePackage?.obligationCoverage?.missing ?? [];
  const blockingIssueCodes = resolveIssueCodes(runtimePackage);
  const repairDirectives = runtimePackage?.meta?.repairDirectives ?? [];

  if (missingObligations.length === 0 && blockingIssueCodes.length === 0 && repairDirectives.length === 0) {
    return JSON.stringify(issues);
  }

  return JSON.stringify(
    {
      issues,
      missingObligations: missingObligations.map((o) => ({
        kind: o.kind,
        summary: o.summary,
        ...(o.evidence ? { evidence: o.evidence } : {}),
      })),
      blockingIssueCodes,
      repairDirectives,
    },
  );
}

function resolveRepairContext(input: {
  repairContext?: ChapterRepairContext | null;
  runtimePackage?: ChapterRuntimePackage | null;
}): ChapterRepairContext | null {
  return input.repairContext ?? input.runtimePackage?.context.chapterRepairContext ?? null;
}

function resolveBibleContent(input: {
  bibleContent?: string | null;
  runtimePackage?: ChapterRuntimePackage | null;
}): string {
  const explicitBible = input.bibleContent?.trim();
  if (explicitBible) {
    return explicitBible;
  }
  return buildRepairBibleFallback(input.runtimePackage);
}

function buildRepairRagContext(input: {
  repairContext?: ChapterRepairContext | null;
  runtimePackage?: ChapterRuntimePackage | null;
}): string {
  const repairContext = resolveRepairContext(input);
  const writeContext = repairContext?.writeContext ?? input.runtimePackage?.context.chapterWriteContext ?? null;
  if (!writeContext) {
    return "none";
  }
  const fragments = [
    writeContext.previousChapterTail
      ? `上一章尾段：${writeContext.previousChapterTail}`
      : "",
    writeContext.recentChapterSummaries?.length
      ? `最近章节摘要：\n${writeContext.recentChapterSummaries.slice(0, 3).map((item) => `- ${item}`).join("\n")}`
      : "",
    writeContext.openConflictSummaries?.length
      ? `待回收冲突：\n${writeContext.openConflictSummaries.slice(0, 5).map((item) => `- ${item}`).join("\n")}`
      : "",
    writeContext.characterHardFacts?.length
      ? `角色硬事实：\n${writeContext.characterHardFacts.slice(0, 6).map((item) => [
          item.name,
          item.currentState ? `状态=${item.currentState}` : "",
          item.currentGoal ? `目标=${item.currentGoal}` : "",
          item.currentLocation ? `位置=${item.currentLocation}` : "",
          item.locationState?.sourceChapterOrder !== null && item.locationState?.sourceChapterOrder !== undefined
            ? `位置来源=第${item.locationState.sourceChapterOrder}章；证据=${item.locationState.evidence}` : "",
          item.locationState?.concern ? `位置待核对=${item.locationState.concern}` : "",
          item.prohibitions?.length ? `禁止=${item.prohibitions.join(" / ")}` : "",
        ].filter(Boolean).join(" | ")).join("\n")}`
      : "",
    writeContext.characterResourceContext
      ? [
          "资源事实：",
          ...writeContext.characterResourceContext.availableItems.slice(0, 4).map((item) => `- 可用：${item.name} / ${item.summary}`),
          ...writeContext.characterResourceContext.blockedItems.slice(0, 4).map((item) => `- 不可直接使用：${item.name} / ${item.status} / ${item.summary}`),
          ...writeContext.characterResourceContext.highRiskCommittedItems.slice(0, 3).map((item) => `- 高风险已入账：${item.name} / ${item.summary}`),
          ...writeContext.characterResourceContext.pendingProposalItems.slice(0, 3).map((item) => `- 未确认变更：${item.summary}；确认前不要写成已发生事实`),
        ].join("\n")
      : "",
  ].filter((item) => item.trim().length > 0);
  return fragments.join("\n\n") || "none";
}

export async function prepareChapterRepairExecution(
  input: PrepareChapterRepairExecutionInput,
): Promise<PreparedChapterRepairExecution> {
  const issues = normalizeRepairIssues(input.issues);
  const issueCodes = resolveIssueCodes(input.runtimePackage);
  const hasHardLengthOverrun = issueCodes.some((code) => code.trim().toUpperCase() === "LENGTH_OVER_HARD_MAX");
  // Expression cleanup alone never grants a full-chapter rewrite permission,
  // but an objective hard-length overrun (> hardMaxWordCount) cannot be compressed within
  // light_repair's 4-patch budget and must route to whole-chapter compression (heavy_repair).
  const hasStyleIssues = Boolean(input.runtimePackage?.styleReview?.report?.violations.length);
  const activeRepairMode = hasHardLengthOverrun
    ? "heavy_repair"
    : hasStyleIssues && input.options.repairMode === "heavy_repair"
      ? "light_repair"
      : input.options.repairMode ?? "light_repair";
  const modeHint = getRepairModeHint(activeRepairMode, issueCodes);

  if (activeRepairMode !== "heavy_repair") {
    const patchRepairService = new ChapterPatchRepairService();
    const patched = await patchRepairService.repair({
      novelId: input.novelId,
      chapterId: input.chapterId,
      novelTitle: input.novelTitle,
      chapterTitle: input.chapterTitle,
      content: input.content,
      issues,
      issuesJson: buildRepairIssuesPayload(issues, input.runtimePackage),
      runtimePackage: input.runtimePackage,
      repairContext: input.repairContext,
      provider: input.options.provider,
      model: input.options.model,
      temperature: input.options.temperature,
      repairMode: activeRepairMode,
      modeHint,
    });
    if (patched.noChange) {
      return {
        kind: "no_change",
        noChange: true,
        content: patched.content,
        reason: patched.noChangeReason ?? patched.plan.summary,
        issues,
        finalRepairMode: activeRepairMode,
        modeHint,
      };
    }
    return {
      kind: "patched",
      content: patched.content,
      issues,
      finalRepairMode: activeRepairMode,
      modeHint,
      rewriteGuard: patched.rewriteGuard,
      styleRewriteBaseline: patched.styleRewriteBaseline,
    };
  }

  const promptConstraintMode = resolveRepairContext(input)?.writeContext?.promptConstraintMode
    ?? input.runtimePackage?.context.chapterWriteContext?.promptConstraintMode;
  return {
    kind: "heavy_repair",
    issues,
    finalRepairMode: "heavy_repair",
    modeHint,
    prompt: {
      promptInput: {
        novelTitle: input.novelTitle,
        bibleContent: resolveBibleContent(input),
        chapterTitle: input.chapterTitle,
        chapterContent: input.content,
        issuesJson: buildRepairIssuesPayload(issues, input.runtimePackage),
        ragContext: buildRepairRagContext(input),
        modeHint,
        ...(promptConstraintMode ? { promptConstraintMode } : {}),
      },
      contextBlocks: resolveRepairContext(input)
        ? buildChapterRepairContextBlocks(resolveRepairContext(input) as ChapterRepairContext)
        : undefined,
      options: {
        provider: input.options.provider,
        model: input.options.model,
        temperature: Math.min(input.options.temperature ?? 0.55, 0.65),
        novelId: input.novelId,
        chapterId: input.chapterId,
        stage: "chapter_repair",
        triggerReason: activeRepairMode,
      },
      fallbackContent: input.content,
    },
  };
}

export function createHeavyRepairPromptExecution(
  plan: Extract<PreparedChapterRepairExecution, { kind: "heavy_repair" }>,
): {
  asset: typeof chapterRepairPrompt;
  promptInput: ChapterHeavyRepairPromptRequest["promptInput"];
  contextBlocks?: ChapterHeavyRepairPromptRequest["contextBlocks"];
  options: ChapterHeavyRepairPromptRequest["options"];
} {
  return {
    asset: chapterRepairPrompt,
    promptInput: plan.prompt.promptInput,
    contextBlocks: plan.prompt.contextBlocks,
    options: plan.prompt.options,
  };
}

export async function runChapterRepairText(
  input: PrepareChapterRepairExecutionInput,
): Promise<ExecutedChapterRepair> {
  const prepared = await prepareChapterRepairExecution(input);
  if (prepared.kind === "no_change") {
    return {
      content: prepared.content,
      finalRepairMode: prepared.finalRepairMode,
      noChange: true,
      noChangeReason: prepared.reason,
    };
  }
  if (prepared.kind === "patched") {
    return {
      content: prepared.content,
      finalRepairMode: prepared.finalRepairMode,
      rewriteGuard: prepared.rewriteGuard,
      styleRewriteBaseline: prepared.styleRewriteBaseline,
    };
  }

  const repaired = await runTextPrompt(createHeavyRepairPromptExecution(prepared));
  return {
    content: repaired.output.trim() || prepared.prompt.fallbackContent,
    finalRepairMode: prepared.finalRepairMode,
  };
}

function buildRepairBibleFallback(runtimePackage: ChapterRuntimePackage | null | undefined): string {
  const context = runtimePackage?.context;
  if (!context) {
    return "none";
  }
  const fragments = [
    context.bookContract?.sellingPoint ? `核心卖点：${context.bookContract.sellingPoint}` : "",
    context.bookContract?.first30ChapterPromise ? `前30章承诺：${context.bookContract.first30ChapterPromise}` : "",
    context.macroConstraints?.coreConflict ? `核心冲突：${context.macroConstraints.coreConflict}` : "",
    context.macroConstraints?.progressionLoop ? `推进回路：${context.macroConstraints.progressionLoop}` : "",
    context.volumeWindow?.missionSummary ? `当前卷使命：${context.volumeWindow.missionSummary}` : "",
  ].filter(Boolean);
  return fragments.join("\n") || "none";
}

export function getRepairModeHint(
  repairMode: PatchRepairMode | undefined,
  issueCodes: string[] = [],
): string {
  const normalizedCodes = new Set(issueCodes.map((code) => code.trim().toUpperCase()));
  if (normalizedCodes.has("LENGTH_OVER_HARD_MAX")) {
    return "compress_chapter_for_length：整章压缩重复表达、解释段和无效回合，保留核心推进与结尾压力。";
  }
  if (normalizedCodes.has("LENGTH_OVER_SOFT_MAX")) {
    return "compress_tail_for_length：优先回收尾段冗余展开，保留结尾 hook 和关键冲突。";
  }
  if (normalizedCodes.has("LENGTH_UNDER_SOFT_MIN")) {
    return "extend_for_length：只补最后的义务场景或结尾 hook，增加有效推进，不要回顾性凑字数。";
  }
  switch (repairMode) {
    case "continuity_only":
      return "优先修连续性、时间线和事件承接，不做大幅风格重写。";
    case "character_only":
      return "优先修人物言行一致性、动机和关系表现，不改变主线任务。";
    case "ending_only":
      return "优先修章节收束、钩子和结尾决断感，让章节尾部更有拉力。";
    case "heavy_repair":
      return "允许较大幅度重写句段，只要剧情方向不变即可。";
    case "light_repair":
    default:
      return "以轻修为主，优先保持原有内容框架和事件顺序。";
  }
}
