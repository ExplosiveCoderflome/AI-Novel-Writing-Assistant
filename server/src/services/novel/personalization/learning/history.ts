import { randomUUID } from "node:crypto";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import {
  historyReviewLimit, type HistoryPreview, type HistoryReviewRequest,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { resolveProviderBaseUrl } from "../../../../llm/providers";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { authorPreferenceExtractPrompt } from "../../../../prompting/prompts/novel/personalization/authorPreference.prompts";
import { secretStore } from "../../../settings/secretStore";
import { activePlanner, boundedCall, collectLearningPairs } from "../../audition";
import { computeExactProseHash } from "../../context";
import { recordObservations } from "./observations";

function stale(): never {
  throw new AppError("History changed", 409, undefined, { uiMessage: { key: "serviceErrors:memoryHistoryStale" } });
}

async function prepare(novelId: string) {
  const where = { id: "author-history-" + novelId, novelId, triggerType: "author_memory_history" };
  const [book, stored, items] = await Promise.all([
    prisma.novel.findUnique({ where: { id: novelId }, select: { writingLanguage: true } }),
    prisma.novelSnapshot.findFirst({ where, select: { label: true, snapshotData: true } }),
    collectLearningPairs(novelId),
  ]);
  if (!book) stale();
  const language = normalizeWritingLanguage(book.writingLanguage);
  const planner = items.length >= 2 ? await activePlanner() : undefined;
  const config = planner && await secretStore.getProvider(planner.provider);
  const endpoint = planner && resolveProviderBaseUrl(planner.provider, config?.baseURL ?? undefined);
  const batch = computeExactProseHash(JSON.stringify([novelId, language, authorPreferenceExtractPrompt.version, items]));
  const revision = computeExactProseHash(JSON.stringify([batch, planner, endpoint, stored]));
  const state = items.length < 2 ? "insufficient" : stored?.snapshotData === batch ? "reviewed"
    : Number(stored?.label) > Date.now() ? "busy" : !planner ? "unavailable" : "ready";
  const preview: HistoryPreview = { state, revision, planner, pairs: items.map((item) => item.pair) };
  return { preview, where, stored, items, batch, language, endpoint };
}

export async function previewHistory(novelId: string) {
  return (await prepare(novelId)).preview;
}

export async function learnHistory(novelId: string, request: HistoryReviewRequest, signal: AbortSignal) {
  const { where, stored, items, preview, language, batch, endpoint } = await prepare(novelId);
  const { planner } = preview;
  if (!request.confirmed || request.limit !== historyReviewLimit || !planner
    || preview.revision !== request.revision || preview.state !== "ready") stale();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  deadline.throwIfAborted();
  // The nonce changes even when a request is interrupted. An old confirmation is never reusable.
  const lock = { label: String(Date.now() + 120_000), snapshotData: randomUUID() };
  if (stored) {
    const claim = await prisma.novelSnapshot.updateMany({ where: { ...where, ...stored }, data: lock });
    if (!claim.count) stale();
  } else {
    try {
      await prisma.novelSnapshot.create({ data: { ...where, ...lock } });
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002") stale();
      throw error;
    }
  }
  try {
    const observations = items.map(({ pair }, index) => ({
      novelId, observationId: String(index), signalSource: pair.source,
      chapterOrder: pair.chapterOrder, beforeText: pair.beforeText, afterText: pair.afterText,
    }));
    const result = await boundedCall({
      task: { novelId, language }, target: planner, stage: "author_memory_history",
      limit: historyReviewLimit, signal: deadline,
    }, (options) => runStructuredPrompt({
      asset: authorPreferenceExtractPrompt,
      promptInput: { bookTitle: "—", observations }, options: { ...options, temperature: 0.1 },
    }));
    if (!result.output || result.receipt.status !== "complete") {
      throw new AppError("History unavailable", 502, undefined, { uiMessage: { key: "serviceErrors:memoryHistoryFailed" } });
    }
    const current = await prepare(novelId);
    if (current.batch !== batch || current.endpoint !== endpoint || current.preview.planner?.provider !== planner.provider
      || current.preview.planner?.model !== planner.model) stale();
    const output = result.output;
    const sources = new Map(items.map((item, index) => [String(index), item.sources]));
    return await prisma.$transaction(async (db) => {
      deadline.throwIfAborted();
      const saved = await db.novelSnapshot.updateMany({
        where: { ...where, ...lock }, data: { label: null, snapshotData: batch },
      });
      if (saved.count !== 1) stale();
      const candidates = await recordObservations(novelId, observations,
        output.candidates.filter((item) => item.recommendedScope === "book"), { sources, db });
      deadline.throwIfAborted();
      return { count: candidates.length, tokens: result.receipt.tokens?.total };
    }, { isolationLevel: "Serializable" });
  } finally {
    await prisma.novelSnapshot.updateMany({ where: { ...where, ...lock }, data: { label: null } });
  }
}
