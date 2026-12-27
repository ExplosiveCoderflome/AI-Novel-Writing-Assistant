import type { Prisma } from "@prisma/client";
import { chapterInspection } from "@ai-novel/shared/types/director/finalReview/contract";
import type {
  FocusedReviewPlan,
  FocusedReviewSummaryReport,
  FullBookCheckupReport,
  ManuscriptReviewChapterResultPayload,
  ManuscriptReviewChapterStatus,
  ManuscriptReviewTaskChapterView,
  ManuscriptReviewTaskKind,
  ManuscriptReviewTaskStatus,
  ManuscriptReviewTaskView,
  ReviewCoverageSummary,
  ReviewItemDisposition,
  ReviewItemDispositionEntry,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import { readFinalManuscript } from "../../../app/director/finalReview/manuscript";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { safeJsonParse } from "./types";
import { computeTaskChapterSourceHashMap } from "./crossChapterContext";
import {
  chapterDriftedDuringCheckMessage,
  chapterStaleNoticeMessage,
  resolveReviewChapterErrorUiMessage,
  resolveReviewTaskLastErrorUiMessage,
} from "./reviewMessages";
import {
  buildCoverageOrderBuckets,
  buildInsufficientFocusedSummaryReport,
  buildInsufficientFullBookCheckupReport,
} from "./ManuscriptReviewSynthesis";

export interface ReusableChapterCacheHit {
  sourceHash: string;
  reusedFromTaskId: string;
  status: "checked" | "insufficient_evidence";
  result: ManuscriptReviewChapterResultPayload;
}

export async function findReusableChapterResult(input: {
  novelId: string;
  kind: ManuscriptReviewTaskKind;
  chapterId: string;
  sourceHash: string;
  cacheKey: string;
}): Promise<ReusableChapterCacheHit | null> {
  const existing = await prisma.manuscriptReviewTaskChapter.findFirst({
    where: {
      novelId: input.novelId,
      cacheKey: input.cacheKey,
      sourceHash: input.sourceHash,
      status: "checked",
      resultJson: { not: null },
    },
    orderBy: [{ checkedAt: "desc" }, { updatedAt: "desc" }],
    select: {
      taskId: true,
      sourceHash: true,
      resultJson: true,
    },
  });

  if (existing?.resultJson) {
    const parsed = safeJsonParse<ManuscriptReviewChapterResultPayload | null>(existing.resultJson, null);
    if (parsed) {
      return {
        sourceHash: existing.sourceHash,
        reusedFromTaskId: existing.taskId,
        status: "checked",
        result: parsed,
      };
    }
  }

  // Share valid final_review chapter checks with DirectorFinalChapterCheck.
  if (input.kind === "final_review") {
    const legacy = await prisma.directorFinalChapterCheck.findUnique({
      where: { chapterId_sourceHash: { chapterId: input.chapterId, sourceHash: input.sourceHash } },
      select: { findingsJson: true },
    });
    if (legacy?.findingsJson) {
      try {
        const parsed = chapterInspection.parse(JSON.parse(legacy.findingsJson));
        return {
          sourceHash: input.sourceHash,
          reusedFromTaskId: "director_final_check",
          status: "checked",
          result: { kind: "final_review", findings: parsed.findings },
        };
      } catch {
        // Ignore corrupted cache rows and re-inspect cleanly.
      }
    }
  }

  return null;
}

export async function computeFinalReviewSourceHashes(
  novelId: string,
  tx?: Prisma.TransactionClient,
): Promise<Map<string, string>> {
  const finalBook = tx
    ? await readFinalManuscript(tx, novelId)
    : await prisma.$transaction((client) => readFinalManuscript(client, novelId));
  return new Map(finalBook.chapters.map((ch) => [ch.id, ch.sourceHash]));
}

export async function computeCurrentChapterSourceHashesForNovel(
  novelId: string,
  kind: ManuscriptReviewTaskKind,
  options?: {
    finalReviewHashes?: Map<string, string>;
    targetChapterIds?: string[];
    plan?: FocusedReviewPlan | null;
  },
): Promise<Map<string, string>> {
  if (kind === "final_review") {
    if (options?.finalReviewHashes) {
      return options.finalReviewHashes;
    }
    try {
      return await computeFinalReviewSourceHashes(novelId);
    } catch (error) {
      if (error instanceof AppError && (error.statusCode === 404 || error.statusCode === 409)) {
        return new Map<string, string>();
      }
      throw error;
    }
  }
  const chapters = await prisma.chapter.findMany({
    where: { novelId },
    orderBy: { order: "asc" },
    select: { id: true, title: true, content: true, order: true },
  });
  return computeTaskChapterSourceHashMap({
    novelId,
    kind,
    allChapters: chapters,
    targetChapterIds: options?.targetChapterIds,
    plan: options?.plan,
  });
}

export async function projectTaskView(
  novelId: string,
  taskId: string,
  options?: { finalReviewHashes?: Map<string, string> },
): Promise<ManuscriptReviewTaskView> {
  const task = await prisma.manuscriptReviewTask.findFirst({
    where: { id: taskId, novelId },
    include: {
      chapters: {
        orderBy: { chapterOrder: "asc" },
      },
    },
  });

  if (!task) {
    throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
  }

  const kind = task.kind as ManuscriptReviewTaskKind;
  const plan = safeJsonParse<FocusedReviewPlan | null>(task.planJson, null);
  const storedTargetIds = safeJsonParse<string[]>(task.targetChapterIdsJson, []);
  const targetChapterIds = storedTargetIds.length > 0
    ? storedTargetIds
    : task.chapters.map((row) => row.chapterId);
  const currentHashes = await computeCurrentChapterSourceHashesForNovel(
    novelId,
    kind,
    {
      finalReviewHashes: options?.finalReviewHashes,
      targetChapterIds,
      plan,
    },
  );

  let checkedCount = 0;
  let uncoveredCount = 0;
  let insufficientEvidenceCount = 0;
  let failedCount = 0;
  let staleCount = 0;
  let pendingCount = 0;
  let reusedCount = 0;

  const chapters: ManuscriptReviewTaskChapterView[] = task.chapters.map((row) => {
    const storedStatus = row.status as ManuscriptReviewChapterStatus;
    const currentSourceHash = currentHashes.get(row.chapterId) ?? "__deleted__";
    const hashChanged = currentSourceHash !== row.sourceHash;
    const isStale = hashChanged && (storedStatus === "checked" || storedStatus === "insufficient_evidence");
    const effectiveStatus: ManuscriptReviewChapterStatus = isStale ? "stale" : storedStatus;

    if (effectiveStatus === "checked") checkedCount += 1;
    else if (effectiveStatus === "uncovered") uncoveredCount += 1;
    else if (effectiveStatus === "insufficient_evidence") insufficientEvidenceCount += 1;
    else if (effectiveStatus === "failed") failedCount += 1;
    else if (effectiveStatus === "stale") staleCount += 1;
    else pendingCount += 1;

    if (row.reusedFromTaskId) reusedCount += 1;

    const result = safeJsonParse<ManuscriptReviewChapterResultPayload | null>(row.resultJson, null);
    const errorMessage = isStale
      ? chapterStaleNoticeMessage().text
      : (row.errorMessage ?? null);
    const errorMessageUiMessage = resolveReviewChapterErrorUiMessage({
      isStale,
      errorMessage,
      result,
    });

    return {
      chapterId: row.chapterId,
      chapterOrder: row.chapterOrder,
      chapterTitle: row.chapterTitle,
      sourceHash: row.sourceHash,
      currentSourceHash,
      cacheKey: row.cacheKey,
      status: effectiveStatus,
      isStale,
      reusedFromTaskId: row.reusedFromTaskId ?? null,
      attemptCount: row.attemptCount,
      errorMessage,
      errorMessageUiMessage,
      checkedAt: row.checkedAt ? row.checkedAt.toISOString() : null,
      result,
    };
  });

  const targetChapters = Math.max(0, chapters.length - uncoveredCount);
  const completionRatio = targetChapters > 0
    ? Number((checkedCount / targetChapters).toFixed(4))
    : 0;

  const coverage: ReviewCoverageSummary = {
    totalChapters: chapters.length,
    targetChapters,
    checkedCount,
    uncoveredCount,
    insufficientEvidenceCount,
    failedCount,
    staleCount,
    pendingCount,
    reusedCount,
    completionRatio,
  };

  const parsedSummary = safeJsonParse<FocusedReviewSummaryReport | FullBookCheckupReport | null>(
    task.summaryReportJson,
    null,
  );
  let focusedSummary = parsedSummary?.kind === "focused_review" ? parsedSummary : null;
  let checkupReport = parsedSummary?.kind === "full_book_checkup" ? parsedSummary : null;

  let effectiveTaskStatus = task.status as ManuscriptReviewTaskStatus;
  let effectiveLastError = task.lastError ?? null;
  if (
    effectiveTaskStatus === "completed"
    && (kind === "focused_review" || kind === "full_book_checkup")
    && checkedCount === 0
    && failedCount === 0
    && pendingCount === 0
    && staleCount === 0
    && chapters.length > 0
  ) {
    effectiveTaskStatus = "insufficient_evidence";
    const buckets = buildCoverageOrderBuckets(chapters);
    if (kind === "focused_review" && !focusedSummary) {
      focusedSummary = buildInsufficientFocusedSummaryReport(buckets);
      effectiveLastError = effectiveLastError ?? focusedSummary.conclusion;
    } else if (kind === "full_book_checkup" && !checkupReport) {
      checkupReport = buildInsufficientFullBookCheckupReport(buckets);
      effectiveLastError = effectiveLastError ?? checkupReport.overallHealthSummary;
    }
  }

  const lastErrorUiMessage = resolveReviewTaskLastErrorUiMessage({
    kind,
    status: effectiveTaskStatus,
    lastError: effectiveLastError,
    coverage,
    focusedSummary,
    checkupReport,
  });

  return {
    id: task.id,
    novelId: task.novelId,
    kind,
    status: effectiveTaskStatus,
    sourcePage: (task.sourcePage as "final_review" | "reader" | "studio") || "studio",
    manuscriptVersion: task.manuscriptVersion,
    planFingerprint: task.planFingerprint,
    modelKey: task.modelKey,
    userRequest: task.userRequest ?? null,
    plan,
    coverage,
    chapters,
    focusedSummary,
    checkupReport,
    dispositions: safeJsonParse<Record<string, ReviewItemDispositionEntry>>(task.dispositionsJson, {}),
    pendingManualRecovery: task.pendingManualRecovery,
    pauseReason: task.pauseReason ?? null,
    lastError: effectiveLastError,
    lastErrorUiMessage,
    runEpoch: task.runEpoch,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    startedAt: task.startedAt ? task.startedAt.toISOString() : null,
    finishedAt: task.finishedAt ? task.finishedAt.toISOString() : null,
  };
}

export async function listReviewTasks(
  novelId: string,
  options?: { kind?: ManuscriptReviewTaskKind; limit?: number },
): Promise<ManuscriptReviewTaskView[]> {
  const rows = await prisma.manuscriptReviewTask.findMany({
    where: {
      novelId,
      ...(options?.kind ? { kind: options.kind } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.max(1, Math.min(30, options?.limit ?? 15)),
    select: { id: true, kind: true },
  });
  const sharedFinalReviewHashes = rows.some((row) => row.kind === "final_review")
    ? await computeCurrentChapterSourceHashesForNovel(novelId, "final_review")
    : undefined;
  const views: ManuscriptReviewTaskView[] = [];
  for (const row of rows) {
    views.push(await projectTaskView(
      novelId,
      row.id,
      row.kind === "final_review" ? { finalReviewHashes: sharedFinalReviewHashes } : undefined,
    ));
  }
  return views;
}

/**
 * Atomically commits a single chapter result with strict fencing:
 * - task must still be `running` with matching `executionToken`
 * - chapter's current sourceHash must still equal `expectedSourceHash`
 * Prevents stale, paused, cancelled, or drifted LLM responses from overwriting newer state.
 */
export async function commitChapterResultWithFence(input: {
  taskId: string;
  novelId: string;
  chapterId: string;
  expectedToken: string;
  expectedSourceHash: string;
  status: "checked" | "insufficient_evidence" | "failed";
  result?: ManuscriptReviewChapterResultPayload | null;
  errorMessage?: string | null;
  reusedFromTaskId?: string | null;
  verifyCurrentHash: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<string>;
  alsoWriteFinalCheck?: boolean;
}): Promise<{ committed: boolean; reason?: "task_not_running" | "token_mismatch" | "source_drifted" }> {
  return prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findUnique({
      where: { id: input.taskId },
      select: { status: true, executionToken: true },
    });
    if (!task || task.status !== "running") {
      return { committed: false, reason: "task_not_running" as const };
    }
    if (task.executionToken !== input.expectedToken) {
      return { committed: false, reason: "token_mismatch" as const };
    }

    const currentHash = await input.verifyCurrentHash(tx);
    if (currentHash !== input.expectedSourceHash) {
      await tx.manuscriptReviewTaskChapter.updateMany({
        where: { taskId: input.taskId, chapterId: input.chapterId },
        data: {
          status: "stale",
          errorMessage: chapterDriftedDuringCheckMessage().text,
        },
      });
      return { committed: false, reason: "source_drifted" as const };
    }

    const now = new Date();
    await tx.manuscriptReviewTaskChapter.update({
      where: { taskId_chapterId: { taskId: input.taskId, chapterId: input.chapterId } },
      data: {
        status: input.status,
        resultJson: input.result ? JSON.stringify(input.result) : null,
        errorMessage: input.errorMessage ?? null,
        reusedFromTaskId: input.reusedFromTaskId ?? null,
        checkedAt: input.status === "failed" ? null : now,
      },
    });

    await tx.manuscriptReviewTask.update({
      where: { id: input.taskId },
      data: { heartbeatAt: now },
    });

    if (
      input.alsoWriteFinalCheck
      && input.status === "checked"
      && input.result?.kind === "final_review"
    ) {
      await tx.directorFinalChapterCheck.upsert({
        where: {
          chapterId_sourceHash: {
            chapterId: input.chapterId,
            sourceHash: input.expectedSourceHash,
          },
        },
        create: {
          chapterId: input.chapterId,
          sourceHash: input.expectedSourceHash,
          findingsJson: JSON.stringify({ findings: input.result.findings }),
        },
        update: {},
      });
    }

    return { committed: true };
  });
}

export async function updateTaskItemDisposition(input: {
  novelId: string;
  taskId: string;
  itemKey: string;
  status: ReviewItemDisposition;
  note?: string;
}): Promise<ManuscriptReviewTaskView> {
  await prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findFirst({
      where: { id: input.taskId, novelId: input.novelId },
      select: { id: true, dispositionsJson: true },
    });
    if (!task) {
      throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
    }
    const existing = safeJsonParse<Record<string, ReviewItemDispositionEntry>>(task.dispositionsJson, {});
    const updated: Record<string, ReviewItemDispositionEntry> = {
      ...existing,
      [input.itemKey]: {
        status: input.status,
        ...(input.note?.trim() ? { note: input.note.trim() } : {}),
        updatedAt: new Date().toISOString(),
      },
    };
    await tx.manuscriptReviewTask.update({
      where: { id: task.id },
      data: { dispositionsJson: JSON.stringify(updated) },
    });
  });
  return projectTaskView(input.novelId, input.taskId);
}
