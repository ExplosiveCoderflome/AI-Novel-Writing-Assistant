import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  storyTimelineService,
  timelineCheckerService,
  timelineContextService,
  timelineExtractorService,
  timelinePromptAdapter,
} from "../../../../modules/timeline";
import type { TimelineExtractorOutput } from "../../../../prompting/prompts/novel/timelineExtractor.prompts";
import {
  chapterTimelineFinalizationService,
  type ChapterTimelineFinalizationMode,
  type ChapterTimelineGateResult,
} from "../ChapterTimelineFinalizationService";

export async function prepareArtifactTimelineInput(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  content: string;
}): Promise<{ timelineExtractionEnabled: boolean; timelineContextText: string }> {
  const alreadyFinalized = await chapterTimelineFinalizationService.hasCurrentFinalization({
    novelId: input.novelId,
    chapterId: input.chapterId,
    content: input.content,
  }).catch(() => false);
  if (alreadyFinalized) {
    return { timelineExtractionEnabled: false, timelineContextText: "" };
  }
  const timelineContext = await timelineContextService.buildForChapter({
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterIndex: input.chapterOrder,
  }).catch(() => null);
  if (!timelineContext) {
    return { timelineExtractionEnabled: false, timelineContextText: "" };
  }
  return {
    timelineExtractionEnabled: true,
    timelineContextText: timelinePromptAdapter.toPromptBlock(timelineContext, {
      maxPreviousEvents: 25,
      maxSoftHooks: 15,
      maxAddressedHooks: 10,
    }),
  };
}

export async function buildTimelineGateFromArtifactDelta(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  content: string;
  timelineDelta: TimelineExtractorOutput;
}): Promise<ChapterTimelineGateResult | null> {
  const timelineContext = await timelineContextService.buildForChapter({
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterIndex: input.chapterOrder,
  }).catch(() => null);
  if (!timelineContext) return null;

  const extractedEvents = timelineExtractorService.normalizeEvents(input.timelineDelta);
  const extractedHooks = timelineExtractorService.normalizeHooks(input.timelineDelta);
  const result = timelineCheckerService.checkChapter({
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterIndex: input.chapterOrder,
    extractedEvents,
    timelineContext,
    chapterContent: input.content,
  });
  await storyTimelineService.saveCheckReport({
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterIndex: input.chapterOrder,
    result,
  }).catch(() => null);

  return {
    result,
    extractedEvents,
    extractedHooks,
    timeAnchor: input.timelineDelta.timeAnchor ?? null,
    addressedHookIds: input.timelineDelta.addressedHookIds ?? [],
    resolvedHookIds: input.timelineDelta.resolvedHookIds ?? [],
    extractorSucceeded: true,
    extractorError: null,
    timelineContext,
  };
}

export async function commitTimelineFromArtifactDelta(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  content: string;
  timelineDelta?: TimelineExtractorOutput | null;
  mode?: ChapterTimelineFinalizationMode;
  provider?: string;
  model?: string;
  temperature?: number;
}): Promise<boolean> {
  if (!input.timelineDelta) return false;
  const alreadyFinalized = await chapterTimelineFinalizationService.hasCurrentFinalization({
    novelId: input.novelId,
    chapterId: input.chapterId,
    content: input.content,
  }).catch(() => false);
  if (alreadyFinalized) return true;

  const timelineGate = await buildTimelineGateFromArtifactDelta({
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterOrder: input.chapterOrder,
    content: input.content,
    timelineDelta: input.timelineDelta,
  });
  if (!timelineGate) return false;

  const finalized = await chapterTimelineFinalizationService.finalizeCurrentContent({
    novelId: input.novelId,
    chapterId: input.chapterId,
    content: input.content,
    timelineGate,
    mode: input.mode ?? "stable",
    sourceStage: "chapter_artifact_delta",
    request: {
      provider: input.provider as LLMProvider | undefined,
      model: input.model,
      temperature: input.temperature,
    },
  });
  return finalized.checkpointWritten;
}

export async function ensureTimelineFinalizedAfterArtifactSync(input: {
  novelId: string;
  chapterId: string;
  content: string;
  mode?: ChapterTimelineFinalizationMode;
  provider?: string;
  model?: string;
  temperature?: number;
}): Promise<void> {
  const alreadyFinalized = await chapterTimelineFinalizationService.hasCurrentFinalization({
    novelId: input.novelId,
    chapterId: input.chapterId,
    content: input.content,
  }).catch(() => false);
  if (alreadyFinalized) return;

  await chapterTimelineFinalizationService.finalizeCurrentContent({
    novelId: input.novelId,
    chapterId: input.chapterId,
    content: input.content,
    mode: input.mode ?? "stable",
    sourceStage: "chapter_artifact_sync_fallback",
    qualityDebt: input.mode === "degraded",
    request: {
      provider: input.provider as LLMProvider | undefined,
      model: input.model,
      temperature: input.temperature,
    },
  }).catch((error) => {
    console.warn("[chapter-artifacts] fallback timeline finalization failed", {
      novelId: input.novelId,
      chapterId: input.chapterId,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}
