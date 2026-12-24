import type { Prisma } from "@prisma/client";
import { withModelRequestGuard } from "../../../platform/llm/retries";
import type {
  BookAnalysisCharacterAppearance,
  BookAnalysisCharacterAppearanceScanInput,
  BookAnalysisCharacterAppearanceScanJob,
  BookAnalysisCharacterAppearanceScanJobStatus,
  BookAnalysisCharacterEvidenceItem,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import type { CharacterProfile } from "@ai-novel/shared/types/characterProfile";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  bookAnalysisCharacterAppearanceConsolidatePrompt,
  bookAnalysisCharacterAppearanceSnapshotPrompt,
} from "../../../prompting/prompts/bookAnalysis/bookAnalysisCharacter.prompts";
import { DocumentChapterService } from "../../knowledge/DocumentChapterService";
import { BookAnalysisBudgetGuard } from "../caching/bookAnalysis.budget";
import { BookAnalysisSourceCacheService } from "../caching/bookAnalysis.cache";
import { buildBookAnalysisSourceScope } from "../generation/sourceScope";
import { runWithConcurrency } from "../infrastructure/bookAnalysis.concurrent";
import {
  getBookAnalysisAppearanceChapterConcurrency,
  getBookAnalysisAppearanceScanConcurrency,
} from "../shared/bookAnalysis.config";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  BookAnalysisRequestAbortedError,
  buildBookAnalysisPromptOptions,
  estimateBookAnalysisCallReservationTokens,
  isBookAnalysisRequestAborted,
  runBookAnalysisTrackedScope,
  throwIfBookAnalysisAborted,
} from "../shared/bookAnalysis.invocation";
import type { SourceNote } from "../shared/bookAnalysis.types";
import {
  isMissingTableError,
  normalizeMaxTokens,
  normalizeTemperature,
  renderNotesForPrompt,
} from "../shared/bookAnalysis.utils";
import {
  normalizeProfile,
  parseJsonObject,
  serializeAppearance,
} from "./BookAnalysisCharacterSerializers";

type AppearancePromptRunner = typeof runStructuredPrompt;

const APPEARANCE_SCAN_HEARTBEAT_INTERVAL_MS = 20_000;
const APPEARANCE_SCAN_STALE_TIMEOUT_MS = 180_000;
const APPEARANCE_SCAN_INTERRUPTED_ERROR = "服务重启后外貌扫描已中断，已有快照已保留，可重新发起扫描。";

interface AppearanceContext {
  analysisId: string;
  documentId: string;
  documentVersionId: string;
  documentContent: string;
  provider: LLMProvider;
  model?: string;
  temperature: number;
  maxTokens?: number;
  notes: SourceNote[];
  sourceStartChapterIndex?: number | null;
  sourceEndChapterIndex?: number | null;
}

interface ChapterSlice {
  chapterIndex: number;
  title: string;
  content: string;
}

interface PersistedScanJobRow {
  id: string;
  analysisId: string;
  characterId: string;
  targetPercent: number;
  status: string;
  error: string | null;
  heartbeatAt: Date | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  updatedAt: Date;
}

function normalizeJobStatus(status: string): BookAnalysisCharacterAppearanceScanJobStatus {
  switch (status) {
    case "queued":
    case "running":
    case "succeeded":
    case "failed":
    case "cancelled":
    case "interrupted":
      return status;
    default:
      return "failed";
  }
}

function serializeScanJob(job: PersistedScanJobRow): BookAnalysisCharacterAppearanceScanJob {
  return {
    jobId: job.id,
    analysisId: job.analysisId,
    characterId: job.characterId,
    targetPercent: job.targetPercent,
    status: normalizeJobStatus(job.status),
    error: job.error,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    updatedAt: job.updatedAt.toISOString(),
  };
}

function normalizeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1000) : "Unknown appearance scan error.";
}

interface AppearanceCandidateTerm {
  text: string;
  category?: string | null;
  confidence?: number | null;
  stability?: string | null;
  evidence?: unknown[];
}

function readCandidateTerms(value: unknown): AppearanceCandidateTerm[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const terms: AppearanceCandidateTerm[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const row = item as Record<string, unknown>;
    const text = typeof row.text === "string" ? row.text.trim() : "";
    if (!text || text.length > 80 || seen.has(text)) {
      continue;
    }
    seen.add(text);
    const confidence = typeof row.confidence === "number" && Number.isFinite(row.confidence)
      ? Math.max(0, Math.min(1, row.confidence))
      : null;
    terms.push({
      text,
      category: typeof row.category === "string" && row.category.trim() ? row.category.trim().slice(0, 40) : null,
      confidence,
      stability: typeof row.stability === "string" && row.stability.trim() ? row.stability.trim().slice(0, 40) : null,
      evidence: Array.isArray(row.evidence) ? row.evidence : [],
    });
  }
  return terms.slice(0, 12);
}

export class BookAnalysisCharacterAppearanceService {
  private readonly scanJobControllers = new Map<string, AbortController>();
  private readonly enqueueLocks = new Map<string, Promise<BookAnalysisCharacterAppearanceScanJob>>();
  private readonly scanQueue: string[] = [];
  private queueHeartbeat?: NodeJS.Timeout;
  private activeScanCount = 0;

  constructor(
    private readonly sourceCache = new BookAnalysisSourceCacheService(),
    private readonly chapterService = new DocumentChapterService(),
    private readonly promptRunner: AppearancePromptRunner = runStructuredPrompt,
  ) {}

  async getAppearance(analysisId: string, characterId: string): Promise<BookAnalysisCharacterAppearance | null> {
    await this.assertCharacterExists(analysisId, characterId);
    const row = await prisma.bookAnalysisCharacterAppearance.findUnique({
      where: { characterId },
      include: {
        snapshots: {
          include: { images: { include: { imageAsset: true } } },
          orderBy: [{ chapterIndex: "asc" }],
        },
      },
    });
    return serializeAppearance(row);
  }

  async enqueueAppearanceScan(
    analysisId: string,
    characterId: string,
    input: BookAnalysisCharacterAppearanceScanInput,
  ): Promise<BookAnalysisCharacterAppearanceScanJob> {
    const lockKey = `${analysisId}:${characterId}`;
    const existingLock = this.enqueueLocks.get(lockKey);
    if (existingLock) {
      return existingLock;
    }

    const promise = this.enqueueAppearanceScanLocked(analysisId, characterId, input).finally(() => {
      if (this.enqueueLocks.get(lockKey) === promise) {
        this.enqueueLocks.delete(lockKey);
      }
    });
    this.enqueueLocks.set(lockKey, promise);
    return promise;
  }

  private async enqueueAppearanceScanLocked(
    analysisId: string,
    characterId: string,
    input: BookAnalysisCharacterAppearanceScanInput,
  ): Promise<BookAnalysisCharacterAppearanceScanJob> {
    const targetPercent = Math.max(0, Math.min(100, Math.round(input.targetPercent)));
    await this.assertAnalysisWritable(analysisId);
    await this.assertCharacterExists(analysisId, characterId);

    // Check remaining budget BEFORE creating a scan job so exhausted analyses fail fast.
    await new BookAnalysisBudgetGuard(analysisId).assertCanDispatch();

    const now = new Date();
    const staleCutoff = new Date(now.getTime() - APPEARANCE_SCAN_STALE_TIMEOUT_MS);

    const { row, created } = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
      // Serialize the check and insert across processes, including PostgreSQL READ COMMITTED.
      await this.lockAnalysis(tx, analysisId);
      const active = await tx.bookAnalysisAppearanceScanJob.findFirst({
        where: {
          analysisId,
          characterId,
          status: { in: ["queued", "running"] },
        },
        orderBy: [{ createdAt: "desc" }],
      });
      if (active) {
        const isLocallyTracked = this.scanJobControllers.has(active.id) || this.scanQueue.includes(active.id);
        const lastActivity = active.heartbeatAt ?? active.updatedAt;
        const isStaleOrphan = !isLocallyTracked && lastActivity.getTime() < staleCutoff.getTime();
        if (!isStaleOrphan) {
          return { row: active, created: false };
        }
        const interrupted = await tx.bookAnalysisAppearanceScanJob.updateMany({
          where: { id: active.id, status: active.status, heartbeatAt: active.heartbeatAt, updatedAt: active.updatedAt },
          data: {
            status: "interrupted",
            finishedAt: now,
            error: APPEARANCE_SCAN_INTERRUPTED_ERROR,
          },
        });
        if (!interrupted.count) {
          const latest = await tx.bookAnalysisAppearanceScanJob.findUniqueOrThrow({ where: { id: active.id } });
          return { row: latest, created: false };
        }
      }

      const nextRow = await tx.bookAnalysisAppearanceScanJob.create({
        data: {
          analysisId,
          characterId,
          targetPercent,
          status: "queued",
          error: null,
          heartbeatAt: now,
        },
      });
      return { row: nextRow, created: true };
    }), { label: "book-analysis-appearance-scan-enqueue" });

    if (created) {
      this.scanQueue.push(row.id);
      if (!this.queueHeartbeat) {
        this.queueHeartbeat = setInterval(() => {
          if (!this.scanQueue.length) {
            clearInterval(this.queueHeartbeat);
            this.queueHeartbeat = undefined;
            return;
          }
          void prisma.bookAnalysisAppearanceScanJob.updateMany({
            where: { id: { in: [...this.scanQueue] }, status: "queued" },
            data: { heartbeatAt: new Date() },
          }).catch((error) => console.warn("[book-analysis.appearance] queue heartbeat failed", error));
        }, APPEARANCE_SCAN_HEARTBEAT_INTERVAL_MS);
        this.queueHeartbeat.unref();
      }
      this.scheduleScanJobs();
    }
    return serializeScanJob(row);
  }

  async getAppearanceScanJob(jobId: string): Promise<BookAnalysisCharacterAppearanceScanJob | null> {
    const row = await prisma.bookAnalysisAppearanceScanJob.findUnique({
      where: { id: jobId },
    });
    return row ? serializeScanJob(row) : null;
  }

  async getLatestAppearanceScanJob(
    analysisId: string,
    characterId: string,
  ): Promise<BookAnalysisCharacterAppearanceScanJob | null> {
    await this.assertCharacterExists(analysisId, characterId);
    const row = await prisma.bookAnalysisAppearanceScanJob.findFirst({
      where: { analysisId, characterId },
      orderBy: [{ createdAt: "desc" }],
    });
    return row ? serializeScanJob(row) : null;
  }

  async cancelAppearanceScanJob(
    analysisId: string,
    characterId: string,
    jobId: string,
  ): Promise<BookAnalysisCharacterAppearanceScanJob | null> {
    const existing = await prisma.bookAnalysisAppearanceScanJob.findFirst({
      where: { id: jobId, analysisId, characterId },
    });
    if (!existing) {
      return null;
    }
    const status = normalizeJobStatus(existing.status);
    if (status === "succeeded" || status === "failed" || status === "cancelled" || status === "interrupted") {
      return serializeScanJob(existing);
    }

    const now = new Date();
    await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
      where: {
        id: jobId,
        analysisId,
        characterId,
        status: { in: ["queued", "running"] },
      },
      data: {
        status: "cancelled",
        finishedAt: now,
        error: null,
      },
    }), { label: "book-analysis-appearance-scan-cancel" });

    const queueIndex = this.scanQueue.indexOf(jobId);
    if (queueIndex >= 0) {
      this.scanQueue.splice(queueIndex, 1);
    }
    const controller = this.scanJobControllers.get(jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort(new BookAnalysisRequestAbortedError("角色外貌扫描已取消。"));
    }

    const latest = await prisma.bookAnalysisAppearanceScanJob.findUnique({ where: { id: jobId } });
    return latest ? serializeScanJob(latest) : serializeScanJob({
      ...existing,
      status: "cancelled",
      finishedAt: now,
      updatedAt: now,
      error: null,
    });
  }

  async cancelJobsForAnalysis(analysisId: string): Promise<void> {
    try {
      const activeRows = await prisma.bookAnalysisAppearanceScanJob.findMany({
        where: {
          analysisId,
          status: { in: ["queued", "running"] },
        },
        select: { id: true },
      });
      if (activeRows.length === 0) {
        return;
      }
      const ids = activeRows.map((item) => item.id);
      const now = new Date();
      await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
        where: {
          id: { in: ids },
          status: { in: ["queued", "running"] },
        },
        data: {
          status: "cancelled",
          finishedAt: now,
          error: null,
        },
      }), { label: "book-analysis-appearance-scan-cancel-analysis" });

      for (const jobId of ids) {
        const queueIndex = this.scanQueue.indexOf(jobId);
        if (queueIndex >= 0) {
          this.scanQueue.splice(queueIndex, 1);
        }
        const controller = this.scanJobControllers.get(jobId);
        if (controller && !controller.signal.aborted) {
          controller.abort(new BookAnalysisRequestAbortedError("所属拆书已归档，外貌扫描已取消。"));
        }
      }
    } catch (error) {
      if (isMissingTableError(error)) {
        return;
      }
      throw error;
    }
  }

  /**
   * Marks orphaned `queued`/`running` appearance scan jobs as `interrupted` without
   * auto-restarting paid model calls or touching already-saved snapshots.
   * Startup and periodic recovery share the same heartbeat cutoff.
   */
  async markInterruptedScanJobs(options: { onlyStaleBefore?: Date } = {}): Promise<number> {
    try {
      const cutoff = options.onlyStaleBefore ?? new Date(Date.now() - APPEARANCE_SCAN_STALE_TIMEOUT_MS);
      const where = {
        status: { in: ["queued", "running"] },
        OR: [{ heartbeatAt: { lt: cutoff } }, { heartbeatAt: null, updatedAt: { lt: cutoff } }],
      };
      const rows = await prisma.bookAnalysisAppearanceScanJob.findMany({
        where,
        select: { id: true },
      });
      const targetIds = rows
        .map((row) => row.id)
        .filter((id) => !this.scanJobControllers.has(id) && !this.scanQueue.includes(id));
      if (targetIds.length === 0) {
        return 0;
      }
      const now = new Date();
      const updated = await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
        where: {
          ...where,
          id: { in: targetIds },
        },
        data: {
          status: "interrupted",
          finishedAt: now,
          error: APPEARANCE_SCAN_INTERRUPTED_ERROR,
        },
      }), { label: "book-analysis-appearance-scan-interrupt" });
      return updated.count;
    } catch (error) {
      if (isMissingTableError(error)) {
        return 0;
      }
      throw error;
    }
  }

  private async lockAnalysis(tx: Prisma.TransactionClient, analysisId: string) {
    const locked = await tx.$executeRaw`UPDATE "BookAnalysis" SET "status" = "status"
      WHERE "id" = ${analysisId} AND "status" <> 'archived'`;
    if (!locked) throw new BookAnalysisRequestAbortedError();
  }

  private async assertActive(jobId?: string) {
    if (!jobId) return;
    const active = await prisma.bookAnalysisAppearanceScanJob.count({
      where: { id: jobId, status: "running", analysis: { status: { not: "archived" } } },
    });
    if (!active) throw new BookAnalysisRequestAbortedError();
  }

  private async writeScan<T>(
    analysisId: string, characterId: string, options: { signal?: AbortSignal; taskId?: string },
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    throwIfBookAnalysisAborted(options.signal);
    return withSqliteRetry(() => prisma.$transaction(async (tx) => {
      await this.lockAnalysis(tx, analysisId);
      if (options.taskId) {
        const held = await tx.bookAnalysisAppearanceScanJob.updateMany({
          where: { id: options.taskId, analysisId, characterId, status: "running" },
          data: { heartbeatAt: new Date() },
        });
        if (!held.count) throw new BookAnalysisRequestAbortedError();
      }
      const result = await write(tx);
      throwIfBookAnalysisAborted(options.signal);
      return result;
    }), { label: "book-analysis-appearance-write" });
  }

  async scanAppearance(
    analysisId: string,
    characterId: string,
    input: BookAnalysisCharacterAppearanceScanInput,
    options: { signal?: AbortSignal; taskId?: string } = {},
  ): Promise<BookAnalysisCharacterAppearance> {
    throwIfBookAnalysisAborted(options.signal);
    const targetPercent = Math.max(0, Math.min(100, Math.round(input.targetPercent)));
    await this.assertAnalysisWritable(analysisId);
    const context = await this.buildContext(analysisId, options.signal);
    throwIfBookAnalysisAborted(options.signal);
    const character = await prisma.bookAnalysisCharacter.findFirst({
      where: { id: characterId, analysisId },
    });
    if (!character) {
      throw new AppError("Book analysis character not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterNotFound" } });
    }

    const profile = normalizeProfile(parseJsonObject(character.profileJson) ?? {}, character.name, character.role);
    const chapters = await this.buildChapterSlices(context, options.signal);
    throwIfBookAnalysisAborted(options.signal);
    const targetCount = Math.min(chapters.length, Math.ceil(chapters.length * targetPercent / 100));
    const initialCount = await this.countSnapshots(characterId);
    const appearanceRow = await this.writeScan(analysisId, characterId, options, (tx) => tx.bookAnalysisCharacterAppearance.upsert({
      where: { characterId },
      create: {
        characterId,
        coveragePercent: chapters.length === 0 ? 0 : Math.round(initialCount / chapters.length * 100),
      },
      update: {},
    }));

    const existingSnapshots = await prisma.bookAnalysisCharacterAppearanceSnapshot.findMany({
      where: { characterId },
      orderBy: [{ chapterIndex: "asc" }],
    });
    const existingChapterIndexes = new Set(existingSnapshots.map((snapshot) => snapshot.chapterIndex));
    const chaptersToScan = this.pickChaptersToReachTarget(chapters, existingChapterIndexes, targetCount);
    const budgetGuard = new BookAnalysisBudgetGuard(analysisId);

    const characterNotesText = this.pickCharacterNotesText(context.notes, character.name);

    await runWithConcurrency(chaptersToScan, getBookAnalysisAppearanceChapterConcurrency(), async (chapter) => {
      throwIfBookAnalysisAborted(options.signal);
      const current = await prisma.bookAnalysisCharacterAppearanceSnapshot.findUnique({
        where: {
          characterId_chapterIndex: {
            characterId,
            chapterIndex: chapter.chapterIndex,
          },
        },
      });
      if (current) {
        return;
      }
      const result = await runBookAnalysisTrackedScope(
        analysisId,
        BOOK_ANALYSIS_STAGES.helperAppearanceScan,
        () => budgetGuard.runWithReservation({
          estimatedTokens: estimateBookAnalysisCallReservationTokens({
            inputChars: chapter.content.length + characterNotesText.length,
            maxTokens: context.maxTokens,
            fallbackOutputTokens: 1800,
          }),
          allowLastSlotWhenIdle: true,
          signal: options.signal,
        }, async (scope) => {
          await this.assertActive(options.taskId);
          const promptResult = await this.promptRunner({
            asset: bookAnalysisCharacterAppearanceSnapshotPrompt,
            promptInput: {
              character: {
                name: character.name,
                role: character.role,
                profile: { ...profile },
              },
              chapter,
              notesText: characterNotesText,
            },
            options: buildBookAnalysisPromptOptions({
              provider: context.provider,
              model: context.model,
              temperature: context.temperature,
              maxTokens: context.maxTokens,
              signal: options.signal,
              timeoutKind: "helper",
              stage: BOOK_ANALYSIS_STAGES.helperAppearanceScan,
              entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.appearanceScan,
              taskId: options.taskId ?? analysisId,
              itemKey: `chapter-${chapter.chapterIndex}`,
            }),
          });
          scope.reportUsage(promptResult.meta?.tokenUsage);
          throwIfBookAnalysisAborted(options.signal);
          return promptResult;
        }),
      );
      throwIfBookAnalysisAborted(options.signal);
      const snapshotEvidence = this.normalizeSnapshotEvidence(result.output.evidence, chapter.chapterIndex);
      await this.writeScan(analysisId, characterId, options, async (tx) => {
        const snapshotRow = await tx.bookAnalysisCharacterAppearanceSnapshot.upsert({
          where: {
            characterId_chapterIndex: {
              characterId,
              chapterIndex: chapter.chapterIndex,
            },
          },
          create: {
            appearanceId: appearanceRow.id,
            characterId,
            chapterIndex: chapter.chapterIndex,
            chapterTitle: chapter.title,
            appearanceJson: JSON.stringify(result.output.appearance ?? {}),
            evidenceJson: JSON.stringify(snapshotEvidence),
            summaryCaption: result.output.summaryCaption?.trim() || null,
            contextSceneRefsJson: JSON.stringify(result.output.contextSceneRefs ?? []),
          },
          // Existing snapshots, including edits made during generation, always win.
          update: {},
        });
        if (snapshotRow.manuallyEdited) return;
        await this.persistCandidateTerms(tx, {
          characterId,
          snapshotId: snapshotRow.id,
          chapterIndex: chapter.chapterIndex,
          terms: readCandidateTerms(result.output.candidateTerms),
        });
      });
    });

    throwIfBookAnalysisAborted(options.signal);
    await this.consolidateAppearance(analysisId, context, characterId, profile, chapters.length, budgetGuard, options);
    const row = await this.getAppearance(analysisId, characterId);
    if (!row) {
      throw new AppError("Book analysis character appearance not found after scan.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterAppearanceNotFoundAfterScan" } });
    }
    return row;
  }

  private async consolidateAppearance(
    analysisId: string,
    context: AppearanceContext,
    characterId: string,
    profile: CharacterProfile,
    totalChapterCount: number,
    budgetGuard: BookAnalysisBudgetGuard,
    options: { signal?: AbortSignal; taskId?: string } = {},
  ): Promise<void> {
    throwIfBookAnalysisAborted(options.signal);
    const snapshots = await prisma.bookAnalysisCharacterAppearanceSnapshot.findMany({
      where: { characterId },
      orderBy: [{ chapterIndex: "asc" }],
    });
    const character = await prisma.bookAnalysisCharacter.findUnique({
      where: { id: characterId },
    });
    if (!character) {
      throw new AppError("Book analysis character not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterNotFound" } });
    }
    const snapshotsText = snapshots.map((snapshot) => [
      `第 ${snapshot.chapterIndex + 1} 章 ${snapshot.chapterTitle ?? ""}`,
      snapshot.summaryCaption ? `摘要：${snapshot.summaryCaption}` : "",
      snapshot.appearanceJson ? `结构：${snapshot.appearanceJson}` : "",
    ].filter(Boolean).join("\n")).join("\n\n");
    const result = await runBookAnalysisTrackedScope(
      analysisId,
      BOOK_ANALYSIS_STAGES.helperAppearanceConsolidate,
      () => budgetGuard.runWithReservation({
        estimatedTokens: estimateBookAnalysisCallReservationTokens({
          inputChars: snapshotsText.length,
          maxTokens: context.maxTokens,
          fallbackOutputTokens: 2000,
        }),
        allowLastSlotWhenIdle: true,
        signal: options.signal,
      }, async (scope) => {
        await this.assertActive(options.taskId);
        const promptResult = await this.promptRunner({
          asset: bookAnalysisCharacterAppearanceConsolidatePrompt,
          promptInput: {
            character: {
              name: character.name,
              role: character.role,
              profile: { ...profile },
            },
            snapshotsText: snapshotsText || "暂无章节快照。",
          },
          options: buildBookAnalysisPromptOptions({
            provider: context.provider,
            model: context.model,
            temperature: context.temperature,
            maxTokens: context.maxTokens,
            signal: options.signal,
            timeoutKind: "helper",
            stage: BOOK_ANALYSIS_STAGES.helperAppearanceConsolidate,
            entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.appearanceConsolidate,
            taskId: options.taskId ?? analysisId,
            itemKey: characterId,
          }),
        });
        scope.reportUsage(promptResult.meta?.tokenUsage);
        throwIfBookAnalysisAborted(options.signal);
        return promptResult;
      }),
    );
    throwIfBookAnalysisAborted(options.signal);
    const lastIndexedChapterIndex = snapshots.length > 0
      ? Math.max(...snapshots.map((snapshot) => snapshot.chapterIndex))
      : null;
    await this.writeScan(analysisId, characterId, options, (tx) => tx.bookAnalysisCharacterAppearance.update({
      where: { characterId },
      data: {
        coveragePercent: totalChapterCount === 0 ? 0 : Math.min(100, Math.round(snapshots.length / totalChapterCount * 100)),
        consolidatedAppearanceJson: JSON.stringify(result.output.consolidatedAppearance ?? {}),
        variantPolicyJson: JSON.stringify(result.output.variantPolicy ?? {}),
        lastIndexedChapterIndex,
      },
    }));
  }

  private pickCharacterNotesText(notes: SourceNote[], characterName: string): string {
    const trimmedName = characterName.trim();
    if (!trimmedName) {
      return "";
    }
    const relevant = notes.filter((note) =>
      Array.isArray(note.characters)
      && note.characters.some((item) => typeof item === "string" && item.includes(trimmedName)),
    );
    if (relevant.length === 0) {
      return "";
    }
    return renderNotesForPrompt(relevant, "character_system");
  }

  private normalizeSnapshotEvidence(value: unknown, chapterIndex: number): Array<Record<string, unknown>> {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
      .map((item) => {
        const { sourceType: _sourceType, chunkId: _chunkId, noteSegmentId: _noteSegmentId, dimension: _dimension, ...rest } = item;
        return {
          ...rest,
          chapterIndex: typeof rest.chapterIndex === "number" ? rest.chapterIndex : chapterIndex,
        };
      });
  }

  private normalizeTermEvidence(value: unknown, chapterIndex: number): BookAnalysisCharacterEvidenceItem[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
      .map((item): BookAnalysisCharacterEvidenceItem => {
        const { sourceType: _sourceType, chunkId: _chunkId, noteSegmentId: _noteSegmentId, dimension: _dimension, ...rest } = item;
        const excerpt = typeof rest.excerpt === "string" && rest.excerpt.trim() ? rest.excerpt.trim() : "章节外貌证据";
        return {
          ...rest,
          label: typeof rest.label === "string" && rest.label.trim() ? rest.label.trim() : "外貌词条证据",
          excerpt,
          sourceLabel: typeof rest.sourceLabel === "string" && rest.sourceLabel.trim()
            ? rest.sourceLabel.trim()
            : `第 ${chapterIndex + 1} 章`,
          chapterIndex: typeof rest.chapterIndex === "number" ? rest.chapterIndex : chapterIndex,
          sourceType: "chapter_chunk",
        };
      });
  }

  private async persistCandidateTerms(tx: Prisma.TransactionClient, input: {
    characterId: string;
    snapshotId: string;
    chapterIndex: number;
    terms: AppearanceCandidateTerm[];
  }): Promise<void> {
    for (const term of input.terms) {
      const evidence = this.normalizeTermEvidence(term.evidence, input.chapterIndex);
      const existing = await tx.bookAnalysisCharacterAppearanceTerm.findUnique({
        where: {
          snapshotId_text: {
            snapshotId: input.snapshotId,
            text: term.text,
          },
        },
      });
      if (!existing) {
        await tx.bookAnalysisCharacterAppearanceTerm.create({
          data: {
            characterId: input.characterId,
            snapshotId: input.snapshotId,
            chapterIndex: input.chapterIndex,
            text: term.text,
            category: term.category ?? null,
            confidence: term.confidence ?? null,
            stability: term.stability ?? null,
            evidenceJson: JSON.stringify(evidence),
            status: "pending",
          },
        });
        continue;
      }
      if (existing.status === "pending" || existing.status === "accepted") {
        await tx.bookAnalysisCharacterAppearanceTerm.update({
          where: { id: existing.id },
          data: {
            category: term.category ?? null,
            confidence: term.confidence ?? null,
            stability: term.stability ?? null,
            evidenceJson: JSON.stringify(evidence),
          },
        });
      }
    }
  }

  private scheduleScanJobs(): void {
    while (this.activeScanCount < getBookAnalysisAppearanceScanConcurrency()) {
      const jobId = this.scanQueue.shift();
      if (!jobId) {
        return;
      }
      this.activeScanCount += 1;
      void this.runScanJobById(jobId).finally(() => {
        this.activeScanCount = Math.max(0, this.activeScanCount - 1);
        this.scheduleScanJobs();
      });
    }
  }

  private async runScanJobById(jobId: string): Promise<void> {
    const job = await prisma.bookAnalysisAppearanceScanJob.findUnique({
      where: { id: jobId },
    });
    if (!job || job.status !== "queued") {
      return;
    }

    const scanKey = `${job.analysisId}:${job.characterId}`;
    const startedAt = new Date();
    const claimed = await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
      where: { id: jobId, status: "queued" },
      data: {
        status: "running",
        startedAt,
        heartbeatAt: startedAt,
        error: null,
      },
    }), { label: "book-analysis-appearance-scan-claim" });
    if (claimed.count !== 1) {
      return;
    }

    const controller = new AbortController();
    this.scanJobControllers.set(jobId, controller);

    const heartbeatTimer = setInterval(() => {
      if (controller.signal.aborted) {
        return;
      }
      void prisma.bookAnalysisAppearanceScanJob.updateMany({
        where: { id: jobId, status: "running" },
        data: { heartbeatAt: new Date() },
      }).then(({ count }) => {
        if (!count) controller.abort(new BookAnalysisRequestAbortedError());
      }).catch((error) => console.warn("[book-analysis.appearance] heartbeat failed", error));
    }, APPEARANCE_SCAN_HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref?.();

    try {
      await withModelRequestGuard(() => this.assertActive(jobId), () => this.scanAppearance(
        job.analysisId,
        job.characterId,
        { targetPercent: job.targetPercent },
        { signal: controller.signal, taskId: jobId },
      ));
      const finishedAt = new Date();
      if (controller.signal.aborted) {
        await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
          where: { id: jobId, status: { in: ["queued", "running"] } },
          data: { status: "cancelled", finishedAt, error: null },
        }), { label: "book-analysis-appearance-scan-finish-cancel" });
        return;
      }
      // Guarded on `status: "running"` so a concurrent cancel can never be overwritten as succeeded.
      await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
        where: { id: jobId, status: "running" },
        data: {
          status: "succeeded",
          finishedAt,
          error: null,
        },
      }), { label: "book-analysis-appearance-scan-finish" });
    } catch (error) {
      const finishedAt = new Date();
      if (isBookAnalysisRequestAborted(error, controller.signal)) {
        await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
          where: { id: jobId, status: { in: ["queued", "running"] } },
          data: {
            status: "cancelled",
            finishedAt,
            error: null,
          },
        }), { label: "book-analysis-appearance-scan-abort" });
        return;
      }
      await withSqliteRetry(() => prisma.bookAnalysisAppearanceScanJob.updateMany({
        where: { id: jobId, status: "running" },
        data: {
          status: "failed",
          finishedAt,
          error: normalizeErrorMessage(error),
        },
      }), { label: "book-analysis-appearance-scan-fail" });
      console.error("[book-analysis.character.appearance] scan job failed", {
        jobId,
        scanKey,
        error,
      });
    } finally {
      clearInterval(heartbeatTimer);
      this.scanJobControllers.delete(jobId);
    }
  }

  private async buildContext(analysisId: string, signal?: AbortSignal): Promise<AppearanceContext> {
    throwIfBookAnalysisAborted(signal);
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: { documentVersion: true },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot scan character appearance.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotScanCharacterAppearance" } });
    }
    const provider = (analysis.provider as LLMProvider | null) ?? "deepseek";
    const model = analysis.model ?? undefined;
    const temperature = normalizeTemperature(analysis.temperature);
    const maxTokens = normalizeMaxTokens(analysis.maxTokens);
    const sourceScope = buildBookAnalysisSourceScope(analysis);
    const notesResult = await this.sourceCache.getOrBuildSourceNotes({
      analysisId,
      documentVersionId: analysis.documentVersionId,
      content: sourceScope.content,
      provider,
      model,
      temperature,
      sectionMaxTokens: maxTokens,
      sourceScopeKey: sourceScope.sourceScopeKey,
      signal,
    });
    return {
      analysisId,
      documentId: analysis.documentId,
      documentVersionId: analysis.documentVersionId,
      documentContent: analysis.documentVersion.content,
      provider,
      model,
      temperature,
      maxTokens,
      notes: notesResult.notes,
      sourceStartChapterIndex: analysis.sourceStartChapterIndex,
      sourceEndChapterIndex: analysis.sourceEndChapterIndex,
    };
  }

  private async buildChapterSlices(context: AppearanceContext, signal?: AbortSignal): Promise<ChapterSlice[]> {
    const { chapters } = await this.chapterService.ensureChaptersForVersion(
      context.documentVersionId,
      context.documentId,
      { analysisId: context.analysisId, signal },
    );
    return chapters
      .filter((chapter) =>
        (context.sourceStartChapterIndex == null || chapter.chapterIndex >= context.sourceStartChapterIndex)
        && (context.sourceEndChapterIndex == null || chapter.chapterIndex <= context.sourceEndChapterIndex),
      )
      .map((chapter) => ({
        chapterIndex: chapter.chapterIndex,
        title: chapter.title,
        content: context.documentContent.slice(chapter.startOffset, chapter.endOffset).slice(0, 24_000),
      }));
  }

  private pickChaptersToReachTarget(
    chapters: ChapterSlice[],
    existingChapterIndexes: Set<number>,
    targetCount: number,
  ): ChapterSlice[] {
    if (targetCount <= existingChapterIndexes.size) {
      return [];
    }
    if (targetCount >= chapters.length) {
      return chapters.filter((chapter) => !existingChapterIndexes.has(chapter.chapterIndex));
    }
    const desired = new Set<number>();
    const denominator = Math.max(1, targetCount - 1);
    for (let index = 0; index < targetCount; index += 1) {
      const selected = chapters[Math.round(index * (chapters.length - 1) / denominator)];
      if (selected) {
        desired.add(selected.chapterIndex);
      }
    }
    return chapters.filter((chapter) =>
      desired.has(chapter.chapterIndex) && !existingChapterIndexes.has(chapter.chapterIndex),
    );
  }

  private async countSnapshots(characterId: string): Promise<number> {
    return prisma.bookAnalysisCharacterAppearanceSnapshot.count({ where: { characterId } });
  }

  private async assertAnalysisWritable(analysisId: string): Promise<void> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: { status: true },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot be edited.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeEdited" } });
    }
  }

  private async assertCharacterExists(analysisId: string, characterId: string): Promise<void> {
    const exists = await prisma.bookAnalysisCharacter.count({
      where: { id: characterId, analysisId },
    });
    if (!exists) {
      throw new AppError("Book analysis character not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterNotFound" } });
    }
  }
}

export const bookAnalysisCharacterAppearanceService = new BookAnalysisCharacterAppearanceService();
