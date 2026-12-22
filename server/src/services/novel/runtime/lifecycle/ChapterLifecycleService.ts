import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../../db/prisma";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import { AppError } from "../../../../middleware/errorHandler";
import {
  mergeChapterPatchForGenerationStateBump,
  type OperationalChapterStatus,
  type PipelineGenerationState,
} from "../../chapterLifecycleState";
import { assertChapterContentNotEmpty } from "../chapterEmptyContentError";

export function hashChapterContent(content: string | null | undefined): string {
  return createHash("sha256").update(content ?? "").digest("hex");
}

export class ChapterContentPersistenceError extends Error {
  constructor(
    readonly chapterId: string,
    message: string,
  ) {
    super(message);
    this.name = "ChapterContentPersistenceError";
  }
}

export class ChapterContentVersionConflictError extends AppError {
  readonly chapterId: string;

  constructor(
    chapterId: string,
    message = "章节正文在生成期间已被修改，已保留当前正文并取消覆盖。",
  ) {
    super(message, 409);
    this.name = "ChapterContentVersionConflictError";
    this.chapterId = chapterId;
  }
}

/**
 * True when a fenced write was rejected because the author already saved newer
 * prose on disk. Handled separately from storage failures so the pipeline
 * pauses for confirmation without claiming the prose failed to save.
 */
export function isChapterContentVersionConflict(error: unknown): error is ChapterContentVersionConflictError {
  return error instanceof ChapterContentVersionConflictError;
}

/**
 * True only when persisting chapter content to storage failed or cannot be
 * confirmed. Concurrent author edit conflicts are handled via
 * `isChapterContentVersionConflict` instead.
 */
export function isChapterContentPersistenceFailure(error: unknown): boolean {
  return error instanceof ChapterContentPersistenceError;
}

export interface SaveWorkingContentInput {
  novelId: string;
  chapterId: string;
  content: string;
  generationState: "drafted" | "repaired";
  /** Optional SHA-256 hash of expected baseline content; rejects stale overwrites when set. */
  expectedContentHash?: string | null;
  /** Optional baseline updatedAt timestamp; rejects concurrent edits when set. */
  expectedUpdatedAt?: Date | string | null;
  /** Optional execution ownership fence checked before and inside the persistence transaction. */
  assertExecutionOwnership?: () => Promise<void>;
}

export class ChapterLifecycleService {
  async saveWorkingContent(input: SaveWorkingContentInput): Promise<string> {
    const content = assertChapterContentNotEmpty(input.content, {
      novelId: input.novelId,
      chapterId: input.chapterId,
      source: "chapter_lifecycle_save",
    });
    await input.assertExecutionOwnership?.();
    const hasFence = input.expectedContentHash !== undefined || input.expectedUpdatedAt !== undefined;
    try {
      if (hasFence) {
        await withSqliteRetry(
          () => prisma.$transaction(async (tx) => {
            await input.assertExecutionOwnership?.();
            const current = await tx.chapter.findFirst({
              where: { id: input.chapterId, novelId: input.novelId },
              select: { content: true, updatedAt: true },
            });
            if (!current) {
              throw new ChapterContentPersistenceError(input.chapterId, "目标章节不存在，无法保存正文。");
            }
            if (input.expectedContentHash !== undefined && input.expectedContentHash !== null) {
              const currentHash = hashChapterContent(current.content);
              if (currentHash !== input.expectedContentHash) {
                throw new ChapterContentVersionConflictError(input.chapterId);
              }
            }
            if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== null) {
              const expectedIso = new Date(input.expectedUpdatedAt).toISOString();
              if (current.updatedAt.toISOString() !== expectedIso) {
                throw new ChapterContentVersionConflictError(input.chapterId);
              }
            }
            await input.assertExecutionOwnership?.();
            const updated = await tx.chapter.updateMany({
              where: {
                id: input.chapterId,
                novelId: input.novelId,
                updatedAt: current.updatedAt,
              },
              data: {
                content,
                generationState: input.generationState,
                chapterStatus: "generating",
              },
            });
            if (updated.count !== 1) {
              throw new ChapterContentVersionConflictError(input.chapterId);
            }
          }),
          { label: "chapterLifecycle.saveWorkingContent.fenced" },
        );
      } else {
        await withSqliteRetry(
          async () => {
            await input.assertExecutionOwnership?.();
            await prisma.chapter.update({
              where: { id: input.chapterId },
              data: {
                content,
                generationState: input.generationState,
                chapterStatus: "generating",
              },
            });
          },
          { label: "chapterLifecycle.saveWorkingContent" },
        );
      }
    } catch (error) {
      if (
        isChapterContentPersistenceFailure(error)
        || isChapterContentVersionConflict(error)
        || (error instanceof Error && (error.name === "AbortError" || (error as { code?: string }).code === "CHAPTER_STREAM_SUPERSEDED"))
      ) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error);
      throw new ChapterContentPersistenceError(input.chapterId, `正文保存失败：${detail}`);
    }
    return content;
  }

  async markChapterStatus(chapterId: string, chapterStatus: OperationalChapterStatus): Promise<void> {
    await withSqliteRetry(
      () => prisma.chapter.update({
        where: { id: chapterId },
        data: { chapterStatus },
      }),
      { label: "chapterLifecycle.markChapterStatus" },
    );
  }

  async markGenerationState(chapterId: string, generationState: PipelineGenerationState): Promise<void> {
    await withSqliteRetry(
      () => prisma.chapter.update({
        where: { id: chapterId },
        data: mergeChapterPatchForGenerationStateBump({}, generationState),
      }),
      { label: "chapterLifecycle.markGenerationState" },
    );
  }

  async applyQualityAssessmentState(input: {
    chapterId: string;
    data: Pick<Prisma.ChapterUpdateInput, "riskFlags" | "repairHistory" | "chapterStatus" | "generationState">;
  }): Promise<void> {
    await withSqliteRetry(
      () => prisma.chapter.update({
        where: { id: input.chapterId },
        data: input.data,
      }),
      { label: "chapterLifecycle.applyQualityAssessmentState" },
    );
  }
}

export const chapterLifecycleService = new ChapterLifecycleService();
