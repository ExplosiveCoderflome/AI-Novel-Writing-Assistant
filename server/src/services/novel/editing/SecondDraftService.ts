import { randomUUID } from "node:crypto";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  SafeChapterRewriteCandidate,
  SecondDraftBatchApplyResult,
  SecondDraftPassType,
  SecondDraftPlan,
  SecondDraftProposalItem,
  SecondDraftUndoEntry,
  SecondDraftUndoReceipt,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { secondDraftPlanPrompt } from "../../../prompting/prompts/novel/editing/secondDraft.prompts";
import { buildEnrichedSnapshotData } from "../snapshot/novelSnapshotPayload";
import {
  analyzeThreeLayerChapterImpact,
  collectCreativeIntentForbiddenRules,
  computeProseHash,
  novelContextReader,
} from "../context";
import { verifyExactQuoteInProse } from "../reader";
import { resolveEffectiveAuthorPreferences } from "../personalization";

const CORE_SECOND_DRAFT_PASSES: SecondDraftPassType[] = ["continuity", "structure", "language"];
const MAX_SECOND_DRAFT_PLAN_CHAPTERS = 20;
const MAX_SECOND_DRAFT_PLAN_CHARS = 120_000;

interface PersistedSecondDraftUndoEntry extends SecondDraftUndoEntry {
  beforeAuthorProvenance?: string | null;
  beforeHumanEditedAt?: string | null;
}

interface StoredSecondDraftSnapshotPayload {
  secondDraftUndoEntries?: PersistedSecondDraftUndoEntry[];
  secondDraftUndoneProposalIds?: string[];
  [key: string]: unknown;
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
      select: { id: true, order: true, title: true, content: true },
    }),
  ]);

  const readableChapters = chapters.filter((c) => typeof c.content === "string" && c.content.trim().length > 0);
  if (readableChapters.length === 0 || requestedPasses.length === 0) {
    return {
      planId: `sd-plan-${randomUUID().slice(0, 8)}`,
      novelId: input.novelId,
      summary: "当前范围内无可用正文或未选择编辑轮次，未生成修改建议。",
      passesExecuted: requestedPasses,
      skippedPasses: Array.from(skipped),
      proposals: [],
      rejectedUnverifiedCount: 0,
      createdAt: new Date().toISOString(),
    };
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
  const singleReadableChapterOrder = chapterOrders.length === 1 ? chapterOrders[0] : undefined;
  const [intentRes, prefsRes] = await Promise.all([
    novelContextReader.readCreativeIntent(
      chapterOrders.length === 1
        ? { novelId: input.novelId, chapterOrder: chapterOrders[0] }
        : { novelId: input.novelId, chapterOrders },
    ),
    resolveEffectiveAuthorPreferences({
      novelId: input.novelId,
      ...(singleReadableChapterOrder !== undefined ? { chapterOrder: singleReadableChapterOrder } : {}),
    }),
  ]);

  const chapterByOrder = new Map(readableChapters.map((c) => [c.order, c]));
  const result = await runStructuredPrompt({
    asset: secondDraftPlanPrompt,
    promptInput: {
      bookTitle: novel?.title ?? "当前作品",
      passes: requestedPasses,
      hardForbiddenRules: collectCreativeIntentForbiddenRules(intentRes.data),
      authorPreferences: prefsRes.effectiveRules.map((r) => `${r.title}：${r.ruleStatement}`),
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
      isWholeChapterRewrite: false,
      targetQuote: raw.targetQuote,
      replacementText: raw.replacementText,
      quoteVerified: true,
      quoteOccurrencesCount: verified.occurrences.length,
      reason: raw.reason,
      impactWarning: raw.impactWarning ?? null,
      dependsOnChapterOrders: raw.dependsOnChapterOrders ?? [],
      status: "pending",
    });
  }

  return {
    planId: `sd-plan-${randomUUID().slice(0, 8)}`,
    novelId: input.novelId,
    summary: result.output.summary,
    passesExecuted: requestedPasses,
    skippedPasses: Array.from(skipped),
    proposals,
    rejectedUnverifiedCount,
    createdAt: new Date().toISOString(),
  };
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
  | { ok: false; reason: string }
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
    return { ok: false, reason: "章节不存在" };
  }
  if (chapter.authorProvenance === "human_locked") {
    return { ok: false, reason: "该章节已被作者定稿锁定，禁止发起整章重写，请先手动解锁" };
  }
  const previousContent = chapter.content ?? "";
  if (!previousContent.trim()) {
    return { ok: false, reason: "章节尚未有可阅读正文，不能执行整章重写" };
  }
  if (!input.candidateContent.trim()) {
    return { ok: false, reason: "候选重写正文不能为空" };
  }

  const sourceContentHash = computeProseHash(previousContent);
  const candidateId = `sd-rewrite-${randomUUID().slice(0, 8)}`;
  const candidate: SafeChapterRewriteCandidate = {
    candidateId,
    novelId: input.novelId,
    chapterId: chapter.id,
    chapterOrder: chapter.order,
    chapterTitle: chapter.title,
    sourceContentHash,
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
    isWholeChapterRewrite: true,
    targetQuote: previousContent,
    replacementText: input.candidateContent,
    quoteVerified: true,
    quoteOccurrencesCount: 1,
    reason: input.reason,
    impactWarning: "整章重写将自动备份旧稿快照并对后续章节触发派生资料标脏与影响扫描",
    dependsOnChapterOrders: [],
    status: "pending",
  };
  return { ok: true, candidate, proposal };
}

/**
 * Applies author-selected second-draft proposals (or safe whole-chapter rewrite) atomically per item:
 * - Respects `excludeProposalIds` so author can exclude any item in batch mode.
 * - Rejects stale baseline hashes (`sourceContentHash !== currentHash`) — NEVER force-overwrites newer edits!
 * - Blocks `human_locked` chapters.
 * - Saves a `NovelSnapshot` before mutating prose and returns a `SecondDraftUndoReceipt` supporting
 *   both per-item and whole-batch byte-for-byte undo.
 * - Runs three-layer impact analysis after applying so downstream derived data invalidation is tracked.
 */
export async function applySecondDraftProposals(input: {
  novelId: string;
  proposals: SecondDraftProposalItem[];
  excludeProposalIds?: string[];
  label?: string;
}): Promise<SecondDraftBatchApplyResult> {
  const excluded = new Set(input.excludeProposalIds ?? []);
  const appliedIds: string[] = [];
  const skippedIds: string[] = [];
  const failedItems: Array<{ proposalId: string; chapterOrder: number; reason: string }> = [];
  const undoEntries: SecondDraftUndoEntry[] = [];
  const impactedDownstreamChapterCounts: Record<number, number> = {};

  const selected = input.proposals.filter((p) => {
    if (excluded.has(p.proposalId)) {
      skippedIds.push(p.proposalId);
      return false;
    }
    return true;
  });

  if (selected.length === 0) {
    return { appliedIds, skippedIds, failedItems, undoReceipt: null, impactedDownstreamChapterCounts };
  }

  // Load current chapters to verify baseline hashes & locks before creating pre-apply snapshot
  const chapterIds = Array.from(new Set(selected.map((p) => p.chapterId)));
  const currentChapters = await prisma.chapter.findMany({
    where: { novelId: input.novelId, id: { in: chapterIds } },
    select: { id: true, order: true, title: true, content: true, authorProvenance: true, humanEditedAt: true },
  });
  const chapterMap = new Map(currentChapters.map((c) => [c.id, c]));

  // Track mutable content per chapter within batch so multiple proposals on the same chapter compose safely
  const workingContent = new Map<string, string>();
  const baselineVerifiedHash = new Map<string, string>();
  for (const ch of currentChapters) {
    workingContent.set(ch.id, ch.content ?? "");
    baselineVerifiedHash.set(ch.id, computeProseHash(ch.content));
  }

  // Pre-validate which proposals can safely apply
  const readyToApply: Array<{ proposal: SecondDraftProposalItem; before: string; after: string }> = [];
  for (const proposal of selected) {
    const ch = chapterMap.get(proposal.chapterId);
    if (!ch) {
      failedItems.push({ proposalId: proposal.proposalId, chapterOrder: proposal.chapterOrder, reason: "目标章节不存在" });
      continue;
    }
    if (ch.authorProvenance === "human_locked") {
      failedItems.push({ proposalId: proposal.proposalId, chapterOrder: proposal.chapterOrder, reason: "章节已定稿锁定，禁止自动覆盖" });
      continue;
    }
    const initialHash = baselineVerifiedHash.get(ch.id);
    if (initialHash !== proposal.sourceContentHash) {
      failedItems.push({
        proposalId: proposal.proposalId,
        chapterOrder: proposal.chapterOrder,
        reason: `章节基线已过期（提案基于 ${proposal.sourceContentHash}，当前为 ${initialHash}），拒绝强写`,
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
        });
        continue;
      }
      if (currentText.indexOf(proposal.targetQuote, idx + 1) >= 0) {
        failedItems.push({
          proposalId: proposal.proposalId,
          chapterOrder: proposal.chapterOrder,
          reason: "目标原句在本章出现多次，无法唯一定位，已跳过避免误替换",
        });
        continue;
      }
      nextText = `${currentText.slice(0, idx)}${proposal.replacementText}${currentText.slice(idx + proposal.targetQuote.length)}`;
    }
    readyToApply.push({ proposal, before: currentText, after: nextText });
    workingContent.set(ch.id, nextText);
  }

  if (readyToApply.length === 0) {
    return { appliedIds, skippedIds, failedItems, undoReceipt: null, impactedDownstreamChapterCounts };
  }

  // Prepare final chapter updates and authoritative undo entries
  const finalChapterText = new Map<string, string>();
  const changedChapterOrders = new Map<number, { chapterId: string; prev: string; next: string }>();
  const persistedUndoEntries: PersistedSecondDraftUndoEntry[] = [];
  const appliedAtDate = new Date();
  const appliedAtIso = appliedAtDate.toISOString();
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
    };
    undoEntries.push(baseEntry);
    persistedUndoEntries.push({
      ...baseEntry,
      beforeAuthorProvenance: isFirstEditOnChapter ? orig.authorProvenance : "human_edited",
      beforeHumanEditedAt: isFirstEditOnChapter
        ? (orig.humanEditedAt ? orig.humanEditedAt.toISOString() : null)
        : appliedAtIso,
    });
    changedChapterOrders.set(orig.order, {
      chapterId: orig.id,
      prev: orig.content ?? "",
      next: item.after,
    });
  }

  // Persist an enriched pre-edit NovelSnapshot + chapter updates atomically in one transaction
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
  });
  const enrichedPayload = JSON.parse(enrichedJson) as Record<string, unknown>;
  enrichedPayload.secondDraftUndoEntries = persistedUndoEntries;

  const snapshot = await prisma.$transaction(async (tx) => {
    const createdSnapshot = await tx.novelSnapshot.create({
      data: {
        novelId: input.novelId,
        triggerType: "second_draft_apply",
        label: snapshotLabel,
        snapshotData: JSON.stringify(enrichedPayload),
      },
    });
    for (const [chapterId, content] of finalChapterText.entries()) {
      await tx.chapter.update({
        where: { id: chapterId },
        data: {
          content,
          authorProvenance: "human_edited",
          humanEditedAt: appliedAtDate,
        },
      });
    }
    return createdSnapshot;
  });

  // Trigger three-layer impact analysis for each modified chapter to compute downstream staleness
  for (const [order, meta] of changedChapterOrders.entries()) {
    const impact = await analyzeThreeLayerChapterImpact({
      novelId: input.novelId,
      sourceChapterId: meta.chapterId,
      sourceChapterOrder: order,
      previousContent: meta.prev,
      nextContent: meta.next,
      changeKind: "edit",
    });
    impactedDownstreamChapterCounts[order] = impact.layer1Invalidation.length;
  }

  const undoReceipt: SecondDraftUndoReceipt = {
    receiptId: `sd-undo-${randomUUID().slice(0, 8)}`,
    novelId: input.novelId,
    snapshotId: snapshot.id,
    appliedAt: new Date().toISOString(),
    entries: undoEntries,
  };

  return {
    appliedIds,
    skippedIds,
    failedItems,
    undoReceipt,
    impactedDownstreamChapterCounts,
  };
}

/**
 * Undoes either a single proposal (`proposalId`) or the entire batch (`proposalId` omitted)
 * from a `SecondDraftUndoReceipt`, verifying ownership and authoritative content from the
 * persisted `NovelSnapshot` and rejecting undo if the chapter was edited again afterwards!
 */
export async function undoSecondDraftReceipt(input: {
  novelId?: string;
  receipt: SecondDraftUndoReceipt;
  proposalId?: string;
}): Promise<{
  restoredProposalIds: string[];
  blockedItems: Array<{ proposalId: string; reason: string }>;
}> {
  const expectedNovelId = input.novelId ?? input.receipt.novelId;
  const requestedTargets = input.proposalId
    ? input.receipt.entries.filter((e) => e.proposalId === input.proposalId)
    : [...input.receipt.entries].reverse();

  const restoredProposalIds: string[] = [];
  const blockedItems: Array<{ proposalId: string; reason: string }> = [];

  if (input.novelId && input.receipt.novelId !== input.novelId) {
    for (const entry of requestedTargets) {
      blockedItems.push({ proposalId: entry.proposalId, reason: "撤回凭据与当前作品不匹配，拒绝跨书操作" });
    }
    if (blockedItems.length === 0) {
      blockedItems.push({ proposalId: input.proposalId ?? "batch", reason: "撤回凭据与当前作品不匹配，拒绝跨书操作" });
    }
    return { restoredProposalIds, blockedItems };
  }

  // Verify against the persisted NovelSnapshot in DB so callers cannot forge beforeContent or target other novels
  await prisma.$transaction(async (tx) => {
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
        blockedItems.push({ proposalId: entry.proposalId, reason: "未找到对应的本作品二稿备份快照，拒绝撤回" });
      }
      if (blockedItems.length === 0) {
        blockedItems.push({ proposalId: input.proposalId ?? "batch", reason: "未找到对应的本作品二稿备份快照，拒绝撤回" });
      }
      return;
    }

    const { payload: snapshotPayload, entries: persistedEntries, undoneProposalIds } = parsedSnapshot;
    const persistedByProposalId = new Map(persistedEntries.map((e) => [e.proposalId, e]));
    const undoneSet = new Set(undoneProposalIds);
    const requestedProposalIds = new Set(input.receipt.entries.map((e) => e.proposalId));

    let targets: PersistedSecondDraftUndoEntry[];
    if (input.proposalId) {
      targets = persistedEntries.filter((e) => e.proposalId === input.proposalId);
      if (targets.length === 0) {
        blockedItems.push({ proposalId: input.proposalId, reason: "备份快照中不存在该条修改记录" });
        return;
      }
    } else {
      for (const entry of requestedTargets) {
        if (!persistedByProposalId.has(entry.proposalId)) {
          blockedItems.push({ proposalId: entry.proposalId, reason: "备份快照中不存在该条修改记录" });
        }
      }
      targets = [...persistedEntries]
        .reverse()
        .filter((e) => requestedProposalIds.has(e.proposalId));
    }

    for (const entry of targets) {
      if (undoneSet.has(entry.proposalId)) {
        // Idempotently skip proposals already undone via this snapshot (e.g. single undo followed by batch undo or duplicate submit)
        continue;
      }
      const ch = await tx.chapter.findFirst({
        where: { id: entry.chapterId, novelId: expectedNovelId },
        select: { id: true, content: true, authorProvenance: true },
      });
      if (!ch) {
        blockedItems.push({ proposalId: entry.proposalId, reason: "章节不存在或不属于当前作品" });
        continue;
      }
      if (ch.authorProvenance === "human_locked") {
        blockedItems.push({ proposalId: entry.proposalId, reason: "章节已被作者锁定，请先解锁再撤回" });
        continue;
      }
      const currentHash = computeProseHash(ch.content);
      if (currentHash !== entry.afterContentHash) {
        blockedItems.push({
          proposalId: entry.proposalId,
          reason: `章节在应用后又发生了新修改（当前哈希 ${currentHash} != 应用后哈希 ${entry.afterContentHash}），拒绝盲目覆盖`,
        });
        continue;
      }
      await tx.chapter.update({
        where: { id: entry.chapterId },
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
      restoredProposalIds.push(entry.proposalId);
      undoneSet.add(entry.proposalId);
    }

    if (restoredProposalIds.length > 0) {
      snapshotPayload.secondDraftUndoneProposalIds = Array.from(undoneSet);
      await tx.novelSnapshot.update({
        where: { id: snapshotRow.id },
        data: { snapshotData: JSON.stringify(snapshotPayload) },
      });
    }
  });

  return { restoredProposalIds, blockedItems };
}
