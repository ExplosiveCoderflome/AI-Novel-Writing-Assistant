import type {
  BookAnalysis,
  BookAnalysisDetail,
  BookAnalysisPublishResult,
  BookAnalysisStatus,
} from "@ai-novel/shared/types/bookAnalysis";
import { BOOK_ANALYSIS_SECTIONS } from "@ai-novel/shared/types/bookAnalysis";
import { prisma } from "../../../db/prisma";
import { getArchivedTaskIds } from "../../task/taskArchive";
import { AppError } from "../../../middleware/errorHandler";
import { KnowledgePublishService } from "../../knowledge/KnowledgePublishService";
import { buildAnalysisExportContent } from "../publish/bookAnalysis.export";
import { publishAnalysisToNovel } from "../publish/bookAnalysis.publish";
import { serializeAnalysisRow, serializeSectionRow } from "../infrastructure/bookAnalysis.serialization";
import {
  EMPTY_BOOK_ANALYSIS_RESULT_ERROR,
  reconcileBookAnalysisResultStatus,
} from "../shared/bookAnalysis.status";

function serializeAnalysisWithResultStatus<TRow extends Parameters<typeof serializeAnalysisRow>[0] & {
  sections: Array<{
    status: string;
    frozen: boolean;
    aiContent: string | null;
    editedContent: string | null;
    structuredDataJson: string | null;
  }>;
}>(row: TRow): BookAnalysis {
  const serialized = serializeAnalysisRow(row);
  const status = reconcileBookAnalysisResultStatus(serialized.status, row.sections);
  return status === serialized.status
    ? serialized
    : {
        ...serialized,
        status,
        lastError: serialized.lastError ?? EMPTY_BOOK_ANALYSIS_RESULT_ERROR,
      };
}

export class BookAnalysisQueryService {
  private readonly knowledgePublishService = new KnowledgePublishService();

  async listAnalyses(filters: {
    keyword?: string;
    status?: BookAnalysisStatus;
    documentId?: string;
  } = {}): Promise<BookAnalysis[]> {
    const keyword = filters.keyword?.trim();
    const removedIds = await getArchivedTaskIds("book_analysis");
    const persistedStatusFilter = filters.status === "failed"
      ? { in: ["failed" as const, "succeeded" as const] }
      : filters.status;
    const rows = await prisma.bookAnalysis.findMany({
      where: {
        ...(removedIds.length ? { id: { notIn: removedIds } } : {}),
        ...(persistedStatusFilter ? { status: persistedStatusFilter } : { status: { not: "archived" } }),
        ...(filters.documentId ? { documentId: filters.documentId } : {}),
        ...(keyword
          ? {
              OR: [
                { title: { contains: keyword } },
                { document: { title: { contains: keyword } } },
                { document: { fileName: { contains: keyword } } },
              ],
            }
          : {}),
      },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            fileName: true,
            activeVersionId: true,
            activeVersionNumber: true,
          },
        },
        documentVersion: {
          select: {
            id: true,
            versionNumber: true,
            charCount: true,
          },
        },
        sections: {
          select: {
            status: true,
            frozen: true,
            aiContent: true,
            editedContent: true,
            structuredDataJson: true,
          },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    });
    const analyses = rows.map((row) => serializeAnalysisWithResultStatus(row));
    return filters.status
      ? analyses.filter((analysis) => analysis.status === filters.status)
      : analyses;
  }

  async getAnalysisById(analysisId: string): Promise<BookAnalysisDetail | null> {
    await this.ensureAnalysisSections(analysisId);
    const row = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            fileName: true,
            activeVersionId: true,
            activeVersionNumber: true,
          },
        },
        documentVersion: {
          select: {
            id: true,
            versionNumber: true,
            charCount: true,
          },
        },
        sections: {
          orderBy: [{ sortOrder: "asc" }, { updatedAt: "asc" }],
        },
      },
    });
    if (!row) {
      return null;
    }
    return {
      ...serializeAnalysisWithResultStatus(row),
      sections: row.sections.map((section) => serializeSectionRow(section)),
    };
  }

  async publishToNovelKnowledge(analysisId: string, novelId: string): Promise<BookAnalysisPublishResult> {
    return publishAnalysisToNovel({
      analysisId,
      novelId,
      knowledgePublishService: this.knowledgePublishService,
      getAnalysisById: (id) => this.getAnalysisById(id),
    });
  }

  async buildExportContent(
    analysisId: string,
    format: "markdown" | "json",
  ): Promise<{
    fileName: string;
    contentType: string;
    content: string;
  }> {
    const detail = await this.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    return buildAnalysisExportContent(detail, format);
  }

  async ensureAnalysisSections(analysisId: string): Promise<void> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: {
        id: true,
        sections: {
          select: { sectionKey: true },
        },
      },
    });
    if (!analysis) {
      return;
    }
    const existingKeys = new Set(analysis.sections.map((item) => item.sectionKey));
    const missing = BOOK_ANALYSIS_SECTIONS.filter((section) => !existingKeys.has(section.key));
    if (missing.length === 0) {
      return;
    }
    try {
      await prisma.bookAnalysisSection.createMany({
        data: missing.map((section) => ({
          analysisId,
          sectionKey: section.key,
          title: section.title,
          sortOrder: BOOK_ANALYSIS_SECTIONS.findIndex((item) => item.key === section.key),
          status: "idle",
        })),
      });
    } catch {
      // Section may have been inserted concurrently.
    }
  }
}
