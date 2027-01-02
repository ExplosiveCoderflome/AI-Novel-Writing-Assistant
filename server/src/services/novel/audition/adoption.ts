import { randomUUID } from "node:crypto";
import type { AuditionAdoption, AuditionPassage, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { resolveDatabaseRuntimeConfig } from "../../../config/database";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { computeExactProseHash, computeProseHash } from "../context";
import { applySecondDraftProposals, getSecondDraftApplication } from "../editing";
import { conflict, loadTrial, type RecordData } from "./store";

export async function withAdoption(novelId: string, data: RecordData): Promise<AuditionView> {
  if (!data.applied) return data.view;
  const { snapshotId, proposalId, candidate } = data.applied;
  const latest = await getSecondDraftApplication(novelId, snapshotId, proposalId);
  return { ...data.view, adoption: { candidate, ...latest } };
}

async function currentPassage(novelId: string, data: RecordData) {
  const { view } = data;
  if (view.challengeOf) {
    if (view.state !== "drafted" || !view.draft) conflict();
  } else if (view.state !== "revealed" || !view.candidates) conflict();
  if (data.applied && (await withAdoption(novelId, data)).adoption?.state !== "undone") conflict();
  const chapters = await prisma.chapter.findMany({
    where: { novelId, order: { in: [view.chapterOrder, view.chapterOrder + 1] } },
    select: { id: true, title: true, order: true, content: true, authorProvenance: true },
  });
  const fork = chapters.find((chapter) => chapter.id === view.source.chapterId && chapter.order === view.chapterOrder);
  const next = chapters.find((chapter) => chapter.order === view.chapterOrder + 1);
  if (!fork?.content?.trim()) conflict();
  if (!next?.content?.trim()) {
    throw new AppError("No next passage", 409, undefined, { uiMessage: { key: "serviceErrors:auditionNoPassage" } });
  }
  if (next.authorProvenance === "human_locked") {
    throw new AppError("Chapter locked", 409, undefined, { uiMessage: { key: "serviceErrors:secondDraftApplyChapterLocked" } });
  }
  const forkHash = computeExactProseHash(fork.content);
  const passage: AuditionPassage = {
    chapterId: next.id, chapterOrder: next.order, content: next.content,
    forkHash, targetHash: computeExactProseHash(next.content),
    ...(forkHash !== data.forkHash ? { changedExcerpt: fork.content.slice(-2500) } : {}),
  };
  return { passage, title: next.title };
}

// Access to current prose is separate from both the blind view and the frozen model inputs.
export async function getPassage(novelId: string, id: string) {
  const { data } = await loadTrial(novelId, id);
  return (await currentPassage(novelId, data)).passage;
}

export async function adoptScene(
  novelId: string, store: Awaited<ReturnType<typeof loadTrial>>, command: AuditionAdoption,
): Promise<AuditionView> {
  const { data } = store;
  const { view } = data;
  const { passage, title } = await currentPassage(novelId, data);
  const { chapterId, chapterOrder, content, targetHash, forkHash } = passage;
  const { candidate, quote } = command;
  if (chapterId !== command.chapterId || targetHash !== command.targetHash || forkHash !== command.forkHash
    || (passage.changedExcerpt && !command.reviewedChangedFork)) conflict();
  if (view.challengeOf && candidate !== "a") conflict();
  const replacementText = view.challengeOf ? view.draft?.text : view.candidates?.[candidate === "a" ? 0 : 1];
  if (!replacementText || !quote.trim() || quote === replacementText
    || !content.includes(quote) || content.indexOf(quote) !== content.lastIndexOf(quote)) {
    throw new AppError("Select one distinct passage", 400, undefined, { uiMessage: { key: "serviceErrors:auditionQuote" } });
  }
  const proposalId = "scene-" + randomUUID();
  const result = await applySecondDraftProposals({
    novelId, label: "scene-" + view.id,
    proposals: [{
      proposalId, chapterId, chapterOrder, chapterTitle: title, priority: "p1", pass: "structure",
      targetQuote: quote, replacementText, isWholeChapterRewrite: false, quoteVerified: true, quoteOccurrencesCount: 1,
      sourceContentHash: computeProseHash(content), sourceExactContentHash: targetHash,
      status: "pending", dependsOnChapterOrders: [view.chapterOrder], reason: view.question,
    }],
    async recordApplication(tx, snapshotId) {
      // D7 verifies the target text and its lock. Check the fork, ordering and trial version atomically too.
      // The source chapter is read-only here. Keep PostgreSQL writers out until the receipt commits.
      if (resolveDatabaseRuntimeConfig().provider === "postgresql") {
        await tx.$queryRaw`SELECT "id" FROM "Chapter" WHERE "id" = ${view.source.chapterId}
          AND "novelId" = ${novelId} FOR UPDATE`;
      }
      const fork = await tx.chapter.findFirst({
        where: { novelId, id: view.source.chapterId, order: view.chapterOrder }, select: { content: true },
      });
      const next = await tx.chapter.findFirst({ where: { novelId, id: chapterId, order: chapterOrder }, select: { id: true } });
      if (!fork || !next || computeExactProseHash(fork.content) !== forkHash) conflict();
      // currentPassage only allows re-application after the previous receipt was undone.
      if (data.applied) (data.pastUndone ??= []).push(data.applied.candidate);
      data.applied = { candidate, snapshotId, proposalId };
      await store.save(tx);
    },
  });
  if (!result.appliedIds.includes(proposalId)) {
    const failure = result.failedItems[0];
    if (failure?.uiMessage) throw new AppError(failure.reason, 409, undefined, { uiMessage: failure.uiMessage });
    conflict();
  }
  const adopted = await withAdoption(novelId, data);
  return { ...adopted, warnings: result.warnings?.flatMap((item) => item.uiMessage ? [item.uiMessage] : []) };
}
