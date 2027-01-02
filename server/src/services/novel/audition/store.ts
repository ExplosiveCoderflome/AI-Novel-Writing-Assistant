import { randomUUID } from "node:crypto";
import type { LaterClue } from "@ai-novel/shared/types/novel/laterClues";
import type { Prisma } from "@prisma/client";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type { AuditionEntry, AuditionReceipt, AuditionSource, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { computeExactProseHash, computeProseHash } from "../context";

export const triggerType = "model_audition";
type Answers = Omit<NonNullable<AuditionView["outcome"]>, "reason" | "vote">;

export interface ClueSource { chapterId: string; order: number; hash: string }

export interface RecordData {
  clueSource?: ClueSource;
  clueLease?: { id: string; expiresAt: number };
  checks?: Array<{ revision: string; clues: LaterClue[]; chapterId: string; order: number; part: number }>;
  view: AuditionView;
  forkHash: string;
  startedAt?: number;
  sealed?: Answers;
  progress?: AuditionReceipt[];
  pastUndone?: Array<"a" | "b">;
  applied?: { candidate: "a" | "b"; snapshotId: string; proposalId: string };
}

export function conflict(): never {
  throw new AppError("Trial version unavailable", 409, undefined, {
    uiMessage: { key: "serviceErrors:auditionStale" },
  });
}

function entry(view: AuditionEntry): AuditionEntry {
  const { id, version, state, createdAt, question, chapterOrder, reworked, revisit, resolved, challengeOf } = view;
  return { id, version, state, createdAt, question, chapterOrder, reworked, revisit, resolved, challengeOf,
    rechallengeId: view.rechallengeId, reviewDecision: view.reviewDecision,
    lastClueCheck: revisit && state !== "running" && state !== "blind" ? view.lastClueCheck : undefined,
  };
}

function encode(data: RecordData) {
  const last = data.checks?.[0];
  // History can point back to a reviewed page without exposing its prose, quotes or interpretation.
  const lastClueCheck = last && {
    chapterId: last.chapterId, order: last.order, part: last.part, found: last.clues.length > 0,
  };
  return { label: JSON.stringify(entry({ ...data.view, lastClueCheck })), snapshotData: JSON.stringify(data) };
}

/** Stream private rows in bounded pages. Callers must project away sealed fields. */
export async function* trialPages(novelId: string) {
  let lastId: string | undefined;
  while (true) {
    const rows: Array<{ id: string; snapshotData: string }> = await prisma.novelSnapshot.findMany({
      where: { novelId, triggerType, ...(lastId ? { id: { gt: lastId } } : {}) },
      orderBy: { id: "asc" }, take: 32, select: { id: true, snapshotData: true },
    });
    if (!rows.length) break;
    yield rows.map((row) => JSON.parse(row.snapshotData) as RecordData);
    lastId = rows[rows.length - 1].id;
    if (rows.length < 32) break;
  }
}

export async function listTrials(novelId: string) {
  const rows = await prisma.novelSnapshot.findMany({
    where: { novelId, triggerType }, select: { label: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return rows.map((row) => entry(JSON.parse(row.label!)))
    .sort((a, b) => Number(!!b.revisit) - Number(!!a.revisit));
}

async function insert(novelId: string, data: RecordData) {
  await prisma.novelSnapshot.create({
    data: { id: data.view.id, novelId, triggerType, ...encode(data) },
  });
  return data.view;
}

function initial(source: AuditionSource) {
  return {
    id: randomUUID(), version: randomUUID(), createdAt: new Date().toISOString(),
    chapterOrder: source.chapterOrder, question: source.question, state: "saved" as const, source,
  };
}

export async function capture(novelId: string, source: AuditionSource) {
  const chapter = await prisma.chapter.findFirst({
    where: { id: source.chapterId, novelId, order: source.chapterOrder },
    select: { content: true, novel: { select: { writingLanguage: true } } },
  });
  if (!chapter?.content?.trim()) conflict();
  if (source.selection && source.selection.baselineHash !== computeProseHash(chapter.content)) conflict();
  // Mirror the original D5 fork excerpt. Never reconstruct old assignments from later book metadata.
  const excerpt = chapter.content.slice(-2500);
  return insert(novelId, {
    forkHash: computeExactProseHash(chapter.content),
    view: {
      ...initial(source), language: normalizeWritingLanguage(chapter.novel.writingLanguage),
      excerpt, clipped: excerpt.length < chapter.content.length,
    },
  });
}

/** Keep an independent, reviewable brief. Notes and discarded drafts never follow a link implicitly. */
export function saveChallenge(
  novelId: string, data: RecordData, guidance: string, avoid: string, clueSource?: ClueSource, rechallengeId?: string,
) {
  const { source, language, excerpt, clipped, challengeOf, id } = data.view;
  const { chapterId, chapterOrder, question, task } = source;
  return insert(novelId, {
    forkHash: data.forkHash, clueSource,
    view: {
      ...initial({ chapterId, chapterOrder, question, task, note: "" }),
      language, excerpt, clipped, challengeOf: challengeOf ?? id, guidance, avoid, clueChapterOrder: clueSource?.order,
      rechallengeId,
    },
  });
}

export function repeat(novelId: string, data: RecordData, newQuestion?: string) {
  const { source, language, excerpt, clipped, reworked } = data.view;
  const next: AuditionSource = newQuestion ? {
    chapterId: source.chapterId, chapterOrder: source.chapterOrder, task: source.task, question: newQuestion, note: "",
  } : source;
  return insert(novelId, {
    forkHash: data.forkHash,
    view: { ...initial(next), language, excerpt, clipped, reworked: newQuestion ? true : reworked },
  });
}

export async function loadTrial(novelId: string, id: string) {
  const where = { novelId, id, triggerType };
  const row = await prisma.novelSnapshot.findFirst({ where, select: { snapshotData: true } });
  if (!row) conflict();
  let original = row.snapshotData;
  const data = JSON.parse(original) as RecordData;
  if (data.view.id !== id) conflict();
  return {
    data,
    async save(db: Pick<Prisma.TransactionClient, "novelSnapshot"> = prisma) {
      // Retain the caller's cancel token while the run is in flight. The full row still guards every write.
      if (data.view.state !== "running") data.view.version = randomUUID();
      const encoded = encode(data);
      const result = await db.novelSnapshot.updateMany({ where: { ...where, snapshotData: original }, data: encoded });
      if (result.count !== 1) conflict();
      original = encoded.snapshotData;
    },
    // Private checks leave the author's trial version intact. A concurrent edit still wins the row comparison.
    async saveChecks() {
      const { label, snapshotData } = encode(data);
      const saved = await prisma.novelSnapshot.updateMany({
        where: { ...where, snapshotData: original }, data: { snapshotData, label },
      });
      if (saved.count !== 1) conflict();
      original = snapshotData;
    },
    async releaseCheck(owner: string) {
      const latest = await prisma.novelSnapshot.findFirst({ where, select: { snapshotData: true } });
      if (!latest) return;
      const record = JSON.parse(latest.snapshotData) as RecordData;
      if (record.clueLease?.id !== owner) return;
      delete record.clueLease;
      // Do not overwrite a concurrent edit, replacement lease or deletion. A lost race expires on its own.
      await prisma.novelSnapshot.updateMany({
        where: { ...where, snapshotData: latest.snapshotData }, data: { snapshotData: JSON.stringify(record) },
      });
    },
    async forget() {
      const result = await prisma.novelSnapshot.deleteMany({ where: { ...where, snapshotData: original } });
      if (result.count !== 1) conflict();
    },
  };
}
