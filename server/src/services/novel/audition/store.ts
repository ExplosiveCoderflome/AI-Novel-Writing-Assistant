import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type { AuditionEntry, AuditionReceipt, AuditionSource, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { computeExactProseHash, computeProseHash } from "../context";

export const triggerType = "model_audition";
type Answers = Omit<NonNullable<AuditionView["outcome"]>, "reason" | "vote">;

export interface RecordData {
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
  return { id, version, state, createdAt, question, chapterOrder, reworked, revisit, resolved, challengeOf };
}

function encode(data: RecordData) {
  return { label: JSON.stringify(entry(data.view)), snapshotData: JSON.stringify(data) };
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
export function saveChallenge(novelId: string, data: RecordData, guidance: string, avoid: string) {
  const { source, language, excerpt, clipped, challengeOf, id } = data.view;
  const { chapterId, chapterOrder, question, task } = source;
  return insert(novelId, {
    forkHash: data.forkHash,
    view: {
      ...initial({ chapterId, chapterOrder, question, task, note: "" }),
      language, excerpt, clipped, challengeOf: challengeOf ?? id, guidance, avoid,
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
    async forget() {
      const result = await prisma.novelSnapshot.deleteMany({ where: { ...where, snapshotData: original } });
      if (result.count !== 1) conflict();
    },
  };
}
