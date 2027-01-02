import { createHash } from "node:crypto";
import { z } from "zod";
import {
  learnedObservationSchema,
  type AuthorEditObservation,
  type AuthorPreferenceCandidate,
  type AuthorPreferenceExtractionModelOutput,
  type LearnedObservation,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../../db/prisma";

export const observationTrigger = "author_memory_observation";
export const storedObservation = learnedObservationSchema.extend({
  sources: z.array(z.object({ id: z.string(), digest: z.string() })).max(18).optional(),
});
type Sources = NonNullable<z.infer<typeof storedObservation>["sources"]>;
type Proposal = AuthorPreferenceExtractionModelOutput["candidates"][number];
type Example = AuthorPreferenceCandidate["supportingExamples"][number];

function pair({ beforeText, afterText }: Example): string {
  return JSON.stringify([beforeText.trim(), afterText.trim()]);
}

export function distinctObservations(observations: AuthorEditObservation[]) {
  const ids = new Set<string>();
  const samples = new Set<string>();
  return observations.filter((item) => {
    const key = pair(item);
    if (!item.beforeText.trim() || !item.afterText.trim() || ids.has(item.observationId) || samples.has(key)) return false;
    ids.add(item.observationId);
    samples.add(key);
    return true;
  });
}

function resolveEvidence(proposal: Proposal, observations: AuthorEditObservation[]) {
  // Ordinals refer to the exact filtered list that was sent to the model.
  const numbers = proposal.evidenceNumbers ?? proposal.supportingExamples?.map((item) =>
    observations.findIndex((obs) => obs.chapterOrder === item.chapterOrder && pair(obs) === pair(item)) + 1);
  if (!numbers?.length || new Set(numbers).size !== numbers.length
    || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > observations.length)) return [];
  return numbers.map((n) => observations[n - 1]);
}

function carriesOriginalText(proposal: Proposal, observations: AuthorEditObservation[]) {
  const text = proposal.title + "\n" + proposal.ruleStatement;
  for (const { beforeText, afterText, authorReason } of observations) {
    for (const original of [beforeText, afterText, authorReason]) {
      if (!original?.trim()) continue;
      const value = original.trim();
      if (value.length >= 4 && text.includes(value)) return true;
      for (let i = 0; i + 12 <= text.length; i++) {
        if (value.includes(text.slice(i, i + 12))) return true;
      }
    }
  }
  return false;
}

export async function recordObservations(
  novelId: string, observations: AuthorEditObservation[], proposals: Proposal[],
  history?: { sources: Map<string, Sources>; db: Pick<typeof prisma, "novelSnapshot"> },
) {
  const candidates: AuthorPreferenceCandidate[] = [];
  const seen = new Set<string>();
  for (const proposal of proposals) {
    const evidence = resolveEvidence(proposal, observations);
    if (!evidence.length || (proposal.recommendedScope === "book" && evidence.length < 2)) continue;
    const { dimension, recommendedScope, possibleExceptionHint, memoryKind } = proposal;
    const title = proposal.title.trim();
    const ruleStatement = proposal.ruleStatement.trim();
    if (!title || !ruleStatement || title.length > 120 || ruleStatement.length > 600
      || carriesOriginalText(proposal, observations)) continue;
    const candidate: AuthorPreferenceCandidate = {
      dimension, title, ruleStatement, recommendedScope, possibleExceptionHint,
      supportingExamples: evidence.map(({ chapterOrder, beforeText, afterText }) => ({ chapterOrder, beforeText, afterText })),
    };
    if (recommendedScope !== "book") {
      candidates.push(candidate);
      continue;
    }
    const id = "learn-" + createHash("sha256").update(JSON.stringify([novelId, ruleStatement])).digest("hex");
    if (seen.has(id)) continue;
    seen.add(id);
    const payload = storedObservation.parse({
      sources: history && evidence.flatMap((obs) => history.sources.get(obs.observationId)!),
      title, ruleStatement, dimension, memoryKind,
      evidence: evidence.map(({ chapterOrder, signalSource }) => ({ chapterOrder, source: signalSource })),
    });
    // A dismissed or consumed record is a tombstone. Never refresh it into another proposal.
    const row = await (history?.db ?? prisma).novelSnapshot.upsert({
      where: { id }, update: {},
      create: { id, novelId, triggerType: observationTrigger, label: "pending", snapshotData: JSON.stringify(payload) },
      select: { novelId: true, label: true, triggerType: true, snapshotData: true },
    });
    if (row.novelId === novelId && row.triggerType === observationTrigger && row.label === "pending"
      && row.snapshotData === JSON.stringify(payload)) candidates.push({ ...candidate, learningId: id });
  }
  return candidates;
}

export async function listObservations(): Promise<LearnedObservation[]> {
  const rows = await prisma.novelSnapshot.findMany({
    where: { triggerType: observationTrigger, label: "pending" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
    select: { id: true, novelId: true, novel: { select: { title: true } }, snapshotData: true },
  });
  return rows.map(({ id, novelId, novel, snapshotData }) => {
    const { sources: _privateReferences, ...item } = storedObservation.parse(JSON.parse(snapshotData));
    return { id, novelId, novelTitle: novel.title, ...item };
  });
}
