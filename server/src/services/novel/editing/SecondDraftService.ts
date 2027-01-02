import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  SafeChapterRewriteCandidate,
  SecondDraftBatchApplyResult,
  SecondDraftPassType,
  SecondDraftPlan,
  SecondDraftProposalItem,
  SecondDraftUndoEntry,
  SecondDraftUndoReceipt,
  SecondDraftUndoReceiptSummary,
  SecondDraftUndoResult,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { secondDraftPlanPrompt } from "../../../prompting/prompts/novel/editing/secondDraft.prompts";
import { buildEnrichedSnapshotData } from "../snapshot/novelSnapshotPayload";
import {
  analyzeThreeLayerChapterImpact,
  collectCreativeIntentForbiddenRules,
  computeExactProseHash,
  computeProseHash,
  novelContextReader,
} from "../context";
import { loadPersistedReaderMemories, verifyExactQuoteInProse } from "../reader";
import { resolveSecondDraftAuthorPreferenceLines } from "../personalization";
import {
  markSecondDraftChapterProposalsModifiedUnverified,
  persistSecondDraftPendingSession,
  readSecondDraftPendingSession,
  recordSecondDraftApplyOnSession,
} from "./SecondDraftSessionService";
import {
  reconcileSecondDraftUndoInvalidation,
  type ChapterUndoInvalidationOutcome,
  type ChapterUndoInvalidationRefreshTarget,
} from "./secondDraftUndoInvalidation";

const CORE_SECOND_DRAFT_PASSES: SecondDraftPassType[] = ["continuity", "structure", "language"];
const MAX_SECOND_DRAFT_PLAN_CHAPTERS = 20;
const MAX_SECOND_DRAFT_PLAN_CHARS = 120_000;

type ImpactAnalyzerFn = typeof analyzeThreeLayerChapterImpact;
let impactAnalyzerForTests: ImpactAnalyzerFn | undefined;

export function setSecondDraftImpactAnalyzerForTests(fn: ImpactAnalyzerFn | undefined): void {
  impactAnalyzerForTests = fn;
}

/** Shared by apply path and AI/manual rewrite preview so tests can inject one analyzer. */
export function resolveSecondDraftImpactAnalyzer(): ImpactAnalyzerFn {
  return impactAnalyzerForTests ?? analyzeThreeLayerChapterImpact;
}

interface PersistedSecondDraftUndoEntry extends SecondDraftUndoEntry {
  beforeAuthorProvenance?: string | null;
  beforeHumanEditedAt?: string | null;
  isWholeChapterRewrite?: boolean;
  targetQuote?: string;
  replacementText?: string;
}

interface StoredSecondDraftSnapshotPayload {
  secondDraftUndoEntries?: PersistedSecondDraftUndoEntry[];
  secondDraftUndoneProposalIds?: string[];
  secondDraftUndoReceiptMeta?: {
    receiptId: string;
    appliedAt: string;
  };
  [key: string]: unknown;
}

class SecondDraftConcurrentConflictError extends Error {
  constructor(
    readonly conflictedChapterOrder: number,
    readonly attemptedProposals: SecondDraftProposalItem[],
    readonly preValidationFailedItems: Array<{ proposalId: string; chapterOrder: number; reason: string; uiMessage?: UiMessage }>,
  ) {
    super(`Concurrent conflict while applying second-draft proposals on chapter ${conflictedChapterOrder}`);
    this.name = "SecondDraftConcurrentConflictError";
  }
}

class SecondDraftUndoConcurrentConflictError extends Error {
  constructor(
    readonly conflictedProposalIds: string[],
    readonly collectedBlockedItems: Array<{ proposalId: string; reason: string; uiMessage?: UiMessage }>,
    readonly conflictKind: "chapter" | "snapshot" = "chapter",
  ) {
    super(
      conflictKind === "snapshot"
        ? "Concurrent conflict while updating second-draft undo snapshot"
        : "Concurrent conflict while undoing second-draft proposals",
    );
    this.name = "SecondDraftUndoConcurrentConflictError";
  }
}

function parsePersistedUndoSnapshot(snapshotData: string): {
  payload: StoredSecondDraftSnapshotPayload;
  entries: PersistedSecondDraftUndoEntry[];
  undoneProposalIds: string[];
} | null {
  try {
    const parsed = JSON.parse(snapshotData) as StoredSecondDraftSnapshotPayload;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.secondDraftUndoEntries)) {
      return null;
    }
    const undoneProposalIds = Array.isArray(parsed.secondDraftUndoneProposalIds)
      ? parsed.secondDraftUndoneProposalIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    return {
      payload: parsed,
      entries: parsed.secondDraftUndoEntries,
      undoneProposalIds,
    };
  } catch {
    return null;
  }
}

function reconstructChapterContent(
  baselineContent: string,
  chapterEntries: readonly PersistedSecondDraftUndoEntry[],
  undoneIds: ReadonlySet<string>,
): { ok: true; content: string } | { ok: false } {
  let text = baselineContent;
  for (const entry of chapterEntries) {
    if (undoneIds.has(entry.proposalId)) {
      continue;
    }
    if (entry.isWholeChapterRewrite) {
      text = entry.replacementText ?? "";
      continue;
    }
    const targetQuote = entry.targetQuote ?? "";
    if (!targetQuote) {
      return { ok: false };
    }
    const idx = text.indexOf(targetQuote);
    if (idx < 0 || text.indexOf(targetQuote, idx + 1) >= 0) {
      return { ok: false };
    }
    text = `${text.slice(0, idx)}${entry.replacementText ?? ""}${text.slice(idx + targetQuote.length)}`;
  }
  return { ok: true, content: text };
}

/**
 * Generates an author-reviewable second-draft editing plan for a chapter range (D7 P0).
 * Every proposed targetQuote is verified deterministically against saved prose and bound
 * to the chapter's exact `sourceContentHash`. Unverified quotes are dropped safely.
 */
export async function generateSecondDraftPlan(input: {
  novelId: string;
  fromChapterOrder?: number;
  toChapterOrder?: number;
  passes?: SecondDraftPassType[];
  skippedPasses?: SecondDraftPassType[];
  provider?: LLMProvider;
  model?: string;
}): Promise<SecondDraftPlan> {
  const skipped = new Set<SecondDraftPassType>(input.skippedPasses ?? []);
  const requestedPasses = (input.passes?.length ? input.passes : CORE_SECOND_DRAFT_PASSES)
    .filter((p) => !skipped.has(p));
  const requestedPassSet = new Set<SecondDraftPassType>(requestedPasses);

  const [novel, chapters] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { title: true } }),
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        ...(typeof input.fromChapterOrder === "number" || typeof input.toChapterOrder === "number"
          ? {
            order: {
              ...(typeof input.fromChapterOrder === "number" ? { gte: input.fromChapterOrder } : {}),
              ...(typeof input.toChapterOrder === "number" ? { lte: input.toChapterOrder } : {}),
            },
          }
          : {}),
      },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true, sceneCards: true, targetWordCount: true },
    }),
  ]);

  const readableChapters = chapters.filter((c) => typeof c.content === "string" && c.content.trim().length > 0);
  if (readableChapters.length === 0 || requestedPasses.length === 0) {
    const emptyPlan: SecondDraftPlan = {
      planId: `sd-plan-${randomUUID().slice(0, 8)}`,
      novelId: input.novelId,
      summary: "当前范围内无可用正文或未选择编辑轮次，未生成修改建议。",
      summaryUiMessage: { key: "serviceErrors:secondDraftPlanNoReadableChaptersOrPasses" },
      passesExecuted: requestedPasses,
      skippedPasses: Array.from(skipped),
      proposals: [],
      rejectedUnverifiedCount: 0,
      createdAt: new Date().toISOString(),
    };
    await persistSecondDraftPendingSession({
      novelId: input.novelId,
      plan: emptyPlan,
      excludedProposalIds: [],
      fromChapterOrder: input.fromChapterOrder ?? null,
      toChapterOrder: input.toChapterOrder ?? null,
      selectedPasses: requestedPasses,
      completedPasses: [],
      nextPassHint: null,
    });
    return emptyPlan;
  }

  if (readableChapters.length > MAX_SECOND_DRAFT_PLAN_CHAPTERS) {
    throw new AppError(
      `单次二稿精修最多支持 ${MAX_SECOND_DRAFT_PLAN_CHAPTERS} 章（当前选择了 ${readableChapters.length} 章），请缩小章节范围分批处理。`,
      400,
      {
        uiMessage: {
          key: "serviceErrors:secondDraftPlanChapterLimitExceeded",
          params: {
            maxChapters: MAX_SECOND_DRAFT_PLAN_CHAPTERS,
            selectedChapters: readableChapters.length,
          },
        },
      },
    );
  }
  const totalChars = readableChapters.reduce((sum, ch) => sum + (ch.content?.length ?? 0), 0);
  if (totalChars > MAX_SECOND_DRAFT_PLAN_CHARS) {
    throw new AppError(
      `当前所选正文总字数（${totalChars} 字）超过单次精修上限（${MAX_SECOND_DRAFT_PLAN_CHARS} 字），请缩小章节范围分批处理。`,
      400,
      {
        uiMessage: {
          key: "serviceErrors:secondDraftPlanCharLimitExceeded",
          params: {
            totalChars,
            maxChars: MAX_SECOND_DRAFT_PLAN_CHARS,
          },
        },
      },
    );
  }

  const chapterOrders = readableChapters.map((c) => c.order);
  const chapterOrderSet = new Set(chapterOrders);
  const [intentRes, authorPreferences, savedReaderMemories] = await Promise.all([
    novelContextReader.readCreativeIntent(
      chapterOrders.length === 1
        ? { novelId: input.novelId, chapterOrder: chapterOrders[0] }
        : { novelId: input.novelId, chapterOrders },
    ),
    resolveSecondDraftAuthorPreferenceLines({
      novelId: input.novelId,
      chapters: readableChapters,
    }),
    loadPersistedReaderMemories({ novelId: input.novelId, persona: "target_reader" }).catch((error) => {
      console.warn(
        "[secondDraft] failed to load independent reader memories; continuing without them",
        {
          novelId: input.novelId,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return [] as Awaited<ReturnType<typeof loadPersistedReaderMemories>>;
    }),
  ]);

  const readerFeedbackHighlights = savedReaderMemories
    .filter((mem) => !mem.stale && chapterOrderSet.has(mem.chapterOrder))
    .map((mem) => ({
      chapterOrder: mem.chapterOrder,
      interestScore: mem.continueReadingInterest,
      fatigueLevel: mem.fatigueLevel,
      emotionalShift: mem.emotionalShift,
      openQuestions: mem.openQuestions,
      speculations: mem.speculationsAndMisunderstandings,
    }));

  const chapterByOrder = new Map(readableChapters.map((c) => [c.order, c]));
  const result = await runStructuredPrompt({
    asset: secondDraftPlanPrompt,
    promptInput: {
      bookTitle: novel?.title ?? "当前作品",
      passes: requestedPasses,
      hardForbiddenRules: collectCreativeIntentForbiddenRules(intentRes.data),
      authorPreferences,
      readerFeedbackHighlights,
      chapters: readableChapters.map((c) => ({
        order: c.order,
        title: c.title,
        content: c.content ?? "",
      })),
    },
    options: {
      novelId: input.novelId,
      provider: input.provider,
      model: input.model,
      temperature: 0.25,
    },
  });

  const proposals: SecondDraftProposalItem[] = [];
  let rejectedUnverifiedCount = 0;

  for (const raw of result.output.proposals) {
    if (!requestedPassSet.has(raw.pass)) {
      rejectedUnverifiedCount += 1;
      continue;
    }
    const ch = chapterByOrder.get(raw.chapterOrder);
    if (!ch || !ch.content) {
      rejectedUnverifiedCount += 1;
      continue;
    }
    const verified = verifyExactQuoteInProse({
      chapterId: ch.id,
      chapterOrder: ch.order,
      prose: ch.content,
      exactQuote: raw.targetQuote,
    });
    if (!verified.verified) {
      rejectedUnverifiedCount += 1;
      continue;
    }
    proposals.push({
      proposalId: `sd-prop-${randomUUID().slice(0, 8)}`,
      pass: raw.pass,
      priority: raw.priority,
      chapterId: ch.id,
      chapterOrder: ch.order,
      chapterTitle: ch.title,
      sourceContentHash: computeProseHash(ch.content),
      sourceExactContentHash: computeExactProseHash(ch.content),
      isWholeChapterRewrite: false,
      targetQuote: raw.targetQuote,
      replacementText: raw.replacementText,
      quoteVerified: true,
      quoteOccurrencesCount: verified.occurrences.length,
      reason: raw.reason,
      impactWarning: raw.impactWarning ?? null,
      dependsOnChapterOrders: raw.dependsOnChapterOrders ?? [],
      status: "pending",
      source: "second_draft_scan",
    });
  }

  const priorSession = await readSecondDraftPendingSession(input.novelId);
  // Preserve still-open author-enqueued handoff issues (e.g. from Independent Reader) across plan refreshes.
  const preservedHandoffProposals = (priorSession?.plan.proposals ?? []).filter((item) => {
    const isExternalSource = Boolean(item.source && item.source !== "second_draft_scan");
    const status = priorSession?.proposalStatuses[item.proposalId] ?? item.status;
    return isExternalSource && (status === "pending" || status === "handed_off" || status === "modified_unverified");
  });
  const combinedProposals = [...preservedHandoffProposals, ...proposals];

  const plan: SecondDraftPlan = {
    planId: `sd-plan-${randomUUID().slice(0, 8)}`,
    novelId: input.novelId,
    summary: result.output.summary,
    passesExecuted: requestedPasses,
    skippedPasses: Array.from(skipped),
    proposals: combinedProposals,
    rejectedUnverifiedCount,
    createdAt: new Date().toISOString(),
  };
  const preservedStatuses: Record<string, SecondDraftProposalItem["status"]> = {};
  for (const item of preservedHandoffProposals) {
    preservedStatuses[item.proposalId] = priorSession?.proposalStatuses[item.proposalId] ?? item.status;
  }
  await persistSecondDraftPendingSession({
    novelId: input.novelId,
    plan,
    excludedProposalIds: [],
    proposalStatuses: preservedStatuses,
    fromChapterOrder: input.fromChapterOrder
      ?? (readableChapters[0]?.order ?? null),
    toChapterOrder: input.toChapterOrder
      ?? (readableChapters[readableChapters.length - 1]?.order ?? null),
    selectedPasses: requestedPasses,
    completedPasses: priorSession?.completedPasses ?? [],
    nextPassHint: null,
  });
  return plan;
}

/**
 * Prepares a safe whole-chapter rewrite candidate (#647) without writing to the chapter.
 * Blocks locked chapters immediately and binds the candidate to the exact baseline hash.
 */
export async function prepareSafeChapterRewriteCandidate(input: {
  novelId: string;
  chapterId: string;
  candidateContent: string;
  reason: string;
}): Promise<
  | { ok: true; candidate: SafeChapterRewriteCandidate; proposal: SecondDraftProposalItem }
  | { ok: false; reason: string; uiMessage: UiMessage }
> {
  const chapter = await prisma.chapter.findFirst({
    where: { id: input.chapterId, novelId: input.novelId },
    select: {
      id: true,
      order: true,
      title: true,
      content: true,
      authorProvenance: true,
    },
  });
  if (!chapter) {
    return {
      ok: false,
      reason: "章节不存在",
      uiMessage: { key: "serviceErrors:secondDraftChapterNotFound" },
    };
  }
  if (chapter.authorProvenance === "human_locked") {
    return {
      ok: false,
      reason: "该章节已被作者定稿锁定，禁止发起整章重写，请先手动解锁",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteChapterLocked" },
    };
  }
  const previousContent = chapter.content ?? "";
  if (!previousContent.trim()) {
    return {
      ok: false,
      reason: "章节尚未有可阅读正文，不能执行整章重写",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteEmptyProse" },
    };
  }
  if (!input.candidateContent.trim()) {
    return {
      ok: false,
      reason: "候选重写正文不能为空",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteCandidateEmpty" },
    };
  }

  const sourceContentHash = computeProseHash(previousContent);
  const sourceExactContentHash = computeExactProseHash(previousContent);
  const candidateId = `sd-rewrite-${randomUUID().slice(0, 8)}`;
  const candidate: SafeChapterRewriteCandidate = {
    candidateId,
    novelId: input.novelId,
    chapterId: chapter.id,
    chapterOrder: chapter.order,
    chapterTitle: chapter.title,
    sourceContentHash,
    sourceExactContentHash,
    previousContent,
    candidateContent: input.candidateContent,
    reason: input.reason,
    createdAt: new Date().toISOString(),
  };
  const proposal: SecondDraftProposalItem = {
    proposalId: candidateId,
    pass: "structure",
    priority: "p0",
    chapterId: chapter.id,
    chapterOrder: chapter.order,
    chapterTitle: chapter.title,
    sourceContentHash,
    sourceExactContentHash,
    isWholeChapterRewrite: true,
    targetQuote: previousContent,
    replacementText: input.candidateContent,
    quoteVerified: true,
    quoteOccurrencesCount: 1,
    reason: input.reason,
    impactWarning: "整章重写将自动备份旧稿快照并对后续章节触发派生资料标脏与影响扫描",
    impactWarningUiMessage: { key: "serviceErrors:secondDraftSafeRewriteImpactWarning" },
    dependsOnChapterOrders: [],
    status: "pending",
  };
  return { ok: true, candidate, proposal };
}

/**
 * Applies author-selected second-draft proposals (or safe whole-chapter rewrite) atomically:
 * - Reads current chapters, verifies baseline hashes & locks, builds the enriched snapshot,
 *   and executes conditional `updateMany` checks ALL inside one transaction.
 * - Rejects concurrent edits or newly locked chapters without overwriting author prose or
 *   downgrading `human_locked` provenance.
 * - Persists the authoritative `NovelSnapshot` undo receipt with the chapter write, and treats
 *   post-commit three-layer impact analysis failures as non-fatal degraded warnings so the
 *   client always receives the valid `undoReceipt`.
 */
export async function applySecondDraftProposals(input: {
  novelId: string;
  proposals: SecondDraftProposalItem[];
  excludeProposalIds?: string[];
  label?: string;
  /** Bind a source record to the authoritative receipt. A stale source aborts the same transaction. */
  recordApplication?: (tx: Prisma.TransactionClient, snapshotId: string) => Promise<void>;
  expectedSessionId?: string;
  expectedPlanId?: string;
  expectedUpdatedAt?: string;
}): Promise<SecondDraftBatchApplyResult> {
  const excluded = new Set(input.excludeProposalIds ?? []);
  const skippedIds: string[] = Array.from(excluded);
  const selected = input.proposals.filter((p) => !excluded.has(p.proposalId));

  if (selected.length === 0) {
    return {
      appliedIds: [],
      skippedIds,
      failedItems: [],
      undoReceipt: null,
      impactedDownstreamChapterCounts: {},
    };
  }

  const chapterIds = Array.from(new Set(selected.map((p) => p.chapterId)));

  let txResult: {
    snapshotId: string | null;
    appliedIds: string[];
    failedItems: Array<{ proposalId: string; chapterOrder: number; reason: string; uiMessage?: UiMessage }>;
    undoEntries: SecondDraftUndoEntry[];
    changedChapterOrders: Map<number, { chapterId: string; prev: string; next: string }>;
    wholeChapterRewriteChapterIds: Set<string>;
    receiptId: string;
    appliedAtIso: string;
  };

  try {
    txResult = await withSqliteRetry(
      () => prisma.$transaction(async (tx) => {
        const appliedIds: string[] = [];
        const failedItems: Array<{ proposalId: string; chapterOrder: number; reason: string; uiMessage?: UiMessage }> = [];
        const undoEntries: SecondDraftUndoEntry[] = [];
        const persistedUndoEntries: PersistedSecondDraftUndoEntry[] = [];
        const finalChapterText = new Map<string, string>();
        const changedChapterOrders = new Map<number, { chapterId: string; prev: string; next: string }>();
        const appliedAtDate = new Date();
        const appliedAtIso = appliedAtDate.toISOString();
        const receiptId = `sd-undo-${randomUUID().slice(0, 8)}`;

        const currentChapters = await tx.chapter.findMany({
          where: { novelId: input.novelId, id: { in: chapterIds } },
          select: {
            id: true,
            order: true,
            title: true,
            content: true,
            authorProvenance: true,
            humanEditedAt: true,
            updatedAt: true,
          },
        });
        const chapterMap = new Map(currentChapters.map((c) => [c.id, c]));

        const workingContent = new Map<string, string>();
        const baselineVerifiedHash = new Map<string, string>();
        const baselineExactHash = new Map<string, string>();
        for (const ch of currentChapters) {
          workingContent.set(ch.id, ch.content ?? "");
          baselineVerifiedHash.set(ch.id, computeProseHash(ch.content));
          baselineExactHash.set(ch.id, computeExactProseHash(ch.content));
        }

        const readyToApply: Array<{ proposal: SecondDraftProposalItem; before: string; after: string }> = [];
        for (const proposal of selected) {
          const ch = chapterMap.get(proposal.chapterId);
          if (!ch) {
            failedItems.push({
              proposalId: proposal.proposalId,
              chapterOrder: proposal.chapterOrder,
              reason: "目标章节不存在",
              uiMessage: { key: "serviceErrors:secondDraftApplyChapterNotFound" },
            });
            continue;
          }
          if (ch.authorProvenance === "human_locked") {
            failedItems.push({
              proposalId: proposal.proposalId,
              chapterOrder: proposal.chapterOrder,
              reason: "章节已定稿锁定，禁止自动覆盖",
              uiMessage: { key: "serviceErrors:secondDraftApplyChapterLocked" },
            });
            continue;
          }
          const initialHash = baselineVerifiedHash.get(ch.id) ?? "";
          const initialExactHash = baselineExactHash.get(ch.id) ?? "";
          const exactHashMismatch = Boolean(
            proposal.sourceExactContentHash && initialExactHash !== proposal.sourceExactContentHash,
          );
          const wholeChapterExactMismatch = Boolean(
            proposal.isWholeChapterRewrite
            && !proposal.sourceExactContentHash
            && typeof proposal.targetQuote === "string"
            && proposal.targetQuote.length > 0
            && (ch.content ?? "") !== proposal.targetQuote,
          );
          if (initialHash !== proposal.sourceContentHash || exactHashMismatch || wholeChapterExactMismatch) {
            const expectedDisplay = exactHashMismatch
              ? proposal.sourceExactContentHash!
              : proposal.sourceContentHash;
            const currentDisplay = exactHashMismatch ? initialExactHash : initialHash;
            failedItems.push({
              proposalId: proposal.proposalId,
              chapterOrder: proposal.chapterOrder,
              reason: `章节基线已过期（提案基于 ${expectedDisplay}，当前为 ${currentDisplay}），拒绝强写`,
              uiMessage: {
                key: "serviceErrors:secondDraftApplyBaselineStale",
                params: {
                  expectedHash: expectedDisplay,
                  currentHash: currentDisplay,
                },
              },
            });
            continue;
          }
          const currentText = workingContent.get(ch.id) ?? "";
          let nextText: string;
          if (proposal.isWholeChapterRewrite) {
            nextText = proposal.replacementText;
          } else {
            const idx = currentText.indexOf(proposal.targetQuote);
            if (idx < 0) {
              failedItems.push({
                proposalId: proposal.proposalId,
                chapterOrder: proposal.chapterOrder,
                reason: "正文中未找到匹配原句（可能与同批其他修改重叠），已跳过保护原稿",
                uiMessage: { key: "serviceErrors:secondDraftApplyQuoteNotFound" },
              });
              continue;
            }
            if (currentText.indexOf(proposal.targetQuote, idx + 1) >= 0) {
              failedItems.push({
                proposalId: proposal.proposalId,
                chapterOrder: proposal.chapterOrder,
                reason: "目标原句在本章出现多次，无法唯一定位，已跳过避免误替换",
                uiMessage: { key: "serviceErrors:secondDraftApplyQuoteAmbiguous" },
              });
              continue;
            }
            nextText = `${currentText.slice(0, idx)}${proposal.replacementText}${currentText.slice(idx + proposal.targetQuote.length)}`;
          }
          readyToApply.push({ proposal, before: currentText, after: nextText });
          workingContent.set(ch.id, nextText);
        }

        if (readyToApply.length === 0) {
          return {
            snapshotId: null,
            appliedIds,
            failedItems,
            undoEntries,
            changedChapterOrders,
            wholeChapterRewriteChapterIds: new Set<string>(),
            receiptId,
            appliedAtIso,
          };
        }

        const seenChapterIdsForProvenance = new Set<string>();
        for (const item of readyToApply) {
          finalChapterText.set(item.proposal.chapterId, item.after);
          appliedIds.push(item.proposal.proposalId);
          const orig = chapterMap.get(item.proposal.chapterId)!;
          const isFirstEditOnChapter = !seenChapterIdsForProvenance.has(item.proposal.chapterId);
          seenChapterIdsForProvenance.add(item.proposal.chapterId);
          const baseEntry: SecondDraftUndoEntry = {
            proposalId: item.proposal.proposalId,
            chapterId: item.proposal.chapterId,
            chapterOrder: item.proposal.chapterOrder,
            beforeContent: item.before,
            afterContent: item.after,
            beforeContentHash: computeProseHash(item.before),
            afterContentHash: computeProseHash(item.after),
            beforeExactContentHash: computeExactProseHash(item.before),
            afterExactContentHash: computeExactProseHash(item.after),
          };
          undoEntries.push(baseEntry);
          persistedUndoEntries.push({
            ...baseEntry,
            beforeAuthorProvenance: isFirstEditOnChapter ? orig.authorProvenance : "human_edited",
            beforeHumanEditedAt: isFirstEditOnChapter
              ? (orig.humanEditedAt ? orig.humanEditedAt.toISOString() : null)
              : appliedAtIso,
            isWholeChapterRewrite: item.proposal.isWholeChapterRewrite,
            targetQuote: item.proposal.targetQuote,
            replacementText: item.proposal.replacementText,
          });
          changedChapterOrders.set(orig.order, {
            chapterId: orig.id,
            prev: orig.content ?? "",
            next: item.after,
          });
        }

        const snapshotChapters = Array.from(new Set(readyToApply.map((item) => item.proposal.chapterId)))
          .map((id) => chapterMap.get(id)!)
          .map((ch) => ({
            id: ch.id,
            order: ch.order,
            title: ch.title,
            content: ch.content ?? "",
            authorProvenance: ch.authorProvenance,
            humanEditedAt: ch.humanEditedAt ? ch.humanEditedAt.toISOString() : null,
          }));
        const snapshotLabel = input.label ?? `second-draft:before-apply:${Date.now()}`;
        const enrichedJson = await buildEnrichedSnapshotData({
          novelId: input.novelId,
          basePayload: { chapters: snapshotChapters },
          triggerType: "second_draft_apply",
          label: snapshotLabel,
          db: tx,
        });
        const enrichedPayload = JSON.parse(enrichedJson) as StoredSecondDraftSnapshotPayload;
        enrichedPayload.secondDraftUndoEntries = persistedUndoEntries;
        enrichedPayload.secondDraftUndoReceiptMeta = {
          receiptId,
          appliedAt: appliedAtIso,
        };

        for (const [chapterId, content] of finalChapterText.entries()) {
          const orig = chapterMap.get(chapterId)!;
          const updated = await tx.chapter.updateMany({
            where: {
              id: chapterId,
              novelId: input.novelId,
              updatedAt: orig.updatedAt,
              authorProvenance: { not: "human_locked" },
            },
            data: {
              content,
              authorProvenance: "human_edited",
              humanEditedAt: appliedAtDate,
            },
          });
          if (updated.count !== 1) {
            throw new SecondDraftConcurrentConflictError(
              orig.order,
              readyToApply.map((item) => item.proposal),
              failedItems,
            );
          }
        }

        const createdSnapshot = await tx.novelSnapshot.create({
          data: {
            novelId: input.novelId,
            triggerType: "second_draft_apply",
            label: snapshotLabel,
            snapshotData: JSON.stringify(enrichedPayload),
          },
        });

        await input.recordApplication?.(tx, createdSnapshot.id);

        const wholeChapterRewriteChapterIds = new Set(
          readyToApply
            .filter((item) => item.proposal.isWholeChapterRewrite)
            .map((item) => item.proposal.chapterId),
        );

        return {
          snapshotId: createdSnapshot.id,
          appliedIds,
          failedItems,
          undoEntries,
          changedChapterOrders,
          wholeChapterRewriteChapterIds,
          receiptId,
          appliedAtIso,
        };
      }),
      { label: "secondDraft.applyProposals" },
    );
  } catch (error) {
    if (error instanceof SecondDraftConcurrentConflictError) {
      const conflictFailedItems = [
        ...error.preValidationFailedItems,
        ...error.attemptedProposals.map((proposal) => ({
          proposalId: proposal.proposalId,
          chapterOrder: proposal.chapterOrder,
          reason: `第 ${proposal.chapterOrder} 章在写入期间发生并发修改或锁定，已保留候选并拒绝覆盖新稿`,
          uiMessage: {
            key: "serviceErrors:secondDraftApplyConcurrentConflict",
            params: { chapterOrder: proposal.chapterOrder },
          },
        })),
      ];
      return {
        appliedIds: [],
        skippedIds,
        failedItems: conflictFailedItems,
        undoReceipt: null,
        impactedDownstreamChapterCounts: {},
      };
    }
    throw error;
  }

  if (!txResult.snapshotId || txResult.appliedIds.length === 0) {
    return {
      appliedIds: txResult.appliedIds,
      skippedIds,
      failedItems: txResult.failedItems,
      undoReceipt: null,
      impactedDownstreamChapterCounts: {},
    };
  }

  const undoReceipt: SecondDraftUndoReceipt = {
    receiptId: txResult.receiptId,
    novelId: input.novelId,
    snapshotId: txResult.snapshotId,
    appliedAt: txResult.appliedAtIso,
    entries: txResult.undoEntries,
  };

  const impactedDownstreamChapterCounts: Record<number, number> = {};
  let impactAnalysisDegraded = false;
  const warnings: Array<{ message: string; uiMessage?: UiMessage }> = [];
  const analyzer = resolveSecondDraftImpactAnalyzer();

  for (const [order, meta] of txResult.changedChapterOrders.entries()) {
    try {
      const impact = await analyzer({
        novelId: input.novelId,
        sourceChapterId: meta.chapterId,
        sourceChapterOrder: order,
        previousContent: meta.prev,
        nextContent: meta.next,
        changeKind: "edit",
        persistInvalidation: true,
      });
      impactedDownstreamChapterCounts[order] = impact.layer1Invalidation.length;
    } catch (error) {
      impactAnalysisDegraded = true;
      console.warn(
        `[secondDraft.impactAnalysis] degraded novelId=${input.novelId} chapterOrder=${order} error=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (impactAnalysisDegraded) {
    warnings.push({
      message: "修改已保存且撤回凭据已生成，但后续章节影响分析暂时不可用，请稍后手动复核后续影响。",
      uiMessage: { key: "serviceErrors:secondDraftApplyImpactAnalysisDegraded" },
    });
  }

  try {
    await recordSecondDraftApplyOnSession({
      novelId: input.novelId,
      plan: null,
      appliedIds: txResult.appliedIds,
      skippedIds,
      expectedSessionId: input.expectedSessionId,
      expectedPlanId: input.expectedPlanId,
      expectedUpdatedAt: input.expectedUpdatedAt,
    });
    for (const meta of txResult.changedChapterOrders.values()) {
      const isWholeChapter = txResult.wholeChapterRewriteChapterIds.has(meta.chapterId);
      await markSecondDraftChapterProposalsModifiedUnverified({
        novelId: input.novelId,
        chapterId: meta.chapterId,
        newContent: meta.next,
        excludeProposalIds: txResult.appliedIds,
        externalOnly: !isWholeChapter,
      });
    }
  } catch (error) {
    console.warn(
      `[secondDraft.session] failed to update pending session after apply novelId=${input.novelId} error=${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return {
    appliedIds: txResult.appliedIds,
    skippedIds,
    failedItems: txResult.failedItems,
    undoReceipt,
    impactedDownstreamChapterCounts,
    ...(impactAnalysisDegraded ? { impactAnalysisDegraded: true, warnings } : {}),
  };
}

/**
 * Undoes either a single proposal (`proposalId`) or the entire batch (`proposalId` omitted)
 * from a `SecondDraftUndoReceipt`, verifying ownership and authoritative content from the
 * persisted `NovelSnapshot`, supporting non-last-item undo on the same chapter when edits
 * are independent, rejecting concurrent chapter edits or locks via conditional `chapter.updateMany`,
 * and guarding `secondDraftUndoneProposalIds` persistence via optimistic `novelSnapshot.updateMany`.
 */
export async function undoSecondDraftReceipt(input: {
  novelId?: string;
  receipt: SecondDraftUndoReceipt | SecondDraftUndoReceiptSummary;
  proposalId?: string;
}): Promise<SecondDraftUndoResult> {
  const expectedNovelId = input.novelId ?? input.receipt.novelId;
  const requestedTargets = input.proposalId
    ? input.receipt.entries.filter((e) => e.proposalId === input.proposalId)
    : [...input.receipt.entries].reverse();

  if (input.novelId && input.receipt.novelId !== input.novelId) {
    const blockedItems: Array<{ proposalId: string; reason: string; uiMessage?: UiMessage }> = [];
    for (const entry of requestedTargets) {
      blockedItems.push({
        proposalId: entry.proposalId,
        reason: "撤回凭据与当前作品不匹配，拒绝跨书操作",
        uiMessage: { key: "serviceErrors:secondDraftUndoNovelMismatch" },
      });
    }
    if (blockedItems.length === 0) {
      blockedItems.push({
        proposalId: input.proposalId ?? "batch",
        reason: "撤回凭据与当前作品不匹配，拒绝跨书操作",
        uiMessage: { key: "serviceErrors:secondDraftUndoNovelMismatch" },
      });
    }
    return { restoredProposalIds: [], blockedItems };
  }

  let undoTxResult: {
    restoredProposalIds: string[];
    blockedItems: Array<{ proposalId: string; reason: string; uiMessage?: UiMessage }>;
    chaptersNeedingUndoInvalidation?: ChapterUndoInvalidationRefreshTarget[];
  };
  try {
    undoTxResult = await withSqliteRetry(
      () => prisma.$transaction(async (tx) => {
        const restoredProposalIds: string[] = [];
        const blockedItems: Array<{ proposalId: string; reason: string; uiMessage?: UiMessage }> = [];

        const snapshotRow = await tx.novelSnapshot.findFirst({
          where: {
            id: input.receipt.snapshotId,
            novelId: expectedNovelId,
          },
          select: { id: true, novelId: true, snapshotData: true },
        });
        const parsedSnapshot = snapshotRow ? parsePersistedUndoSnapshot(snapshotRow.snapshotData) : null;
        if (!snapshotRow || !parsedSnapshot) {
          for (const entry of requestedTargets) {
            blockedItems.push({
              proposalId: entry.proposalId,
              reason: "未找到对应的本作品二稿备份快照，拒绝撤回",
              uiMessage: { key: "serviceErrors:secondDraftUndoSnapshotMissing" },
            });
          }
          if (blockedItems.length === 0) {
            blockedItems.push({
              proposalId: input.proposalId ?? "batch",
              reason: "未找到对应的本作品二稿备份快照，拒绝撤回",
              uiMessage: { key: "serviceErrors:secondDraftUndoSnapshotMissing" },
            });
          }
          return { restoredProposalIds, blockedItems };
        }

        const originalSnapshotData = snapshotRow.snapshotData;
        const { payload: snapshotPayload, entries: persistedEntries, undoneProposalIds } = parsedSnapshot;
        const persistedByProposalId = new Map(persistedEntries.map((e) => [e.proposalId, e]));
        const undoneSet = new Set(undoneProposalIds);
        const requestedProposalIds = new Set(input.receipt.entries.map((e) => e.proposalId));

        let targets: PersistedSecondDraftUndoEntry[];
        if (input.proposalId) {
          targets = persistedEntries.filter((e) => e.proposalId === input.proposalId);
          if (targets.length === 0) {
            blockedItems.push({
              proposalId: input.proposalId,
              reason: "备份快照中不存在该条修改记录",
              uiMessage: { key: "serviceErrors:secondDraftUndoProposalMissing" },
            });
            return { restoredProposalIds, blockedItems };
          }
        } else {
          for (const entry of requestedTargets) {
            if (!persistedByProposalId.has(entry.proposalId)) {
              blockedItems.push({
                proposalId: entry.proposalId,
                reason: "备份快照中不存在该条修改记录",
                uiMessage: { key: "serviceErrors:secondDraftUndoProposalMissing" },
              });
            }
          }
          targets = [...persistedEntries]
            .reverse()
            .filter((e) => requestedProposalIds.has(e.proposalId));
        }

        const activeTargetsByChapter = new Map<string, PersistedSecondDraftUndoEntry[]>();
        for (const entry of targets) {
          if (undoneSet.has(entry.proposalId)) {
            continue;
          }
          const list = activeTargetsByChapter.get(entry.chapterId) ?? [];
          list.push(entry);
          activeTargetsByChapter.set(entry.chapterId, list);
        }

        const chapterUndoOutcomes: ChapterUndoInvalidationOutcome[] = [];
        let chaptersNeedingUndoInvalidation: ChapterUndoInvalidationRefreshTarget[] = [];

        for (const [chapterId, chapterTargets] of activeTargetsByChapter.entries()) {
          const ch = await tx.chapter.findFirst({
            where: { id: chapterId, novelId: expectedNovelId },
            select: { id: true, order: true, content: true, authorProvenance: true, updatedAt: true },
          });
          if (!ch) {
            for (const entry of chapterTargets) {
              blockedItems.push({
                proposalId: entry.proposalId,
                reason: "章节不存在或不属于当前作品",
                uiMessage: { key: "serviceErrors:secondDraftUndoChapterNotFound" },
              });
            }
            continue;
          }
          if (ch.authorProvenance === "human_locked") {
            for (const entry of chapterTargets) {
              blockedItems.push({
                proposalId: entry.proposalId,
                reason: "章节已被作者锁定，请先解锁再撤回",
                uiMessage: { key: "serviceErrors:secondDraftUndoChapterLocked" },
              });
            }
            continue;
          }

          const allChapterEntries = persistedEntries.filter((e) => e.chapterId === chapterId);
          const supportsReplay = allChapterEntries.length > 0 && allChapterEntries.every(
            (e) =>
              typeof e.targetQuote === "string"
              && typeof e.replacementText === "string"
              && typeof e.isWholeChapterRewrite === "boolean",
          );

          if (supportsReplay) {
            const baselineContent = allChapterEntries[0].beforeContent;
            const expectedCurrent = reconstructChapterContent(baselineContent, allChapterEntries, undoneSet);
            const expectedCurrentHash = expectedCurrent.ok ? computeProseHash(expectedCurrent.content) : null;
            const currentHash = computeProseHash(ch.content);

            if (!expectedCurrent.ok || currentHash !== expectedCurrentHash || (ch.content ?? "") !== expectedCurrent.content) {
              const fallbackExpectedHash = expectedCurrentHash ?? chapterTargets[0].afterContentHash;
              for (const entry of chapterTargets) {
                blockedItems.push({
                  proposalId: entry.proposalId,
                  reason: `章节在应用后又发生了新修改（当前哈希 ${currentHash} != 应用后哈希 ${fallbackExpectedHash}），拒绝盲目覆盖`,
                  uiMessage: {
                    key: "serviceErrors:secondDraftUndoChapterModified",
                    params: {
                      currentHash,
                      expectedHash: fallbackExpectedHash,
                    },
                  },
                });
              }
              continue;
            }

            const candidateUndoneSet = new Set(undoneSet);
            for (const entry of chapterTargets) {
              candidateUndoneSet.add(entry.proposalId);
            }
            const reconstructedNext = reconstructChapterContent(baselineContent, allChapterEntries, candidateUndoneSet);
            if (!reconstructedNext.ok) {
              for (const entry of chapterTargets) {
                blockedItems.push({
                  proposalId: entry.proposalId,
                  reason: "该条修改与同章后续修改存在重叠依赖，请先撤回相关修改或整批撤回。",
                  uiMessage: { key: "serviceErrors:secondDraftUndoOverlapDependency" },
                });
              }
              continue;
            }

            const allEntriesUndoneForChapter = allChapterEntries.every((e) => candidateUndoneSet.has(e.proposalId));
            const firstEntry = allChapterEntries[0];
            const updated = await tx.chapter.updateMany({
              where: {
                id: ch.id,
                novelId: expectedNovelId,
                updatedAt: ch.updatedAt,
                authorProvenance: { not: "human_locked" },
              },
              data: {
                content: reconstructedNext.content,
                ...(allEntriesUndoneForChapter && firstEntry.beforeAuthorProvenance
                  ? { authorProvenance: firstEntry.beforeAuthorProvenance }
                  : {}),
                ...(allEntriesUndoneForChapter && firstEntry.beforeHumanEditedAt !== undefined
                  ? { humanEditedAt: firstEntry.beforeHumanEditedAt ? new Date(firstEntry.beforeHumanEditedAt) : null }
                  : {}),
              },
            });
            if (updated.count !== 1) {
              throw new SecondDraftUndoConcurrentConflictError(
                chapterTargets.map((entry) => entry.proposalId),
                blockedItems,
              );
            }

            for (const entry of chapterTargets) {
              restoredProposalIds.push(entry.proposalId);
              undoneSet.add(entry.proposalId);
            }
            chapterUndoOutcomes.push({
              chapterId,
              chapterOrder: ch.order,
              beforeUndoContent: ch.content ?? "",
              afterUndoContent: reconstructedNext.content,
              fullyRestoredToBatchBaseline: allEntriesUndoneForChapter,
              baselineContent,
              batchAppliedHashes: allChapterEntries.map((e) => e.afterContentHash),
            });
          } else {
            let latestCh = ch;
            let lastRestoredContent: string | null = null;
            for (let idx = 0; idx < chapterTargets.length; idx += 1) {
              const entry = chapterTargets[idx];
              const currentHash = computeProseHash(latestCh.content);
              const exactMismatch = entry.afterExactContentHash
                ? computeExactProseHash(latestCh.content) !== entry.afterExactContentHash
                : (latestCh.content ?? "") !== entry.afterContent;
              if (currentHash !== entry.afterContentHash || exactMismatch) {
                blockedItems.push({
                  proposalId: entry.proposalId,
                  reason: `章节在应用后又发生了新修改（当前哈希 ${currentHash} != 应用后哈希 ${entry.afterContentHash}），拒绝盲目覆盖`,
                  uiMessage: {
                    key: "serviceErrors:secondDraftUndoChapterModified",
                    params: {
                      currentHash,
                      expectedHash: entry.afterContentHash,
                    },
                  },
                });
                continue;
              }
              const updated = await tx.chapter.updateMany({
                where: {
                  id: latestCh.id,
                  novelId: expectedNovelId,
                  updatedAt: latestCh.updatedAt,
                  authorProvenance: { not: "human_locked" },
                },
                data: {
                  content: entry.beforeContent,
                  ...(entry.beforeAuthorProvenance
                    ? { authorProvenance: entry.beforeAuthorProvenance }
                    : {}),
                  ...(entry.beforeHumanEditedAt !== undefined
                    ? { humanEditedAt: entry.beforeHumanEditedAt ? new Date(entry.beforeHumanEditedAt) : null }
                    : {}),
                },
              });
              if (updated.count !== 1) {
                throw new SecondDraftUndoConcurrentConflictError(
                  chapterTargets.slice(idx).map((item) => item.proposalId),
                  blockedItems,
                );
              }
              restoredProposalIds.push(entry.proposalId);
              undoneSet.add(entry.proposalId);
              lastRestoredContent = entry.beforeContent;

              if (idx + 1 < chapterTargets.length) {
                const reloaded = await tx.chapter.findFirst({
                  where: { id: latestCh.id, novelId: expectedNovelId },
                  select: { id: true, order: true, content: true, authorProvenance: true, updatedAt: true },
                });
                if (!reloaded) {
                  break;
                }
                latestCh = reloaded;
              }
            }
            if (lastRestoredContent !== null) {
              const allEntriesUndoneForChapter = allChapterEntries.every((e) => undoneSet.has(e.proposalId));
              chapterUndoOutcomes.push({
                chapterId,
                chapterOrder: ch.order,
                beforeUndoContent: ch.content ?? "",
                afterUndoContent: lastRestoredContent,
                fullyRestoredToBatchBaseline: allEntriesUndoneForChapter,
                baselineContent: allChapterEntries[0]?.beforeContent ?? lastRestoredContent,
                batchAppliedHashes: allChapterEntries.map((e) => e.afterContentHash),
              });
            }
          }
        }

        if (restoredProposalIds.length > 0) {
          snapshotPayload.secondDraftUndoneProposalIds = Array.from(undoneSet);
          const updatedSnapshot = await tx.novelSnapshot.updateMany({
            where: {
              id: snapshotRow.id,
              novelId: expectedNovelId,
              snapshotData: originalSnapshotData,
            },
            data: { snapshotData: JSON.stringify(snapshotPayload) },
          });
          if (updatedSnapshot.count !== 1) {
            throw new SecondDraftUndoConcurrentConflictError(
              restoredProposalIds,
              blockedItems,
              "snapshot",
            );
          }

          chaptersNeedingUndoInvalidation = await reconcileSecondDraftUndoInvalidation({
            novelId: expectedNovelId,
            currentSnapshotId: snapshotRow.id,
            chapterUndoOutcomes,
          }, tx);
        }

        return { restoredProposalIds, blockedItems, chaptersNeedingUndoInvalidation };
      }),
      { label: "secondDraft.undoReceipt" },
    );
  } catch (error) {
    if (error instanceof SecondDraftUndoConcurrentConflictError) {
      const isSnapshotConflict = error.conflictKind === "snapshot";
      const conflictReason = isSnapshotConflict
        ? "同批二稿撤回快照发生并发更新，已中止本次撤回以防止撤回记录丢失，请刷新后重试。"
        : "章节在撤回期间发生并发修改或锁定，已拒绝盲目覆盖新稿。";
      const conflictUiMessage: UiMessage = isSnapshotConflict
        ? { key: "serviceErrors:secondDraftUndoSnapshotConcurrentConflict" }
        : { key: "serviceErrors:secondDraftUndoConcurrentConflict" };
      return {
        restoredProposalIds: [],
        blockedItems: [
          ...error.collectedBlockedItems,
          ...error.conflictedProposalIds.map((proposalId) => ({
            proposalId,
            reason: conflictReason,
            uiMessage: conflictUiMessage,
          })),
        ],
      };
    }
    throw error;
  }

  if (undoTxResult.chaptersNeedingUndoInvalidation && undoTxResult.chaptersNeedingUndoInvalidation.length > 0) {
    const analyzer = resolveSecondDraftImpactAnalyzer();
    for (const outcome of undoTxResult.chaptersNeedingUndoInvalidation) {
      try {
        await analyzer({
          novelId: expectedNovelId,
          sourceChapterId: outcome.chapterId,
          sourceChapterOrder: outcome.chapterOrder,
          previousContent: outcome.beforeUndoContent,
          nextContent: outcome.afterUndoContent,
          changeKind: "undo",
          persistInvalidation: true,
        });
      } catch (error) {
        console.warn(
          `[secondDraft.undoInvalidation] degraded novelId=${expectedNovelId} chapterOrder=${outcome.chapterOrder} error=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  return {
    restoredProposalIds: undoTxResult.restoredProposalIds,
    blockedItems: undoTxResult.blockedItems,
  };
}
