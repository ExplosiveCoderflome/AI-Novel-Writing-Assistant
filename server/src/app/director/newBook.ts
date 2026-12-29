import type {DirectorConfirmRequest} from "@ai-novel/shared/types/novelDirector";
import {
  CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
  matchesCreativeCarryoverSource,
  parseAdoptedAdaptationCarryoverContract,
  requireAdoptedCreativeCarryoverContract,
  resolveCreativeCarryoverCloseness,
  serializeCreativeCarryoverContract,
  type CreativeCarryoverContract,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import { serializeBookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { Novel, Prisma } from "@prisma/client";
import type { WritingPlatform } from "@ai-novel/shared/types/writingPlatform";
import {prisma} from "../../db/prisma";
import {NovelCoreService} from "../../services/novel/NovelCoreService";
import { queueRagUpsert } from "../../services/novel/novelCoreSupport";
import {getLLMSelectionSettings} from "../../services/settings/LLMSelectionSettingsService";
import {getDirectorProductionServices} from "./services";
import {AppError} from "../../middleware/errorHandler";
import {StyleBindingService} from "../../services/styleEngine/StyleBindingService";
import {assertNovelDirectorVersion} from "../../modules/novel/director-routing";
import {artifactContentHash} from "../../modules/director";
import {normalizeDirectorTargetChapterCount} from "../../services/novel/director/runtime/novelDirectorHelpers";
import {novelReferenceService} from "../../services/novel/NovelReferenceService";
import { referenceStyleBindingService } from "../../services/novel/director/reference";
import { writingPlatformRecommendationPrompt } from "../../prompting/prompts/novel/writingPlatformRecommendation.prompts";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { writingPlatformProfileService } from "../../modules/novel/writing-platform";

export function shouldRefreshOpeningBookGoal(input: {
  isOriginalOpening: boolean;
  hasDirectorRun: boolean;
  existingBookGoalJson: string | null | undefined;
  nextBookGoalJson: string | null;
}): boolean {
  if (!input.isOriginalOpening || input.hasDirectorRun) return false;
  return (input.existingBookGoalJson ?? null) !== input.nextBookGoalJson;
}

async function backfillOpeningCarryover(novel: Novel, contract: CreativeCarryoverContract): Promise<Novel> {
  return prisma.$transaction(async (tx) => {
    // Use the same novel row lock as run creation before checking for an existing snapshot.
    const lock = await tx.novel.updateMany({
      where: { id: novel.id, creativeCarryoverContractJson: null, referenceBookAnalysisId: contract.bookAnalysisId,
        writingMode: { not: "continuation" } },
      data: { directorEpoch: { increment: 0 } },
    });
    if (lock.count === 0) return tx.novel.findUniqueOrThrow({ where: { id: novel.id } });
    const run = await tx.directorNextRun.findFirst({ where: { novelId: novel.id }, select: { id: true } });
    if (run) return novel;
    return tx.novel.update({
      where: { id: novel.id },
      data: {
        creativeCarryoverContractJson: serializeCreativeCarryoverContract(contract),
        creativeCarryoverContractSchemaVersion: CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
      },
    });
  });
}

/** New-book handoff is an entry adapter; it creates no legacy director task. */
export async function launchNewDirectorBook(
  input: DirectorConfirmRequest, sourceTaskId: string,
  origin: "creation_studio" | "original_opening" | { claimToken: string } = "creation_studio",
  assertOpeningOwner?: (tx?: Prisma.TransactionClient) => Promise<void>,
) {
  const source = typeof origin === "string" ? origin : "creation_studio";
  const claimToken = typeof origin === "string" ? null : origin.claimToken;
  const selection = await getLLMSelectionSettings();
  const provider = input.provider ?? selection?.provider, model = input.model ?? selection?.model;
  if (!provider || !model) throw new AppError("请先选择可用于创作的模型，再确认开书方向。",400, { uiMessage: { key: "serviceErrors:selectAWritingModelBeforeConfirmingTheBookDirection" } });
  const confirmation = source === "creation_studio" ? await prisma.creationStudioConfirmation.findUniqueOrThrow({where:{workflowTaskId:sourceTaskId}}) : null;
  const lostClaim = () => new AppError("确认请求正在处理中，请稍后重试。", 409, {
    uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" },
  });
  if (confirmation && (confirmation.leaseToken !== claimToken || confirmation.narrativeForm !== "long_novel"
    || (claimToken && confirmation.novelId && confirmation.novelId !== `director-book-${confirmation.id}`))) {
    throw lostClaim();
  }
  const reservedNovelId = confirmation ? confirmation.novelId ?? `director-book-${confirmation.id}` : `director-opening-book-${sourceTaskId}`;
  let existing = await prisma.novel.findUnique({where:{id:reservedNovelId}});
  if (existing?.directorVersion) await assertNovelDirectorVersion(existing.id, "v2", 0);
  // #199: both the request field and the candidate's targetChapterCount can be
  // absent (chapter count left on "AI 推荐" + sparse candidate payload), while
  // the v2 run contract requires a concrete count. Normalize through the same
  // shared fallback the legacy pipeline uses (default 80, clamped to range).
  const chapterCount = normalizeDirectorTargetChapterCount(input.estimatedChapterCount ?? input.candidate.targetChapterCount);
  const requestedCarryover = input.creativeCarryoverContract?.adopted === true ? input.creativeCarryoverContract : null;
  const referenceBookAnalysisId = input.referenceBookAnalysisId ?? undefined;
  const referenceBookAnalysisSections = input.referenceBookAnalysisSections ?? undefined;
  const continuationBookAnalysisId = input.continuationBookAnalysisId ?? undefined;
  const continuationBookAnalysisSections = input.continuationBookAnalysisSections ?? undefined;
  const referenceClosenessMode = input.referenceClosenessMode ?? undefined;
  const isOriginalOpening = source === "original_opening"
    && input.writingMode !== "continuation" && existing?.writingMode !== "continuation";
  const shouldResolveWritingPlatform = source === "original_opening";
  const assertCreationStudioClaim = async (db: Pick<Prisma.TransactionClient, "creationStudioConfirmation"> = prisma) => {
    if (!confirmation || !claimToken) return;
    const owned = await db.creationStudioConfirmation.findFirst({
      where: {
        id: confirmation.id,
        status: "claimed",
        leaseToken: claimToken,
        novelId: existing ? existing.id : null,
        productionTaskId: null,
      },
      select: { id: true },
    });
    if (!owned) throw lostClaim();
  };
  await assertOpeningOwner?.();
  let writingPlatformPreference = input.writingPlatformPreference;
  if (shouldResolveWritingPlatform && !existing?.writingPlatformSnapshotJson) {
    if (existing?.writingPlatform) {
      writingPlatformPreference = existing.writingPlatform as WritingPlatform;
    } else if (writingPlatformPreference === "ai_recommend") {
      writingPlatformPreference = input.candidate.recommendedWritingPlatform
        ?? (await runStructuredPrompt({
          asset: writingPlatformRecommendationPrompt,
          promptInput: {
            narrativeForm: "long_novel",
            title: input.title ?? input.candidate.workingTitle,
            description: input.description ?? input.candidate.logline,
            targetAudience: input.targetAudience,
            bookSellingPoint: input.bookSellingPoint,
            styleTone: input.styleTone,
            originalIdea: input.idea,
          },
          options: {
            taskId: sourceTaskId,
            entrypoint: "auto_director",
            stage: "writing_platform_recommend",
            writingLanguage: input.writingLanguage,
            temperature: 0.25,
          },
        })).output.platform;
      // Re-verify opening ownership immediately after the async model call before any DB mutation.
      await assertOpeningOwner?.();
    }
  }
  if (existing && isOriginalOpening && existing.creativeCarryoverContractJson === null && requestedCarryover
    && existing.referenceBookAnalysisId === referenceBookAnalysisId
    && matchesCreativeCarryoverSource(requestedCarryover, "adaptation", existing.referenceBookAnalysisId, referenceClosenessMode)) {
    existing = await backfillOpeningCarryover(existing, requestedCarryover);
  }
  const adoptedCarryover = existing && isOriginalOpening
    ? parseAdoptedAdaptationCarryoverContract(existing.creativeCarryoverContractJson)
    : requestedCarryover;
  const carryoverMode = existing && isOriginalOpening
    ? existing.referenceBookAnalysisId ? "adaptation" as const : ""
    : input.writingMode === "continuation" && continuationBookAnalysisId
    ? "continuation" as const
    : referenceBookAnalysisId ? "adaptation" as const : "";
  const adoptedOpeningCarryover = source === "original_opening" && adoptedCarryover?.adopted === true
    ? requireAdoptedCreativeCarryoverContract(
      adoptedCarryover,
      carryoverMode,
      existing && isOriginalOpening ? existing.referenceBookAnalysisId
        : carryoverMode === "continuation" ? continuationBookAnalysisId : referenceBookAnalysisId,
      referenceClosenessMode,
    )
    : adoptedCarryover?.adopted === true ? adoptedCarryover : null;
  const serializedBookGoal = serializeBookGoal(input.bookGoal);
  if (existing && isOriginalOpening) {
    const existingRun = await prisma.directorNextRun.findFirst({ where: { novelId: existing.id }, select: { id: true } });
    if (shouldRefreshOpeningBookGoal({
      isOriginalOpening,
      hasDirectorRun: Boolean(existingRun),
      existingBookGoalJson: existing.bookGoalJson,
      nextBookGoalJson: serializedBookGoal,
    })) {
      existing = await prisma.novel.update({
        where: { id: existing.id },
        data: { bookGoalJson: serializedBookGoal },
      });
    }
  }
  const createPayload = {
    id: reservedNovelId,
    title: input.title ?? input.candidate.workingTitle,
    description: input.description ?? input.candidate.logline,
    directorVersion: "v2" as const,
    openingIssuePolicy: input.issuePolicy,
    writingLanguage: input.writingLanguage,
    writingPlatformPreference: shouldResolveWritingPlatform ? writingPlatformPreference : undefined,
    bookSellingPoint: input.bookSellingPoint,
    styleTone: input.styleTone,
    estimatedChapterCount: chapterCount,
    defaultChapterLength: input.defaultChapterLength,
    projectMode: input.projectMode,
    writingMode: input.writingMode,
    worldId: input.worldId,
    genreId: input.genreId,
    primaryStoryModeId: input.primaryStoryModeId,
    secondaryStoryModeId: input.secondaryStoryModeId,
    targetAudience: input.targetAudience,
    competingFeel: input.competingFeel,
    first30ChapterPromise: input.first30ChapterPromise,
    commercialTags: input.commercialTags,
    narrativePov: input.narrativePov,
    pacePreference: input.pacePreference,
    emotionIntensity: input.emotionIntensity,
    aiFreedom: input.aiFreedom,
    postGenerationStyleReviewEnabled: input.postGenerationStyleReviewEnabled,
    sourceNovelId: input.sourceNovelId,
    sourceKnowledgeDocumentId: input.sourceKnowledgeDocumentId,
    continuationBookAnalysisId,
    continuationBookAnalysisSections,
    referenceBookAnalysisId,
    referenceBookAnalysisSections,
    creativeCarryoverContractJson: adoptedOpeningCarryover ? serializeCreativeCarryoverContract(adoptedOpeningCarryover) : null,
    creativeCarryoverContractSchemaVersion: adoptedOpeningCarryover ? CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION : null,
    bookGoalJson: serializedBookGoal,
  };
  let confirmationBoundInTx = false;
  let novel: Novel | Awaited<ReturnType<NovelCoreService["createNovel"]>>;
  if (existing) {
    novel = existing;
  } else if (typeof prisma.$transaction === "function") {
    novel = await prisma.$transaction(async (tx) => {
      await assertOpeningOwner?.(tx);
      await assertCreationStudioClaim(tx);
      const created = await new NovelCoreService().createNovel(createPayload, tx);
      if (confirmation && !confirmation.novelId) {
        const bound = await tx.creationStudioConfirmation.updateMany({
          where: { id: confirmation.id, status: "claimed", leaseToken: claimToken, novelId: null, productionTaskId: null },
          data: { novelId: created.id },
        });
        if (!bound.count) throw lostClaim();
        confirmationBoundInTx = true;
      }
      return created;
    });
    queueRagUpsert("novel", novel.id);
    if (novel.worldId) {
      queueRagUpsert("world", novel.worldId);
    }
  } else {
    await assertOpeningOwner?.();
    await assertCreationStudioClaim();
    novel = await new NovelCoreService().createNovel(createPayload);
  }
  if (existing && shouldResolveWritingPlatform && !existing.writingPlatformSnapshotJson
    && writingPlatformPreference && writingPlatformPreference !== "ai_recommend") {
    const platformSnapshot = await writingPlatformProfileService.snapshot(writingPlatformPreference, "long_novel");
    const updated = await prisma.novel.updateMany({
      where: { id: novel.id, writingPlatformSnapshotJson: existing.writingPlatformSnapshotJson ?? null,
        writingPlatform: existing.writingPlatform ?? null },
      data: {
        writingPlatform: writingPlatformPreference,
        writingPlatformProfileVersion: platformSnapshot.profileVersion,
        writingPlatformSnapshotJson: JSON.stringify(platformSnapshot),
      },
    });
    if (updated.count) {
      novel = { ...novel, writingPlatform: writingPlatformPreference,
        writingPlatformProfileVersion: platformSnapshot.profileVersion,
        writingPlatformSnapshotJson: JSON.stringify(platformSnapshot) };
    } else {
      const current = await prisma.novel.findUnique({ where: { id: novel.id } });
      if (!current) throw new AppError("Novel not found.", 404, { uiMessage: { key: "serviceErrors:novelNotFound" } });
      novel = current;
    }
  }
  if (!existing?.directorVersion && novel.directorVersion !== "v2") {
    await prisma.novel.update({where: {id: novel.id}, data: {directorVersion: "v2"}});
  }
  await new StyleBindingService().ensureNovelDefault(novel.id, input.styleProfileId);
  const bookAnalysisId = existing ? existing.referenceBookAnalysisId : referenceBookAnalysisId;
  if (bookAnalysisId && !input.styleProfileId && novel.writingMode !== "continuation") {
    await referenceStyleBindingService.scheduleOrBindForNovel({
      novelId: novel.id, referenceBookAnalysisId: bookAnalysisId, writingMode: novel.writingMode,
      closenessMode: adoptedOpeningCarryover
        ? resolveCreativeCarryoverCloseness(adoptedOpeningCarryover) : referenceClosenessMode,
      provider, model,
    });
  }
  if (confirmation && !confirmation.novelId && !confirmationBoundInTx) {
    const bound = await prisma.creationStudioConfirmation.updateMany({
      where: { id: confirmation.id, status: "claimed", leaseToken: claimToken, novelId: null, productionTaskId: null },
      data: { novelId: novel.id },
    });
    if (!bound.count) throw lostClaim();
  }
  const end = input.autoExecutionPlan?.endOrder ?? (input.runMode === "full_book_autopilot" ? chapterCount : undefined);
  const executionRange = source === "original_opening" && ["full_book_autopilot","auto_to_execution"].includes(input.runMode ?? "") && end
    ? {from:input.autoExecutionPlan?.startOrder ?? 1,to:end} : undefined;
  const baseStoryInput = source === "original_opening"
    ? `${input.idea}\n\n已选定的开书方向：\n${JSON.stringify(input.candidate)}`
    : input.idea;
  const referenceBlock = await novelReferenceService.buildV2OpeningReferenceBlock({
    writingMode: input.writingMode,
    referenceBookAnalysisId: existing && isOriginalOpening
      ? adoptedOpeningCarryover?.bookAnalysisId ?? existing.referenceBookAnalysisId
      : referenceBookAnalysisId,
    referenceBookAnalysisSections,
    continuationBookAnalysisId,
    continuationBookAnalysisSections,
    adoptedCarryover: adoptedOpeningCarryover,
    closenessMode: existing && isOriginalOpening && adoptedOpeningCarryover
      ? resolveCreativeCarryoverCloseness(adoptedOpeningCarryover)
      : referenceClosenessMode ?? null,
  });
  const storyInput = referenceBlock ? `${baseStoryInput}\n\n${referenceBlock}` : baseStoryInput;
  await assertOpeningOwner?.();
  if (confirmation && claimToken && !await prisma.creationStudioConfirmation.findFirst({
    where: { id: confirmation.id, status: "claimed", leaseToken: claimToken, novelId: novel.id, productionTaskId: null },
    select: { id: true },
  })) throw lostClaim();
  const result = await getDirectorProductionServices().http.commandService.execute({type:"open_run",novelId:novel.id,driver:source === "original_opening" && input.runMode !== "stage_review" ? "auto" : "assisted",stepIdsInScope:null,
    idempotencyKey:`${source === "creation_studio" ? "creation-studio" : source}:${sourceTaskId}:director`,launchInput:{storyInput,estimatedChapterCount:chapterCount,userPreferredVolumeCount:input.userPreferredVolumeCount,
      ...(typeof input.defaultChapterLength === "number" ? {defaultChapterLength: input.defaultChapterLength} : {}),
      ...(input.polishChapterTitles ? {polishChapterTitles: true} : {}),
      openingIssuePolicy: input.issuePolicy,
      ...(isOriginalOpening ? {openingCarryoverContractHash: artifactContentHash(novel.creativeCarryoverContractJson)} : {}),
      worldMode:input.worldId ? "reuse" : input.worldSetupMode === "skip" ? "skip" : "generate",targetMode:"opening",provider,model,temperature:input.temperature ?? selection?.temperature,executionRange}});
  return {novel,workflowTaskId:result.runId};
}
