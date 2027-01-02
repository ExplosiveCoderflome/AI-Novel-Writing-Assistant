import type { HistoryPreview } from "@ai-novel/shared/types/novel/authorPersonalization";
import type { AuditionReceipt } from "@ai-novel/shared/types/novel/modelAudition";
import { prisma } from "../../../db/prisma";
import { computeExactProseHash } from "../context";
import { getRetainedSceneEdit } from "../editing";
import { triggerType, type RecordData } from "./store";
import { sameModel } from "./trial";

export function trialBooks() {
  return prisma.novel.findMany({
    where: { novelSnapshots: { some: { triggerType } } },
    select: { id: true, title: true }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  });
}

type Pair = HistoryPreview["pairs"][number];
type Source = { id: string; digest: string };
type Selection = { pair: Pair; sources: Source[] };

function valid(receipt: AuditionReceipt) {
  return receipt.status === "complete" && receipt.attempts === 1
    && receipt.actual && sameModel(receipt.actual, receipt.target);
}

export async function collectLearningPairs(novelId: string): Promise<Selection[]> {
  const rows = await prisma.novelSnapshot.findMany({
    where: { novelId, triggerType }, take: 32, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, snapshotData: true },
  });
  const batch = rows.map((row) => ({ ...row, data: JSON.parse(row.snapshotData) as RecordData }));
  const grouped = new Map<string, Selection>();
  for (const row of batch) {
    const { view, applied } = row.data;
    const root = view.challengeOf ? batch.find((item) => item.id === view.challengeOf) : row;
    if (!root || root.data.view.challengeOf || root.data.view.reworked || root.data.view.voteChanged
      || root.data.view.outcome?.vote === "withdrawn" || root.data.view.state === "blind"
      || root.data.view.state === "running" || view.reworked || view.voteChanged || view.id !== row.id) continue;
    const { source, excerpt, question, language } = root.data.view;
    if (view.source.chapterId !== source.chapterId || view.excerpt !== excerpt || view.question !== question) continue;
    const key = computeExactProseHash(JSON.stringify([source.chapterId, excerpt, question, language]));
    const prior = grouped.get(key);
    if (prior && (prior.pair.source !== "trial_vote" || !applied)) continue;
    const sources: Source[] = (row === root ? [row] : [row, root]).map(({ id, snapshotData }) =>
      ({ id, digest: computeExactProseHash(snapshotData) }));
    const result = view.outcome;
    let pair: Pair;
    if (view.challengeOf) {
      if (view.state !== "drafted" || !view.draft || !valid(view.draft.receipt) || applied?.candidate !== "a") continue;
    } else if (view.state !== "revealed" || !result || !view.candidates?.every((text) => text.trim())
      || result.vote === "withdrawn" || !result.writers.every(valid)
      || sameModel(result.writers[0].target, result.writers[1].target)) continue;
    if (applied) {
      const selected = view.challengeOf ? view.draft?.text : view.candidates?.[applied.candidate === "a" ? 0 : 1];
      if (!selected) continue;
      const receipt = await getRetainedSceneEdit(novelId, applied.snapshotId, applied.proposalId, selected);
      if (!receipt) continue;
      sources.push({ id: applied.snapshotId, digest: receipt.digest });
      pair = {
        source: view.challengeOf ? "challenge_adopted" : "trial_adopted",
        chapterOrder: receipt.chapterOrder, beforeText: receipt.original, afterText: selected,
      };
    } else {
      if (!view.candidates || !result || (result.vote !== "a" && result.vote !== "b")) continue;
      pair = {
        source: "trial_vote", chapterOrder: view.chapterOrder,
        beforeText: view.candidates[result.vote === "a" ? 1 : 0],
        afterText: view.candidates[result.vote === "a" ? 0 : 1],
      };
    }
    pair.beforeText = pair.beforeText.trim().slice(0, 320);
    pair.afterText = pair.afterText.trim().slice(0, 320);
    if (pair.beforeText === pair.afterText) continue;
    grouped.set(key, { pair, sources });
  }
  const seen = new Set<string>();
  return [...grouped.values()].filter(({ pair }) => {
    const fingerprints = [JSON.stringify([pair.beforeText, pair.afterText]), JSON.stringify([pair.afterText, pair.beforeText])];
    if (fingerprints.some((key) => seen.has(key))) return false;
    fingerprints.forEach((key) => seen.add(key));
    return true;
  }).slice(0, 6);
}
