import {hashProductionContent} from "../../modules/production";
import {outlineOpenBookService} from "../../modules/planning/outline";
import {StoryMacroPlanService} from "../../services/novel/storyMacro/StoryMacroPlanService";
import {extractBookRoadmapFromConstraintEngineJson, normalizeDecomposition} from "../../services/novel/storyMacro/storyMacroPlanUtils";
import {prisma} from "../../db/prisma";
import {extractRedLineTexts, parseScopedRedLines} from "@ai-novel/shared/types/bookContractRedLines";
import {parseBookGoalJson} from "@ai-novel/shared/types/director/bookGoal";
import {
  normalizePromptConstraintMode,
  type AIFreedom,
  type EmotionIntensity,
  type NarrativePov,
  type PacePreference,
  type ProjectMode,
  type PromptConstraintMode,
  type SimpleCreationShelfProjection,
  type VolumePlanDocument,
  type WritingLanguage,
} from "@ai-novel/shared/types/novel";
import type {
  DirectorStartSetupSummary,
  DirectorStartStoryInputSource,
} from "@ai-novel/shared/types/director/workspace";
import { buildDirectorStartFallbackStoryDraft } from "@ai-novel/shared/types/director/startFallbackDraft";
import type {
  DirectorWorkspaceDeltaResponse,
  DirectorWorkspaceProseMode,
  DirectorWorkspaceRevisionSummary,
} from "@ai-novel/shared/types/director/workspaceStatus";
import {AppError} from "../../middleware/errorHandler";
import {FactIntegrityError,PrismaRunRepository, type RunContract} from "../../modules/director";
import {readRunExecutionEpoch} from "../../modules/novel/director-routing";
import {MANUAL_CHAPTER_PLAN_VERSION} from "./productionKernel/manual/contract";
import {resolveSavedReviewContexts,type SavedReviewContext} from "./projections/confirmationRoutes";
import {canApproveProse,chapterApprovalFingerprint} from "./revisions/chapterReview";
import {applySavedChapterPlanFields} from "./productionInputs";
import {
  projectDirectorWorkspaceChapter,
  projectWorldMaterials,
  projectCharacterMaterials,
  readDirectorWorkspaceChapter,
  readDirectorWorkspaceChaptersBatch,
  readDirectorWorkspaceStatus,
  readDirectorWorkspaceSummaryChapters,
  savedStringList,
} from "./workspace/index";
import {directorVolumeChapterPlanFilter, savedVolumeWorkspace} from "./planning";
import { readActiveManuscriptChapters } from "../../modules/novel/manuscript/application/ManuscriptIsolation";
import { readNovelBookDirector } from "../../services/novel/catalog";
import { projectBookCompletion, readBookCompletionActivity } from "../../services/novel/production/completion";
import { readCharacterForwardPlanNotices } from "../../services/novel/characters/forwardAdjustments/plans";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../services/novel/chapterEditor/synchronization";
export {
  readDirectorLedgers,
  readDirectorWorkspaceChapter,
  readDirectorWorkspaceChaptersBatch,
  readDirectorWorkspaceStatus,
} from "./workspace/index";

export interface ReadDirectorWorkspaceOptions {
  precomputedRevision?: DirectorWorkspaceRevisionSummary;
  proseMode?: DirectorWorkspaceProseMode;
  includeChapterIds?: string[];
  includeLatestWritten?: boolean;
}

/** Saved book display never reads task seeds or repairs compatibility records. */
export async function readDirectorWorkspace(
  novelId: string,
  options?: ReadDirectorWorkspaceOptions,
) {
  const proseMode: DirectorWorkspaceProseMode = options?.proseMode === "summary" ? "summary" : "full";
  // Read revision BEFORE querying snapshot tables so concurrent writes during initial load
  // can never pair stale chapter/planning rows with a newer `workspaceRevision` (preventing
  // subsequent `/workspace/delta` polls from falsely treating stale data as up to date).
  const revision = options?.precomputedRevision ?? await readDirectorWorkspaceStatus(novelId);
  const manuscriptProject = await prisma.manuscriptProject.findUnique({
    where: { novelId },
    select: { id: true },
  });
  const shouldIncludeFullChapters = proseMode === "full" && !manuscriptProject;
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    include: {
      genre: { select: { id: true, name: true } },
      primaryStoryMode: { select: { id: true, name: true } },
      secondaryStoryMode: { select: { id: true, name: true } },
      sourceNovel: { select: { id: true, title: true } },
      sourceKnowledgeDocument: { select: { id: true, title: true } },
      continuationBookAnalysis: { select: { id: true, title: true } },
      storyMacroPlan: {
        select: {
          storyInput: true,
          decompositionJson: true,
          constraintEngineJson: true,
          stateJson: true,
        },
      },
      world: true,
      novelWorld: true,
      bookContract: true,
      characters: { orderBy: { createdAt: "asc" } },
      ...(shouldIncludeFullChapters
        ? {
          chapters: {
            orderBy: { order: "asc" },
            include: {
              artifactSyncCheckpoints: {
                where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
                select: { artifactType: true, contentHash: true },
              },
            },
          },
        }
        : {}),
      volumePlans: {
        where: directorVolumeChapterPlanFilter(novelId),
        orderBy: { sortOrder: "asc" },
        include: { chapters: { orderBy: { chapterOrder: "asc" } } },
      },
    },
  });
  if (!novel) throw new AppError("小说不存在。",404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  const [activeChapters, bookDirector, characterForwardPlanNotices] = await Promise.all([
    proseMode === "full" && manuscriptProject ? readActiveManuscriptChapters(prisma, novelId) : null,
    novel.estimatedChapterCount ? readNovelBookDirector(novel) : null,
    readCharacterForwardPlanNotices(prisma, novelId),
  ]);
  const bindingRow=await prisma.outlineBookBinding.findUnique({where:{novelId},select:{projectId:true}});
  const outlineBinding=bindingRow ? await outlineOpenBookService.getBinding(bindingRow.projectId) : null;
  const runs=new PrismaRunRepository();
  const runId=await runs.findActiveRunIdByNovel(novelId);
  const contract=runId ? await runs.getContract(runId) : null, control=runId ? await runs.getControl(runId) : null;
  let continuationRun = contract?.runId === bookDirector?.runId ? contract : null;
  if (bookDirector && (!continuationRun || continuationRun.planVersion === MANUAL_CHAPTER_PLAN_VERSION)) {
    const latest = await prisma.directorNextRun.findFirst({
      where: {novelId, planVersion: {not: MANUAL_CHAPTER_PLAN_VERSION}}, orderBy: [{createdAt: "desc"}, {id: "desc"}],
      select: {contractJson: true},
    });
    continuationRun = latest && readRunExecutionEpoch(latest.contractJson) === novel.directorEpoch
      ? JSON.parse(latest.contractJson) as RunContract : null;
  }
  const continuationStoryInput = continuationRun?.launchInput?.storyInput ?? novel.storyMacroPlan?.storyInput ?? novel.description;
  let reviewContexts:SavedReviewContext[]=[],reviewContextError:string|null=null;
  try {if(contract && control) reviewContexts=await resolveSavedReviewContexts({contract,control});}
  catch(error) {if(!(error instanceof FactIntegrityError)) throw error;reviewContextError=error.message;}
  const version = await prisma.volumePlanVersion.findFirst({where:{novelId,status:"active"},orderBy:{version:"desc"}});
  const saved = savedVolumeWorkspace(novelId, version, novel.volumePlans);
  const taskSheet = reviewContexts.find(context => context.type === "chapter_task_sheet");
  const savedPlans = taskSheet ? novel.volumePlans.flatMap(volume => volume.chapters)
    .filter(chapter => chapter.chapterOrder >= taskSheet.from! && chapter.chapterOrder <= taskSheet.to!) : [];
  const planning = savedPlans.reduce(applySavedChapterPlanFields, saved);
  const chapterReviewFingerprint = contract && taskSheet && version && canApproveProse(contract) ? chapterApprovalFingerprint(version.id,savedPlans) : undefined;
  const batch = reviewContexts.find(context => context.type === "chapter_batch_closed");
  const batchRange = batch && typeof batch.from === "number" && typeof batch.to === "number"
    ? { from: batch.from, to: batch.to }
    : null;
  const executionContract = reviewContexts.find(context => context.type === "chapter_execution_contract");
  const executionPlanRange = executionContract
    && typeof executionContract.from === "number"
    && typeof executionContract.to === "number"
    ? { from: executionContract.from, to: executionContract.to }
    : null;

  let chapters: SimpleCreationShelfProjection["chapters"];
  let executionPlans: { id: string; order: number; title: string; taskSheet: string | null; sceneCards: string | null; targetWordCount: number | null; mustAvoid: string | null }[];
  let proseReviewHashes: Record<string, string> | undefined;
  let bookCompletionTarget: number | null;
  let completionChapters: Array<{
    id: string;
    order: number;
    content?: string | null;
    hasContent?: boolean;
    chapterStatus: string | null;
    generationState: string | null;
    riskFlags: string | null;
  }>;

  if (proseMode === "summary") {
    const summaryResult = await readDirectorWorkspaceSummaryChapters({
      novelId,
      manuscriptProjectId: manuscriptProject?.id ?? null,
      includeChapterIds: options?.includeChapterIds,
      includeLatestWritten: options?.includeLatestWritten,
      batchRange,
      executionPlanRange,
    });
    completionChapters = summaryResult.chapters;
    bookCompletionTarget = manuscriptProject ? summaryResult.chapters.length : novel.estimatedChapterCount;
    proseReviewHashes = batchRange
      ? Object.fromEntries(
        summaryResult.chapters
          .filter((row) => row.order >= batchRange.from && row.order <= batchRange.to && row.content?.trim())
          .map((row) => [row.id, hashProductionContent(row.content!)]),
      )
      : undefined;
    chapters = summaryResult.chapters.map((chapter) => {
      const { activeManuscriptProjectId: _ignored, executionPlan: _executionPlan, ...projected } = projectDirectorWorkspaceChapter(
        chapter,
        manuscriptProject?.id ?? null,
      );
      return projected;
    });
    executionPlans = summaryResult.executionPlans;
  } else {
    const legacyChapters = "chapters" in novel && Array.isArray(novel.chapters) ? novel.chapters : [];
    const effectiveChapters = (activeChapters ?? legacyChapters) as typeof legacyChapters;
    completionChapters = effectiveChapters;
    bookCompletionTarget = activeChapters?.length ?? novel.estimatedChapterCount;
    proseReviewHashes = batchRange
      ? Object.fromEntries(
        effectiveChapters
          .filter((row) => row.order >= batchRange.from && row.order <= batchRange.to && row.content?.trim())
          .map((row) => [row.id, hashProductionContent(row.content!)]),
      )
      : undefined;
    chapters = effectiveChapters.map((chapter) => {
      const { activeManuscriptProjectId: _ignored, executionPlan: _executionPlan, ...projected } = projectDirectorWorkspaceChapter(
        {
          id: chapter.id,
          order: chapter.order,
          title: chapter.title,
          content: chapter.content,
          hasContent: Boolean(chapter.content?.trim()),
          contentLoaded: true,
          wordCount: 0,
          generationState: chapter.generationState,
          chapterStatus: chapter.chapterStatus,
          riskFlags: chapter.riskFlags,
          authorProvenance: chapter.authorProvenance,
          humanEditedAt: chapter.humanEditedAt,
          updatedAt: chapter.updatedAt,
          taskSheet: chapter.taskSheet,
          sceneCards: chapter.sceneCards,
          targetWordCount: chapter.targetWordCount,
          mustAvoid: chapter.mustAvoid,
          artifactSyncCheckpoints: "artifactSyncCheckpoints" in chapter && Array.isArray(chapter.artifactSyncCheckpoints)
            ? chapter.artifactSyncCheckpoints
            : undefined,
        },
        manuscriptProject?.id ?? null,
      );
      return projected;
    });
    executionPlans = effectiveChapters.map(({id,order,title,taskSheet,sceneCards,targetWordCount,mustAvoid})=>({
      id,
      order,
      title,
      taskSheet,
      sceneCards,
      targetWordCount,
      mustAvoid,
    }));
  }

  const bookCompletion = novel.narrativeForm === "short_story" ? null : projectBookCompletion({
    finalReviewNovelId: !manuscriptProject && (novel.directorVersion==="v2" || bookDirector) ? novelId : undefined,
    target: bookCompletionTarget,
    chapters: completionChapters,
    activity: readBookCompletionActivity(bookDirector?.status),
  });
  const writtenOrders = new Set<number>();
  let totalWordCount = 0;
  for (const chapter of chapters) {
    if (chapter.hasContent) {
      writtenOrders.add(chapter.order);
      totalWordCount += chapter.wordCount;
    }
  }
  const enrichedRevision: DirectorWorkspaceRevisionSummary = {
    ...revision,
    chapterCount: chapters.length,
    writtenChapterCount: manuscriptProject
      ? chapters.filter((chapter) => chapter.hasContent).length
      : writtenOrders.size,
    totalWordCount,
  };
  const outlinePreparation=outlineBinding ? {storyMacro:await new StoryMacroPlanService().getPlan(novelId),hasBookContract:Boolean(novel.bookContract),worldMode:contract?.launchInput?.worldMode} : undefined;
  // Persisted plans store `{ constraints, engine }`; `engine.roadmap` is the real roadmap. Top-level `roadmap` remains a legacy fallback.
  const roadmap = extractBookRoadmapFromConstraintEngineJson(novel.storyMacroPlan?.constraintEngineJson);
  let macroCurrentPhase: number | null = null;
  let endingFlavor: string | null = null;
  if (novel.storyMacroPlan?.stateJson) {
    try {
      const parsedState = JSON.parse(novel.storyMacroPlan.stateJson) as { currentPhase?: unknown };
      if (typeof parsedState?.currentPhase === "number" && Number.isFinite(parsedState.currentPhase)) {
        macroCurrentPhase = Math.max(0, Math.floor(parsedState.currentPhase));
      }
    } catch {
      macroCurrentPhase = null;
    }
  }
  if (novel.storyMacroPlan?.decompositionJson) {
    try {
      const parsedDecomposition = normalizeDecomposition(JSON.parse(novel.storyMacroPlan.decompositionJson));
      endingFlavor = parsedDecomposition.ending_flavor?.trim() || null;
    } catch {
      endingFlavor = null;
    }
  }
  const writingLanguage: WritingLanguage = novel.writingLanguage === "en" ? "en" : "zh-CN";
  let writingPlatformLabel: string | null = novel.writingPlatform ?? null;
  if (novel.writingPlatformSnapshotJson) {
    try {
      const snapshot = JSON.parse(novel.writingPlatformSnapshotJson) as { label?: unknown };
      if (typeof snapshot?.label === "string" && snapshot.label.trim()) {
        writingPlatformLabel = snapshot.label.trim();
      }
    } catch {
      // Keep raw writingPlatform identifier if snapshot JSON cannot be parsed.
    }
  }
  const continuationSourceParts = novel.writingMode === "continuation"
    ? [
      novel.sourceNovel?.title?.trim() ?? "",
      novel.sourceKnowledgeDocument?.title?.trim() ?? "",
      novel.continuationBookAnalysis?.title?.trim() ? `拆书《${novel.continuationBookAnalysis.title.trim()}》` : "",
    ].filter(Boolean)
    : [];
  const setupSummary: DirectorStartSetupSummary = {
    genreName: novel.genre?.name ?? null,
    primaryStoryModeName: novel.primaryStoryMode?.name ?? null,
    secondaryStoryModeName: novel.secondaryStoryMode?.name ?? null,
    estimatedChapterCount: novel.estimatedChapterCount ?? null,
    defaultChapterLength: novel.defaultChapterLength ?? null,
    aiFreedom: (novel.aiFreedom as AIFreedom | null) ?? null,
    projectMode: (novel.projectMode as ProjectMode | null) ?? null,
    worldName: novel.world?.name ?? novel.novelWorld?.title ?? null,
    writingMode: novel.writingMode === "continuation" ? "continuation" : "original",
    continuationSourceLabel: continuationSourceParts.length > 0 ? continuationSourceParts.join(" · ") : null,
    writingPlatform: novel.writingPlatform ?? null,
    writingPlatformLabel,
    targetAudience: novel.targetAudience ?? null,
    bookSellingPoint: novel.bookSellingPoint ?? null,
    competingFeel: novel.competingFeel ?? null,
    first30ChapterPromise: novel.first30ChapterPromise ?? null,
    styleTone: novel.styleTone ?? null,
    emotionIntensity: (novel.emotionIntensity as EmotionIntensity | null) ?? null,
    narrativePov: (novel.narrativePov as NarrativePov | null) ?? null,
    pacePreference: (novel.pacePreference as PacePreference | null) ?? null,
  };
  const hasSavedStoryInput = Boolean(continuationStoryInput?.trim());
  const fallbackStoryInput = hasSavedStoryInput
    ? null
    : (buildDirectorStartFallbackStoryDraft({
      title: novel.title,
      writingLanguage,
      setupSummary,
    }).trim() || null);
  const storyInputSource: DirectorStartStoryInputSource = hasSavedStoryInput
    ? "saved"
    : fallbackStoryInput
      ? "auto_draft"
      : "empty";
  return {
    proseMode,
    continuationStoryInput,
    fallbackStoryInput,
    storyInputSource,
    setupSummary,
    ...(outlineBinding ? {outlineBinding,outlinePreparation} : {}),
    revision: enrichedRevision,
    novel: {
      id: novel.id,
      title: novel.title,
      creationExperience: novel.creationExperience,
      estimatedChapterCount: novel.estimatedChapterCount,
      defaultChapterLength: novel.defaultChapterLength ?? null,
      directorVersion: novel.directorVersion === "v1" ? "v1" as const : "v2" as const,
      directorEpoch: novel.directorEpoch ?? 0,
      activeManuscriptProjectId: manuscriptProject?.id ?? null,
      worldId: novel.worldId ?? null,
      genreId: novel.genreId ?? null,
      genreName: novel.genre?.name ?? null,
      primaryStoryModeId: novel.primaryStoryModeId ?? null,
      primaryStoryModeName: novel.primaryStoryMode?.name ?? null,
      secondaryStoryModeId: novel.secondaryStoryModeId ?? null,
      secondaryStoryModeName: novel.secondaryStoryMode?.name ?? null,
      targetAudience: novel.targetAudience ?? null,
      narrativePov: (novel.narrativePov as NarrativePov | null) ?? null,
      promptConstraintMode: normalizePromptConstraintMode(novel.promptConstraintMode) as PromptConstraintMode,
      writingLanguage: (novel.writingLanguage === "en" ? "en" : "zh-CN") as WritingLanguage,
      bookSellingPoint: novel.bookSellingPoint ?? null,
      volumeCount: planning.volumes.length,
    },
    chapters,bookCompletion,planning,reviewContexts,proseReviewHashes,chapterReviewFingerprint,reviewContextError,characterForwardPlanNotices,
    executionPlans,
    materials:{description:novel.description,characterCount:novel.characters.length,volumeCount:planning.volumes.length,openQualityDebtCount:chapters.filter(chapter=>chapter.qualityDebt).length,
      bookGoal: parseBookGoalJson(novel.bookGoalJson),
      roadmap,
      macroCurrentPhase,
      endingFlavor,
      story:{coreSellingPoint:novel.bookContract?.coreSellingPoint ?? novel.bookSellingPoint,readingPromise:novel.bookContract?.readingPromise ?? novel.competingFeel,first30ChapterPromise:novel.first30ChapterPromise,protagonistFantasy:novel.bookContract?.protagonistFantasy ?? null,
        chapter3Payoff:novel.bookContract?.chapter3Payoff ?? null,chapter10Payoff:novel.bookContract?.chapter10Payoff ?? null,chapter30Payoff:novel.bookContract?.chapter30Payoff ?? null,
        escalationLadder:novel.bookContract?.escalationLadder ?? null,relationshipMainline:novel.bookContract?.relationshipMainline ?? null,absoluteRedLines:extractRedLineTexts(novel.bookContract?.absoluteRedLinesJson,20),scopedAbsoluteRedLines:parseScopedRedLines(novel.bookContract?.absoluteRedLinesJson,20)},
      world:projectWorldMaterials(novelId,novel.novelWorld,novel.world,novel.storyWorldSliceJson),
      characters:novel.characters.map(projectCharacterMaterials),
      volumes:planning.volumes.map(volume=>({id:volume.id,order:volume.sortOrder,title:volume.title,summary:volume.summary ?? null,mainPromise:volume.mainPromise ?? null,chapterCount:volume.chapters.length}))}};
}

export type DirectorWorkspacePayload = Awaited<ReturnType<typeof readDirectorWorkspace>>;

/**
 * Conditional delta refresh (T03 / T06): checks lightweight workspace revision first without reading
 * any chapter prose from DB; returns full or summary workspace payload only when revision changed.
 */
export async function readDirectorWorkspaceDelta(
  novelId: string,
  options?: {
    knownRevision?: string | null;
    proseMode?: DirectorWorkspaceProseMode;
    includeChapterIds?: string[];
    includeLatestWritten?: boolean;
  },
): Promise<DirectorWorkspaceDeltaResponse<DirectorWorkspacePayload>> {
  const revision = await readDirectorWorkspaceStatus(novelId);
  if (options?.knownRevision && options.knownRevision === revision.workspaceRevision) {
    return {
      changed: false,
      revision,
    };
  }
  const workspace = await readDirectorWorkspace(novelId, {
    precomputedRevision: revision,
    proseMode: options?.proseMode,
    includeChapterIds: options?.includeChapterIds,
    includeLatestWritten: options?.includeLatestWritten,
  });
  return {
    changed: true,
    revision: workspace.revision,
    workspace,
  };
}
