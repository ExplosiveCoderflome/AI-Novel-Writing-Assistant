import { auditionLimits, minimumComparisonBriefs, type AuditionStart, type AuditionTarget, type AuditionTask } from "@ai-novel/shared/types/novel/modelAudition";
import type { AnonymousPair } from "../../../../prompting/prompts/novel/branching/modelRecommendation.prompts";
import { computeExactProseHash } from "../../context";
import type { RecordData } from "../store";

type Side = "left" | "right";
type Ballot = Side | "tie" | "neither";
type Question = { votes: Set<Ballot>; retained: Set<Side>; undone: Set<Side> };
type Group = {
  task: AuditionTask;
  outputLimit: AuditionStart["outputLimit"];
  left: AuditionTarget;
  right: AuditionTarget;
  questions: Map<string, Question>;
};

type Totals = Omit<AnonymousPair["left"], "alias">;
type Comparison = Omit<AnonymousPair, "pair" | Side> & Record<Side, Totals>;

export interface Pair {
  counts: Comparison;
  left: AuditionTarget;
  right: AuditionTarget;
}

function targetKey(target: AuditionTarget) {
  return JSON.stringify([target.provider, target.model]);
}

/** Independent of randomized A/B order. Only accepts the original valid ballots from the book report. */
export class DirectComparisons {
  private groups = new Map<string, Group>();

  add(data: RecordData, a: AuditionTarget, b: AuditionTarget, application?: string) {
    const { view } = data;
    const { outcome, question, excerpt, language } = view;
    const outputLimit = auditionLimits.find((limit) => limit === view.outputLimit);
    const vote = outcome?.vote;
    if (!outputLimit || !vote || vote === "skip" || vote === "withdrawn") return;
    const task = view.source.task ?? "scene";
    const reversed = targetKey(a) > targetKey(b);
    const [left, right] = reversed ? [b, a] : [a, b];
    const side = (slot: "a" | "b"): Side => (slot === "a") !== reversed ? "left" : "right";
    const key = JSON.stringify([task, outputLimit, targetKey(left), targetKey(right)]);
    const group = this.groups.get(key) ?? { task, left, right, outputLimit, questions: new Map<string, Question>() };
    this.groups.set(key, group);
    const brief = computeExactProseHash(JSON.stringify([excerpt, question, language]));
    const record: Question = group.questions.get(brief) ?? { votes: new Set(), retained: new Set(), undone: new Set() };
    record.votes.add(vote === "a" || vote === "b" ? side(vote) : vote);
    for (const prior of data.pastUndone ?? []) record.undone.add(side(prior));
    if (data.applied && (application === "adopted" || application === "undone")) {
      record[application === "adopted" ? "retained" : "undone"].add(side(data.applied.candidate));
    }
    group.questions.set(brief, record);
  }

  pairs(): Pair[] {
    const stats = () => ({ wins: 0, retained: 0, undone: 0 });
    return [...this.groups.keys()].sort().map((key) => {
      const { task, outputLimit, left, right, questions } = this.groups.get(key)!;
      const counts: Comparison = {
        task, outputLimit, left: stats(), right: stats(),
        distinct: questions.size, ties: 0, neither: 0, mixed: 0,
      };
      for (const record of questions.values()) {
        if (record.votes.size > 1) counts.mixed++;
        else if (record.votes.has("neither")) counts.neither++;
        else if (record.votes.has("tie")) counts.ties++;
        else counts[record.votes.has("left") ? "left" : "right"].wins++;
        for (const side of record.retained) counts[side].retained++;
        for (const side of record.undone) counts[side].undone++;
      }
      return { left, right, counts };
    });
  }
}

/** Number only the rows sent to the planner. Unrelated trials must not invalidate a paid result. */
export function anonymize(pairs: Pair[]): AnonymousPair[] {
  const aliases = new Map<string, string>();
  function alias(model: AuditionTarget) {
    const key = targetKey(model);
    if (!aliases.has(key)) aliases.set(key, "M" + (aliases.size + 1));
    return aliases.get(key)!;
  }
  return pairs.map(({ counts, left, right }, index) => ({
    ...counts, pair: "P" + (index + 1),
    left: { ...counts.left, alias: alias(left) },
    right: { ...counts.right, alias: alias(right) },
  }));
}

/** Numeric evidence contract for an AI citation. No score or ranking is inferred from prose. */
export function supports(row: Comparison, side: Side, basis: "preference" | "retained") {
  if (row.distinct < minimumComparisonBriefs) return false;
  const model = row[side];
  const other = row[side === "left" ? "right" : "left"];
  if (basis === "preference") return model.wins * 2 > row.distinct;
  return model.retained * 2 > row.distinct && model.retained > other.retained && model.wins > other.wins;
}

export function hasSupport({ counts }: Pair) {
  return (["left", "right"] as const).some((side) =>
    supports(counts, side, "preference") || supports(counts, side, "retained"));
}
