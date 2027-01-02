import type { Prisma } from "@prisma/client";
import type {
  BranchSceneRequest, BranchSceneSelection, BranchSceneTarget, StoryBranchSession,
} from "@ai-novel/shared/types/novel/storyBranching";
import { resolveDatabaseRuntimeConfig } from "../../../config/database";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { computeExactProseHash, computeProseHash } from "../context";
import { applySecondDraftProposals } from "../editing";

const triggerType = "story_branch_draft";

interface StoredDraft {
  session: StoryBranchSession;
  forkExactHash: string;
  forkUpdatedAt: string;
}

function stale(): never {
  throw new AppError("试演或章节已变化，请重新核对分叉章和目标章节。", 409, undefined, {
    uiMessage: { key: "serviceErrors:storyBranchSceneStale" },
  });
}

function invalidSelection(): never {
  throw new AppError("请选择分叉之后已写章节中的一段，并确认试写与原文不同。", 400, undefined, {
    uiMessage: { key: "serviceErrors:storyBranchSceneSelection" },
  });
}

export async function storeBranchDraft(session: StoryBranchSession, fork: { content: string | null; updatedAt: Date }) {
  const draft: StoredDraft = {
    session,
    forkExactHash: computeExactProseHash(fork.content),
    forkUpdatedAt: fork.updatedAt.toISOString(),
  };
  await prisma.novelSnapshot.create({
    data: { id: session.sessionId, novelId: session.novelId, triggerType, snapshotData: JSON.stringify(draft) },
  });
}

function parseDraft(json: string, novelId: string, id: string): StoredDraft {
  const draft = JSON.parse(json) as StoredDraft;
  if (draft.session.novelId !== novelId || draft.session.sessionId !== id || !draft.session.savedDraft) stale();
  return draft;
}

export async function latestBranchDraft(novelId: string) {
  const row = await prisma.novelSnapshot.findFirst({
    where: { novelId, triggerType },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, snapshotData: true },
  });
  if (!row) return null;
  const { session } = parseDraft(row.snapshotData, novelId, row.id);
  return session.status === "draft" ? session : null;
}

async function loadDraft(novelId: string, sessionId: string) {
  const row = await prisma.novelSnapshot.findFirst({
    where: { id: sessionId, novelId, triggerType }, select: { snapshotData: true },
  });
  if (!row) stale();
  const draft = parseDraft(row.snapshotData, novelId, sessionId);
  if (draft.session.status !== "draft") stale();
  return { draft, original: row.snapshotData };
}

async function finishDraft(
  tx: Pick<Prisma.TransactionClient, "novelSnapshot">,
  stored: Awaited<ReturnType<typeof loadDraft>>,
  status: "merged" | "discarded",
) {
  const { session } = stored.draft;
  const result = await tx.novelSnapshot.updateMany({
    where: { id: session.sessionId, novelId: session.novelId, triggerType, snapshotData: stored.original },
    data: { snapshotData: JSON.stringify({
      ...stored.draft, session: { ...session, status, mainlineUntouched: status !== "merged" },
    }) },
  });
  if (result.count !== 1) stale();
}

export async function discardBranchDraft(novelId: string, sessionId: string) {
  await finishDraft(prisma, await loadDraft(novelId, sessionId), "discarded");
  return { discarded: true };
}

async function verifyFork(tx: Prisma.TransactionClient, draft: StoredDraft, lock: boolean) {
  const { session } = draft;
  // SQLite serializes the write transaction. PostgreSQL must also protect the
  // read-only fork from changes between validation and the target chapter CAS.
  if (lock && resolveDatabaseRuntimeConfig().provider === "postgresql") {
    await tx.$queryRaw`SELECT "id" FROM "Chapter" WHERE "id" = ${session.forkChapterId}
      AND "novelId" = ${session.novelId} FOR UPDATE`;
  }
  const fork = await tx.chapter.findFirst({
    where: { novelId: session.novelId, id: session.forkChapterId, order: session.forkAfterChapterOrder },
    select: { content: true, updatedAt: true },
  });
  if (!fork || fork.updatedAt.toISOString() !== draft.forkUpdatedAt
    || computeExactProseHash(fork.content) !== draft.forkExactHash) stale();
}

// Preserve line breaks, indentation, whitespace-only lines and trailing spaces byte for byte.
function paragraphsOf(content: string) {
  return Array.from(content.matchAll(/[^\r\n]+/g), (match) => ({
    offset: match.index! + match[0].length - match[0].trimStart().length,
    text: match[0].trim(),
  })).filter((item) => item.text.length > 0);
}

async function resolveTarget(novelId: string, input: BranchSceneRequest) {
  const stored = await loadDraft(novelId, input.sessionId);
  const { session } = stored.draft;
  const route = session.routes.find((item) => item.branchId === input.branchId);
  if (!route?.trialSceneDraft?.trim()) invalidSelection();
  await verifyFork(prisma, stored.draft, false);
  const chapter = await prisma.chapter.findFirst({
    where: { novelId, id: input.targetChapterId, order: { gt: session.forkAfterChapterOrder } },
    select: { id: true, order: true, title: true, content: true, authorProvenance: true, updatedAt: true },
  });
  if (!chapter) invalidSelection();
  if (chapter.authorProvenance === "human_locked") {
    throw new AppError("该章已锁定，请另选一章。", 409, undefined, {
      uiMessage: { key: "serviceErrors:secondDraftApplyChapterLocked" },
    });
  }
  const paragraphs = paragraphsOf(chapter.content ?? "");
  if (paragraphs.length < 2) invalidSelection();
  const target: BranchSceneTarget = {
    sessionId: session.sessionId, branchId: route.branchId,
    targetChapterId: chapter.id, targetChapterOrder: chapter.order,
    targetUpdatedAt: chapter.updatedAt.toISOString(), targetHash: computeExactProseHash(chapter.content),
    trialScene: route.trialSceneDraft.trim(), paragraphs,
  };
  return { stored, chapter, target };
}

export async function previewBranchScene(novelId: string, input: BranchSceneRequest) {
  return (await resolveTarget(novelId, input)).target;
}

export async function applyBranchScene(novelId: string, input: BranchSceneSelection) {
  if (input.confirmed !== true) invalidSelection();
  const { stored, chapter, target } = await resolveTarget(novelId, input);
  if (input.targetHash !== target.targetHash || input.targetChapterOrder !== chapter.order
    || input.targetUpdatedAt !== target.targetUpdatedAt) stale();
  const chosen = target.paragraphs.find((p) => p.offset === input.offset && p.text === input.original);
  if (!chosen || chosen.text === target.trialScene) invalidSelection();

  return applySecondDraftProposals({
    novelId,
    proposals: [{
      proposalId: stored.draft.session.sessionId, pass: "structure", priority: "p1",
      chapterId: chapter.id, chapterOrder: chapter.order, chapterTitle: chapter.title,
      sourceContentHash: computeProseHash(chapter.content), sourceExactContentHash: target.targetHash,
      isWholeChapterRewrite: false, targetQuote: chosen.text, replacementText: target.trialScene,
      quoteVerified: true, quoteOccurrencesCount: target.paragraphs.filter((p) => p.text === chosen.text).length,
      reason: stored.draft.session.authorQuestion,
      dependsOnChapterOrders: [stored.draft.session.forkAfterChapterOrder], status: "pending",
    }],
  }, {
    offset: chosen.offset,
    targetUpdatedAt: target.targetUpdatedAt,
    consumeInTx: async (tx) => {
      await verifyFork(tx, stored.draft, true);
      await finishDraft(tx, stored, "merged");
    },
  });
}
