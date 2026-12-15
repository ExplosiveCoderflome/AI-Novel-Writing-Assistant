import {hashProductionContent} from "../../modules/production";
import {outlineOpenBookService} from "../../modules/planning/outline";
import {StoryMacroPlanService} from "../../services/novel/storyMacro/StoryMacroPlanService";
import {prisma} from "../../db/prisma";
import type {SimpleCreationShelfProjection,VolumePlanDocument} from "@ai-novel/shared/types/novel";
import type {
  DirectorWorkspaceDeltaResponse,
  DirectorWorkspaceRevisionSummary,
} from "@ai-novel/shared/types/director/workspaceStatus";
import {readChapterQualityDebtDetails,hasChapterQualityLoopReplanRequiredRiskFlags} from "@ai-novel/shared/types/chapterQualityLoop";
import {normalizeVolumeWorkspaceDocument} from "../../services/novel/volume/volumeWorkspaceDocument";
import {AppError} from "../../middleware/errorHandler";
import {FactIntegrityError,PrismaRunRepository, type RunContract} from "../../modules/director";
import {readRunExecutionEpoch} from "../../modules/novel/director-routing";
import {MANUAL_CHAPTER_PLAN_VERSION} from "./productionKernel/manual/contract";
import {resolveSavedReviewContexts,type SavedReviewContext} from "./projections/confirmationRoutes";
import {canApproveProse,chapterApprovalFingerprint} from "./revisions/chapterReview";
import {applySavedChapterPlanFields} from "./productionInputs";
import {
  buildChapterContentVersion,
  projectWorldMaterials,
  projectCharacterMaterials,
  readDirectorWorkspaceStatus,
  savedStringList,
} from "./workspace/index";
import {directorVolumeChapterPlanFilter} from "./planning";
import { readActiveManuscriptChapters } from "../../modules/novel/manuscript/application/ManuscriptIsolation";
import { readNovelBookDirector } from "../../services/novel/catalog";
import { projectBookCompletion, readBookCompletionActivity } from "../../services/novel/production/completion";
import { readCharacterForwardPlanNotices } from "../../services/novel/characters/forwardAdjustments/plans";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../services/novel/chapterEditor/synchronization";
import { resolveChapterAuthorProvenance } from "../../services/novel/chapterEditor/domain/chapterProvenance";
export {readDirectorLedgers, readDirectorWorkspaceStatus} from "./workspace/index";

/** Saved book display never reads task seeds or repairs compatibility records. */
export async function readDirectorWorkspace(
  novelId: string,
  options?: { precomputedRevision?: DirectorWorkspaceRevisionSummary },
) {
  const manuscriptProject = await prisma.manuscriptProject.findUnique({
    where: { novelId },
    select: { id: true },
  });
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    include: {
      storyMacroPlan: { select: { storyInput: true } },
      world: true,
      novelWorld: true,
      bookContract: true,
      characters: { orderBy: { createdAt: "asc" } },
      ...(!manuscriptProject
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
        include: { chapters: true },
      },
    },
  });
  if (!novel) throw new AppError("小说不存在。",404);
  const [activeChapters, bookDirector, characterForwardPlanNotices, revision] = await Promise.all([
    manuscriptProject ? readActiveManuscriptChapters(prisma, novelId) : null,
    novel.estimatedChapterCount ? readNovelBookDirector(novel) : null,
    readCharacterForwardPlanNotices(prisma, novelId),
    options?.precomputedRevision
      ? Promise.resolve(options.precomputedRevision)
      : readDirectorWorkspaceStatus(novelId),
  ]);
  const legacyChapters = "chapters" in novel && Array.isArray(novel.chapters) ? novel.chapters : [];
  const effectiveChapters = (activeChapters ?? legacyChapters) as typeof legacyChapters;
  const bookCompletion = novel.narrativeForm === "short_story" ? null : projectBookCompletion({
    finalReviewNovelId: !manuscriptProject && (novel.directorVersion==="v2" || bookDirector) ? novelId : undefined,
    target: activeChapters?.length ?? novel.estimatedChapterCount,
    chapters: effectiveChapters,
    activity: readBookCompletionActivity(bookDirector?.status),
  });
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
  const saved = normalizeVolumeWorkspaceDocument(novelId, version?.contentJson ?? {volumes:novel.volumePlans}, {activeVersionId:version?.id ?? null,source:novel.volumePlans.length ? "volume" : "empty"});
  // A serialized document may still identify the version from which it was copied.
  saved.activeVersionId = version?.id ?? null;
  const taskSheet = reviewContexts.find(context => context.type === "chapter_task_sheet");
  const savedPlans = taskSheet ? novel.volumePlans.flatMap(volume => volume.chapters)
    .filter(chapter => chapter.chapterOrder >= taskSheet.from! && chapter.chapterOrder <= taskSheet.to!) : [];
  const planning = savedPlans.reduce(applySavedChapterPlanFields, saved);
  const chapterReviewFingerprint = contract && taskSheet && version && canApproveProse(contract) ? chapterApprovalFingerprint(version.id,savedPlans) : undefined;
  const batch = reviewContexts.find(context => context.type === "chapter_batch_closed");
  const proseReviewHashes = batch ? Object.fromEntries(effectiveChapters.filter(row => row.order >= batch.from! && row.order <= batch.to! && row.content?.trim())
    .map(row => [row.id,hashProductionContent(row.content!)])) : undefined;
  const chapters: SimpleCreationShelfProjection["chapters"] = effectiveChapters.map(chapter=>{
    const hasContent = Boolean(chapter.content?.trim());
    const content = hasContent ? chapter.content : null;
    const contentHash = hasContent ? hashProductionContent(chapter.content!) : null;
    const updatedAtIso = chapter.updatedAt.toISOString();
    const contentVersion = buildChapterContentVersion({
      order: chapter.order,
      title: chapter.title,
      contentHash,
      updatedAt: updatedAtIso,
    });
    const qualityDebt = content ? readChapterQualityDebtDetails(chapter.riskFlags) : null;
    const status: SimpleCreationShelfProjection["chapters"][number]["status"] = hasChapterQualityLoopReplanRequiredRiskFlags(chapter.riskFlags) ? "replan_required" : qualityDebt ? "quality_debt" : chapter.generationState === "approved" || chapter.generationState === "published" ? "completed" : chapter.chapterStatus === "generating" ? "generating" : chapter.chapterStatus === "needs_repair" || chapter.chapterStatus === "pending_review" ? "reviewing" : content ? "waiting_writing" : "waiting_planning";
    return {
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      content,
      hasContent,
      contentAvailability: hasContent ? "loaded" : "empty",
      contentHash,
      contentVersion,
      status,
      qualityDebt,
      wordCount: hasContent ? Array.from(chapter.content!.trim()).length : 0,
      updatedAt: updatedAtIso,
      authorProvenance: resolveChapterAuthorProvenance(chapter),
      humanEditedAt: chapter.humanEditedAt ? chapter.humanEditedAt.toISOString() : null,
    };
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
  return {
    continuationStoryInput,
    ...(outlineBinding ? {outlineBinding,outlinePreparation} : {}),
    revision: enrichedRevision,
    novel: {
      id: novel.id,
      title: novel.title,
      creationExperience: novel.creationExperience,
      estimatedChapterCount: novel.estimatedChapterCount,
      directorVersion: novel.directorVersion === "v1" ? "v1" as const : "v2" as const,
      directorEpoch: novel.directorEpoch ?? 0,
      activeManuscriptProjectId: manuscriptProject?.id ?? null,
      worldId: novel.worldId ?? null,
    },
    chapters,bookCompletion,planning,reviewContexts,proseReviewHashes,chapterReviewFingerprint,reviewContextError,characterForwardPlanNotices,
    executionPlans:effectiveChapters.map(({id,order,title,taskSheet,sceneCards,targetWordCount,mustAvoid})=>({id,order,title,taskSheet,sceneCards,targetWordCount,mustAvoid})),
    materials:{description:novel.description,characterCount:novel.characters.length,volumeCount:planning.volumes.length,openQualityDebtCount:chapters.filter(chapter=>chapter.qualityDebt).length,
      story:{coreSellingPoint:novel.bookContract?.coreSellingPoint ?? novel.bookSellingPoint,readingPromise:novel.bookContract?.readingPromise ?? novel.competingFeel,first30ChapterPromise:novel.first30ChapterPromise,protagonistFantasy:novel.bookContract?.protagonistFantasy ?? null,
        chapter3Payoff:novel.bookContract?.chapter3Payoff ?? null,chapter10Payoff:novel.bookContract?.chapter10Payoff ?? null,chapter30Payoff:novel.bookContract?.chapter30Payoff ?? null,
        escalationLadder:novel.bookContract?.escalationLadder ?? null,relationshipMainline:novel.bookContract?.relationshipMainline ?? null,absoluteRedLines:savedStringList(novel.bookContract?.absoluteRedLinesJson)},
      world:projectWorldMaterials(novelId,novel.novelWorld,novel.world,novel.storyWorldSliceJson),
      characters:novel.characters.map(projectCharacterMaterials),
      volumes:planning.volumes.map(volume=>({id:volume.id,order:volume.sortOrder,title:volume.title,summary:volume.summary ?? null,mainPromise:volume.mainPromise ?? null,chapterCount:volume.chapters.length}))}};
}

export type DirectorWorkspacePayload = Awaited<ReturnType<typeof readDirectorWorkspace>>;

/**
 * Conditional delta refresh (T03): checks lightweight workspace revision first without reading
 * any chapter prose from DB; returns full workspace payload only when revision changed.
 */
export async function readDirectorWorkspaceDelta(
  novelId: string,
  options?: { knownRevision?: string | null },
): Promise<DirectorWorkspaceDeltaResponse<DirectorWorkspacePayload>> {
  const revision = await readDirectorWorkspaceStatus(novelId);
  if (options?.knownRevision && options.knownRevision === revision.workspaceRevision) {
    return {
      changed: false,
      revision,
    };
  }
  const workspace = await readDirectorWorkspace(novelId, { precomputedRevision: revision });
  return {
    changed: true,
    revision: workspace.revision,
    workspace,
  };
}
