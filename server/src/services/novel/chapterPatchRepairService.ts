import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { normalizePromptConstraintMode, type ReviewIssue } from "@ai-novel/shared/types/novel";
import type { ChapterRepairContext, ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import {
  applyChapterPatchRepairPlan,
  chapterPatchRepairPlanSchema,
  type ChapterPatchApplyResult,
  type ChapterPatchRepairPlan,
} from "@ai-novel/shared/types/chapterPatchRepair";
import { formatModelError } from "@ai-novel/shared/errors";
import { AppError } from "../../middleware/errorHandler";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { buildChapterPatchRepairContextBlocks } from "../../prompting/prompts/novel/chapterLayeredContext";
import { chapterPatchRepairPrompt } from "../../prompting/prompts/novel/chapterPatchRepair.prompts";
import { isStyleIssueRewritable, type StyleRewriteGuard, type StyleRewriteBaseline } from "@ai-novel/shared/types/styleEngine";
import { guardStylePatches, isStyleRewriteBlocked, STYLE_REWRITE_WHOLE_CHAPTER_BUDGET } from "../styleEngine/rewrite";

export type PatchRepairMode =
  | "detect_only"
  | "light_repair"
  | "heavy_repair"
  | "continuity_only"
  | "character_only"
  | "ending_only";

export interface ChapterPatchRepairInput {
  novelId?: string;
  chapterId?: string;
  novelTitle: string;
  chapterTitle: string;
  content: string;
  issues: ReviewIssue[];
  issuesJson?: string;
  modeHint?: string;
  repairContext?: ChapterRepairContext | null;
  runtimePackage?: ChapterRuntimePackage | null;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  repairMode?: PatchRepairMode;
}

export interface ChapterPatchRepairResult {
  content: string;
  plan: ChapterPatchRepairPlan;
  appliedPatchIds: string[];
  noChange?: boolean;
  noChangeReason?: string;
  rewriteGuard?: StyleRewriteGuard;
  styleRewriteBaseline?: StyleRewriteBaseline;
}

export class ChapterPatchRepairFailedError extends AppError {
  readonly code = "CHAPTER_PATCH_REPAIR_FAILED";
  constructor(
    message: string,
    readonly plan?: ChapterPatchRepairPlan,
    readonly applyResult?: ChapterPatchApplyResult,
    readonly rewriteGuard?: StyleRewriteGuard,
    uiMessageKey = "errors:chapterPatchRepairFailed",
  ) {
    super(message, 422, { uiMessage: { key: uiMessageKey, params: { reason: message } } });
    this.name = "ChapterPatchRepairFailedError";
  }
}

export class ChapterPatchRepairService {
  async repair(input: ChapterPatchRepairInput): Promise<ChapterPatchRepairResult> {
    if (!input.content.trim()) {
      throw new ChapterPatchRepairFailedError("章节正文为空，不能执行局部补丁修复。");
    }
    if (input.repairMode === "detect_only") {
      throw new ChapterPatchRepairFailedError("当前为只检测模式，未执行章节修复。");
    }
    if (input.repairMode === "heavy_repair") {
      throw new ChapterPatchRepairFailedError("当前修复模式允许整章重写，跳过局部补丁。");
    }

    const repairContext = input.repairContext ?? input.runtimePackage?.context.chapterRepairContext;
    const issuesJson = input.issuesJson ?? JSON.stringify(input.issues);
    const styleIssues = input.runtimePackage?.styleReview?.report?.violations ?? [];
    const styleIds = new Set(styleIssues.map(issue => issue.issueCode).filter((id): id is string => Boolean(id)));
    const allowedStyleIds = styleIssues.filter(issue => isStyleIssueRewritable(issue))
      .map(issue => issue.issueCode).filter((id): id is string => Boolean(id));
    const nonStyleIds = (input.runtimePackage?.audit.openIssues ?? [])
      .filter(issue => !styleIds.has(issue.code ?? ""))
      .flatMap(issue => [issue.id, issue.code].filter((id): id is string => Boolean(id)));
    const obligationIds = (input.runtimePackage?.obligationCoverage?.missing ?? [])
      .map(item => `${item.kind}:${item.summary}`);
    const allowedIssueIds = [...new Set([...allowedStyleIds, ...nonStyleIds, ...obligationIds])];
    const protectedTerms = repairContext?.writeContext.characterHardFacts?.map(item => item.name) ?? [];
    const promptConstraintMode = normalizePromptConstraintMode(
      repairContext?.writeContext.promptConstraintMode ?? input.runtimePackage?.context.promptConstraintMode,
    );
    const contextBlocks = repairContext
      ? buildChapterPatchRepairContextBlocks(repairContext, issuesJson)
      : undefined;
    let generated: { output: ChapterPatchRepairPlan };
    try {
      generated = await runStructuredPrompt({
        asset: chapterPatchRepairPrompt,
        promptInput: {
          novelTitle: input.novelTitle,
          chapterTitle: input.chapterTitle,
          chapterContent: input.content,
          issuesJson,
          modeHint: input.modeHint,
          promptConstraintMode,
          styleProtection: styleIssues.length ? JSON.stringify({ allowedIssueIds, styleIssueIds: allowedStyleIds,
            reportOnly: styleIssues.filter(issue => !isStyleIssueRewritable(issue)), protectedTerms,
            ...STYLE_REWRITE_WHOLE_CHAPTER_BUDGET }) : undefined,
        },
        contextBlocks,
        options: {
          provider: input.provider,
          model: input.model,
          temperature: Math.min(input.temperature ?? 0.35, 0.45),
          automaticMaxTokens: 4200,
          novelId: input.novelId,
          chapterId: input.chapterId,
          stage: "chapter_patch",
          triggerReason: input.repairMode ?? "patch_first",
        },
      });
    } catch (error) {
      throw createPatchPlanError(error, input, "generation");
    }

    let applied: ChapterPatchApplyResult;
    try {
      // Validate and normalize defaults before distinguishing a legal no-op from an unsafe plan.
      generated.output = chapterPatchRepairPlanSchema.parse(generated.output);
      if (generated.output.strategy === "patch_first"
        && !generated.output.requiresFullRewrite && generated.output.patches.length === 0
        && !generated.output.escalationReason) {
        return {
          content: input.content,
          plan: generated.output,
          appliedPatchIds: [],
          noChange: true,
          noChangeReason: generated.output.summary,
        };
      }
      applied = applyChapterPatchRepairPlan(input.content, generated.output);
    } catch (error) {
      throw createPatchPlanError(error, input, "validation", generated.output);
    }
    if (!applied.success) {
      const reason = applied.failures.map((failure) => `${failure.patchId}: ${failure.reason}`).join("；")
        || generated.output.escalationReason
        || "局部补丁没有产生有效正文变化。";
      throw new ChapterPatchRepairFailedError(reason, generated.output, applied);
    }

    // A shared repair can carry both factual and expression fixes. Once style
    // issues are present, bind every patch to the server's actual issue set.
    const protection = styleIssues.length ? guardStylePatches({ original: input.content,
      plan: generated.output, allowedIssueIds, styleIssueIds: allowedStyleIds, protectedTerms }) : undefined;
    if (protection && isStyleRewriteBlocked(protection.guard)) {
      throw new ChapterPatchRepairFailedError("表达修文超出许可或保护范围，保留原稿。",
        generated.output, applied, protection.guard);
    }

    return {
      content: applied.content,
      plan: generated.output,
      appliedPatchIds: applied.appliedPatchIds,
      rewriteGuard: protection?.guard,
      styleRewriteBaseline: protection?.baseline,
    };
  }
}

function createPatchPlanError(
  error: unknown,
  input: ChapterPatchRepairInput,
  phase: "generation" | "validation",
  plan?: ChapterPatchRepairPlan,
): ChapterPatchRepairFailedError {
  console.warn("[chapter-patch-repair] Failed to prepare a usable patch plan.", {
    novelId: input.novelId, chapterId: input.chapterId, phase, error,
  });
  // Preserve existing configuration and model-service guidance; parser details belong in logs.
  const modelMessage = error instanceof AppError ? error.message : formatModelError(error);
  const failure = modelMessage ? new ChapterPatchRepairFailedError(modelMessage, plan) : new ChapterPatchRepairFailedError(
    "AI 返回的修文方案无法安全使用，保留原稿。请重试或更换模型。",
    plan, undefined, undefined, "errors:chapterPatchPlanInvalid",
  );
  failure.cause = error;
  return failure;
}
