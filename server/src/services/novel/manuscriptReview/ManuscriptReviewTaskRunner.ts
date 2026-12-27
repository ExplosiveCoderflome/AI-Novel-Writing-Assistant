import { randomUUID } from "node:crypto";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { proseParagraphs } from "@ai-novel/shared/types/director/proseReview/discussion";
import type {
  FocusedReviewPlan,
  ManuscriptReviewTaskKind,
  ManuscriptReviewTaskView,
  ReviewCandidatePreviewResult,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { reviewCandidatePreviewPrompt } from "../../../prompting/prompts/novel/review/manuscriptReview.prompts";
import { readFinalChapter, readFinalManuscript } from "../../../app/director/finalReview/manuscript";
import { runSingleChapterInspection } from "./chapterInspection";
import {
  buildPeerChapterSummariesForFocusedReview,
  computeTaskChapterSourceHashMap,
  resolveFocusedReviewMode,
} from "./crossChapterContext";
import {
  chapterCheckFailedMessage,
  chapterContentMissingMessage,
  checkupSynthesisFailedMessage,
  finalReviewIncompleteMessage,
  focusedSynthesisFailedMessage,
  taskAllFailedCheckupMessage,
  taskAllFailedFocusedMessage,
  taskExecutionFailedMessage,
} from "./reviewMessages";
import {
  buildModelKey,
  computeChapterCacheKey,
  computePlanFingerprint,
  countReadableChars,
  parseModelKey,
  resolveEffectiveReviewModelKey,
  safeJsonParse,
  sha256Hex,
} from "./types";
import {
  commitChapterResultWithFence,
  findReusableChapterResult,
  listReviewTasks,
  projectTaskView,
  updateTaskItemDisposition,
} from "./ManuscriptReviewTaskStore";
import {
  buildCoverageOrderBuckets,
  buildInsufficientFocusedSummaryReport,
  buildInsufficientFullBookCheckupReport,
  synthesizeFocusedSummaryReport,
  synthesizeFullBookCheckupReport,
} from "./ManuscriptReviewSynthesis";

interface ActiveTaskExecution {
  token: string;
  controller: AbortController;
  promise: Promise<void>;
}

const activeExecutions = new Map<string, ActiveTaskExecution>();

/** Prior summaries with a conclusive / partial_evidence outcome count as a completed conclusion.
 *  insufficient_evidence reports must not be treated as completed just because JSON was persisted. */
function hasCompletedReviewSummary(summaryReportJson: string | null): boolean {
  if (!summaryReportJson) return false;
  const parsed = safeJsonParse<{ outcome?: string } | null>(summaryReportJson, null);
  return parsed?.outcome === "conclusive" || parsed?.outcome === "partial_evidence";
}

function abortActiveExecution(taskId: string, expectedToken?: string | null): void {
  const active = activeExecutions.get(taskId);
  if (!active) return;
  if (expectedToken && active.token !== expectedToken) return;
  active.controller.abort();
}

export interface CreateReviewTaskInput {
  novelId: string;
  kind: ManuscriptReviewTaskKind;
  sourcePage?: "final_review" | "reader" | "studio";
  userRequest?: string | null;
  plan?: FocusedReviewPlan | null;
  fromChapterOrder?: number;
  toChapterOrder?: number;
  provider?: LLMProvider;
  model?: string;
}

export async function createAndStartReviewTask(
  input: CreateReviewTaskInput,
): Promise<ManuscriptReviewTaskView> {
  const sourcePage = input.sourcePage ?? "studio";
  const resolvedModel = await resolveEffectiveReviewModelKey({
    taskType: "review",
    provider: input.provider,
    model: input.model,
  });
  const modelKey = resolvedModel.modelKey || buildModelKey(input.provider, input.model);

  const novel = await prisma.novel.findUnique({
    where: { id: input.novelId },
    select: {
      id: true,
      title: true,
      description: true,
      chapters: {
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, content: true },
      },
      characters: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 40,
        select: { name: true },
      },
    },
  });
  if (!novel) {
    throw new AppError("找不到对应作品。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }
  if (novel.chapters.length === 0) {
    throw new AppError("本书尚无章节可供检查。", 409, { uiMessage: { key: "serviceErrors:reviewTaskNoChapters" } });
  }

  let effectivePlan: FocusedReviewPlan | null = input.plan ?? null;
  let manuscriptVersion: string;
  let finalHashes: Map<string, string> | undefined;

  if (input.kind === "final_review") {
    const finalBook = await prisma.$transaction((tx) => readFinalManuscript(tx, input.novelId));
    manuscriptVersion = finalBook.version;
    finalHashes = new Map(finalBook.chapters.map((ch) => [ch.id, ch.sourceHash]));
  } else {
    manuscriptVersion = sha256Hex(
      novel.chapters.map((ch) => [ch.id, ch.order, ch.title, ch.content ?? ""]),
    );
    if (input.kind === "full_book_checkup" && !effectivePlan) {
      const fromOrder = input.fromChapterOrder ?? novel.chapters[0].order;
      const toOrder = input.toChapterOrder ?? novel.chapters[novel.chapters.length - 1].order;
      const readableCount = novel.chapters.filter(
        (ch) => ch.order >= fromOrder && ch.order <= toOrder && countReadableChars(ch.content) > 0,
      ).length;
      effectivePlan = {
        objective: "全面体检人物动机与声线、时间与空间、设定与资源、伏笔与承诺、节奏与结局兑现五大维度。",
        targets: ["人物动机与声线", "时间与空间", "设定与资源", "伏笔与承诺", "节奏与结局兑现"],
        chapterRange: { fromOrder, toOrder, rationale: "默认覆盖指定范围全部已写章节" },
        comparisonMethod: "逐章抽取五大维度证据并回原文核验，再汇总最值得优先处理的三项。",
        requiredEvidence: ["段号与连续原文原句"],
        estimatedCalls: readableCount > 0 ? readableCount + 1 : 0,
        estimatedTokens: 0,
        uncertainties: [],
        needsClarification: false,
        clarificationQuestions: [],
        focusDimensions: [
          "character_motivation_voice",
          "time_and_space",
          "setting_and_resources",
          "foreshadowing_and_promises",
          "pacing_and_ending_payoff",
        ],
      };
    }
  }

  const fromOrder = effectivePlan?.chapterRange.fromOrder
    ?? input.fromChapterOrder
    ?? novel.chapters[0].order;
  const toOrder = effectivePlan?.chapterRange.toOrder
    ?? input.toChapterOrder
    ?? novel.chapters[novel.chapters.length - 1].order;

  const planFingerprint = computePlanFingerprint(input.kind, input.userRequest, effectivePlan);
  const executionToken = randomUUID();
  const targetChapters = novel.chapters.filter((ch) => {
    const hasContent = countReadableChars(ch.content) > 0;
    const inRange = input.kind === "final_review"
      ? true
      : (ch.order >= fromOrder && ch.order <= toOrder);
    return inRange && hasContent;
  });
  const targetChapterIds = targetChapters.map((ch) => ch.id);
  const nonFinalSourceHashes = input.kind === "final_review"
    ? undefined
    : computeTaskChapterSourceHashMap({
      novelId: input.novelId,
      kind: input.kind,
      allChapters: novel.chapters,
      targetChapterIds,
      plan: effectivePlan,
    });

  const chapterDrafts: Array<{
    chapterId: string;
    chapterOrder: number;
    chapterTitle: string;
    sourceHash: string;
    cacheKey: string;
    status: string;
    reusedFromTaskId: string | null;
    resultJson: string | null;
    errorMessage: string | null;
    checkedAt: Date | null;
  }> = [];

  for (const ch of targetChapters) {
    const sourceHash = finalHashes?.get(ch.id)
      ?? nonFinalSourceHashes?.get(ch.id)
      ?? "";
    const cacheKey = computeChapterCacheKey({
      kind: input.kind,
      chapterId: ch.id,
      sourceHash,
      planFingerprint,
      modelKey,
    });

    const cached = await findReusableChapterResult({
      novelId: input.novelId,
      kind: input.kind,
      chapterId: ch.id,
      sourceHash,
      cacheKey,
    });

    if (cached) {
      chapterDrafts.push({
        chapterId: ch.id,
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        sourceHash,
        cacheKey,
        status: cached.status,
        reusedFromTaskId: cached.reusedFromTaskId,
        resultJson: JSON.stringify(cached.result),
        errorMessage: null,
        checkedAt: new Date(),
      });
    } else {
      chapterDrafts.push({
        chapterId: ch.id,
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        sourceHash,
        cacheKey,
        status: "pending",
        reusedFromTaskId: null,
        resultJson: null,
        errorMessage: null,
        checkedAt: null,
      });
    }
  }

  if (chapterDrafts.length === 0) {
    throw new AppError("指定审查范围内暂无已保存正文可供检查。", 409, {
      uiMessage: { key: "serviceErrors:reviewTaskNoReadableChapters" },
    });
  }

  const now = new Date();
  const task = await prisma.manuscriptReviewTask.create({
    data: {
      novelId: input.novelId,
      kind: input.kind,
      status: "running",
      sourcePage,
      manuscriptVersion,
      planFingerprint,
      modelKey,
      userRequest: input.userRequest?.trim() || null,
      planJson: effectivePlan ? JSON.stringify(effectivePlan) : null,
      targetChapterIdsJson: JSON.stringify(targetChapterIds),
      executionToken,
      runEpoch: 1,
      pendingManualRecovery: false,
      heartbeatAt: now,
      startedAt: now,
      chapters: {
        create: chapterDrafts.map((row) => ({
          novelId: input.novelId,
          ...row,
        })),
      },
    },
    select: { id: true },
  });

  scheduleTaskExecution(task.id, executionToken);
  return projectTaskView(input.novelId, task.id, { finalReviewHashes: finalHashes });
}

function scheduleTaskExecution(taskId: string, executionToken: string): void {
  const controller = new AbortController();
  const promise = executeTaskLoop(taskId, executionToken, controller.signal)
    .catch(async (error) => {
      const message = error instanceof Error ? error.message : taskExecutionFailedMessage().text;
      await prisma.manuscriptReviewTask.updateMany({
        where: { id: taskId, executionToken, status: "running" },
        data: {
          status: "failed",
          lastError: message,
          executionToken: null,
          finishedAt: new Date(),
        },
      }).catch((persistError: unknown) => {
        console.error("[manuscript-review] failed to persist task failure state", {
          taskId,
          executionToken,
          error: persistError,
        });
      });
    })
    .finally(() => {
      const current = activeExecutions.get(taskId);
      if (current && current.token === executionToken) {
        activeExecutions.delete(taskId);
      }
    });
  activeExecutions.set(taskId, { token: executionToken, controller, promise });
}

async function executeTaskLoop(
  taskId: string,
  executionToken: string,
  signal: AbortSignal,
): Promise<void> {
  const taskRecord = await prisma.manuscriptReviewTask.findUnique({
    where: { id: taskId },
    include: {
      chapters: { orderBy: { chapterOrder: "asc" } },
    },
  });
  if (!taskRecord || taskRecord.status !== "running" || taskRecord.executionToken !== executionToken) {
    return;
  }

  const kind = taskRecord.kind as ManuscriptReviewTaskKind;
  const plan = safeJsonParse<FocusedReviewPlan | null>(taskRecord.planJson, null);
  const novel = await prisma.novel.findUnique({
    where: { id: taskRecord.novelId },
    select: {
      id: true,
      title: true,
      description: true,
      chapters: {
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, content: true },
      },
      characters: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 40,
        select: { name: true },
      },
    },
  });
  if (!novel) return;

  const characterNames = [...new Set(novel.characters.map((c) => c.name.trim()).filter(Boolean))];
  const chapterById = new Map(novel.chapters.map((ch, idx) => [ch.id, { ch, idx }]));
  const chapterContentByOrder = new Map(
    novel.chapters.map((ch) => [ch.order, { id: ch.id, content: ch.content ?? "" }]),
  );
  const storedTargetIds = safeJsonParse<string[]>(taskRecord.targetChapterIdsJson, []);
  const taskChapterIds = storedTargetIds.length > 0
    ? storedTargetIds
    : taskRecord.chapters.map((row) => row.chapterId);
  const taskChapterIdSet = new Set(taskChapterIds);
  const targetChaptersForContext = novel.chapters.filter((ch) => taskChapterIdSet.has(ch.id));
  const focusedReviewMode = resolveFocusedReviewMode(plan, targetChaptersForContext.length);
  const targetChapterRange = targetChaptersForContext.length > 0
    ? {
      fromOrder: targetChaptersForContext[0].order,
      toOrder: targetChaptersForContext[targetChaptersForContext.length - 1].order,
      totalTargetChapters: targetChaptersForContext.length,
    }
    : undefined;

  for (const row of taskRecord.chapters) {
    if (signal.aborted) return;
    if (row.status !== "pending" && row.status !== "running") continue;

    // Verify fence before claiming chapter
    const stillRunning = await prisma.manuscriptReviewTask.findUnique({
      where: { id: taskId },
      select: { status: true, executionToken: true },
    });
    if (!stillRunning || stillRunning.status !== "running" || stillRunning.executionToken !== executionToken) {
      return;
    }

    await prisma.manuscriptReviewTaskChapter.updateMany({
      where: { taskId, chapterId: row.chapterId },
      data: {
        status: "running",
        attemptCount: { increment: 1 },
        errorMessage: null,
      },
    });
    await prisma.manuscriptReviewTask.updateMany({
      where: { id: taskId, executionToken, status: "running" },
      data: { heartbeatAt: new Date() },
    });

    const liveEntry = chapterById.get(row.chapterId);
    if (!liveEntry || countReadableChars(liveEntry.ch.content) === 0) {
      await prisma.manuscriptReviewTaskChapter.updateMany({
        where: { taskId, chapterId: row.chapterId },
        data: { status: "uncovered", errorMessage: chapterContentMissingMessage().text },
      });
      continue;
    }

    const prevContent = liveEntry.idx > 0 ? (novel.chapters[liveEntry.idx - 1]?.content ?? null) : null;
    const peerChapterSummaries = kind === "focused_review" && focusedReviewMode === "cross_chapter"
      ? buildPeerChapterSummariesForFocusedReview(targetChaptersForContext, row.chapterOrder)
      : [];

    const verifyCurrentHash = async (
      tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    ): Promise<string> => {
      if (kind === "final_review") {
        try {
          const check = await readFinalChapter(tx, taskRecord.novelId, row.chapterId, row.sourceHash);
          return check.sourceHash;
        } catch (error) {
          if (error instanceof AppError && (error.statusCode === 404 || error.statusCode === 409)) {
            return "__drifted__";
          }
          throw error;
        }
      }
      const allFresh = await tx.chapter.findMany({
        where: { novelId: taskRecord.novelId },
        orderBy: { order: "asc" },
        select: { id: true, title: true, content: true, order: true },
      });
      if (!allFresh.some((ch) => ch.id === row.chapterId)) return "__deleted__";
      const hashMap = computeTaskChapterSourceHashMap({
        novelId: taskRecord.novelId,
        kind,
        allChapters: allFresh,
        targetChapterIds: taskChapterIds,
        plan,
      });
      return hashMap.get(row.chapterId) ?? "__deleted__";
    };

    try {
      const outcome = await runSingleChapterInspection({
        task: {
          id: taskId,
          novelId: taskRecord.novelId,
          kind,
          userRequest: taskRecord.userRequest,
          modelKey: taskRecord.modelKey,
          plan,
        },
        chapterRow: row,
        bookTitle: novel.title,
        bookPremise: novel.description ?? null,
        totalChapters: novel.chapters.length,
        characterNames,
        chapterContent: liveEntry.ch.content ?? "",
        previousEnding: prevContent,
        reviewMode: focusedReviewMode,
        targetChapterRange,
        peerChapterSummaries,
        signal,
      });

      if (signal.aborted) return;

      const committed = await commitChapterResultWithFence({
        taskId,
        novelId: taskRecord.novelId,
        chapterId: row.chapterId,
        expectedToken: executionToken,
        expectedSourceHash: row.sourceHash,
        status: outcome.status,
        result: outcome.result,
        errorMessage: outcome.errorMessage,
        verifyCurrentHash,
        alsoWriteFinalCheck: kind === "final_review",
      });
      if (!committed.committed && (committed.reason === "task_not_running" || committed.reason === "token_mismatch")) {
        return;
      }
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : chapterCheckFailedMessage().text;
      const committed = await commitChapterResultWithFence({
        taskId,
        novelId: taskRecord.novelId,
        chapterId: row.chapterId,
        expectedToken: executionToken,
        expectedSourceHash: row.sourceHash,
        status: "failed",
        errorMessage: message,
        verifyCurrentHash,
      });
      if (!committed.committed && (committed.reason === "task_not_running" || committed.reason === "token_mismatch")) {
        return;
      }
    }
  }

  if (signal.aborted) return;

  // Finalize task summary under execution token fence
  const viewBeforeSummary = await projectTaskView(taskRecord.novelId, taskId);
  const { provider, model } = parseModelKey(taskRecord.modelKey);
  let summaryReportJson: string | null = taskRecord.summaryReportJson;
  let lastError: string | null = null;
  let finalStatus: "completed" | "failed" | "insufficient_evidence" = "completed";

  if (kind === "focused_review") {
    if (viewBeforeSummary.coverage.checkedCount > 0) {
      try {
        const report = await synthesizeFocusedSummaryReport({
          novelId: taskRecord.novelId,
          bookTitle: novel.title,
          userRequest: taskRecord.userRequest ?? "",
          planObjective: plan?.objective ?? (taskRecord.userRequest ?? ""),
          comparisonMethod: plan?.comparisonMethod,
          targets: plan?.targets,
          chapters: viewBeforeSummary.chapters,
          chapterContentByOrder,
          provider,
          model,
          signal,
        });
        summaryReportJson = JSON.stringify(report);
      } catch (error) {
        lastError = error instanceof Error ? error.message : focusedSynthesisFailedMessage().text;
      }
    } else if (viewBeforeSummary.coverage.failedCount > 0) {
      finalStatus = "failed";
      lastError = taskAllFailedFocusedMessage().text;
    } else if (
      viewBeforeSummary.coverage.staleCount === 0
      || !hasCompletedReviewSummary(taskRecord.summaryReportJson)
    ) {
      // Zero checked: classic insufficient, or in-flight drift without a prior completed conclusion.
      // A previously completed (conclusive / partial_evidence) summary is preserved here.
      // Already-completed tasks that later go stale keep their summary via projectTaskView, not here.
      finalStatus = "insufficient_evidence";
      const report = buildInsufficientFocusedSummaryReport(
        buildCoverageOrderBuckets(viewBeforeSummary.chapters),
      );
      summaryReportJson = JSON.stringify(report);
      lastError = report.conclusion;
    }
  } else if (kind === "full_book_checkup") {
    if (viewBeforeSummary.coverage.checkedCount > 0) {
      try {
        const report = await synthesizeFullBookCheckupReport({
          novelId: taskRecord.novelId,
          bookTitle: novel.title,
          bookPremise: novel.description ?? null,
          chapters: viewBeforeSummary.chapters,
          chapterContentByOrder,
          provider,
          model,
          signal,
        });
        summaryReportJson = JSON.stringify(report);
      } catch (error) {
        lastError = error instanceof Error ? error.message : checkupSynthesisFailedMessage().text;
      }
    } else if (viewBeforeSummary.coverage.failedCount > 0) {
      finalStatus = "failed";
      lastError = taskAllFailedCheckupMessage().text;
    } else if (
      viewBeforeSummary.coverage.staleCount === 0
      || !hasCompletedReviewSummary(taskRecord.summaryReportJson)
    ) {
      finalStatus = "insufficient_evidence";
      const report = buildInsufficientFullBookCheckupReport(
        buildCoverageOrderBuckets(viewBeforeSummary.chapters),
      );
      summaryReportJson = JSON.stringify(report);
      lastError = report.overallHealthSummary;
    }
  } else if (kind === "final_review") {
    if (viewBeforeSummary.coverage.failedCount > 0 || viewBeforeSummary.coverage.staleCount > 0) {
      finalStatus = "failed";
      lastError = finalReviewIncompleteMessage(
        viewBeforeSummary.coverage.failedCount,
        viewBeforeSummary.coverage.staleCount,
      ).text;
    }
  }

  if (signal.aborted) return;

  await prisma.manuscriptReviewTask.updateMany({
    where: { id: taskId, executionToken, status: "running" },
    data: {
      status: finalStatus,
      summaryReportJson,
      lastError,
      executionToken: null,
      pendingManualRecovery: false,
      pauseReason: null,
      finishedAt: new Date(),
    },
  });
}

export async function pauseReviewTask(novelId: string, taskId: string): Promise<ManuscriptReviewTaskView> {
  const previous = await prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findFirst({
      where: { id: taskId, novelId },
      select: { id: true, status: true, executionToken: true },
    });
    if (!task) throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
    if (task.status !== "running" && task.status !== "queued") {
      return null;
    }
    await tx.manuscriptReviewTask.update({
      where: { id: task.id },
      data: {
        status: "paused",
        pauseReason: "manual_pause",
        pendingManualRecovery: false,
        executionToken: null,
      },
    });
    await tx.manuscriptReviewTaskChapter.updateMany({
      where: { taskId: task.id, status: { in: ["running", "failed"] } },
      data: { status: "pending", errorMessage: null },
    });
    return task.executionToken;
  });

  if (previous) abortActiveExecution(taskId, previous);
  return projectTaskView(novelId, taskId);
}

export async function cancelReviewTask(novelId: string, taskId: string): Promise<ManuscriptReviewTaskView> {
  const previous = await prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findFirst({
      where: { id: taskId, novelId },
      select: { id: true, status: true, executionToken: true },
    });
    if (!task) throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
    if (task.status === "cancelled" || task.status === "completed" || task.status === "insufficient_evidence") {
      return null;
    }
    await tx.manuscriptReviewTask.update({
      where: { id: task.id },
      data: {
        status: "cancelled",
        pauseReason: null,
        pendingManualRecovery: false,
        executionToken: null,
        finishedAt: new Date(),
      },
    });
    await tx.manuscriptReviewTaskChapter.updateMany({
      where: { taskId: task.id, status: { in: ["running", "failed"] } },
      data: { status: "pending", errorMessage: null },
    });
    return task.executionToken;
  });

  if (previous) abortActiveExecution(taskId, previous);
  return projectTaskView(novelId, taskId);
}

export async function resumeReviewTask(novelId: string, taskId: string): Promise<ManuscriptReviewTaskView> {
  const newToken = randomUUID();
  const updated = await prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findFirst({
      where: { id: taskId, novelId },
      select: { id: true, status: true, runEpoch: true },
    });
    if (!task) throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
    if (task.status === "cancelled") {
      throw new AppError("已取消的任务不能继续，请重新发起审查。", 409, { uiMessage: { key: "serviceErrors:reviewTaskCancelledCannotResume" } });
    }
    if (task.status === "running") {
      return false;
    }
    if (task.status === "insufficient_evidence") {
      await tx.manuscriptReviewTaskChapter.updateMany({
        where: { taskId: task.id, status: { in: ["running", "failed", "insufficient_evidence"] } },
        data: { status: "pending", resultJson: null, errorMessage: null, checkedAt: null },
      });
    } else {
      await tx.manuscriptReviewTaskChapter.updateMany({
        where: { taskId: task.id, status: { in: ["running", "failed"] } },
        data: { status: "pending", errorMessage: null },
      });
    }
    await tx.manuscriptReviewTask.update({
      where: { id: task.id },
      data: {
        status: "running",
        executionToken: newToken,
        runEpoch: task.runEpoch + 1,
        pendingManualRecovery: false,
        pauseReason: null,
        lastError: null,
        heartbeatAt: new Date(),
        finishedAt: null,
      },
    });
    return true;
  });

  if (updated) scheduleTaskExecution(taskId, newToken);
  return projectTaskView(novelId, taskId);
}

export async function retryReviewTaskChapter(
  novelId: string,
  taskId: string,
  chapterId: string,
): Promise<ManuscriptReviewTaskView> {
  const newToken = randomUUID();
  const previousToken = await prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findFirst({
      where: { id: taskId, novelId },
      select: {
        id: true,
        kind: true,
        status: true,
        executionToken: true,
        runEpoch: true,
        planFingerprint: true,
        modelKey: true,
        planJson: true,
        targetChapterIdsJson: true,
      },
    });
    if (!task) throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
    if (task.status === "cancelled") {
      throw new AppError("已取消的任务不能重试单章。", 409, { uiMessage: { key: "serviceErrors:reviewTaskCancelledCannotRetryChapter" } });
    }
    const kind = task.kind as ManuscriptReviewTaskKind;
    let sourceHash: string;
    let updatedManuscriptVersion: string | undefined;
    if (kind === "final_review") {
      const book = await readFinalManuscript(tx, novelId);
      const found = book.chapters.find((c) => c.id === chapterId);
      if (!found) throw new AppError("找不到对应章节。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
      sourceHash = found.sourceHash;
      updatedManuscriptVersion = book.version;
    } else {
      const allChapters = await tx.chapter.findMany({
        where: { novelId },
        orderBy: { order: "asc" },
        select: { id: true, title: true, content: true, order: true },
      });
      if (!allChapters.some((ch) => ch.id === chapterId)) {
        throw new AppError("找不到对应章节。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
      }
      const plan = safeJsonParse<FocusedReviewPlan | null>(task.planJson, null);
      const storedTargetIds = safeJsonParse<string[]>(task.targetChapterIdsJson, []);
      const hashMap = computeTaskChapterSourceHashMap({
        novelId,
        kind,
        allChapters,
        targetChapterIds: storedTargetIds.length > 0 ? storedTargetIds : undefined,
        plan,
      });
      sourceHash = hashMap.get(chapterId) ?? "";
    }
    const cacheKey = computeChapterCacheKey({
      kind,
      chapterId,
      sourceHash,
      planFingerprint: task.planFingerprint,
      modelKey: task.modelKey,
    });
    await tx.manuscriptReviewTaskChapter.update({
      where: { taskId_chapterId: { taskId, chapterId } },
      data: {
        status: "pending",
        sourceHash,
        cacheKey,
        reusedFromTaskId: null,
        resultJson: null,
        errorMessage: null,
        checkedAt: null,
      },
    });
    const claimed = await tx.manuscriptReviewTask.updateMany({
      where: { id: taskId, novelId, status: { not: "cancelled" } },
      data: {
        status: "running",
        executionToken: newToken,
        runEpoch: task.runEpoch + 1,
        pendingManualRecovery: false,
        pauseReason: null,
        lastError: null,
        ...(updatedManuscriptVersion ? { manuscriptVersion: updatedManuscriptVersion } : {}),
        heartbeatAt: new Date(),
        finishedAt: null,
      },
    });
    if (claimed.count !== 1) {
      throw new AppError("已取消的任务不能增量复查。", 409, { uiMessage: { key: "serviceErrors:reviewTaskCancelledCannotRecheck" } });
    }
    return task.executionToken;
  });

  if (previousToken) abortActiveExecution(taskId, previousToken);
  scheduleTaskExecution(taskId, newToken);
  return projectTaskView(novelId, taskId);
}

/**
 * Incrementally rechecks only stale/failed chapters plus chapters linked in the same
 * cross-chapter issue group as any stale chapter, preserving all unaffected checked results.
 */
export async function recheckAffectedChapters(
  novelId: string,
  taskId: string,
): Promise<ManuscriptReviewTaskView> {
  const view = await projectTaskView(novelId, taskId);
  if (view.status === "cancelled") {
    throw new AppError("已取消的任务不能增量复查。", 409, { uiMessage: { key: "serviceErrors:reviewTaskCancelledCannotRecheck" } });
  }

  const affectedOrders = new Set<number>();
  const staleOrders = new Set<number>();
  for (const ch of view.chapters) {
    if (ch.status === "stale") {
      staleOrders.add(ch.chapterOrder);
      affectedOrders.add(ch.chapterOrder);
    } else if (ch.status === "failed" || ch.status === "pending" || ch.status === "insufficient_evidence") {
      affectedOrders.add(ch.chapterOrder);
    }
  }

  // Pull in linked chapters from the same cross-chapter groups / priorities.
  if (staleOrders.size > 0) {
    if (view.focusedSummary) {
      for (const group of view.focusedSummary.groups) {
        if (group.chapterOrders.some((o) => staleOrders.has(o))) {
          for (const o of group.chapterOrders) affectedOrders.add(o);
        }
      }
    }
    if (view.checkupReport) {
      for (const prio of view.checkupReport.topPriorities) {
        if (prio.chapterOrders.some((o) => staleOrders.has(o))) {
          for (const o of prio.chapterOrders) affectedOrders.add(o);
        }
      }
    }
  }

  const targetChapters = view.chapters.filter(
    (ch) => affectedOrders.has(ch.chapterOrder) && ch.status !== "uncovered",
  );
  if (targetChapters.length === 0) {
    return view;
  }

  const newToken = randomUUID();
  const previousToken = await prisma.$transaction(async (tx) => {
    const task = await tx.manuscriptReviewTask.findFirst({
      where: { id: taskId, novelId },
      select: {
        id: true,
        kind: true,
        status: true,
        executionToken: true,
        runEpoch: true,
        planFingerprint: true,
        modelKey: true,
        planJson: true,
        targetChapterIdsJson: true,
      },
    });
    if (!task) throw new AppError("找不到指定的审查任务。", 404, { uiMessage: { key: "serviceErrors:reviewTaskNotFound" } });
    if (task.status === "cancelled") {
      throw new AppError("已取消的任务不能增量复查。", 409, { uiMessage: { key: "serviceErrors:reviewTaskCancelledCannotRecheck" } });
    }
    const kind = task.kind as ManuscriptReviewTaskKind;
    let updatedManuscriptVersion: string | undefined;

    if (kind === "final_review") {
      const finalBook = await readFinalManuscript(tx, novelId);
      const finalHashByChapterId = new Map(finalBook.chapters.map((c) => [c.id, c.sourceHash]));
      updatedManuscriptVersion = finalBook.version;
      for (const ch of targetChapters) {
        const freshSourceHash = finalHashByChapterId.get(ch.chapterId);
        if (!freshSourceHash) {
          await tx.manuscriptReviewTaskChapter.update({
            where: { taskId_chapterId: { taskId, chapterId: ch.chapterId } },
            data: {
              status: "uncovered",
              reusedFromTaskId: null,
              resultJson: null,
              errorMessage: chapterContentMissingMessage().text,
              checkedAt: null,
            },
          });
          continue;
        }
        const cacheKey = computeChapterCacheKey({
          kind,
          chapterId: ch.chapterId,
          sourceHash: freshSourceHash,
          planFingerprint: task.planFingerprint,
          modelKey: task.modelKey,
        });
        await tx.manuscriptReviewTaskChapter.update({
          where: { taskId_chapterId: { taskId, chapterId: ch.chapterId } },
          data: {
            status: "pending",
            sourceHash: freshSourceHash,
            cacheKey,
            reusedFromTaskId: null,
            resultJson: null,
            errorMessage: null,
            checkedAt: null,
          },
        });
      }
    } else {
      const allChapters = await tx.chapter.findMany({
        where: { novelId },
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, content: true },
      });
      const plan = safeJsonParse<FocusedReviewPlan | null>(task.planJson, null);
      const storedTargetIds = safeJsonParse<string[]>(task.targetChapterIdsJson, []);
      const hashMap = computeTaskChapterSourceHashMap({
        novelId,
        kind,
        allChapters,
        targetChapterIds: storedTargetIds.length > 0 ? storedTargetIds : undefined,
        plan,
      });
      const chapterById = new Map(allChapters.map((c) => [c.id, c]));
      for (const ch of targetChapters) {
        const freshChapter = chapterById.get(ch.chapterId);
        if (!freshChapter || countReadableChars(freshChapter.content) === 0) {
          await tx.manuscriptReviewTaskChapter.update({
            where: { taskId_chapterId: { taskId, chapterId: ch.chapterId } },
            data: {
              status: "uncovered",
              reusedFromTaskId: null,
              resultJson: null,
              errorMessage: chapterContentMissingMessage().text,
              checkedAt: null,
            },
          });
          continue;
        }
        const freshSourceHash = hashMap.get(ch.chapterId) ?? "";
        const cacheKey = computeChapterCacheKey({
          kind,
          chapterId: ch.chapterId,
          sourceHash: freshSourceHash,
          planFingerprint: task.planFingerprint,
          modelKey: task.modelKey,
        });
        await tx.manuscriptReviewTaskChapter.update({
          where: { taskId_chapterId: { taskId, chapterId: ch.chapterId } },
          data: {
            status: "pending",
            sourceHash: freshSourceHash,
            cacheKey,
            reusedFromTaskId: null,
            resultJson: null,
            errorMessage: null,
            checkedAt: null,
          },
        });
      }
    }

    const claimed = await tx.manuscriptReviewTask.updateMany({
      where: { id: taskId, novelId, status: { not: "cancelled" } },
      data: {
        status: "running",
        executionToken: newToken,
        runEpoch: task.runEpoch + 1,
        pendingManualRecovery: false,
        pauseReason: null,
        lastError: null,
        ...(updatedManuscriptVersion ? { manuscriptVersion: updatedManuscriptVersion } : {}),
        heartbeatAt: new Date(),
        finishedAt: null,
      },
    });
    if (claimed.count !== 1) {
      throw new AppError("已取消的任务不能增量复查。", 409, { uiMessage: { key: "serviceErrors:reviewTaskCancelledCannotRecheck" } });
    }
    return task.executionToken;
  });

  if (previousToken) abortActiveExecution(taskId, previousToken);
  scheduleTaskExecution(taskId, newToken);
  return projectTaskView(novelId, taskId);
}

export async function generateReviewCandidatePreview(input: {
  novelId: string;
  taskId: string;
  chapterOrder: number;
  paragraph: number;
  issueTitle: string;
  issueImpact: string;
  suggestedDirection: string;
  itemKey?: string;
  provider?: LLMProvider;
  model?: string;
}): Promise<ReviewCandidatePreviewResult> {
  const [novel, chapter] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { title: true } }),
    prisma.chapter.findFirst({
      where: { novelId: input.novelId, order: input.chapterOrder },
      select: { id: true, order: true, title: true, content: true },
    }),
  ]);
  if (!novel || !chapter || !chapter.content?.trim()) {
    throw new AppError("找不到对应正文章节，无法生成候选改写。", 404, { uiMessage: { key: "serviceErrors:reviewCandidateChapterNotFound" } });
  }
  const paragraphs = proseParagraphs(chapter.content).fields;
  const originalText = paragraphs[String(input.paragraph)];
  if (!originalText) {
    throw new AppError("指定段落不存在，请刷新后重试。", 404, { uiMessage: { key: "serviceErrors:reviewCandidateParagraphNotFound" } });
  }

  const response = await runStructuredPrompt({
    asset: reviewCandidatePreviewPrompt,
    promptInput: {
      bookTitle: novel.title,
      chapterOrder: chapter.order,
      chapterTitle: chapter.title,
      paragraph: input.paragraph,
      originalText,
      neighborBefore: paragraphs[String(input.paragraph - 1)] ?? "",
      neighborAfter: paragraphs[String(input.paragraph + 1)] ?? "",
      issueTitle: input.issueTitle,
      issueImpact: input.issueImpact,
      suggestedDirection: input.suggestedDirection,
    },
    options: {
      novelId: input.novelId,
      chapterId: chapter.id,
      entrypoint: "manuscript_review",
      stage: "candidate_preview",
      provider: input.provider,
      model: input.model,
      temperature: 0.4,
    },
  });

  if (input.itemKey) {
    await updateTaskItemDisposition({
      novelId: input.novelId,
      taskId: input.taskId,
      itemKey: input.itemKey,
      status: "candidate_generated",
    });
  }

  return {
    chapterId: chapter.id,
    chapterOrder: chapter.order,
    chapterTitle: chapter.title,
    paragraph: input.paragraph,
    originalText,
    candidateText: response.output.candidateText,
    rationale: response.output.rationale,
    preservedConstraints: response.output.preservedConstraints,
  };
}

/**
 * Startup recovery: marks any interrupted `queued`/`running` review tasks as `paused`
 * with `pendingManualRecovery = true` so completed chapter results are preserved and
 * the author can explicitly resume from the source review page.
 */
export async function recoverInterruptedReviewTasksOnStartup(options?: {
  startedAt?: Date;
}): Promise<{ pausedCount: number }> {
  const result = await prisma.$transaction(async (tx) => {
    const staleTasks = await tx.manuscriptReviewTask.findMany({
      where: {
        status: { in: ["queued", "running"] },
        ...(options?.startedAt ? { updatedAt: { lte: options.startedAt } } : {}),
      },
      select: { id: true },
    });
    if (staleTasks.length === 0) return { pausedCount: 0 };
    const ids = staleTasks.map((t) => t.id);
    await tx.manuscriptReviewTaskChapter.updateMany({
      where: { taskId: { in: ids }, status: "running" },
      data: { status: "pending" },
    });
    await tx.manuscriptReviewTask.updateMany({
      where: { id: { in: ids } },
      data: {
        status: "paused",
        pendingManualRecovery: true,
        pauseReason: "server_restarted",
        executionToken: null,
      },
    });
    return { pausedCount: ids.length };
  });
  return result;
}

export async function waitForReviewTaskIdleForTest(taskId: string): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    const active = activeExecutions.get(taskId);
    if (!active) return;
    await active.promise;
  }
}

export { listReviewTasks, projectTaskView, updateTaskItemDisposition };
