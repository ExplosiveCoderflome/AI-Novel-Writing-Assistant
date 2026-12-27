import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { QualityScore, ReplanRecommendation, ReviewIssue } from "@ai-novel/shared/types/novel";
import type { Prisma } from "@prisma/client";
import {
  buildChapterQualityLoopAssessment,
  type ChapterQualityLoopAssessment,
} from "@ai-novel/shared/types/chapterQualityLoop";
import { prisma } from "../../../db/prisma";
import { directorAutomationLedgerEventService } from "../director/runtime/DirectorAutomationLedgerEventService";
import type {
  ChapterRepairSelectionRecord,
  QualityDebtAttribution,
} from "../runtime/chapterRuntimePipeline";
import {
  ChapterContentVersionConflictError,
  chapterLifecycleService,
  hashChapterContent,
} from "../runtime/lifecycle/ChapterLifecycleService";

interface RecordChapterQualityLoopInput {
  novelId: string;
  chapterId: string;
  chapterOrder?: number | null;
  score: QualityScore;
  issues: ReviewIssue[];
  runtimePackage?: ChapterRuntimePackage | null;
  replanRecommendation?: ReplanRecommendation | null;
  source: "manual_review" | "pipeline_review" | "repair_recheck";
  terminalAction?: "defer_and_continue" | null;
  /**
   * Whether a `continue` assessment or `defer_and_continue` terminal action may
   * promote the chapter to `chapterStatus: "completed"` + `generationState: "approved"`.
   * Defaults to `true` for existing callers; set to `false` when an upstream
   * acceptance gate rejected the chapter so persistence stays atomically non-completed.
   */
  allowChapterCompletion?: boolean;
  taskId?: string | null;
  runId?: string | null;
  /** 阶段0 归因数据：仅在 terminalAction=defer_and_continue 时有意义 */
  qualityDebtAttribution?: QualityDebtAttribution | null;
  repairSelection?: ChapterRepairSelectionRecord | null;
  expectedContentHash?: string | null;
  assertExecutionOwnership?: () => Promise<void>;
}

type ChapterQualityLoopChapter = {
  content?: string | null;
  riskFlags: string | null;
  repairHistory: string | null;
  chapterStatus: string | null;
  generationState?: string | null;
};

function parseJsonObject(value: string | null | undefined): Record<string, unknown> {
  if (!value?.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function serializeRiskFlags(
  previous: string | null | undefined,
  assessment: ChapterQualityLoopAssessment,
  source: RecordChapterQualityLoopInput["source"],
  terminalAction?: RecordChapterQualityLoopInput["terminalAction"],
  qualityDebtAttribution?: RecordChapterQualityLoopInput["qualityDebtAttribution"],
  repairSelection?: RecordChapterQualityLoopInput["repairSelection"],
): string {
  const parsed = parseJsonObject(previous);
  return JSON.stringify({
    ...parsed,
    qualityLoop: {
      ...assessment,
      source,
      ...(terminalAction ? { terminalAction } : {}),
      ...(qualityDebtAttribution ? { qualityDebtAttribution } : {}),
      ...(repairSelection ? { repairSelection } : {}),
    },
  });
}

function normalizeAssessmentForPersistence(
  assessment: ChapterQualityLoopAssessment,
  allowChapterCompletion: boolean,
): ChapterQualityLoopAssessment {
  if (allowChapterCompletion) {
    return assessment;
  }
  const overallStatus = assessment.overallStatus === "valid" || assessment.overallStatus === "missing"
    ? "risk"
    : assessment.overallStatus;
  const recommendedAction = assessment.recommendedAction === "continue"
    ? "patch_repair"
    : assessment.recommendedAction;
  return {
    ...assessment,
    overallStatus,
    recommendedAction,
    patchFirstRequired: recommendedAction === "patch_repair" ? true : assessment.patchFirstRequired,
    recheckRequired: true,
    completionBlocked: true,
  };
}

function appendRepairHistory(
  previous: string | null | undefined,
  assessment: ChapterQualityLoopAssessment,
  terminalAction?: RecordChapterQualityLoopInput["terminalAction"],
): string | undefined {
  if (assessment.recommendedAction === "continue" && !assessment.completionBlocked) {
    return undefined;
  }
  const line = [
    `[quality_loop ${assessment.evaluatedAt}]`,
    `status=${assessment.overallStatus}`,
    `action=${assessment.recommendedAction}`,
    assessment.completionBlocked ? "completion_blocked=true" : "",
    terminalAction ? `terminal=${terminalAction}` : "",
    assessment.signals
      .filter((signal) => signal.status !== "valid")
      .map((signal) => `${signal.artifactType}:${signal.status}`)
      .join(","),
  ].filter(Boolean).join(" ");
  const lines = [
    ...(previous?.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) ?? []),
    line,
  ].slice(-12);
  return lines.join("\n");
}

function resolveContinuableChapterState(
  chapter: Pick<ChapterQualityLoopChapter, "content" | "chapterStatus" | "generationState">,
): Pick<Prisma.ChapterUpdateInput, "chapterStatus" | "generationState"> {
  if (!chapter.content?.trim()) {
    return {};
  }
  return {
    chapterStatus: "completed",
    generationState: "approved",
  };
}

function resolveBlockedChapterState(
  source: RecordChapterQualityLoopInput["source"],
): Pick<Prisma.ChapterUpdateInput, "chapterStatus" | "generationState"> {
  return {
    chapterStatus: "needs_repair",
    ...(source === "pipeline_review" ? {} : { generationState: "reviewed" }),
  };
}

export function buildChapterQualityLoopChapterUpdate(
  chapter: ChapterQualityLoopChapter,
  assessment: ChapterQualityLoopAssessment,
  source: RecordChapterQualityLoopInput["source"],
  terminalAction?: RecordChapterQualityLoopInput["terminalAction"],
  qualityDebtAttribution?: RecordChapterQualityLoopInput["qualityDebtAttribution"],
  repairSelection?: RecordChapterQualityLoopInput["repairSelection"],
  options?: { allowChapterCompletion?: boolean },
): Prisma.ChapterUpdateInput {
  const allowChapterCompletion = options?.allowChapterCompletion ?? true;
  const persistedAssessment = normalizeAssessmentForPersistence(assessment, allowChapterCompletion);
  const persistedTerminalAction = allowChapterCompletion && persistedAssessment.recommendedAction !== "continue"
    ? (terminalAction ?? null)
    : null;
  const nextRepairHistory = appendRepairHistory(
    chapter.repairHistory,
    persistedAssessment,
    persistedTerminalAction,
  );
  const shouldContinueChapter = allowChapterCompletion
    && (persistedAssessment.recommendedAction === "continue" || persistedTerminalAction === "defer_and_continue");
  const continuableChapterState = shouldContinueChapter
    ? resolveContinuableChapterState(chapter)
    : {};
  return {
    riskFlags: serializeRiskFlags(
      chapter.riskFlags,
      persistedAssessment,
      source,
      persistedTerminalAction,
      qualityDebtAttribution,
      repairSelection,
    ),
    ...(nextRepairHistory !== undefined ? { repairHistory: nextRepairHistory } : {}),
    ...(shouldContinueChapter ? continuableChapterState : resolveBlockedChapterState(source)),
  };
}

export class ChapterQualityLoopService {
  async recordAssessment(input: RecordChapterQualityLoopInput): Promise<ChapterQualityLoopAssessment> {
    await input.assertExecutionOwnership?.();
    const chapter = await prisma.chapter.findFirst({
      where: { id: input.chapterId, novelId: input.novelId },
      select: {
        id: true,
        order: true,
        content: true,
        riskFlags: true,
        repairHistory: true,
        chapterStatus: true,
        generationState: true,
      },
    });
    if (!chapter) {
      throw new Error("章节不存在，无法记录质量闭环状态。");
    }
    if (
      input.expectedContentHash !== undefined
      && input.expectedContentHash !== null
      && hashChapterContent(chapter.content) !== input.expectedContentHash
    ) {
      throw new ChapterContentVersionConflictError(
        input.chapterId,
        "章节正文版本已变化，已放弃写入过期质量评估。",
      );
    }

    const allowChapterCompletion = input.allowChapterCompletion ?? true;
    const rawAssessment = buildChapterQualityLoopAssessment({
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder ?? chapter.order,
      score: input.score,
      issues: input.issues,
      runtimePackage: input.runtimePackage,
      replanRecommendation: input.replanRecommendation,
    });
    const assessment = normalizeAssessmentForPersistence(rawAssessment, allowChapterCompletion);
    const terminalAction = !allowChapterCompletion || assessment.recommendedAction === "continue"
      ? null
      : input.terminalAction ?? null;
    await chapterLifecycleService.applyQualityAssessmentState({
      chapterId: input.chapterId,
      data: buildChapterQualityLoopChapterUpdate(
        chapter,
        assessment,
        input.source,
        terminalAction,
        input.qualityDebtAttribution,
        input.repairSelection,
        { allowChapterCompletion },
      ),
      ...(input.expectedContentHash !== undefined ? { expectedContentHash: input.expectedContentHash } : {}),
      ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
    });
    await directorAutomationLedgerEventService.recordQualityLoopAssessment({
      taskId: input.taskId,
      runId: input.runId,
      novelId: input.novelId,
      assessment,
    }).catch(() => null);
    return assessment;
  }
}

export const chapterQualityLoopService = new ChapterQualityLoopService();
