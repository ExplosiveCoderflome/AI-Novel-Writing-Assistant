import type { UiMessage } from "@ai-novel/shared/types/api";
import { explainModelError } from "@ai-novel/shared/errors";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  BookLearningRetrospectiveRecord,
  BookLearningSessionStatus,
  BookLearningSessionType,
  BookLearningSessionView,
  ComparativeSourceType,
  ComparativeStudyResult,
  LearningRetrospectiveLesson,
  PostRevisionRecheckItem,
  PostRevisionRecheckResult,
  RetrospectiveOutcome,
} from "@ai-novel/shared/types/novel/bookLearning";
import type { ConfirmedAuthorPreferenceRule } from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  comparativeStudyPrompt,
  postRevisionRecheckPrompt,
} from "../../../prompting/prompts/novel/learning/bookLearning.prompts";
import { buildModelKey, resolveEffectiveReviewModelKey, safeJsonParse } from "../manuscriptReview/types";
import { verifyExactQuoteInProse } from "../reader/quoteVerification";
import { confirmAuthorPreference } from "../personalization";
import {
  auditComparativeIsolation,
  listAuthorizedReferenceSources,
  loadScopedReferenceChapters,
  loadScopedTargetBookChapters,
} from "./sourceIsolation";

interface StoredLearningFailure {
  __learningFailure: true;
  errorMessage: string;
  errorUiMessage?: UiMessage;
}

function isStoredLearningFailure(value: unknown): value is StoredLearningFailure {
  return Boolean(
    value
    && typeof value === "object"
    && (value as { __learningFailure?: unknown }).__learningFailure === true,
  );
}

function extractLearningFailure(error: unknown): StoredLearningFailure {
  const modelError = explainModelError(error);
  const appUiMessage = error instanceof AppError
    ? (
      error.display?.uiMessage
      ?? (
        error.details && typeof error.details === "object" && !Array.isArray(error.details)
          ? (error.details as { uiMessage?: UiMessage }).uiMessage
          : undefined
      )
    )
    : undefined;
  const errorUiMessage = appUiMessage ?? modelError?.uiMessage;
  const rawMessage = modelError
    ? [modelError.title, modelError.description].filter(Boolean).join(" ")
    : error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "同范围对比学习未能完成，请稍后重试。";
  return {
    __learningFailure: true,
    errorMessage: rawMessage.slice(0, 500),
    ...(errorUiMessage ? { errorUiMessage } : {}),
  };
}

function mapSessionRow(row: {
  id: string;
  novelId: string;
  sessionType: string;
  status: string;
  sourceType: string | null;
  sourceRefId: string | null;
  sourceTitle: string | null;
  fromChapterOrder: number;
  toChapterOrder: number;
  modelKey: string;
  question: string;
  resultJson: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): BookLearningSessionView {
  const parsedResult = safeJsonParse<unknown>(row.resultJson, null);
  const storedFailure = isStoredLearningFailure(parsedResult) ? parsedResult : null;
  const result = storedFailure || row.status === "failed"
    ? null
    : (parsedResult as ComparativeStudyResult | PostRevisionRecheckResult | null);
  return {
    id: row.id,
    novelId: row.novelId,
    sessionType: row.sessionType as BookLearningSessionType,
    status: row.status as BookLearningSessionStatus,
    sourceType: (row.sourceType as ComparativeSourceType | null) ?? null,
    sourceRefId: row.sourceRefId ?? null,
    sourceTitle: row.sourceTitle ?? null,
    fromChapterOrder: row.fromChapterOrder,
    toChapterOrder: row.toChapterOrder,
    modelKey: row.modelKey,
    question: row.question,
    result,
    ...(storedFailure ? {
      errorMessage: storedFailure.errorMessage,
      errorUiMessage: storedFailure.errorUiMessage ?? null,
    } : {}),
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapRetrospectiveRow(row: {
  id: string;
  novelId: string;
  sessionId: string | null;
  chapterOrder: number | null;
  keptWhat: string;
  whyChanged: string;
  outcome: string;
  outcomeSummary: string;
  lessonsJson: string;
  promotedRuleIdsJson: string;
  createdAt: Date;
  updatedAt: Date;
}): BookLearningRetrospectiveRecord {
  return {
    id: row.id,
    novelId: row.novelId,
    sessionId: row.sessionId ?? null,
    chapterOrder: row.chapterOrder ?? null,
    keptWhat: row.keptWhat,
    whyChanged: row.whyChanged,
    outcome: row.outcome as RetrospectiveOutcome,
    outcomeSummary: row.outcomeSummary,
    lessons: safeJsonParse<LearningRetrospectiveLesson[]>(row.lessonsJson, []),
    promotedRuleIds: safeJsonParse<string[]>(row.promotedRuleIdsJson, []),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const SERVER_RESTARTED_LEARNING_FAILURE_MESSAGE =
  "服务在拆书学习执行期间重启，本次后台任务已中断，请重新发起对比学习。";

const activeLearningRuns = new Map<string, AbortController>();

/**
 * Startup recovery: marks any interrupted `running` BookLearningSession records as `failed`
 * with a structured uiMessage so the client stops polling and explains the restart interruption.
 * Never modifies completed, cancelled, or previously failed sessions, nor any book content.
 */
export async function recoverInterruptedLearningSessionsOnStartup(options?: {
  startedAt?: Date;
}): Promise<{ failedCount: number }> {
  const failurePayload: StoredLearningFailure = {
    __learningFailure: true,
    errorMessage: SERVER_RESTARTED_LEARNING_FAILURE_MESSAGE,
    errorUiMessage: { key: "serviceErrors:learningSessionInterruptedOnRestart" },
  };
  const updated = await prisma.bookLearningSession.updateMany({
    where: {
      status: "running",
      ...(options?.startedAt ? { updatedAt: { lte: options.startedAt } } : {}),
    },
    data: {
      status: "failed",
      resultJson: JSON.stringify(failurePayload),
    },
  });
  return { failedCount: updated.count };
}

export async function runComparativeStudy(input: {
  novelId: string;
  sourceType: ComparativeSourceType;
  sourceRefId: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  focusQuestion?: string;
  provider?: LLMProvider;
  model?: string;
  async?: boolean;
}): Promise<BookLearningSessionView> {
  const fromOrder = Math.max(1, Math.floor(input.fromChapterOrder));
  const toOrder = Math.max(fromOrder, Math.floor(input.toChapterOrder));
  const question = input.focusQuestion?.trim()
    || `在第 ${fromOrder}～${toOrder} 章范围内对比开篇冲突、人物出场、信息密度与回报时机`;
  const resolvedModel = await resolveEffectiveReviewModelKey({
    taskType: "review",
    provider: input.provider,
    model: input.model,
  });
  const modelKey = resolvedModel.modelKey || buildModelKey(input.provider, input.model);
  const effectiveProvider = (resolvedModel.provider as LLMProvider | undefined) ?? input.provider;
  const effectiveModel = resolvedModel.model ?? input.model;

  const [refData, targetData] = await Promise.all([
    loadScopedReferenceChapters({
      targetNovelId: input.novelId,
      sourceType: input.sourceType,
      sourceRefId: input.sourceRefId,
      fromChapterOrder: fromOrder,
      toChapterOrder: toOrder,
    }),
    loadScopedTargetBookChapters({
      novelId: input.novelId,
      fromChapterOrder: fromOrder,
      toChapterOrder: toOrder,
    }),
  ]);

  if (refData.chapters.length === 0) {
    throw new AppError(`参考书稿在第 ${fromOrder}～${toOrder} 章范围内没有可读正文。`, 409, { uiMessage: { key: "serviceErrors:learningReferenceChaptersEmpty", params: { from: fromOrder, to: toOrder } } });
  }
  if (targetData.chapters.length === 0) {
    throw new AppError(`当前作品在第 ${fromOrder}～${toOrder} 章范围内没有已保存正文。`, 409, { uiMessage: { key: "serviceErrors:learningTargetChaptersEmpty", params: { from: fromOrder, to: toOrder } } });
  }

  const running = await prisma.bookLearningSession.create({
    data: {
      novelId: input.novelId,
      sessionType: "comparative_study",
      status: "running",
      sourceType: input.sourceType,
      sourceRefId: input.sourceRefId,
      sourceTitle: refData.title,
      fromChapterOrder: fromOrder,
      toChapterOrder: toOrder,
      modelKey,
      question,
      requestJson: JSON.stringify({
        sourceType: input.sourceType,
        sourceRefId: input.sourceRefId,
        fromChapterOrder: fromOrder,
        toChapterOrder: toOrder,
      }),
      resultJson: null,
    },
  });

  const controller = new AbortController();
  activeLearningRuns.set(running.id, controller);

  const execute = async (): Promise<BookLearningSessionView> => {
    try {
      const response = await runStructuredPrompt({
        asset: comparativeStudyPrompt,
        promptInput: {
          targetBookTitle: targetData.title,
          referenceTitle: refData.title,
          fromChapterOrder: fromOrder,
          toChapterOrder: toOrder,
          focusQuestion: question,
          referenceChapters: refData.chapters.map(({ order, title, content }) => ({ order, title, content })),
          targetChapters: targetData.chapters.map(({ order, title, content }) => ({ order, title, content })),
        },
        options: {
          novelId: input.novelId,
          entrypoint: "book_learning",
          stage: "comparative_study",
          provider: effectiveProvider,
          model: effectiveModel,
          temperature: 0.3,
          signal: controller.signal,
        },
      });

      if (controller.signal.aborted) {
        const latest = await prisma.bookLearningSession.findUnique({ where: { id: running.id } });
        return latest ? mapSessionRow(latest) : mapSessionRow(running);
      }

      const adviceText = [
        response.output.summary,
        ...response.output.dimensions.map((d) => `${d.reasonForDifference} ${d.suggestedAdjustment}`),
        ...response.output.suggestedLessons.map((l) => `${l.title} ${l.ruleStatement}`),
      ].join("\n");

      const isolationAudit = auditComparativeIsolation({
        referenceSourceType: input.sourceType,
        referenceSourceId: input.sourceRefId,
        referenceChapters: refData.chapters,
        targetChapters: targetData.chapters,
        referenceEntityNames: refData.referenceEntityNames,
        targetCharacterNames: targetData.targetCharacterNames,
        requestedToChapterOrder: toOrder,
        generatedAdviceText: adviceText,
      });

      const result: ComparativeStudyResult = {
        summary: response.output.summary,
        dimensions: response.output.dimensions,
        doNotCopyGuardrails: response.output.doNotCopyGuardrails,
        suggestedLessons: response.output.suggestedLessons,
        isolationAudit,
      };

      await prisma.bookLearningSession.updateMany({
        where: { id: running.id, status: "running" },
        data: {
          status: "completed",
          resultJson: JSON.stringify(result),
        },
      });
      const updated = await prisma.bookLearningSession.findUniqueOrThrow({ where: { id: running.id } });
      return mapSessionRow(updated);
    } catch (error) {
      if (controller.signal.aborted) {
        const latest = await prisma.bookLearningSession.findUnique({ where: { id: running.id } });
        return latest ? mapSessionRow(latest) : mapSessionRow(running);
      }
      await prisma.bookLearningSession.updateMany({
        where: { id: running.id, status: "running" },
        data: {
          status: "failed",
          resultJson: JSON.stringify(extractLearningFailure(error)),
        },
      }).catch((persistError: unknown) => {
        console.error("[book-learning] failed to mark comparative session failed", {
          sessionId: running.id,
          error: persistError,
        });
      });
      throw error;
    } finally {
      if (activeLearningRuns.get(running.id) === controller) {
        activeLearningRuns.delete(running.id);
      }
    }
  };

  if (input.async) {
    void execute().catch((error: unknown) => {
      console.warn("[book-learning] async comparative study failed", { sessionId: running.id, error });
    });
    return mapSessionRow(running);
  }
  return execute();
}

/**
 * Cancelling a learning session aborts any in-flight model call and marks the session cancelled.
 * Target book chapters, characters, world rules, and B5 preferences stay completely unchanged.
 */
export async function cancelLearningSession(
  novelId: string,
  sessionId: string,
): Promise<BookLearningSessionView> {
  const existing = await prisma.bookLearningSession.findFirst({
    where: { id: sessionId, novelId },
  });
  if (!existing) {
    throw new AppError("找不到指定的拆书学习记录。", 404, { uiMessage: { key: "serviceErrors:learningSessionNotFound" } });
  }
  const active = activeLearningRuns.get(sessionId);
  if (active) {
    active.abort();
    activeLearningRuns.delete(sessionId);
  }
  const updated = await prisma.bookLearningSession.update({
    where: { id: sessionId },
    data: {
      status: "cancelled",
      cancelledAt: existing.cancelledAt ?? new Date(),
    },
  });
  return mapSessionRow(updated);
}

function verifyRecheckItems(
  items: Array<{
    itemId: string;
    title: string;
    detail: string;
    chapterOrder: number;
    beforeQuote?: string;
    afterQuote?: string;
    uncertaintyReason?: string;
  }>,
  chaptersByOrder: Map<number, { chapterId: string; beforeContent: string; afterContent: string }>,
): PostRevisionRecheckItem[] {
  return items.map((item) => {
    const ch = chaptersByOrder.get(item.chapterOrder);
    let beforeQuoteVerified: boolean | undefined;
    let afterQuoteVerified: boolean | undefined;
    if (ch && item.beforeQuote?.trim()) {
      beforeQuoteVerified = verifyExactQuoteInProse({
        chapterId: ch.chapterId,
        chapterOrder: item.chapterOrder,
        prose: ch.beforeContent,
        exactQuote: item.beforeQuote,
      }).verified;
    }
    if (ch && item.afterQuote?.trim()) {
      afterQuoteVerified = verifyExactQuoteInProse({
        chapterId: ch.chapterId,
        chapterOrder: item.chapterOrder,
        prose: ch.afterContent,
        exactQuote: item.afterQuote,
      }).verified;
    }
    return {
      ...item,
      ...(beforeQuoteVerified !== undefined ? { beforeQuoteVerified } : {}),
      ...(afterQuoteVerified !== undefined ? { afterQuoteVerified } : {}),
    };
  });
}

export async function runPostRevisionRecheck(input: {
  novelId: string;
  originalQuestion: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  revisions: Array<{
    chapterOrder: number;
    beforeContent: string;
    afterContent?: string;
  }>;
  provider?: LLMProvider;
  model?: string;
}): Promise<BookLearningSessionView> {
  const question = input.originalQuestion.trim();
  if (!question) {
    throw new AppError("请填写需要复查的原始问题。", 400, { uiMessage: { key: "serviceErrors:learningRecheckQuestionRequired" } });
  }
  const fromOrder = Math.max(1, Math.floor(input.fromChapterOrder));
  const toOrder = Math.max(fromOrder, Math.floor(input.toChapterOrder));
  const resolvedRecheckModel = await resolveEffectiveReviewModelKey({
    taskType: "review",
    provider: input.provider,
    model: input.model,
  });
  const modelKey = resolvedRecheckModel.modelKey || buildModelKey(input.provider, input.model);
  const recheckProvider = (resolvedRecheckModel.provider as LLMProvider | undefined) ?? input.provider;
  const recheckModel = resolvedRecheckModel.model ?? input.model;

  const [novel, dbChapters] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { id: true, title: true } }),
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        order: { gte: fromOrder, lte: toOrder },
      },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true },
    }),
  ]);
  if (!novel) throw new AppError("找不到当前作品。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });

  const dbByOrder = new Map(dbChapters.map((c) => [c.order, c]));
  const preparedChapters: Array<{
    chapterId: string;
    chapterOrder: number;
    chapterTitle: string;
    beforeContent: string;
    afterContent: string;
  }> = [];

  for (const rev of input.revisions) {
    if (rev.chapterOrder < fromOrder || rev.chapterOrder > toOrder) continue;
    const dbCh = dbByOrder.get(rev.chapterOrder);
    const afterContent = rev.afterContent ?? dbCh?.content ?? "";
    if (!rev.beforeContent.trim() || !afterContent.trim()) continue;
    preparedChapters.push({
      chapterId: dbCh?.id ?? `ch-${rev.chapterOrder}`,
      chapterOrder: rev.chapterOrder,
      chapterTitle: dbCh?.title ?? `第 ${rev.chapterOrder} 章`,
      beforeContent: rev.beforeContent,
      afterContent,
    });
  }

  if (preparedChapters.length === 0) {
    throw new AppError("请提供修改前后均可读取的同范围章节正文。", 409, { uiMessage: { key: "serviceErrors:learningRecheckChaptersRequired" } });
  }

  const response = await runStructuredPrompt({
    asset: postRevisionRecheckPrompt,
    promptInput: {
      bookTitle: novel.title,
      originalQuestion: question,
      fromChapterOrder: fromOrder,
      toChapterOrder: toOrder,
      chapters: preparedChapters.map(({ chapterOrder, chapterTitle, beforeContent, afterContent }) => ({
        chapterOrder,
        chapterTitle,
        beforeContent,
        afterContent,
      })),
    },
    options: {
      novelId: input.novelId,
      entrypoint: "book_learning",
      stage: "post_revision_recheck",
      provider: recheckProvider,
      model: recheckModel,
      temperature: 0.2,
    },
  });

  const chaptersByOrder = new Map(
    preparedChapters.map((c) => [c.chapterOrder, {
      chapterId: c.chapterId,
      beforeContent: c.beforeContent,
      afterContent: c.afterContent,
    }]),
  );

  const result: PostRevisionRecheckResult = {
    originalQuestion: question,
    modelKey,
    fromChapterOrder: fromOrder,
    toChapterOrder: toOrder,
    overallVerdict: response.output.overallVerdict,
    improvedItems: verifyRecheckItems(response.output.improvedItems, chaptersByOrder),
    unresolvedItems: verifyRecheckItems(response.output.unresolvedItems, chaptersByOrder),
    indeterminateItems: verifyRecheckItems(response.output.indeterminateItems, chaptersByOrder),
    newRisks: response.output.newRisks,
    suggestedLessons: response.output.suggestedLessons,
  };

  const created = await prisma.bookLearningSession.create({
    data: {
      novelId: input.novelId,
      sessionType: "post_revision_recheck",
      status: "completed",
      fromChapterOrder: fromOrder,
      toChapterOrder: toOrder,
      modelKey,
      question,
      requestJson: JSON.stringify({
        originalQuestion: question,
        modelKey,
        fromChapterOrder: fromOrder,
        toChapterOrder: toOrder,
        chapterOrders: preparedChapters.map((c) => c.chapterOrder),
      }),
      resultJson: JSON.stringify(result),
    },
  });

  return mapSessionRow(created);
}

export async function createRetrospective(input: {
  novelId: string;
  sessionId?: string | null;
  chapterOrder?: number | null;
  keptWhat: string;
  whyChanged: string;
  outcome: RetrospectiveOutcome;
  outcomeSummary: string;
  lessons: Array<{
    lessonId: string;
    dimension: LearningRetrospectiveLesson["dimension"];
    title: string;
    ruleStatement: string;
    scope: LearningRetrospectiveLesson["scope"];
    selected?: boolean;
  }>;
}): Promise<BookLearningRetrospectiveRecord> {
  const novel = await prisma.novel.findUnique({ where: { id: input.novelId }, select: { id: true } });
  if (!novel) throw new AppError("找不到当前作品。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });

  const trimmedSessionId = input.sessionId?.trim() || null;
  let resolvedChapterOrder = input.chapterOrder ?? null;
  if (trimmedSessionId) {
    const session = await prisma.bookLearningSession.findFirst({
      where: { id: trimmedSessionId, novelId: input.novelId },
      select: {
        id: true,
        sessionType: true,
        status: true,
        fromChapterOrder: true,
        toChapterOrder: true,
      },
    });
    if (!session) {
      throw new AppError("找不到指定的拆书学习记录。", 404, { uiMessage: { key: "serviceErrors:learningSessionNotFound" } });
    }
    if (session.status !== "completed" || session.sessionType !== "post_revision_recheck") {
      throw new AppError(
        "改稿复盘只能关联已完成且未取消的修后复查记录。",
        409,
        { uiMessage: { key: "serviceErrors:learningRetrospectiveInvalidSession" } },
      );
    }
    if (
      resolvedChapterOrder !== null
      && (resolvedChapterOrder < session.fromChapterOrder || resolvedChapterOrder > session.toChapterOrder)
    ) {
      throw new AppError(
        "复盘绑定章号超出所关联修后复查的章节范围。",
        400,
        { uiMessage: { key: "serviceErrors:learningRetrospectiveChapterOutOfRange" } },
      );
    }
    if (resolvedChapterOrder === null && session.fromChapterOrder === session.toChapterOrder) {
      resolvedChapterOrder = session.fromChapterOrder;
    }
  }

  const normalizedLessons: LearningRetrospectiveLesson[] = input.lessons.map((lesson) => ({
    lessonId: lesson.lessonId,
    dimension: lesson.dimension,
    title: lesson.title.trim(),
    ruleStatement: lesson.ruleStatement.trim(),
    scope: lesson.scope,
    selected: lesson.selected === true,
    promotedRuleId: null,
  }));

  const row = await prisma.bookLearningRetrospective.create({
    data: {
      novelId: input.novelId,
      sessionId: trimmedSessionId,
      chapterOrder: resolvedChapterOrder,
      keptWhat: input.keptWhat.trim(),
      whyChanged: input.whyChanged.trim(),
      outcome: input.outcome,
      outcomeSummary: input.outcomeSummary.trim(),
      lessonsJson: JSON.stringify(normalizedLessons),
      promotedRuleIdsJson: JSON.stringify([]),
    },
  });

  return mapRetrospectiveRow(row);
}

/**
 * Promotes ONLY author-selected, unpromoted retrospective lessons into B5 author preferences.
 * Strictly idempotent: calling again with already-promoted lesson IDs will not duplicate rules.
 */
export async function promoteRetrospectiveLessonsToPreferences(input: {
  novelId: string;
  retrospectiveId: string;
  selectedLessonIds: string[];
}): Promise<{
  retrospective: BookLearningRetrospectiveRecord;
  promotedRules: ConfirmedAuthorPreferenceRule[];
}> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.bookLearningRetrospective.findFirst({
      where: { id: input.retrospectiveId, novelId: input.novelId },
    });
    if (!row) {
      throw new AppError("找不到对应的改稿复盘记录。", 404, { uiMessage: { key: "serviceErrors:learningRetrospectiveNotFound" } });
    }

    const lessons = safeJsonParse<LearningRetrospectiveLesson[]>(row.lessonsJson, []);
    const promotedRuleIds = new Set(safeJsonParse<string[]>(row.promotedRuleIdsJson, []));
    const selectedSet = new Set(input.selectedLessonIds);
    const promotedRules: ConfirmedAuthorPreferenceRule[] = [];

    for (const lesson of lessons) {
      if (!selectedSet.has(lesson.lessonId)) continue;
      lesson.selected = true;
      if (lesson.promotedRuleId) continue;

      const created = await confirmAuthorPreference(
        {
          novelId: input.novelId,
          dimension: lesson.dimension,
          title: lesson.title,
          ruleStatement: lesson.ruleStatement,
          scope: lesson.scope,
          chapterOrder: lesson.scope === "once" ? (row.chapterOrder ?? null) : null,
          crossBookAllowed: false,
        },
        tx,
      );
      lesson.promotedRuleId = created.id;
      promotedRuleIds.add(created.id);
      promotedRules.push(created);
    }

    const claim = await tx.bookLearningRetrospective.updateMany({
      where: { id: row.id, novelId: input.novelId, updatedAt: row.updatedAt },
      data: {
        lessonsJson: JSON.stringify(lessons),
        promotedRuleIdsJson: JSON.stringify([...promotedRuleIds]),
      },
    });
    if (claim.count !== 1) {
      throw new AppError("复盘记录正在同步中，请稍后重试。", 409, {
        uiMessage: { key: "serviceErrors:learningRetrospectiveConflict" },
      });
    }

    const updated = await tx.bookLearningRetrospective.findUniqueOrThrow({ where: { id: row.id } });
    return {
      retrospective: mapRetrospectiveRow(updated),
      promotedRules,
    };
  });
}

export async function listLearningSessions(novelId: string): Promise<BookLearningSessionView[]> {
  const rows = await prisma.bookLearningSession.findMany({
    where: { novelId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
  });
  return rows.map(mapSessionRow);
}

export async function listRetrospectives(novelId: string): Promise<BookLearningRetrospectiveRecord[]> {
  const rows = await prisma.bookLearningRetrospective.findMany({
    where: { novelId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
  });
  return rows.map(mapRetrospectiveRow);
}

export { listAuthorizedReferenceSources };
