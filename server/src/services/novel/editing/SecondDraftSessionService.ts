import { randomUUID } from "node:crypto";
import type {
  SecondDraftPassType,
  SecondDraftPendingSession,
  SecondDraftPlan,
  SecondDraftProposalStatus,
  SecondDraftSessionView,
  SecondDraftUndoEntry,
  SecondDraftUndoReceipt,
  SecondDraftUndoReceiptSummary,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";

export const SECOND_DRAFT_SESSION_TRIGGER = "second_draft_session";
export const SECOND_DRAFT_APPLY_TRIGGER = "second_draft_apply";
const MAX_UNDOABLE_RECEIPTS = 12;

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

/**
 * Updates exclusion checkboxes / per-item statuses on the pending session without regenerating the plan.
 */
export async function updateSecondDraftPendingSession(input: {
  novelId: string;
  excludedProposalIds?: string[];
  proposalStatuses?: Record<string, SecondDraftProposalStatus>;
  clearSession?: boolean;
}): Promise<SecondDraftPendingSession | null> {
  const current = await readSecondDraftPendingSession(input.novelId);
  if (!current) {
    return null;
  }
  if (input.clearSession) {
    await clearSecondDraftPendingSession(input.novelId);
    return null;
  }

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

  return persistSecondDraftPendingSession({
    novelId: input.novelId,
    sessionId: current.sessionId,
    plan: current.plan,
    excludedProposalIds,
    proposalStatuses,
    fromChapterOrder: current.fromChapterOrder,
    toChapterOrder: current.toChapterOrder,
    selectedPasses: current.selectedPasses,
    completedPasses: current.completedPasses,
    nextPassHint: current.nextPassHint,
  });
}

export async function clearSecondDraftPendingSession(novelId: string): Promise<void> {
  await prisma.novelSnapshot.deleteMany({
    where: { novelId, triggerType: SECOND_DRAFT_SESSION_TRIGGER },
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
export async function recordSecondDraftApplyOnSession(input: {
  novelId: string;
  plan: SecondDraftPlan | null;
  appliedIds: string[];
  skippedIds: string[];
  fromChapterOrder?: number | null;
  toChapterOrder?: number | null;
}): Promise<SecondDraftPendingSession | null> {
  const current = await readSecondDraftPendingSession(input.novelId);
  const plan = input.plan ?? current?.plan ?? null;
  if (!plan) {
    return current;
  }

  const proposalStatuses: Record<string, SecondDraftProposalStatus> = {
    ...(current?.proposalStatuses ?? {}),
  };
  for (const id of input.skippedIds) {
    proposalStatuses[id] = "skipped";
  }
  for (const id of input.appliedIds) {
    proposalStatuses[id] = "accepted";
  }

  const completedPasses = Array.from(new Set([
    ...(current?.completedPasses ?? []),
    ...plan.passesExecuted,
  ]));
  const nextPassHint = input.appliedIds.length > 0
    ? deriveNextPassHint({
      completedPasses,
      lastPassesExecuted: plan.passesExecuted,
    })
    : (current?.nextPassHint ?? null);

  const allSettled = plan.proposals.every((proposal) => {
    const status = proposalStatuses[proposal.proposalId] ?? proposal.status;
    return status === "accepted" || status === "skipped" || status === "rejected" || status === "stale";
  });

  if (allSettled && !nextPassHint) {
    await clearSecondDraftPendingSession(input.novelId);
    return null;
  }

  return persistSecondDraftPendingSession({
    novelId: input.novelId,
    sessionId: current?.sessionId,
    plan,
    excludedProposalIds: input.skippedIds.length
      ? input.skippedIds
      : (current?.excludedProposalIds ?? []),
    proposalStatuses,
    fromChapterOrder: input.fromChapterOrder ?? current?.fromChapterOrder ?? null,
    toChapterOrder: input.toChapterOrder ?? current?.toChapterOrder ?? null,
    selectedPasses: current?.selectedPasses ?? plan.passesExecuted,
    completedPasses,
    nextPassHint,
  });
}
