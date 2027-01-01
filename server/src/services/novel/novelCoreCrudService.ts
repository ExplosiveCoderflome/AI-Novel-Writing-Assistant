import type { Prisma } from "@prisma/client";
import { NOVEL_TITLE_MAX_LENGTH } from "@ai-novel/shared/types/novel";
import { serializeCommercialTagsJson } from "@ai-novel/shared/types/novelFraming";
import { prisma } from "../../db/prisma";
import { AppError } from "../../middleware/errorHandler";
import { NovelWorkflowService } from "./workflow/NovelWorkflowService";
import { NovelContinuationService } from "./NovelContinuationService";
import { NovelVolumeService } from "./volume/NovelVolumeService";
import { STORY_WORLD_SLICE_SCHEMA_VERSION } from "./storyWorldSlice/storyWorldSlicePersistence";
import { createManualChapterService, type ChapterLockInput } from "./chapterEditor";
import { listNovels } from "./catalog";
import {
  ChapterInput,
  CreateNovelInput,
  normalizeNovelOutput,
  normalizeOptionalTextForCreate,
  normalizeOptionalTextForUpdate,
  PaginationInput,
  parseContinuationBookAnalysisSections,
  serializeContinuationBookAnalysisSections,
  UpdateNovelInput,
} from "./novelCoreShared";
import { queueRagDelete, queueRagUpsert } from "./novelCoreSupport";
import { novelEventBus } from "../../events/publisher";
import { readActiveManuscriptChapters } from "../../modules/novel/manuscript/application/ManuscriptIsolation";
import { getNovelChapterById, getNovelChapterCatalog } from "./novelChapterReadService";
import * as novelDeletion from "./lifecycle";
import { supportsWritingPlatformForm, writingPlatformProfileService } from "../../modules/novel/writing-platform";

export class NovelCoreCrudService {
  private readonly novelContinuationService = new NovelContinuationService();
  private readonly workflowService = new NovelWorkflowService();
  private readonly volumeService = new NovelVolumeService();
  private readonly manualChapters = createManualChapterService(this.volumeService);

  private validateTitleLength(title: string): string {
    const normalized = title.trim();
    if (!normalized) {
      throw new AppError("标题不能为空。", 400, {
        uiMessage: { key: "serviceErrors:novelTitleRequired" },
      });
    }
    if (normalized.length > NOVEL_TITLE_MAX_LENGTH) {
      throw new AppError(`书名最多 ${NOVEL_TITLE_MAX_LENGTH} 个字符。`, 400, {
        uiMessage: { key: "serviceErrors:novelTitleTooLong", params: { max: NOVEL_TITLE_MAX_LENGTH } },
      });
    }
    return normalized;
  }

  private validateStoryModeSelection(primaryStoryModeId?: string | null, secondaryStoryModeId?: string | null): void {
    if (primaryStoryModeId && secondaryStoryModeId && primaryStoryModeId === secondaryStoryModeId) {
      throw new AppError("主流派模式和副流派模式不能选择同一项。", 400, { uiMessage: { key: "serviceErrors:chooseDifferentPrimaryAndSecondaryStoryModes" } });
    }
  }

  private async validateReferenceBookAnalysis(analysisId: string | null | undefined): Promise<void> {
    if (!analysisId) {
      return;
    }
    const analysis = await prisma.bookAnalysis.findFirst({
      where: { id: analysisId, status: "succeeded" },
      select: { id: true },
    });
    if (!analysis) {
      throw new AppError("参考拆书不存在或尚未完成。", 400, { uiMessage: { key: "serviceErrors:theReferenceAnalysisIsMissingOrIncomplete" } });
    }
  }

  listNovels(input: PaginationInput) {
    return listNovels(input);
  }

  async createNovel(input: CreateNovelInput, tx?: Prisma.TransactionClient) {
    const normalizedTitle = this.validateTitleLength(input.title);
    const narrativeForm = input.narrativeForm ?? "long_novel";
    const platform = input.writingPlatformPreference && input.writingPlatformPreference !== "ai_recommend"
      ? input.writingPlatformPreference : null;
    if (platform && !supportsWritingPlatformForm(platform, narrativeForm)) {
      throw new AppError("所选平台不支持当前作品规模。", 400, { uiMessage: { key: "serviceErrors:theSelectedPlatformDoesntSupportThisLength" } });
    }
    const platformSnapshot = platform ? await writingPlatformProfileService.snapshot(platform, narrativeForm) : null;
    const writingMode = input.writingMode ?? "original";
    const sourceNovelId = input.sourceNovelId ?? null;
    const sourceKnowledgeDocumentId = input.sourceKnowledgeDocumentId ?? null;
    const continuationBookAnalysisId = input.continuationBookAnalysisId ?? null;
    const normalizedContinuationBookAnalysisId =
      writingMode === "continuation" && (sourceNovelId || sourceKnowledgeDocumentId) ? continuationBookAnalysisId : null;
    const continuationBookAnalysisSections = serializeContinuationBookAnalysisSections(
      input.continuationBookAnalysisSections,
    );
    const referenceBookAnalysisId = writingMode === "original" ? (input.referenceBookAnalysisId ?? null) : null;
    const referenceBookAnalysisSections = serializeContinuationBookAnalysisSections(
      input.referenceBookAnalysisSections,
    );
    const commercialTagsJson = serializeCommercialTagsJson(input.commercialTags);
    this.validateStoryModeSelection(input.primaryStoryModeId, input.secondaryStoryModeId);

    await this.novelContinuationService.validateWritingModeConfig({
      writingMode,
      sourceNovelId,
      sourceKnowledgeDocumentId,
      continuationBookAnalysisId: normalizedContinuationBookAnalysisId,
    });
    await this.validateReferenceBookAnalysis(referenceBookAnalysisId);

    const created = await (tx ?? prisma).novel.create({
      data: {
        id: input.id,
        title: normalizedTitle,
        penName: normalizeOptionalTextForCreate(input.penName),
        directorVersion: input.directorVersion,
        directorIssuePolicyOverridesJson: input.openingIssuePolicy ? JSON.stringify(input.openingIssuePolicy) : undefined,
        description: input.description,
        targetAudience: normalizeOptionalTextForCreate(input.targetAudience),
        bookSellingPoint: normalizeOptionalTextForCreate(input.bookSellingPoint),
        competingFeel: normalizeOptionalTextForCreate(input.competingFeel),
        first30ChapterPromise: normalizeOptionalTextForCreate(input.first30ChapterPromise),
        commercialTagsJson,
        genreId: input.genreId,
        primaryStoryModeId: input.primaryStoryModeId ?? null,
        secondaryStoryModeId: input.secondaryStoryModeId ?? null,
        worldId: input.worldId,
        writingMode,
        projectMode: input.projectMode,
        creationExperience: input.creationExperience ?? "professional",
        writingLanguage: input.writingLanguage,
        narrativeForm,
        ...(platformSnapshot ? {
          writingPlatform: platformSnapshot.platform,
          writingPlatformProfileVersion: platformSnapshot.profileVersion,
          writingPlatformSnapshotJson: JSON.stringify(platformSnapshot),
        } : {}),
        targetWordCount: input.targetWordCount,
        derivedFromNovelId: input.derivedFromNovelId,
        narrativePov: input.narrativePov,
        pacePreference: input.pacePreference,
        styleTone: input.styleTone,
        emotionIntensity: input.emotionIntensity,
        aiFreedom: input.aiFreedom,
        ...(input.promptConstraintMode ? { promptConstraintMode: input.promptConstraintMode } : {}),
        postGenerationStyleReviewEnabled: input.postGenerationStyleReviewEnabled,
        defaultChapterLength: input.defaultChapterLength,
        estimatedChapterCount: input.estimatedChapterCount,
        projectStatus: input.projectStatus,
        storylineStatus: input.storylineStatus,
        outlineStatus: input.outlineStatus,
        resourceReadyScore: input.resourceReadyScore,
        sourceNovelId: writingMode === "continuation" ? sourceNovelId : null,
        sourceKnowledgeDocumentId: writingMode === "continuation" ? sourceKnowledgeDocumentId : null,
        continuationBookAnalysisId: normalizedContinuationBookAnalysisId,
        continuationBookAnalysisSections:
          writingMode === "continuation"
          && (sourceNovelId || sourceKnowledgeDocumentId)
          && normalizedContinuationBookAnalysisId
            ? continuationBookAnalysisSections
            : null,
        referenceBookAnalysisId,
        referenceBookAnalysisSections: referenceBookAnalysisId ? referenceBookAnalysisSections : null,
        creativeCarryoverContractJson: input.creativeCarryoverContractJson ?? null,
        creativeCarryoverContractSchemaVersion: input.creativeCarryoverContractSchemaVersion ?? null,
        bookGoalJson: input.bookGoalJson ?? null,
      },
    });

    if (tx) return normalizeNovelOutput(created);
    queueRagUpsert("novel", created.id);
    if (created.worldId) {
      queueRagUpsert("world", created.worldId);
    }
    return normalizeNovelOutput(created);
  }

  async getNovelById(id: string) {
    const row = await prisma.novel.findUnique({
      where: { id },
      include: {
        genre: true,
        primaryStoryMode: true,
        secondaryStoryMode: true,
        world: true,
        bible: true,
        bookContract: true,
        chapters: { orderBy: { order: "asc" }, include: { chapterSummary: true } },
        characters: { orderBy: { createdAt: "asc" } },
        plotBeats: { orderBy: [{ chapterOrder: "asc" }, { createdAt: "asc" }] },
      },
    });
    if (!row) {
      return null;
    }
    const activeChapters = await readActiveManuscriptChapters(prisma as never, id);
    if (!activeChapters) return normalizeNovelOutput(row);
    const summaries = new Map(row.chapters.map(chapter => [chapter.id, chapter.chapterSummary]));
    return normalizeNovelOutput({ ...row, chapters: activeChapters.map(chapter => ({ ...chapter, chapterSummary: summaries.get(chapter.id) ?? null })) });
  }

  async updateNovel(id: string, input: UpdateNovelInput) {
    const existing = await prisma.novel.findUnique({
      where: { id },
      select: {
        id: true,
        worldId: true,
        writingMode: true,
        sourceNovelId: true,
        sourceKnowledgeDocumentId: true,
        continuationBookAnalysisId: true,
        continuationBookAnalysisSections: true,
        referenceBookAnalysisId: true,
        referenceBookAnalysisSections: true,
        primaryStoryModeId: true,
        secondaryStoryModeId: true,
      },
    });
    if (!existing) {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
    }

    const nextWritingMode = input.writingMode ?? (existing.writingMode === "continuation" ? "continuation" : "original");
    const nextSourceNovelId = input.sourceNovelId !== undefined ? input.sourceNovelId : existing.sourceNovelId;
    const nextSourceKnowledgeDocumentId = input.sourceKnowledgeDocumentId !== undefined
      ? input.sourceKnowledgeDocumentId
      : existing.sourceKnowledgeDocumentId;
    const nextContinuationBookAnalysisId = input.continuationBookAnalysisId !== undefined
      ? input.continuationBookAnalysisId
      : existing.continuationBookAnalysisId;
    const nextContinuationBookAnalysisSections = input.continuationBookAnalysisSections !== undefined
      ? input.continuationBookAnalysisSections
      : parseContinuationBookAnalysisSections(existing.continuationBookAnalysisSections);
    const nextReferenceBookAnalysisId = input.referenceBookAnalysisId !== undefined
      ? input.referenceBookAnalysisId
      : existing.referenceBookAnalysisId;
    const nextReferenceBookAnalysisSections = input.referenceBookAnalysisSections !== undefined
      ? input.referenceBookAnalysisSections
      : parseContinuationBookAnalysisSections(existing.referenceBookAnalysisSections);
    const nextPrimaryStoryModeId = input.primaryStoryModeId !== undefined
      ? input.primaryStoryModeId
      : existing.primaryStoryModeId;
    const nextSecondaryStoryModeId = input.secondaryStoryModeId !== undefined
      ? input.secondaryStoryModeId
      : existing.secondaryStoryModeId;
    const normalizedNextContinuationBookAnalysisId =
      nextWritingMode === "continuation" && (nextSourceNovelId || nextSourceKnowledgeDocumentId)
        ? nextContinuationBookAnalysisId
        : null;
    const normalizedNextReferenceBookAnalysisId = nextWritingMode === "original"
      ? nextReferenceBookAnalysisId
      : null;
    this.validateStoryModeSelection(nextPrimaryStoryModeId, nextSecondaryStoryModeId);

    await this.novelContinuationService.validateWritingModeConfig({
      novelId: id,
      writingMode: nextWritingMode,
      sourceNovelId: nextSourceNovelId,
      sourceKnowledgeDocumentId: nextSourceKnowledgeDocumentId,
      continuationBookAnalysisId: normalizedNextContinuationBookAnalysisId,
    });
    await this.validateReferenceBookAnalysis(normalizedNextReferenceBookAnalysisId);

    const {
      continuationBookAnalysisSections: _ignoreSectionPatch,
      referenceBookAnalysisSections: _ignoreReferenceSectionPatch,
      title: rawTitle,
      penName: _ignorePenName,
      targetAudience: _ignoreTargetAudience,
      bookSellingPoint: _ignoreBookSellingPoint,
      competingFeel: _ignoreCompetingFeel,
      first30ChapterPromise: _ignoreFirst30ChapterPromise,
      commercialTags: _ignoreCommercialTags,
      ...restInput
    } = input;
    const normalizedTitle = rawTitle !== undefined ? this.validateTitleLength(rawTitle) : undefined;

    const serializedContinuationSections = serializeContinuationBookAnalysisSections(nextContinuationBookAnalysisSections);
    const serializedReferenceSections = serializeContinuationBookAnalysisSections(nextReferenceBookAnalysisSections);
    const commercialTagsJson = input.commercialTags !== undefined
      ? serializeCommercialTagsJson(input.commercialTags)
      : undefined;
    const nextWorldId = input.worldId !== undefined ? input.worldId : existing.worldId;
    const shouldResetWorldSlice = nextWorldId !== existing.worldId;

    // Keep an edited language and the active-job check in one database update.
    // V2 captures the language in the run contract before executing any step.
    const languageGuard: Prisma.NovelWhereInput = input.writingLanguage ? {
      OR: [
        { writingLanguage: input.writingLanguage },
        { directorVersion: "v2" },
        {
          workflowTasks: { none: {
            lane: { in: ["auto_director", "creation_studio"] },
            OR: [{ status: { in: ["queued", "running", "waiting_approval"] } }, { pendingManualRecovery: true }],
          } },
          generationJobs: { none: {
            OR: [{ status: { in: ["queued", "running"] } }, { pendingManualRecovery: true }],
          } },
        },
      ],
    } : {};
    const updated = await prisma.novel.update({
      where: { ...languageGuard, id },
      data: {
        ...restInput,
        ...(normalizedTitle !== undefined ? { title: normalizedTitle } : {}),
        penName: normalizeOptionalTextForUpdate(input.penName),
        sourceNovelId: nextWritingMode === "continuation" ? nextSourceNovelId : null,
        sourceKnowledgeDocumentId: nextWritingMode === "continuation" ? nextSourceKnowledgeDocumentId : null,
        continuationBookAnalysisId: normalizedNextContinuationBookAnalysisId,
        primaryStoryModeId: nextPrimaryStoryModeId ?? null,
        secondaryStoryModeId: nextSecondaryStoryModeId ?? null,
        targetAudience: normalizeOptionalTextForUpdate(input.targetAudience),
        bookSellingPoint: normalizeOptionalTextForUpdate(input.bookSellingPoint),
        competingFeel: normalizeOptionalTextForUpdate(input.competingFeel),
        first30ChapterPromise: normalizeOptionalTextForUpdate(input.first30ChapterPromise),
        commercialTagsJson,
        continuationBookAnalysisSections:
          nextWritingMode === "continuation"
          && (nextSourceNovelId || nextSourceKnowledgeDocumentId)
          && normalizedNextContinuationBookAnalysisId
            ? serializedContinuationSections
            : null,
        referenceBookAnalysisId: normalizedNextReferenceBookAnalysisId,
        referenceBookAnalysisSections: normalizedNextReferenceBookAnalysisId ? serializedReferenceSections : null,
        ...(shouldResetWorldSlice
          ? {
            storyWorldSliceJson: null,
            storyWorldSliceOverridesJson: null,
            storyWorldSliceSchemaVersion: STORY_WORLD_SLICE_SCHEMA_VERSION,
          }
          : {}),
      },
      include: {
        primaryStoryMode: true,
        secondaryStoryMode: true,
      },
    }).catch((error: unknown) => {
      if (input.writingLanguage && error && typeof error === "object" && "code" in error && error.code === "P2025") {
        throw Object.assign(new AppError("请等当前创作任务结束，再更改作品创作语言。", 409, {
          uiMessage: { key: "errors:writingLanguageTaskActive" },
        }), { code: "WRITING_LANGUAGE_TASK_ACTIVE" });
      }
      throw error;
    });

    queueRagUpsert("novel", id);
    if (updated.worldId) {
      queueRagUpsert("world", updated.worldId);
    }
    void novelEventBus.emit({
      type: "novel:updated",
      payload: { novelId: id, fields: Object.keys(input) },
    }).catch(() => {});
    return normalizeNovelOutput(updated);
  }

  async deleteNovel(id: string) {
    const fileCleanup = await prisma.$transaction(async (transaction) => {
      // Remove Restrict dependents before intent versions cascade from tasks or the novel.
      await transaction.shortStoryRevisionJob.deleteMany({ where: { novelId: id } });
      await transaction.shortStoryPlan.deleteMany({ where: { novelId: id } });

      const [workflowTasks, agentRuns, pipelineJobs, imageTasks] = await Promise.all([
        transaction.novelWorkflowTask.findMany({
          where: { novelId: id },
          select: { id: true },
        }),
        transaction.agentRun.findMany({
          where: { novelId: id },
          select: { id: true },
        }),
        transaction.generationJob.findMany({
          where: { novelId: id },
          select: { id: true },
        }),
        transaction.imageGenerationTask.findMany({
          where: { novelId: id },
          select: { id: true },
        }),
      ]);
      const workflowTaskIds = workflowTasks.map((task) => task.id);
      const agentRunIds = agentRuns.map((task) => task.id);
      const pipelineJobIds = pipelineJobs.map((task) => task.id);
      const imageTaskIds = imageTasks.map((task) => task.id);
      const fileCleanup = await novelDeletion.prepareNovelDeletion(transaction, id);

      if (
        workflowTaskIds.length > 0
        || agentRunIds.length > 0
        || pipelineJobIds.length > 0
        || imageTaskIds.length > 0
      ) {
        await transaction.taskCenterArchive.deleteMany({
          where: {
            OR: [
              { taskKind: "novel_workflow", taskId: { in: workflowTaskIds } },
              { taskKind: "agent_run", taskId: { in: agentRunIds } },
              { taskKind: "novel_pipeline", taskId: { in: pipelineJobIds } },
              { taskKind: "image_generation", taskId: { in: imageTaskIds } },
            ],
          },
        });
      }
      if (workflowTaskIds.length > 0) {
        await transaction.novelWorkflowTask.deleteMany({
          where: { id: { in: workflowTaskIds } },
        });
      }
      if (agentRunIds.length > 0) {
        await transaction.agentRun.deleteMany({
          where: { id: { in: agentRunIds } },
        });
      }

      // Keep outline sources while releasing both the Restrict binding and its project projection.
      await transaction.outlineBookBinding.deleteMany({ where: { novelId: id } });
      await transaction.outlineProject.updateMany({
        where: { boundNovelId: id },
        data: { boundNovelId: null },
      });
      await transaction.novel.delete({ where: { id } });
      return fileCleanup;
    });
    if (fileCleanup) {
      try {
        await novelDeletion.finishNovelDeletion(JSON.parse(fileCleanup.payloadJson));
        await prisma.novelSideEffectJob.deleteMany({ where: { id: fileCleanup.id } });
      } catch {
        // The committed receipt is retried by the existing side-effect worker.
      }
    }
    queueRagDelete("novel", id);
    queueRagDelete("bible", id);
  }

  async listChapters(novelId: string) {
    const activeChapters = await readActiveManuscriptChapters(prisma as never, novelId);
    if (activeChapters) return activeChapters;
    return prisma.chapter.findMany({
      where: { novelId },
      orderBy: { order: "asc" },
      include: { chapterSummary: true },
    });
  }

  getChapterCatalog(novelId: string) {
    return getNovelChapterCatalog(novelId);
  }

  getChapterById(novelId: string, chapterId: string) {
    return getNovelChapterById(novelId, chapterId);
  }

  createChapter(novelId: string, input: ChapterInput) {
    return this.manualChapters.createChapter(novelId, input);
  }

  updateChapter(novelId: string, chapterId: string, input: Partial<ChapterInput>) {
    return this.manualChapters.updateChapter(novelId, chapterId, input);
  }

  deleteChapter(novelId: string, chapterId: string) {
    return this.manualChapters.deleteChapter(novelId, chapterId);
  }

  setChapterProvenance(novelId: string, chapterId: string, input: ChapterLockInput) {
    return this.manualChapters.setChapterProvenance(novelId, chapterId, input);
  }
}
