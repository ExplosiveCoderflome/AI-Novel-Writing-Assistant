import type { NovelExportFormat, NovelExportScope } from "@ai-novel/shared/types/novelExport";
import {exportVersion} from "./finalReview/approvedManuscript";
import {projectBookCompletion} from "../../services/novel/production/completion";
import { buildChapterArchive } from "./infrastructure/chapterArchive";
import { prisma } from "../../db/prisma";
import { AppError } from "../../middleware/errorHandler";
import { KnowledgeService } from "../../services/knowledge/KnowledgeService";
import { getSharedNovelServices } from "../../services/novel/application/sharedNovelServices";
import { StoryMacroPlanService } from "../../services/novel/storyMacro/StoryMacroPlanService";
import {
  buildExportTimestamp,
  buildNovelTxtExport,
  buildMarkdownExportContent,
  buildScopedNovelExportPayload,
  buildTxtContent,
  safeFileNamePart,
  type NovelExportResult,
  type NovelTxtRecord,
} from "./novelExport.formatting";
import {
  buildExportTimelineGroups,
  mapAuditReport,
  mapChapterPlan,
  mapExportNovelDetail,
  mapExportQualityReport,
  mapExportShortStoryContent,
  mapPipelineJob,
} from "./novelExport.mappers";
import type { NovelExportBundle } from "./novelExport.types";
import { readActiveManuscriptChapters } from "../novel/manuscript/application/ManuscriptIsolation";
import { withPayoffLedgerReadScope } from "../../services/payoff/readScope";

export class NovelExportService {
  private readonly novelService = getSharedNovelServices();
  private readonly storyMacroPlanService = new StoryMacroPlanService();
  private readonly knowledgeService = new KnowledgeService();

  private buildFileName(title: string, scope: NovelExportScope, format: Exclude<NovelExportFormat, "txt" | "zip">): string {
    const extension = format === "markdown" ? "md" : "json";
    const suffix = scope === "full" ? "" : `-${scope}`;
    return `${safeFileNamePart(title)}${suffix}-${buildExportTimestamp()}.${extension}`;
  }

  private async getTxtNovelRecord(
    novelId: string,
    checkFinalApproval = false,
    expectedVersion?: string,
  ): Promise<NovelTxtRecord> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        title: true,
        description: true,
        narrativeForm: true,
        directorVersion: true,
        directorEpoch: true,
        estimatedChapterCount: true,
        manuscriptProject: {select: {id: true}},
        finalReviewApproval: {select: {confirmedVersion: true}},
        shortStorySegments: {
          select: { order: true, content: true },
          orderBy: { order: "asc" },
        },
        chapters: {
          select: {
            id: true, generationState: true, chapterStatus: true, riskFlags: true,
            order: true,
            title: true,
            content: true,
          },
          orderBy: {
            order: "asc",
          },
        },
      },
    });

    if (!novel) {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
    }

    const activeChapters = novel.manuscriptProject ? await readActiveManuscriptChapters(prisma as never, novelId) : null;
    const effectiveChapters = activeChapters ?? novel.chapters;
    const targetForVersion = novel.estimatedChapterCount && novel.estimatedChapterCount > 0
      ? Math.max(novel.estimatedChapterCount, effectiveChapters.length)
      : effectiveChapters.length;
    const computedVersion = effectiveChapters.length > 0 && targetForVersion > 0
      ? exportVersion({
        novelId,
        epoch: novel.directorEpoch,
        title: novel.title,
        description: novel.description,
        target: targetForVersion,
      }, effectiveChapters)
      : null;

    let confirmedManuscript = false;
    if (checkFinalApproval && novel.narrativeForm === "long_novel" && !novel.manuscriptProject
      && novel.directorVersion !== "v1" && novel.estimatedChapterCount) {
      const isDirectorBook = novel.directorVersion === "v2"
        || await prisma.directorNextRun.findFirst({where: {novelId}, select: {id: true}});
      const completion = isDirectorBook && projectBookCompletion({
        target: novel.estimatedChapterCount, chapters: novel.chapters, activity: null,
      });
      if (completion && completion.status === "completed") {
        const version = exportVersion({
          novelId, epoch: novel.directorEpoch, title: novel.title, description: novel.description, target: completion.targetChapters,
        }, novel.chapters);
        if (novel.finalReviewApproval?.confirmedVersion !== version) {
          throw new AppError("请在导演台确认完稿检查，再导出全书。", 409, {
            uiMessage: { key: "serviceErrors:confirmTheFinalReviewInTheDirectorWorkspaceBeforeExporting" }, sourceActionUiMessage: { key: "serviceErrors:openManuscriptReview" },
            sourceRoute: `/lab/director/${encodeURIComponent(novelId)}?delivery=review`, sourceActionLabel: "打开完稿检查",
          });
        }
        confirmedManuscript = true;
      }
    }
    if (expectedVersion && (!computedVersion || computedVersion !== expectedVersion || (confirmedManuscript && novel.finalReviewApproval?.confirmedVersion !== expectedVersion))) {
      throw new AppError("选定版本与当前书稿不一致，请重新打开完稿检查核对后再下载。", 409, {
        code: "EXPORT_VERSION_MISMATCH",
        uiMessage: { key: "serviceErrors:exportVersionMismatchReopenReview" },
        sourceRoute: `/lab/director/${encodeURIComponent(novelId)}?delivery=review`,
      });
    }
    return {
      title: novel.title,
      description: novel.description,
      confirmedManuscript,
      manuscriptVersion: computedVersion,
      narrativeForm: novel.narrativeForm,
      shortStoryContent: novel.shortStorySegments
        .map((segment) => segment.content.trim())
        .filter(Boolean)
        .join("\n\n"),
      chapters: effectiveChapters,
    };
  }

  private async buildExportBundle(novelId: string): Promise<NovelExportBundle> {
    return withPayoffLedgerReadScope(async () => {
      const rawNovel = await this.novelService.getNovelById(novelId);
      if (!rawNovel) {
        throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
      }
      const novel = mapExportNovelDetail(rawNovel);
      const activeChapters = await readActiveManuscriptChapters(prisma as never, novelId);
      if (activeChapters) {
        const summaries = new Map((novel.chapters ?? []).map(chapter => [chapter.id, chapter.chapterSummary]));
        novel.chapters = activeChapters.map(chapter => ({...chapter, createdAt: chapter.createdAt.toISOString(), updatedAt: chapter.updatedAt.toISOString(), chapterSummary: summaries.get(chapter.id) ?? null}));
      }

      const chapterMetaById = new Map(
        (novel.chapters ?? []).map((chapter) => [
          chapter.id,
          {
            chapterOrder: chapter.order,
            chapterTitle: chapter.title,
          },
        ]),
      );

      const [
        storyMacroPlan,
        worldSlice,
        characterRelations,
        characterCastOptions,
        volumeWorkspace,
        latestStateSnapshot,
        payoffLedger,
        qualityReport,
        latestPipelineJobRow,
        chapterPlanRows,
        auditReportRows,
        characterTimelineRows,
        shortStorySegmentRows,
      ] = await Promise.all([
        this.storyMacroPlanService.getPlan(novelId),
        this.novelService.getWorldSlice(novelId),
        this.novelService.listCharacterRelations(novelId),
        this.novelService.listCharacterCastOptions(novelId),
        this.novelService.getVolumes(novelId),
        this.novelService.getLatestStateSnapshot(novelId),
        this.novelService.getPayoffLedger(novelId).catch(() => null),
        this.novelService.getQualityReport(novelId),
        prisma.generationJob.findFirst({
          where: { novelId },
          orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        }),
        prisma.storyPlan.findMany({
          where: {
            novelId,
            level: "chapter",
          },
          include: {
            scenes: {
              orderBy: { sortOrder: "asc" },
            },
          },
          orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        }),
        prisma.auditReport.findMany({
          where: { novelId },
          include: {
            issues: {
              orderBy: [{ createdAt: "asc" }],
            },
          },
          orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        }),
        prisma.characterTimeline.findMany({
          where: { novelId },
          orderBy: [{ chapterOrder: "asc" }, { createdAt: "asc" }],
        }),
        novel.narrativeForm === "short_story"
          ? prisma.shortStorySegment.findMany({
            where: { novelId },
            select: { id: true, order: true, content: true, createdAt: true, updatedAt: true },
            orderBy: { order: "asc" },
          })
          : Promise.resolve([]),
      ]);

      const chapterPlans = chapterPlanRows
        .map((row) => mapChapterPlan(row, chapterMetaById.get(row.chapterId ?? "") ?? {}))
        .sort((left, right) => {
          const leftOrder = left.chapterOrder ?? Number.MAX_SAFE_INTEGER;
          const rightOrder = right.chapterOrder ?? Number.MAX_SAFE_INTEGER;
          return leftOrder - rightOrder || left.createdAt.localeCompare(right.createdAt);
        });

      const chapterAuditReports = auditReportRows
        .map((row) => mapAuditReport(row, chapterMetaById.get(row.chapterId) ?? {}))
        .sort((left, right) => {
          const leftOrder = left.chapterOrder ?? Number.MAX_SAFE_INTEGER;
          const rightOrder = right.chapterOrder ?? Number.MAX_SAFE_INTEGER;
          return leftOrder - rightOrder || right.createdAt.localeCompare(left.createdAt);
        });

      const timelines = buildExportTimelineGroups(novel.characters ?? [], characterTimelineRows);
      const shortStory = novel.narrativeForm === "short_story"
        ? mapExportShortStoryContent(shortStorySegmentRows, novel.writingLanguage)
        : undefined;

      return {
        metadata: {
          exportedAt: new Date().toISOString(),
          novelId: novel.id,
          novelTitle: novel.title,
        },
        sections: {
          basic: {
            novel,
            worldSlice,
          },
          story_macro: {
            storyMacroPlan,
            bookContract: novel.bookContract ?? null,
          },
          character: {
            characters: novel.characters ?? [],
            relations: characterRelations,
            castOptions: characterCastOptions,
            timelines,
          },
          outline: {
            workspace: volumeWorkspace,
          },
          structured: {
            workspace: volumeWorkspace,
          },
          chapter: {
            chapters: novel.chapters ?? [],
            chapterPlans,
            latestStateSnapshot,
            ...(shortStory ? { shortStory } : {}),
          },
          pipeline: {
            latestPipelineJob: latestPipelineJobRow ? mapPipelineJob(latestPipelineJobRow) : null,
            qualityReport: mapExportQualityReport(qualityReport),
            bible: novel.bible ?? null,
            plotBeats: novel.plotBeats ?? [],
            payoffLedger,
            latestStateSnapshot,
            chapterAuditReports,
          },
        },
      };
    });
  }

  /** A read-only copy of saved prose, independent of AI credentials and final approval. */
  async buildSavedDraftExport(novelId: string): Promise<NovelExportResult> {
    const novel = await this.getTxtNovelRecord(novelId);
    const result = buildNovelTxtExport({
      ...novel,
      chapters: novel.chapters.filter((chapter) => Boolean(chapter.content?.trim())),
    });
    return {
      ...result,
      fileName: `${safeFileNamePart(novel.title)}-已保存正文备份-${buildExportTimestamp()}.txt`,
      content: "【已保存正文备份】\n本文件包含导出时已保存的正文，尚未作为全书确认稿交付。\n\n" + result.content,
    };
  }

  async buildExportContent(
    novelId: string,
    format: NovelExportFormat,
    scope: NovelExportScope = "full",
    options?: { expectedVersion?: string },
  ): Promise<NovelExportResult> {
    if (format === "zip") {
      if (scope !== "full") {
        throw new AppError("ZIP 导出仅支持整本书分章正文导出。", 400, { uiMessage: { key: "serviceErrors:zipExportRequiresTheEntireManuscriptSplitIntoChapters" } });
      }
      const novel = await this.getTxtNovelRecord(novelId, true, options?.expectedVersion);
      return {
        fileName: `${safeFileNamePart(novel.title)}-${buildExportTimestamp()}.zip`,
        contentType: "application/zip",
        content: await buildChapterArchive(novel),
        manuscriptVersion: novel.manuscriptVersion ?? null,
      };
    }
    if (format === "txt") {
      if (scope !== "full") {
        throw new AppError("TXT 导出仅支持整本书正文导出。", 400, { uiMessage: { key: "serviceErrors:txtExportRequiresTheEntireManuscript" } });
      }
      const novel = await this.getTxtNovelRecord(novelId, true, options?.expectedVersion);
      return {
        ...buildNovelTxtExport(novel),
        manuscriptVersion: novel.manuscriptVersion ?? null,
      };
    }

    const bundle = await this.buildExportBundle(novelId);
    if (format === "json") {
      return {
        fileName: this.buildFileName(bundle.metadata.novelTitle, scope, "json"),
        contentType: "application/json; charset=utf-8",
        content: JSON.stringify(buildScopedNovelExportPayload(bundle, scope), null, 2),
      };
    }

    return {
      fileName: this.buildFileName(bundle.metadata.novelTitle, scope, "markdown"),
      contentType: "text/markdown; charset=utf-8",
      content: buildMarkdownExportContent(bundle, scope),
    };
  }

  async exportAsKnowledgeDocument(novelId: string) {
    const novel = await this.getTxtNovelRecord(novelId);
    const hasChapterContent = novel.narrativeForm === "short_story"
      ? Boolean(novel.shortStoryContent?.trim())
      : novel.chapters.some((chapter) => (chapter.content ?? "").trim().length > 0);
    if (!hasChapterContent) {
      throw new AppError("当前小说还没有可诊断的章节正文。", 400, { uiMessage: { key: "serviceErrors:thereAreNoDraftedChaptersToDiagnoseYet" } });
    }

    return this.knowledgeService.createDocument({
      title: `${novel.title}（诊断稿）`,
      fileName: `${safeFileNamePart(novel.title)}-diagnosis-${buildExportTimestamp()}.txt`,
      content: buildTxtContent(novel),
    });
  }
}

export const novelExportService = new NovelExportService();
