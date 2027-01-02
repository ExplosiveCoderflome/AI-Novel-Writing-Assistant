import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  SecondDraftEnqueueIssueInput,
  SecondDraftEnqueueIssueResult,
  SecondDraftPassType,
  SecondDraftPendingSession,
  SecondDraftPlan,
  SecondDraftProposalItem,
  SecondDraftProposalStatus,
  SecondDraftSessionView,
  SecondDraftUndoEntry,
  SecondDraftUndoReceipt,
  SecondDraftUndoReceiptSummary,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";
import { computeExactProseHash, computeProseHash } from "../context";
import { verifyExactQuoteInProse } from "../reader";

export const SECOND_DRAFT_SESSION_TRIGGER = "second_draft_session";
export const SECOND_DRAFT_APPLY_TRIGGER = "second_draft_apply";
const MAX_UNDOABLE_RECEIPTS = 12;
const MAX_LINKED_STATUS_RETRIES = 2;

interface StoredSessionPayload {
  kind?: string;
  session?: SecondDraftPendingSession;
  [key: string]: unknown;
}

interface StoredApplyUndoPayload {
  secondDraftUndoEntries?: Array<SecondDraftUndoEntry & Record<string, unknown>>;
  secondDraftUndoneProposalIds?: string[];
  secondDraftUndoReceiptMeta?: {
    receiptId?: string;
    appliedAt?: string;
  };
  [key: string]: unknown;
}

const CORE_CHAIN_PASSES: SecondDraftPassType[] = ["continuity", "structure", "language"];

function parseSessionPayload(snapshotData: string): SecondDraftPendingSession | null {
  try {
    const parsed = JSON.parse(snapshotData) as StoredSessionPayload;
    const session = parsed?.session;
    if (!session || typeof session !== "object" || !session.plan || typeof session.plan !== "object") {
      return null;
    }
    if (typeof session.sessionId !== "string" || typeof session.novelId !== "string") {
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function parseUndoReceiptFromSnapshot(input: {
  novelId: string;
  snapshotId: string;
  snapshotData: string;
  createdAt: Date;
}): SecondDraftUndoReceipt | null {
  try {
    const parsed = JSON.parse(input.snapshotData) as StoredApplyUndoPayload;
    if (!parsed || !Array.isArray(parsed.secondDraftUndoEntries) || parsed.secondDraftUndoEntries.length === 0) {
      return null;
    }
    const undone = new Set(
      Array.isArray(parsed.secondDraftUndoneProposalIds)
        ? parsed.secondDraftUndoneProposalIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        : [],
    );
    const remaining = parsed.secondDraftUndoEntries
      .filter((entry) => entry && typeof entry.proposalId === "string" && !undone.has(entry.proposalId))
      .map((entry) => ({
        proposalId: entry.proposalId,
        chapterId: entry.chapterId,
        chapterOrder: entry.chapterOrder,
        beforeContent: typeof entry.beforeContent === "string" ? entry.beforeContent : "",
        afterContent: typeof entry.afterContent === "string" ? entry.afterContent : "",
        beforeContentHash: typeof entry.beforeContentHash === "string" ? entry.beforeContentHash : "",
        afterContentHash: typeof entry.afterContentHash === "string" ? entry.afterContentHash : "",
      }));
    if (remaining.length === 0) {
      return null;
    }
    const receiptId = parsed.secondDraftUndoReceiptMeta?.receiptId?.trim()
      || `sd-undo-${input.snapshotId.slice(0, 8)}`;
    const appliedAt = parsed.secondDraftUndoReceiptMeta?.appliedAt?.trim()
      || input.createdAt.toISOString();
    return {
      receiptId,
      novelId: input.novelId,
      snapshotId: input.snapshotId,
      appliedAt,
      entries: remaining,
    };
  } catch {
    return null;
  }
}

function toUndoReceiptSummary(
  receipt: SecondDraftUndoReceipt,
  createdAt: Date,
): SecondDraftUndoReceiptSummary {
  const affectedChapterOrders = Array.from(new Set(receipt.entries.map((entry) => entry.chapterOrder)))
    .sort((left, right) => left - right);
  return {
    receiptId: receipt.receiptId,
    novelId: receipt.novelId,
    snapshotId: receipt.snapshotId,
    appliedAt: receipt.appliedAt,
    createdAt: createdAt.toISOString(),
    chapterCount: affectedChapterOrders.length,
    affectedChapterOrders,
    entries: receipt.entries.map((entry) => ({
      proposalId: entry.proposalId,
      chapterId: entry.chapterId,
      chapterOrder: entry.chapterOrder,
      beforeContentHash: entry.beforeContentHash,
      afterContentHash: entry.afterContentHash,
    })),
  };
}

function applicationState(payload: StoredApplyUndoPayload, proposalId: string): "adopted" | "undone" | "unavailable" {
  if (!payload.secondDraftUndoEntries?.some((entry) => entry.proposalId === proposalId)) return "unavailable";
  return payload.secondDraftUndoneProposalIds?.includes(proposalId) ? "undone" : "adopted";
}

/** Read only the scoped, explicitly referenced receipts. Do not infer undos from the recent session list. */
export async function getSecondDraftApplicationStates(
  novelId: string, applications: ReadonlyArray<{ snapshotId: string; proposalId: string }>,
) {
  // A proposal only identifies an entry within its own receipt.
  const states = new Map<string, Map<string, ReturnType<typeof applicationState>>>();
  for (const { snapshotId, proposalId } of applications) {
    if (!states.has(snapshotId)) states.set(snapshotId, new Map());
    states.get(snapshotId)!.set(proposalId, "unavailable");
  }
  if (!states.size) return states;
  const rows = await prisma.novelSnapshot.findMany({
    where: { novelId, id: { in: [...states.keys()] }, triggerType: SECOND_DRAFT_APPLY_TRIGGER },
    select: { id: true, snapshotData: true },
  });
  for (const row of rows) {
    const entries = states.get(row.id)!;
    const payload = JSON.parse(row.snapshotData) as StoredApplyUndoPayload;
    for (const proposalId of entries.keys()) entries.set(proposalId, applicationState(payload, proposalId));
  }
  return states;
}

/** Read only the original, uniquely located replacement from a surviving audition receipt. */
export async function getRetainedSceneEdit(novelId: string, snapshotId: string, proposalId: string, replacement: string) {
  const row = await prisma.novelSnapshot.findFirst({
    where: { novelId, id: snapshotId, triggerType: SECOND_DRAFT_APPLY_TRIGGER },
    select: { snapshotData: true, createdAt: true },
  });
  if (!row || !replacement.trim()) return;
  const receipt = parseUndoReceiptFromSnapshot({ novelId, snapshotId, ...row });
  const entry = receipt?.entries.find((item) => item.proposalId === proposalId);
  if (!entry) return;
  const { beforeContent, afterContent, chapterOrder } = entry;
  const start = afterContent.indexOf(replacement);
  if (start < 0 || afterContent.lastIndexOf(replacement) !== start) return;
  const left = afterContent.slice(0, start);
  const right = afterContent.slice(start + replacement.length);
  if (!beforeContent.startsWith(left) || !beforeContent.endsWith(right)
    || beforeContent.length <= left.length + right.length) return;
  const original = beforeContent.slice(start, beforeContent.length - right.length);
  if (!original.trim() || original === replacement) return;
  return { original, chapterOrder, digest: computeExactProseHash(row.snapshotData) };
}

/** Project one recorded adoption, including an undo made outside its original source page. */
export async function getSecondDraftApplication(novelId: string, snapshotId: string, proposalId: string) {
  const row = await prisma.novelSnapshot.findFirst({
    where: { novelId, id: snapshotId, triggerType: SECOND_DRAFT_APPLY_TRIGGER },
    select: { snapshotData: true, createdAt: true },
  });
  if (!row) return { state: "unavailable" as const };
  const payload = JSON.parse(row.snapshotData) as StoredApplyUndoPayload;
  const state = applicationState(payload, proposalId);
  if (state !== "adopted") return { state } as const;
  const receipt = parseUndoReceiptFromSnapshot({ novelId, snapshotId, ...row });
  if (!receipt) return { state: "unavailable" as const };
  return { state: "adopted" as const, receipt: toUndoReceiptSummary(receipt, row.createdAt) };
}

export function deriveNextPassHint(input: {
  completedPasses: readonly SecondDraftPassType[];
  lastPassesExecuted: readonly SecondDraftPassType[];
}): SecondDraftPassType[] | null {
  const completed = new Set(input.completedPasses);
  for (const pass of input.lastPassesExecuted) {
    completed.add(pass);
  }
  const remaining = CORE_CHAIN_PASSES.filter((pass) => !completed.has(pass));
  return remaining.length > 0 ? remaining : null;
}

/**
 * Persists (or replaces) the novel's pending second-draft plan session so refresh/restart can resume.
 */
export async function persistSecondDraftPendingSession(input: {
  novelId: string;
  plan: SecondDraftPlan;
  excludedProposalIds?: string[];
  proposalStatuses?: Record<string, SecondDraftProposalStatus>;
  fromChapterOrder?: number | null;
  toChapterOrder?: number | null;
  selectedPasses?: SecondDraftPassType[];
  completedPasses?: SecondDraftPassType[];
  nextPassHint?: SecondDraftPassType[] | null;
  sessionId?: string;
}): Promise<SecondDraftPendingSession> {
  const novel = await prisma.novel.findUnique({ where: { id: input.novelId }, select: { id: true } });
  if (!novel) {
    throw new AppError("作品不存在", 404, { uiMessage: { key: "serviceErrors:secondDraftNovelNotFound" } });
  }

  const excludedProposalIds = Array.from(new Set(input.excludedProposalIds ?? []));
  const proposalStatuses: Record<string, SecondDraftProposalStatus> = { ...(input.proposalStatuses ?? {}) };
  for (const proposal of input.plan.proposals) {
    if (!proposalStatuses[proposal.proposalId]) {
      proposalStatuses[proposal.proposalId] = proposal.status ?? "pending";
    }
  }
  for (const excludedId of excludedProposalIds) {
    if (proposalStatuses[excludedId] === "pending") {
      proposalStatuses[excludedId] = "skipped";
    }
  }

  const session: SecondDraftPendingSession = {
    sessionId: input.sessionId?.trim() || `sd-session-${randomUUID().slice(0, 8)}`,
    novelId: input.novelId,
    plan: {
      ...input.plan,
      proposals: input.plan.proposals.map((proposal) => ({
        ...proposal,
        status: proposalStatuses[proposal.proposalId] ?? proposal.status,
      })),
    },
    excludedProposalIds,
    proposalStatuses,
    fromChapterOrder: input.fromChapterOrder ?? null,
    toChapterOrder: input.toChapterOrder ?? null,
    selectedPasses: input.selectedPasses?.length ? input.selectedPasses : input.plan.passesExecuted,
    completedPasses: input.completedPasses ?? [],
    nextPassHint: input.nextPassHint ?? null,
    updatedAt: new Date().toISOString(),
  };

  const payload: StoredSessionPayload = {
    kind: SECOND_DRAFT_SESSION_TRIGGER,
    session,
  };

  await withSqliteRetry(
    () => prisma.$transaction(async (tx) => {
      const existing = await tx.novelSnapshot.findMany({
        where: { novelId: input.novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (existing.length > 0) {
        await tx.novelSnapshot.update({
          where: { id: existing[0].id },
          data: {
            label: `second-draft-session:${session.plan.planId}`,
            snapshotData: JSON.stringify(payload),
          },
        });
        if (existing.length > 1) {
          await tx.novelSnapshot.deleteMany({
            where: { id: { in: existing.slice(1).map((row) => row.id) } },
          });
        }
        return;
      }
      await tx.novelSnapshot.create({
        data: {
          novelId: input.novelId,
          triggerType: SECOND_DRAFT_SESSION_TRIGGER,
          label: `second-draft-session:${session.plan.planId}`,
          snapshotData: JSON.stringify(payload),
        },
      });
    }),
    { label: "secondDraft.persistSession" },
  );

  return session;
}

export interface SecondDraftSessionConcurrencyGuard {
  expectedSessionId?: string;
  expectedPlanId?: string;
  expectedUpdatedAt?: string;
}

function throwSessionStaleConflict(message: string): never {
  throw new AppError(message, 409, undefined, {
    uiMessage: { key: "serviceErrors:secondDraftSessionStaleConflict" },
  });
}

function nextSessionTimestamp(previous: string): string {
  const prior = Date.parse(previous);
  return new Date(Number.isFinite(prior) ? Math.max(Date.now(), prior + 1) : Date.now()).toISOString();
}

function assertSessionMatchesGuard(
  current: SecondDraftPendingSession,
  guard?: SecondDraftSessionConcurrencyGuard,
): void {
  if (guard?.expectedSessionId && current.sessionId !== guard.expectedSessionId) {
    throwSessionStaleConflict("二稿会话已在其他窗口更新，请刷新后核对最新计划再提交。");
  }
  if (guard?.expectedPlanId && current.plan.planId !== guard.expectedPlanId) {
    throwSessionStaleConflict("当前二稿计划已被新计划替换，请刷新后核对最新计划再提交。");
  }
  if (guard?.expectedUpdatedAt && current.updatedAt !== guard.expectedUpdatedAt) {
    throwSessionStaleConflict("二稿会话在提交前已发生变更，请刷新后重试。");
  }
}

function assertProposalIdsBelongToPlan(
  plan: SecondDraftPlan,
  ids: readonly string[],
): void {
  if (ids.length === 0) return;
  const validIds = new Set(plan.proposals.map((proposal) => proposal.proposalId));
  const invalid = ids.filter((id) => !validIds.has(id));
  if (invalid.length > 0) {
    throwSessionStaleConflict(
      `提交的建议项（${invalid.slice(0, 3).join(", ")}）不属于当前二稿计划，会话可能已在其他窗口刷新。`,
    );
  }
}

/**
 * Updates exclusion checkboxes / per-item statuses on the pending session without regenerating the plan.
 * Enforces optimistic session/plan/version binding and strict proposal membership validation so an
 * older browser tab can NEVER overwrite exclusions or statuses of a newer session.
 */
export async function updateSecondDraftPendingSession(input: {
  novelId: string;
  excludedProposalIds?: string[];
  proposalStatuses?: Record<string, SecondDraftProposalStatus>;
  clearSession?: boolean;
  expectedSessionId?: string;
  expectedPlanId?: string;
  expectedUpdatedAt?: string;
}): Promise<SecondDraftPendingSession | null> {
  return withSqliteRetry(
    () => prisma.$transaction(async (tx) => {
      const existing = await tx.novelSnapshot.findFirst({
        where: { novelId: input.novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
        orderBy: { createdAt: "desc" },
        select: { id: true, snapshotData: true },
      });
      if (!existing) {
        if (input.expectedSessionId || input.expectedPlanId || input.expectedUpdatedAt) {
          throwSessionStaleConflict("二稿会话已失效或已被清空，请刷新后重试。");
        }
        return null;
      }

      const current = parseSessionPayload(existing.snapshotData);
      if (!current || current.novelId !== input.novelId) {
        return null;
      }

      assertSessionMatchesGuard(current, input);

      if (input.clearSession) {
        const deleted = await tx.novelSnapshot.deleteMany({
          where: {
            id: existing.id,
            novelId: input.novelId,
            snapshotData: existing.snapshotData,
          },
        });
        if (deleted.count !== 1) {
          throwSessionStaleConflict("二稿会话在清空前发生并发更新，请刷新后重试。");
        }
        return null;
      }

      const incomingProposalIds = [
        ...(input.excludedProposalIds ?? []),
        ...Object.keys(input.proposalStatuses ?? {}),
      ];
      assertProposalIdsBelongToPlan(current.plan, incomingProposalIds);

      const excludedProposalIds = input.excludedProposalIds
        ? Array.from(new Set(input.excludedProposalIds))
        : current.excludedProposalIds;
      const proposalStatuses: Record<string, SecondDraftProposalStatus> = {
        ...current.proposalStatuses,
        ...(input.proposalStatuses ?? {}),
      };
      for (const proposal of current.plan.proposals) {
        if (excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "pending") {
          proposalStatuses[proposal.proposalId] = "skipped";
        }
        if (!excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "skipped") {
          proposalStatuses[proposal.proposalId] = "pending";
        }
      }

      const nextSession: SecondDraftPendingSession = {
        ...current,
        plan: {
          ...current.plan,
          proposals: current.plan.proposals.map((proposal) => ({
            ...proposal,
            status: proposalStatuses[proposal.proposalId] ?? proposal.status,
          })),
        },
        excludedProposalIds,
        proposalStatuses,
        updatedAt: nextSessionTimestamp(current.updatedAt),
      };
      const payload: StoredSessionPayload = {
        kind: SECOND_DRAFT_SESSION_TRIGGER,
        session: nextSession,
      };
      const updated = await tx.novelSnapshot.updateMany({
        where: {
          id: existing.id,
          novelId: input.novelId,
          snapshotData: existing.snapshotData,
        },
        data: {
          label: `second-draft-session:${nextSession.plan.planId}`,
          snapshotData: JSON.stringify(payload),
        },
      });
      if (updated.count !== 1) {
        throwSessionStaleConflict("二稿会话在保存期间发生并发更新，已拒绝覆盖最新选择。");
      }
      return nextSession;
    }),
    { label: "secondDraft.updateSession" },
  );
}

export async function clearSecondDraftPendingSession(
  novelId: string,
  guard?: SecondDraftSessionConcurrencyGuard,
): Promise<void> {
  if (!guard?.expectedSessionId && !guard?.expectedPlanId && !guard?.expectedUpdatedAt) {
    await prisma.novelSnapshot.deleteMany({
      where: { novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
    });
    return;
  }
  await updateSecondDraftPendingSession({
    novelId,
    clearSession: true,
    ...guard,
  });
}

export async function readSecondDraftPendingSession(novelId: string): Promise<SecondDraftPendingSession | null> {
  const row = await prisma.novelSnapshot.findFirst({
    where: { novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
    orderBy: { createdAt: "desc" },
    select: { snapshotData: true },
  });
  if (!row) return null;
  const session = parseSessionPayload(row.snapshotData);
  return session?.novelId === novelId ? session : null;
}

/**
 * Lists recent undoable second-draft / safe-rewrite receipts reconstructed from `second_draft_apply` snapshots.
 */
export async function listSecondDraftUndoableReceipts(
  novelId: string,
  options?: { limit?: number },
): Promise<SecondDraftUndoReceiptSummary[]> {
  const limit = Math.max(1, Math.min(options?.limit ?? MAX_UNDOABLE_RECEIPTS, 30));
  const rows = await prisma.novelSnapshot.findMany({
    where: { novelId, triggerType: SECOND_DRAFT_APPLY_TRIGGER },
    orderBy: { createdAt: "desc" },
    take: limit * 2,
    select: { id: true, snapshotData: true, createdAt: true },
  });
  const receipts: SecondDraftUndoReceiptSummary[] = [];
  for (const row of rows) {
    const receipt = parseUndoReceiptFromSnapshot({
      novelId,
      snapshotId: row.id,
      snapshotData: row.snapshotData,
      createdAt: row.createdAt,
    });
    if (receipt) {
      receipts.push(toUndoReceiptSummary(receipt, row.createdAt));
    }
    if (receipts.length >= limit) {
      break;
    }
  }
  return receipts;
}

export async function getSecondDraftSessionView(novelId: string): Promise<SecondDraftSessionView> {
  const novel = await prisma.novel.findUnique({ where: { id: novelId }, select: { id: true } });
  if (!novel) {
    throw new AppError("作品不存在", 404, { uiMessage: { key: "serviceErrors:secondDraftNovelNotFound" } });
  }
  const [pendingSession, undoableReceipts] = await Promise.all([
    readSecondDraftPendingSession(novelId),
    listSecondDraftUndoableReceipts(novelId),
  ]);
  return { pendingSession, undoableReceipts };
}

/**
 * After a successful apply, mark accepted/skipped items and compute the next multi-pass hint.
 */
interface RecordApplyInput {
  novelId: string;
  plan: SecondDraftPlan | null;
  appliedIds: string[];
  skippedIds: string[];
  fromChapterOrder?: number | null;
  toChapterOrder?: number | null;
  expectedSessionId?: string;
  expectedPlanId?: string;
  expectedUpdatedAt?: string;
  selected?: readonly SecondDraftProposalItem[];
}

export async function recordSecondDraftApplyOnSession(input: RecordApplyInput): Promise<SecondDraftPendingSession | null> {
  return withSqliteRetry(
    () => prisma.$transaction((tx) => recordSecondDraftApplyInTx(tx, input)),
    { label: "secondDraft.recordApplyOnSession" },
  );
}

export async function recordSecondDraftApplyInTx(
  tx: Prisma.TransactionClient,
  input: RecordApplyInput,
): Promise<SecondDraftPendingSession | null> {
  const existing = await tx.novelSnapshot.findFirst({
    where: { novelId: input.novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
    orderBy: { createdAt: "desc" },
    select: { id: true, snapshotData: true },
  });
  const parsed = existing ? parseSessionPayload(existing.snapshotData) : null;
  const current = parsed?.novelId === input.novelId ? parsed : null;

  if (input.selected && new Set(input.selected.map((item) => item.proposalId)).size !== input.selected.length) {
    throwSessionStaleConflict("同一项建议不能重复采纳，请刷新后重试。");
  }
  const boundToPlan = input.expectedSessionId || input.expectedPlanId || input.expectedUpdatedAt
    || input.selected?.some((proposal) => proposal.source === "second_draft_scan");
  if (boundToPlan) {
    if (!current) throwSessionStaleConflict("二稿计划已清空，请重新查看建议。");
    assertSessionMatchesGuard(current, input);
    assertProposalIdsBelongToPlan(current.plan, [...input.appliedIds, ...input.skippedIds]);
  }
  if (current) {
    const originals = new Map(current.plan.proposals.map((item) => [item.proposalId, item]));
    for (const item of input.selected ?? []) {
      const original = originals.get(item.proposalId);
      if (!original && !boundToPlan) continue;
      if (!original || (current.proposalStatuses[item.proposalId] ?? original.status) !== "pending"
        || current.excludedProposalIds.includes(item.proposalId)
        || item.chapterId !== original.chapterId || item.chapterOrder !== original.chapterOrder
        || item.sourceContentHash !== original.sourceContentHash
        || item.sourceExactContentHash !== original.sourceExactContentHash
        || item.isWholeChapterRewrite !== original.isWholeChapterRewrite
        || item.targetQuote !== original.targetQuote || item.replacementText !== original.replacementText) {
        throwSessionStaleConflict("建议或选择已改变，请刷新后确认。");
      }
    }
    if (!input.plan && input.appliedIds.some((id) => !originals.has(id))) return current;
  }

  const plan = input.plan ?? current?.plan ?? null;
  if (!plan) {
    return current;
  }

  const validPlanIds = new Set(plan.proposals.map((p) => p.proposalId));
  const filteredSkippedIds = input.skippedIds.filter((id) => validPlanIds.has(id));
  const filteredAppliedIds = input.appliedIds.filter((id) => validPlanIds.has(id));

  const proposalStatuses: Record<string, SecondDraftProposalStatus> = {
    ...(current?.proposalStatuses ?? {}),
  };
  for (const proposal of plan.proposals) {
    if (!proposalStatuses[proposal.proposalId]) {
      proposalStatuses[proposal.proposalId] = proposal.status ?? "pending";
    }
  }
  for (const id of filteredSkippedIds) {
    proposalStatuses[id] = "skipped";
  }
  for (const id of filteredAppliedIds) {
    proposalStatuses[id] = "accepted";
  }

  const completedPasses = Array.from(new Set([
    ...(current?.completedPasses ?? []),
    ...plan.passesExecuted,
  ]));
  const nextPassHint = filteredAppliedIds.length > 0
    ? deriveNextPassHint({
      completedPasses,
      lastPassesExecuted: plan.passesExecuted,
    })
    : (current?.nextPassHint ?? null);

  const allSettled = plan.proposals.every((proposal) => {
    const status = proposalStatuses[proposal.proposalId] ?? proposal.status;
    return status === "accepted" || status === "confirmed_keep" || status === "skipped" || status === "rejected" || status === "stale";
  });

  if (allSettled && !nextPassHint) {
    if (existing) {
      const deleted = await tx.novelSnapshot.deleteMany({
        where: {
          id: existing.id,
          novelId: input.novelId,
          snapshotData: existing.snapshotData,
        },
      });
      if (deleted.count !== 1) {
        throwSessionStaleConflict("采纳期间二稿会话已更新，请刷新后核对。");
      }
    }
    return null;
  }

  const excludedProposalIds = Array.from(new Set(
    filteredSkippedIds.length
      ? filteredSkippedIds
      : (current?.excludedProposalIds ?? []),
  ));
  for (const excludedId of excludedProposalIds) {
    if (proposalStatuses[excludedId] === "pending") {
      proposalStatuses[excludedId] = "skipped";
    }
  }

  const nextSession: SecondDraftPendingSession = {
    sessionId: current?.sessionId?.trim() || `sd-session-${randomUUID().slice(0, 8)}`,
    novelId: input.novelId,
    plan: {
      ...plan,
      proposals: plan.proposals.map((proposal) => ({
        ...proposal,
        status: proposalStatuses[proposal.proposalId] ?? proposal.status,
      })),
    },
    excludedProposalIds,
    proposalStatuses,
    fromChapterOrder: input.fromChapterOrder ?? current?.fromChapterOrder ?? null,
    toChapterOrder: input.toChapterOrder ?? current?.toChapterOrder ?? null,
    selectedPasses: current?.selectedPasses?.length ? current.selectedPasses : plan.passesExecuted,
    completedPasses,
    nextPassHint,
    updatedAt: current ? nextSessionTimestamp(current.updatedAt) : new Date().toISOString(),
  };
  const payload: StoredSessionPayload = {
    kind: SECOND_DRAFT_SESSION_TRIGGER,
    session: nextSession,
  };

  if (existing) {
    const updated = await tx.novelSnapshot.updateMany({
      where: {
        id: existing.id,
        novelId: input.novelId,
        snapshotData: existing.snapshotData,
      },
      data: {
        label: `second-draft-session:${nextSession.plan.planId}`,
        snapshotData: JSON.stringify(payload),
      },
    });
    if (updated.count !== 1) {
      throwSessionStaleConflict("采纳期间二稿会话已更新，请刷新后核对。");
    }
    return nextSession;
  }

  await tx.novelSnapshot.create({
    data: {
      novelId: input.novelId,
      triggerType: SECOND_DRAFT_SESSION_TRIGGER,
      label: `second-draft-session:${nextSession.plan.planId}`,
      snapshotData: JSON.stringify(payload),
    },
  });
  return nextSession;
}

/**
 * Enqueues a revision issue from Independent Reader, Focused Review, or another diagnostic source
 * directly into the novel's single authoritative SecondDraftPendingSession without overwriting any
 * existing multi-chapter revision plan. Deduplicates by (chapterId, source, reason, targetQuote).
 */
export async function enqueueRevisionIssueIntoSecondDraftSession(input: {
  novelId: string;
  issue: SecondDraftEnqueueIssueInput;
}): Promise<SecondDraftEnqueueIssueResult> {
  const { novelId, issue } = input;
  const chapter = await prisma.chapter.findFirst({
    where: issue.chapterId
      ? { id: issue.chapterId, novelId }
      : { novelId, order: issue.chapterOrder },
    select: { id: true, order: true, title: true, content: true },
  });
  if (!chapter) {
    throw new AppError("目标章节不存在", 404, {
      uiMessage: { key: "serviceErrors:secondDraftChapterNotFound" },
    });
  }
  const prose = chapter.content ?? "";
  const trimmedQuote = issue.targetQuote?.trim() ?? "";
  const trimmedReplacement = issue.replacementText?.trim() ?? "";
  const verified = trimmedQuote && prose.trim()
    ? verifyExactQuoteInProse({
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      prose,
      exactQuote: trimmedQuote,
    })
    : null;

  const affectedChapterOrders = Array.from(
    new Set((issue.affectedChapterOrders?.length ? issue.affectedChapterOrders : [chapter.order]).filter((n) => Number.isInteger(n) && n >= 1)),
  ).sort((a, b) => a - b);

  const newProposal: SecondDraftProposalItem = {
    proposalId: `sd-issue-${randomUUID().slice(0, 8)}`,
    pass: issue.pass ?? "structure",
    priority: issue.priority ?? "p1",
    chapterId: chapter.id,
    chapterOrder: chapter.order,
    chapterTitle: chapter.title,
    sourceContentHash: computeProseHash(prose),
    sourceExactContentHash: computeExactProseHash(prose),
    isWholeChapterRewrite: false,
    targetQuote: verified?.verified ? trimmedQuote : trimmedQuote,
    replacementText: trimmedReplacement,
    quoteVerified: Boolean(verified?.verified),
    quoteOccurrencesCount: verified?.verified ? verified.occurrences.length : 0,
    reason: issue.reason.trim(),
    impactWarning: issue.impactWarning?.trim() || null,
    dependsOnChapterOrders: affectedChapterOrders.filter((order) => order !== chapter.order),
    status: "pending",
    source: issue.source,
    handoff: {
      source: issue.source,
      readerFeedback: issue.readerFeedback?.trim() || null,
      keepFacts: (issue.keepFacts ?? []).map((f) => f.trim()).filter(Boolean),
      affectedChapterOrders,
    },
  };

  return withSqliteRetry(
    () => prisma.$transaction(async (tx) => {
      const existing = await tx.novelSnapshot.findFirst({
        where: { novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
        orderBy: { createdAt: "desc" },
        select: { id: true, snapshotData: true },
      });
      const current = existing ? parseSessionPayload(existing.snapshotData) : null;
      const now = new Date().toISOString();

      if (current && current.novelId === novelId) {
        const duplicate = current.plan.proposals.find((item) => {
          const status = current.proposalStatuses[item.proposalId] ?? item.status;
          const active = status === "pending" || status === "handed_off" || status === "modified_unverified";
          return active
            && item.chapterId === newProposal.chapterId
            && (item.source ?? "second_draft_scan") === newProposal.source
            && item.reason.trim() === newProposal.reason
            && item.targetQuote.trim() === newProposal.targetQuote;
        });
        if (duplicate) {
          return { session: current, proposal: duplicate, deduplicated: true };
        }

        const nextProposals = [newProposal, ...current.plan.proposals];
        const nextStatuses: Record<string, SecondDraftProposalStatus> = {
          ...current.proposalStatuses,
          [newProposal.proposalId]: "pending",
        };
        const nextSession: SecondDraftPendingSession = {
          ...current,
          plan: {
            ...current.plan,
            proposals: nextProposals,
          },
          proposalStatuses: nextStatuses,
          fromChapterOrder: current.fromChapterOrder !== null
            ? Math.min(current.fromChapterOrder, chapter.order)
            : chapter.order,
          toChapterOrder: current.toChapterOrder !== null
            ? Math.max(current.toChapterOrder, chapter.order)
            : chapter.order,
          updatedAt: now,
        };
        const payload: StoredSessionPayload = {
          kind: SECOND_DRAFT_SESSION_TRIGGER,
          session: nextSession,
        };
        const updated = await tx.novelSnapshot.updateMany({
          where: { id: existing!.id, novelId, snapshotData: existing!.snapshotData },
          data: {
            label: `second-draft-session:${nextSession.plan.planId}`,
            snapshotData: JSON.stringify(payload),
          },
        });
        if (updated.count !== 1) {
          throwSessionStaleConflict("二稿会话在加入问题期间发生并发更新，请重试。");
        }
        return { session: nextSession, proposal: newProposal, deduplicated: false };
      }

      const freshPlan: SecondDraftPlan = {
        planId: `sd-plan-${randomUUID().slice(0, 8)}`,
        novelId,
        summary: "已汇入待处理的精修问题清单，可逐条进入章节精修或转交改书助手。",
        summaryUiMessage: { key: "serviceErrors:secondDraftEnqueuedIssuePlanSummary" },
        passesExecuted: [newProposal.pass],
        skippedPasses: [],
        proposals: [newProposal],
        rejectedUnverifiedCount: 0,
        createdAt: now,
      };
      const freshSession: SecondDraftPendingSession = {
        sessionId: `sd-session-${randomUUID().slice(0, 8)}`,
        novelId,
        plan: freshPlan,
        excludedProposalIds: [],
        proposalStatuses: { [newProposal.proposalId]: "pending" },
        fromChapterOrder: chapter.order,
        toChapterOrder: chapter.order,
        selectedPasses: [newProposal.pass],
        completedPasses: [],
        nextPassHint: null,
        updatedAt: now,
      };
      await tx.novelSnapshot.create({
        data: {
          novelId,
          triggerType: SECOND_DRAFT_SESSION_TRIGGER,
          label: `second-draft-session:${freshPlan.planId}`,
          snapshotData: JSON.stringify({
            kind: SECOND_DRAFT_SESSION_TRIGGER,
            session: freshSession,
          } satisfies StoredSessionPayload),
        },
      });
      return { session: freshSession, proposal: newProposal, deduplicated: false };
    }),
    { label: "secondDraft.enqueueIssue" },
  );
}

/**
 * Transitions open (`pending` / `handed_off`) revision issues on a chapter to `modified_unverified`
 * inside an existing transaction whenever chapter prose changes through any non-undo write path
 * (inline reader edit, chapter editor save, book-edit prose adoption, or whole-chapter safe rewrite).
 * Never overwrites `accepted`, `rejected`, `skipped`, `confirmed_keep`, or `stale` statuses, and
 * skips proposals whose baseline hash already matches `newContent`.
 */
export async function markSecondDraftChapterProposalsModifiedUnverifiedInTx(
  tx: Prisma.TransactionClient,
  input: {
    novelId: string;
    chapterId: string;
    newContent: string;
    excludeProposalIds?: string[];
    /** When true, only transitions external / non-second_draft_scan issues (keeps remaining scan items eligible for partial batch apply). */
    externalOnly?: boolean;
  },
): Promise<{ updatedProposalIds: string[] }> {
  const scope = { novelId: input.novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER };
  const readLatest = () => tx.novelSnapshot.findFirst({
    where: scope,
    orderBy: { createdAt: "desc" },
    select: { id: true, snapshotData: true },
  });
  let existing = await readLatest();
  let current = existing && parseSessionPayload(existing.snapshotData);
  if (!existing || !current || current.novelId !== input.novelId) {
    return { updatedProposalIds: [] };
  }

  const excludedSet = new Set(input.excludeProposalIds ?? []);
  const nextHash = computeProseHash(input.newContent);
  const nextExactHash = computeExactProseHash(input.newContent);
  const guard = { expectedSessionId: current.sessionId, expectedPlanId: current.plan.planId };

  // Only recompute the derived status patch. Never replay the chapter write or
  // rebase an author's explicit apply/undo decision onto a newer version.
  for (let attempt = 0; attempt <= MAX_LINKED_STATUS_RETRIES; attempt++) {
    const updatedProposalIds: string[] = [];
    const nextStatuses: Record<string, SecondDraftProposalStatus> = { ...current.proposalStatuses };

    for (const proposal of current.plan.proposals) {
      if (proposal.chapterId !== input.chapterId) continue;
      if (excludedSet.has(proposal.proposalId)) continue;
      if (input.externalOnly && (!proposal.source || proposal.source === "second_draft_scan")) continue;
      const status = current.proposalStatuses[proposal.proposalId] ?? proposal.status;
      if (status !== "pending" && status !== "handed_off") continue;
      const unchangedByExact = Boolean(proposal.sourceExactContentHash)
        && proposal.sourceExactContentHash === nextExactHash;
      const unchangedByNormalized = !proposal.sourceExactContentHash
        && Boolean(proposal.sourceContentHash)
        && proposal.sourceContentHash === nextHash;
      if (unchangedByExact || unchangedByNormalized) continue;
      nextStatuses[proposal.proposalId] = "modified_unverified";
      updatedProposalIds.push(proposal.proposalId);
    }

    if (updatedProposalIds.length === 0) {
      return { updatedProposalIds: [] };
    }

    const nextSession: SecondDraftPendingSession = {
      ...current,
      plan: {
        ...current.plan,
        proposals: current.plan.proposals.map((proposal) => ({
          ...proposal,
          status: nextStatuses[proposal.proposalId] ?? proposal.status,
        })),
      },
      proposalStatuses: nextStatuses,
      updatedAt: nextSessionTimestamp(current.updatedAt),
    };

    const payload: StoredSessionPayload = {
      kind: SECOND_DRAFT_SESSION_TRIGGER,
      session: nextSession,
    };
    const updated = await tx.novelSnapshot.updateMany({
      where: { ...scope, id: existing.id, snapshotData: existing.snapshotData },
      data: {
        label: `second-draft-session:${nextSession.plan.planId}`,
        snapshotData: JSON.stringify(payload),
      },
    });
    if (updated.count === 1) return { updatedProposalIds };
    if (updated.count !== 0) throwSessionStaleConflict("关联的二稿记录异常，请核对最新建议。");
    if (attempt === MAX_LINKED_STATUS_RETRIES) break;

    const latest = await readLatest();
    const refreshed = latest && parseSessionPayload(latest.snapshotData);
    if (!latest || latest.id !== existing.id || !refreshed || refreshed.novelId !== input.novelId
      || refreshed.plan.novelId !== input.novelId || !guard.expectedSessionId || !guard.expectedPlanId) {
      throwSessionStaleConflict("关联的二稿计划已失效，请核对最新建议。");
    }
    assertSessionMatchesGuard(refreshed, guard);
    existing = latest;
    current = refreshed;
  }
  throw new AppError("二稿建议仍在更新，本次未写入正文。请保留当前修改，核对最新建议后重试。", 409, {
    code: "SECOND_DRAFT_LINKED_UPDATE_CONFLICT",
  }, {
    uiMessage: { key: "serviceErrors:secondDraftLinkedUpdateConflict" },
  });
}

export async function markSecondDraftChapterProposalsModifiedUnverified(input: {
  novelId: string;
  chapterId: string;
  newContent: string;
  excludeProposalIds?: string[];
  externalOnly?: boolean;
}): Promise<{ updatedProposalIds: string[] }> {
  return withSqliteRetry(
    () => prisma.$transaction((tx) => markSecondDraftChapterProposalsModifiedUnverifiedInTx(tx, input)),
    { label: "secondDraft.markChapterProposalsModifiedUnverified" },
  );
}
