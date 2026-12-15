import { retainedOutlineChapterFields } from "../../../../modules/planning/outline/constraints";
import type {
  VolumeBeatSheet,
  VolumePlan,
  VolumePlanDocument,
} from "@ai-novel/shared/types/novel";
import { assessChapterExecutionContractShape } from "@ai-novel/shared/types/chapterTaskSheetQuality";
import {
  ChapterScenePlanNormalizationError,
  constrainChapterTargetWordCount,
  normalizeChapterScenePlan,
  serializeChapterScenePlan,
} from "@ai-novel/shared/types/chapterLengthControl";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { StructuredOutputError } from "../../../../llm/structuredOutput";
import { volumeChapterExecutionContractPrompt } from "../../../../prompting/prompts/novel/volume/chapterDetail.prompts";
import { buildVolumeChapterDetailContextBlocks } from "../../../../prompting/prompts/novel/volume/contextBlocks";
import type { StoryMacroPlanService } from "../../storyMacro/StoryMacroPlanService";
import {
  ChapterTaskSheetQualityGateService,
  ChapterTaskSheetQualityGateError,
} from "../ChapterTaskSheetQualityGateService";
import { recordChapterExecutionContinuityAssessment } from "./continuity/ChapterExecutionContinuityReview";
import type {
  VolumeGenerateOptions,
  VolumeGenerationNovel,
  VolumeWorkspace,
} from "../volumeModels";

type StoryMacroPlanResult = Awaited<ReturnType<StoryMacroPlanService["getPlan"]>> | null;
type ContractResult = {
  purpose: string; exclusiveEvent: string; endingState: string; nextChapterEntryState: string;
  conflictLevel: number; revealLevel: number; targetWordCount: number; mustAvoid: string;
  payoffRefs: string[]; taskSheet: string; sceneCards: string;
};
type QualityEvent = Parameters<NonNullable<VolumeGenerateOptions["onChapterTaskSheetQuality"]>>[0];

export function shouldRetryChapterExecutionContract(error: unknown, attempt: number): boolean {
  if (attempt > 0) {
    return false;
  }
  if (error instanceof ChapterScenePlanNormalizationError) {
    return true;
  }
  return Boolean(
    error
    && typeof error === "object"
    && (error as { promptQualityFailureKind?: unknown }).promptQualityFailureKind === "post_validate_failed"
  );
}

export function canReuseChapterExecutionContract(input: {
  novelId: string;
  volumeId: string;
  chapter: VolumePlan["chapters"][number];
}): boolean {
  return assessChapterExecutionContractShape({
    novelId: input.novelId,
    volumeId: input.volumeId,
    chapterId: input.chapter.id,
    chapterOrder: input.chapter.chapterOrder,
    title: input.chapter.title,
    summary: input.chapter.summary,
    purpose: input.chapter.purpose,
    exclusiveEvent: input.chapter.exclusiveEvent,
    endingState: input.chapter.endingState,
    nextChapterEntryState: input.chapter.nextChapterEntryState,
    conflictLevel: input.chapter.conflictLevel,
    revealLevel: input.chapter.revealLevel,
    targetWordCount: input.chapter.targetWordCount,
    mustAvoid: input.chapter.mustAvoid,
    payoffRefs: input.chapter.payoffRefs,
    taskSheet: input.chapter.taskSheet,
    sceneCards: input.chapter.sceneCards,
  }).canEnterExecution;
}

export async function generateChapterTaskSheetDetail(params: {
  promptInput: {
    previousChapterResult?: import("@ai-novel/shared/types/chapterTaskSheetQuality").ChapterExecutionContractQualityCandidate["previousChapterResult"];
    novel: VolumeGenerationNovel;
    workspace: VolumeWorkspace;
    storyMacroPlan: StoryMacroPlanResult;
    strategyPlan: VolumePlanDocument["strategyPlan"];
    targetVolume: VolumePlan;
    targetBeatSheet: VolumeBeatSheet | null;
    targetChapter: VolumePlan["chapters"][number];
    guidance?: string;
    detailMode: "task_sheet";
  };
  options: VolumeGenerateOptions;
  pageContract?: {stale: boolean; approvedTaskSheet?: string};
}): Promise<ContractResult> {
  const existingChapter = params.promptInput.targetChapter;
  const bookDefaultChapterLength = params.options.defaultChapterLength ?? params.promptInput.novel?.defaultChapterLength ?? null;
  const chapterLengthAnchor = existingChapter.targetWordCount ?? bookDefaultChapterLength;
  const approvedTaskSheet = params.pageContract?.approvedTaskSheet;
  const retained = retainedOutlineChapterFields(existingChapter.id);
  if (
    !params.options.forceRegenerate &&
    !params.pageContract?.stale &&
    !params.promptInput.guidance?.trim()
    && canReuseChapterExecutionContract({
      novelId: params.promptInput.workspace.novelId,
      volumeId: params.promptInput.targetVolume.id,
      chapter: existingChapter,
    })
  ) {
    const reusedTargetWordCount = existingChapter.targetWordCount ?? bookDefaultChapterLength ?? 2200;
    const scenePlan = normalizeChapterScenePlan(
      JSON.parse(existingChapter.sceneCards ?? "{}"),
      reusedTargetWordCount,
    );
    return {
      purpose: existingChapter.purpose?.trim() || existingChapter.summary.trim(),
      exclusiveEvent: existingChapter.exclusiveEvent?.trim() || existingChapter.summary.trim(),
      endingState: existingChapter.endingState?.trim() || "本章完成当前章节任务，并为下一章留下明确入口。",
      nextChapterEntryState: existingChapter.nextChapterEntryState?.trim() || existingChapter.endingState?.trim() || "下一章承接本章结果继续推进。",
      conflictLevel: existingChapter.conflictLevel ?? 3,
      revealLevel: existingChapter.revealLevel ?? 2,
      targetWordCount: reusedTargetWordCount,
      mustAvoid: existingChapter.mustAvoid?.trim() || "避免偏离本章任务单和卷节奏。",
      payoffRefs: existingChapter.payoffRefs,
      taskSheet: existingChapter.taskSheet?.trim() ?? "",
      sceneCards: serializeChapterScenePlan(scenePlan),
    };
  }

  let lastError: Error | null = null;
  let qualityFeedback: string | null = null;
  let usable: {
    value: ContractResult;
    report: QualityEvent;
    candidate: import("@ai-novel/shared/types/chapterTaskSheetQuality").ChapterExecutionContractQualityCandidate;
  } | null = null;
  const qualityGate = new ChapterTaskSheetQualityGateService(params.options.chapterContractPorts?.semanticAssessor);
  const publish = async (saved: NonNullable<typeof usable>) => {
    if (
      !params.options.chapterContractPorts
      && saved.report.assessment
      && saved.candidate.previousChapterResult?.content?.trim()
      && params.options.provider
      && params.options.model
    ) {
      await recordChapterExecutionContinuityAssessment(
        {
          ...saved.candidate,
          chapterId: params.promptInput.targetChapter.chapterId || saved.candidate.chapterId,
        },
        {
          provider: params.options.provider,
          model: params.options.model,
          mode: params.options.chapterTaskSheetQualityMode,
        },
        saved.report.assessment,
      ).catch(() => undefined);
    }
    await params.options.onChapterTaskSheetQuality?.(saved.report);
    return saved.value;
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    params.options.signal?.throwIfAborted();
    try {
      const basePromptInput = bookDefaultChapterLength != null
        && params.promptInput.novel
        && params.promptInput.novel.defaultChapterLength !== bookDefaultChapterLength
        ? {
          ...params.promptInput,
          novel: {
            ...params.promptInput.novel,
            defaultChapterLength: bookDefaultChapterLength,
          },
        }
        : params.promptInput;
      const promptInput = qualityFeedback || approvedTaskSheet
        ? {
          ...basePromptInput,
          guidance: [
            basePromptInput.guidance?.trim(),
            approvedTaskSheet && `按作者本次采纳的任务单重新准备场景卡，原样保留该任务单：\n${approvedTaskSheet}`,
            qualityFeedback && `上一版章节执行合同未通过质量门禁：${qualityFeedback}`,
          ].filter(Boolean).join("\n"),
        }
        : basePromptInput;
      const generated = await (params.options.chapterContractPorts?.invokePrompt ?? runStructuredPrompt)({
        asset: volumeChapterExecutionContractPrompt,
        promptInput,
        contextBlocks: buildVolumeChapterDetailContextBlocks(promptInput),
        options: {
          provider: params.options.provider,
          model: params.options.model,
          temperature: params.options.temperature ?? 0.35,
          taskId: params.options.taskId,
          entrypoint: params.options.entrypoint,
          novelId: promptInput.workspace.novelId,
          volumeId: promptInput.targetVolume.id,
          chapterId: promptInput.targetChapter.id,
          stage: "chapter_execution_contract",
          itemKey: "chapter_detail_bundle",
          scope: "chapter_detail",
          triggerReason: "chapter_detail_generation",
          signal: params.options.signal,
        },
      });
      const purpose = retained?.purpose ?? generated.output.purpose;
      const payoffRefs = retained ? [...new Set([...retained.payoffRefs, ...generated.output.payoffRefs])] : generated.output.payoffRefs;
      const taskSheet = approvedTaskSheet ?? generated.output.taskSheet.trim();
      const effectiveTargetWordCount = constrainChapterTargetWordCount(
        generated.output.targetWordCount,
        chapterLengthAnchor,
      ) ?? generated.output.targetWordCount;
      const scenePlan = normalizeChapterScenePlan(
        {
          scenes: generated.output.sceneCards,
          readerExperience: generated.output.readerExperience,
        },
        effectiveTargetWordCount,
      );
      let assessment: QualityEvent["assessment"];
      const qualityCandidate = {
        previousChapterResult: promptInput.previousChapterResult,
        novelId: promptInput.workspace.novelId,
        volumeId: promptInput.targetVolume.id,
        chapterId: promptInput.targetChapter.id,
        chapterOrder: promptInput.targetChapter.chapterOrder,
        title: promptInput.targetChapter.title,
        summary: promptInput.targetChapter.summary,
        purpose,
        exclusiveEvent: generated.output.exclusiveEvent,
        endingState: generated.output.endingState,
        nextChapterEntryState: generated.output.nextChapterEntryState,
        conflictLevel: generated.output.conflictLevel,
        revealLevel: generated.output.revealLevel,
        targetWordCount: effectiveTargetWordCount,
        mustAvoid: generated.output.mustAvoid,
        payoffRefs,
        taskSheet,
        sceneCards: serializeChapterScenePlan(scenePlan),
      };
      const quality = await qualityGate.evaluate(qualityCandidate, {
        mode: params.options.chapterTaskSheetQualityMode,
        onEvaluated: event => {assessment = event.assessment;},
        provider: params.options.provider,
        model: params.options.model,
        taskId: params.options.taskId,
        entrypoint: params.options.entrypoint,
        signal: params.options.signal,
      });
      if (!quality.canEnterExecution) throw new ChapterTaskSheetQualityGateError(quality);
      const guidance = [...quality.repairGuidance, ...quality.issues.map(issue => issue.repairHint)].filter(Boolean);
      const value = {
        purpose: purpose.trim(),
        exclusiveEvent: generated.output.exclusiveEvent.trim(),
        endingState: generated.output.endingState.trim(),
        nextChapterEntryState: generated.output.nextChapterEntryState.trim(),
        conflictLevel: generated.output.conflictLevel,
        revealLevel: generated.output.revealLevel,
        targetWordCount: effectiveTargetWordCount,
        mustAvoid: generated.output.mustAvoid.trim(),
        payoffRefs,
        // Detailed review guidance remains in the published quality report.
        taskSheet,
        sceneCards: serializeChapterScenePlan(scenePlan),
      };
      usable = {
        value,
        candidate: qualityCandidate,
        report: {
          chapterId: promptInput.targetChapter.id,
          chapterOrder: promptInput.targetChapter.chapterOrder,
          result: quality,
          assessment,
        },
      };
      // Share the existing two-attempt allowance with shape repair; never add a third generation.
      const maxQualityRepairAttempts = Math.max(0, params.options.maxQualityRepairAttempts ?? 1);
      const hasActionableRepairNeed = Boolean(
        assessment?.recommendedHandling === "repair_contract"
        && (
          assessment.verdict !== "usable"
          || !assessment.safeToSync
          || assessment.issues.some((issue) => issue.severity !== "low")
        ),
      );
      if (attempt === 0 && maxQualityRepairAttempts > 0
        && params.options.chapterTaskSheetQualityMode === "full_book_autopilot"
        && hasActionableRepairNeed) {
        qualityFeedback = [quality.summary, ...guidance].join("\n");
        continue;
      }
      return publish(usable);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("章节执行合同生成失败。");
      if (attempt > 0 && usable && !params.options.signal?.aborted && (
        shouldRetryChapterExecutionContract(error, 0)
        || (error instanceof StructuredOutputError && error.category !== "transport_error")
      )) return publish(usable);
      if (!shouldRetryChapterExecutionContract(error, attempt)) {
        throw lastError;
      }
      qualityFeedback = lastError.message;
    }
  }

  throw lastError ?? new Error("章节执行合同生成失败。");
}
