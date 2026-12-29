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
import { isExecutionOwnershipError } from "./ChapterGenerationAttemptGuard";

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

export interface ChapterProseBaseline {
  contentHash: string;
  authorProvenance: string | null;
  humanEditedAtIso: string | null;
}

export interface SaveWorkingContentInput {
  novelId: string;
  chapterId: string;
  content: string;
  generationState: "drafted" | "repaired";
  /** Optional SHA-256 hash of expected baseline content; rejects stale overwrites when set. */
  expectedContentHash?: string | null;
  /** Optional baseline humanEditedAt ISO timestamp; rejects concurrent manual edits when set. */
  expectedHumanEditedAtIso?: string | null;
  /** Optional baseline updatedAt timestamp; rejects concurrent edits when set. */
  expectedUpdatedAt?: Date | string | null;
  /** Optional execution ownership fence checked before and inside each persistence transaction retry. */
  assertExecutionOwnership?: () => Promise<void>;
  /** Optional per-chapter serialized write wrapper to prevent out-of-order in-flight writes. */
  runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
}

export interface MarkChapterStatusOptions {
  /** Only allow updating when the chapter's current DB status matches one of these statuses. */
  expectedCurrentStatus?: OperationalChapterStatus | OperationalChapterStatus[];
  /** Only allow updating when the chapter's current DB content hash still matches. */
  expectedContentHash?: string | null;
  /** For recovery only, derive either pending state from the same row as the conditional update. */
  recoverFromCurrentContent?: boolean;
  /**
   * When true and transitioning to `pending_generation` (e.g. abort/failure recovery),
   * re-checks current DB prose inside the transaction and upgrades to `pending_review`
   * if usable prose is already present.
   */
  preserveUsableContentAsReview?: boolean;
  /** Execution ownership check re-verified on every SQLite retry and inside the transaction. */
  assertExecutionOwnership?: () => Promise<void>;
  /** Per-chapter serialized write wrapper to prevent out-of-order in-flight status writes. */
  runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
  retryDelaysMs?: readonly number[];
}

export class ChapterLifecycleService {
  async readChapterProseBaseline(novelId: string, chapterId: string): Promise<ChapterProseBaseline | null> {
    const row = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { content: true, authorProvenance: true, humanEditedAt: true },
    });
    if (!row) {
      return null;
    }
    return {
      contentHash: hashChapterContent(row.content),
      authorProvenance: row.authorProvenance ?? null,
      humanEditedAtIso: row.humanEditedAt ? row.humanEditedAt.toISOString() : null,
    };
  }

  async saveWorkingContent(input: SaveWorkingContentInput): Promise<string> {
    const content = assertChapterContentNotEmpty(input.content, {
      novelId: input.novelId,
      chapterId: input.chapterId,
      source: "chapter_lifecycle_save",
    });
    await input.assertExecutionOwnership?.();
    const runAttempt = <T>(operation: () => Promise<T>): Promise<T> => (
      input.runSerializedWrite ? input.runSerializedWrite(operation) : operation()
    );
    const hasFence = input.expectedContentHash !== undefined
      || input.expectedHumanEditedAtIso !== undefined
      || input.expectedUpdatedAt !== undefined;
    try {
      if (hasFence) {
        await withSqliteRetry(
          () => runAttempt(() => prisma.$transaction(async (tx) => {
            await input.assertExecutionOwnership?.();
            const current = await tx.chapter.findFirst({
              where: { id: input.chapterId, novelId: input.novelId },
              select: { content: true, updatedAt: true, authorProvenance: true, humanEditedAt: true },
            });
            if (!current) {
              throw new ChapterContentPersistenceError(input.chapterId, "目标章节不存在，无法保存正文。");
            }
            if (current.authorProvenance === "human_locked") {
              throw new ChapterContentVersionConflictError(input.chapterId);
            }
            if (input.expectedContentHash !== undefined && input.expectedContentHash !== null) {
              const currentHash = hashChapterContent(current.content);
              if (currentHash !== input.expectedContentHash) {
                throw new ChapterContentVersionConflictError(input.chapterId);
              }
            }
            if (input.expectedHumanEditedAtIso !== undefined) {
              const currentHumanEditedAtIso = current.humanEditedAt ? current.humanEditedAt.toISOString() : null;
              if (currentHumanEditedAtIso !== input.expectedHumanEditedAtIso) {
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
              await input.assertExecutionOwnership?.();
              throw new ChapterContentVersionConflictError(input.chapterId);
            }
          })),
          { label: "chapterLifecycle.saveWorkingContent.fenced" },
        );
      } else {
        await withSqliteRetry(
          () => runAttempt(async () => {
            await input.assertExecutionOwnership?.();
            await prisma.chapter.update({
              where: { id: input.chapterId },
              data: {
                content,
                generationState: input.generationState,
                chapterStatus: "generating",
              },
            });
          }),
          { label: "chapterLifecycle.saveWorkingContent" },
        );
      }
    } catch (error) {
      if (
        isChapterContentPersistenceFailure(error)
        || isChapterContentVersionConflict(error)
        || isExecutionOwnershipError(error)
      ) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error);
      throw new ChapterContentPersistenceError(input.chapterId, `正文保存失败：${detail}`);
    }
    return content;
  }

  async markChapterStatus(
    chapterId: string,
    chapterStatus: OperationalChapterStatus,
    options?: MarkChapterStatusOptions,
  ): Promise<void> {
    const runAttempt = <T>(operation: () => Promise<T>): Promise<T> => (
      options?.runSerializedWrite ? options.runSerializedWrite(operation) : operation()
    );
    const hasCondition = options?.expectedCurrentStatus !== undefined
      || (options?.expectedContentHash !== undefined && options?.expectedContentHash !== null)
      || Boolean(options?.recoverFromCurrentContent)
      || Boolean(options?.preserveUsableContentAsReview);
    const allowedStatuses = options?.expectedCurrentStatus === undefined
      ? null
      : (Array.isArray(options.expectedCurrentStatus)
          ? options.expectedCurrentStatus
          : [options.expectedCurrentStatus]);

    await withSqliteRetry(
      () => runAttempt(async () => {
        await options?.assertExecutionOwnership?.();
        if (!hasCondition) {
          await prisma.chapter.update({
            where: { id: chapterId },
            data: { chapterStatus },
          });
          return;
        }
        await prisma.$transaction(async (tx) => {
          await options?.assertExecutionOwnership?.();
          const current = await tx.chapter.findUnique({
            where: { id: chapterId },
            select: { chapterStatus: true, content: true, updatedAt: true },
          });
          if (!current) {
            return;
          }
          if (
            allowedStatuses
            && (!current.chapterStatus || !allowedStatuses.includes(current.chapterStatus as OperationalChapterStatus))
          ) {
            await options?.assertExecutionOwnership?.();
            throw new ChapterContentVersionConflictError(
              chapterId,
              "章节状态已发生变化，已放弃覆盖当前状态。",
            );
          }
          if (options?.expectedContentHash !== undefined && options?.expectedContentHash !== null) {
            if (hashChapterContent(current.content) !== options.expectedContentHash) {
              await options?.assertExecutionOwnership?.();
              throw new ChapterContentVersionConflictError(
                chapterId,
                "章节正文版本已变化，已放弃覆盖当前状态。",
              );
            }
          }
          await options?.assertExecutionOwnership?.();
          const effectiveStatus: OperationalChapterStatus = options?.recoverFromCurrentContent
            ? (current.content?.trim() ? "pending_review" : "pending_generation")
            : (
                options?.preserveUsableContentAsReview
                && chapterStatus === "pending_generation"
                && Boolean(current.content?.trim())
              )
              ? "pending_review"
              : chapterStatus;
          const updated = await tx.chapter.updateMany({
            where: {
              id: chapterId,
              updatedAt: current.updatedAt,
              ...(current.chapterStatus !== null ? { chapterStatus: current.chapterStatus } : {}),
            },
            data: { chapterStatus: effectiveStatus },
          });
          if (updated.count !== 1) {
            await options?.assertExecutionOwnership?.();
            throw new ChapterContentVersionConflictError(
              chapterId,
              "章节状态并发更新冲突，已放弃覆盖当前状态。",
            );
          }
        });
      }),
      {
        label: "chapterLifecycle.markChapterStatus",
        ...(options?.retryDelaysMs ? { retryDelaysMs: options.retryDelaysMs } : {}),
      },
    );
  }

  async markGenerationState(
    chapterId: string,
    generationState: PipelineGenerationState,
    options?: {
      expectedContentHash?: string | null;
      assertExecutionOwnership?: () => Promise<void>;
      runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
    },
  ): Promise<void> {
    const runAttempt = <T>(operation: () => Promise<T>): Promise<T> => (
      options?.runSerializedWrite ? options.runSerializedWrite(operation) : operation()
    );
    const hasFence = (options?.expectedContentHash !== undefined && options?.expectedContentHash !== null)
      || Boolean(options?.assertExecutionOwnership);
    if (!hasFence) {
      await withSqliteRetry(
        () => runAttempt(() => prisma.chapter.update({
          where: { id: chapterId },
          data: mergeChapterPatchForGenerationStateBump({}, generationState),
        })),
        { label: "chapterLifecycle.markGenerationState" },
      );
      return;
    }
    await withSqliteRetry(
      () => runAttempt(() => prisma.$transaction(async (tx) => {
        await options?.assertExecutionOwnership?.();
        const current = await tx.chapter.findUnique({
          where: { id: chapterId },
          select: { content: true, updatedAt: true },
        });
        if (
          !current
          || (
            options?.expectedContentHash !== undefined
            && options?.expectedContentHash !== null
            && hashChapterContent(current.content) !== options.expectedContentHash
          )
        ) {
          await options?.assertExecutionOwnership?.();
          throw new ChapterContentVersionConflictError(
            chapterId,
            "章节正文版本已变化，已放弃推进章节状态。",
          );
        }
        await options?.assertExecutionOwnership?.();
        const updated = await tx.chapter.updateMany({
          where: { id: chapterId, updatedAt: current.updatedAt },
          data: mergeChapterPatchForGenerationStateBump({}, generationState),
        });
        if (updated.count !== 1) {
          await options?.assertExecutionOwnership?.();
          throw new ChapterContentVersionConflictError(
            chapterId,
            "章节并发更新冲突，已放弃推进章节状态。",
          );
        }
      })),
      { label: "chapterLifecycle.markGenerationState" },
    );
  }

  async applyQualityAssessmentState(input: {
    chapterId: string;
    data: Pick<Prisma.ChapterUpdateInput, "riskFlags" | "repairHistory" | "chapterStatus" | "generationState">;
    expectedContentHash?: string | null;
    assertExecutionOwnership?: () => Promise<void>;
  }): Promise<void> {
    const hasFence = (input.expectedContentHash !== undefined && input.expectedContentHash !== null)
      || Boolean(input.assertExecutionOwnership);
    if (!hasFence) {
      await withSqliteRetry(
        () => prisma.chapter.update({
          where: { id: input.chapterId },
          data: input.data,
        }),
        { label: "chapterLifecycle.applyQualityAssessmentState" },
      );
      return;
    }
    await withSqliteRetry(
      () => prisma.$transaction(async (tx) => {
        await input.assertExecutionOwnership?.();
        const current = await tx.chapter.findUnique({
          where: { id: input.chapterId },
          select: { content: true, updatedAt: true },
        });
        if (
          !current
          || (
            input.expectedContentHash !== undefined
            && input.expectedContentHash !== null
            && hashChapterContent(current.content) !== input.expectedContentHash
          )
        ) {
          await input.assertExecutionOwnership?.();
          throw new ChapterContentVersionConflictError(
            input.chapterId,
            "章节正文版本已变化，已放弃写入过期质量评估。",
          );
        }
        await input.assertExecutionOwnership?.();
        const updated = await tx.chapter.updateMany({
          where: { id: input.chapterId, updatedAt: current.updatedAt },
          data: input.data,
        });
        if (updated.count !== 1) {
          await input.assertExecutionOwnership?.();
          throw new ChapterContentVersionConflictError(
            input.chapterId,
            "章节并发更新冲突，已放弃写入过期质量评估。",
          );
        }
      }),
      { label: "chapterLifecycle.applyQualityAssessmentState" },
    );
  }
}

export const chapterLifecycleService = new ChapterLifecycleService();
