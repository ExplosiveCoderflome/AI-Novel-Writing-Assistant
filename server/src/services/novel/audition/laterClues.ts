import { randomUUID } from "node:crypto";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import {
  clueOutputLimit, cluePartSize, type CluePreview, type ClueReference, type ClueScope, type LaterClue, type ScanClue,
} from "@ai-novel/shared/types/novel/laterClues";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { laterCluesPrompt } from "../../../prompting/prompts/novel/branching/laterClues.prompts";
import { computeExactProseHash } from "../context";
import { activePlanner } from "./recommendations/catalog";
import { loadTrial, type ClueSource, type RecordData } from "./store";
import { boundedCall } from "./trial";

function stale(): never {
  throw new AppError("Clue scope no longer current", 409, undefined, {
    uiMessage: { key: "serviceErrors:auditionClueStale" },
  });
}

async function readChapter(novelId: string, chapterId: string) {
  const chapter = await prisma.chapter.findFirst({
    where: { novelId, id: chapterId }, select: { order: true, content: true },
  });
  if (!chapter?.content?.trim()) stale();
  const source: ClueSource = { chapterId, order: chapter.order, hash: computeExactProseHash(chapter.content) };
  return { source, content: chapter.content };
}

export async function checkClueSource(novelId: string, expected: ClueSource) {
  const { source } = await readChapter(novelId, expected.chapterId);
  if (source.order !== expected.order || source.hash !== expected.hash) stale();
}

async function prepare(novelId: string, data: RecordData, scope: ClueScope) {
  const { view } = data;
  if (!view.revisit || view.resolved || view.challengeOf || view.state === "blind" || view.state === "running") stale();
  const { source, content } = await readChapter(novelId, scope.chapterId);
  // The immediate next chapter may be the manuscript we will replace, never a source of new evidence.
  if (source.order <= view.chapterOrder + 1 || source.chapterId === view.source.chapterId) stale();
  const fork = await prisma.chapter.findFirst({
    where: { id: view.source.chapterId, novelId, order: view.chapterOrder }, select: { id: true },
  });
  if (!fork) stale();
  // Overlap adjacent pages so a short quotation at a boundary is still usable.
  const step = cluePartSize - 240;
  const points = Array.from(content);
  const parts = Math.max(1, Math.ceil((points.length - 240) / step));
  if (scope.part < 0 || scope.part >= parts) stale();
  const start = scope.part * step;
  const passage = points.slice(start, start + cluePartSize).join("");
  const planner = await activePlanner();
  const earlier = { order: view.chapterOrder, excerpt: view.excerpt, question: view.question };
  const later = { order: source.order, passage };
  const revision = computeExactProseHash(JSON.stringify([
    novelId, view.id, view.language, earlier, source, scope.part, passage, laterCluesPrompt.version, planner,
  ]));
  const preview: CluePreview = {
    chapterId: source.chapterId, chapterOrder: source.order, part: scope.part, parts, passage, revision, planner,
    busy: (data.clueLease?.expiresAt ?? 0) > Date.now(),
    clues: data.checks?.find((item) => item.revision === revision)?.clues,
  };
  return { preview, source, promptInput: { earlier, later } };
}

export async function previewClues(novelId: string, id: string, scope: ClueScope) {
  return (await prepare(novelId, (await loadTrial(novelId, id)).data, scope)).preview;
}

export async function selectedClueSource(novelId: string, data: RecordData, ref: ClueReference) {
  const { preview, source } = await prepare(novelId, data, ref);
  if (preview.revision !== ref.revision || !preview.clues?.[ref.index]) stale();
  return source;
}

function verifyQuotes(passage: string, clues: LaterClue[]) {
  const seen = new Set<string>();
  for (const { quote } of clues) {
    const offset = passage.indexOf(quote);
    if (offset < 0 || offset !== passage.lastIndexOf(quote) || seen.has(quote)) {
      throw new AppError("Unverified later passage", 422, undefined, {
        uiMessage: { key: "serviceErrors:auditionClueQuote" },
      });
    }
    seen.add(quote);
  }
}

/** A separate confirmation is required for each page. No cache miss or stale read initiates an AI call. */
export async function scanClues(novelId: string, id: string, request: ScanClue, signal: AbortSignal): Promise<CluePreview> {
  const store = await loadTrial(novelId, id);
  const { data } = store;
  const { preview, promptInput } = await prepare(novelId, data, request);
  const { revision, planner } = preview;
  if (!request.confirmed || !planner || revision !== request.revision) stale();
  if (preview.clues) return preview;
  if (preview.busy) {
    throw new AppError("Clue check in progress", 409, undefined, {
      uiMessage: { key: "serviceErrors:auditionClueBusy" },
    });
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  deadline.throwIfAborted();
  const lease = { id: randomUUID(), expiresAt: Date.now() + 120_000 };
  data.clueLease = lease;
  await store.saveChecks();
  let committed = false;
  try {
    const { output, receipt } = await boundedCall({
      task: { novelId, language: normalizeWritingLanguage(data.view.language) },
      target: planner, stage: "model_audition_clues", limit: clueOutputLimit, signal: deadline,
    }, (options) => runStructuredPrompt({
      asset: laterCluesPrompt, promptInput, options: { ...options, temperature: 0.2 },
    }));
    if (!output || receipt.status !== "complete") {
      throw new AppError("Clue check failed", 502, undefined, {
        uiMessage: { key: "serviceErrors:auditionClueFailed" },
      });
    }
    verifyQuotes(preview.passage, output.clues);
    const current = await loadTrial(novelId, id);
    if (current.data.clueLease?.id !== lease.id
      || (await prepare(novelId, current.data, request)).preview.revision !== revision) stale();
    deadline.throwIfAborted();
    const checked = {
      revision, clues: output.clues, chapterId: preview.chapterId, order: preview.chapterOrder, part: preview.part,
    };
    current.data.checks = [checked, ...(current.data.checks ?? [])].slice(0, 8);
    delete current.data.clueLease;
    await current.saveChecks();
    committed = true;
    return { ...preview, busy: false, clues: output.clues };
  } finally {
    if (!committed) await store.releaseCheck(lease.id);
  }
}
