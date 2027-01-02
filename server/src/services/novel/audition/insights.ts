import {
  auditionTasks, type AuditionBill, type AuditionModelSummary,
  type AuditionTarget, type AuditionTask, type AuditionTaskSummary, type AuditionView,
} from "@ai-novel/shared/types/novel/modelAudition";
import { prisma } from "../../../db/prisma";
import { computeExactProseHash } from "../context";
import { getSecondDraftApplicationStates } from "../editing";
import { triggerType, type RecordData } from "./store";
import { sameModel } from "./trial";
import { DirectComparisons } from "./recommendations/evidence";

type ApplicationStates = Awaited<ReturnType<typeof getSecondDraftApplicationStates>>;

function groupFor(task: AuditionTask) {
  const report: AuditionTaskSummary = {
    task, valid: 0, distinct: 0, skipped: 0, amended: 0, failed: 0, waiting: 0, unavailable: 0,
    cost: { finished: 0, tokens: 0, unknownUsage: 0, minutes: 0, timed: 0, bills: 0, totals: {} },
    models: [],
  };
  const models = new Map<string, AuditionModelSummary>();
  function modelFor({ provider, model }: AuditionTarget) {
    const key = JSON.stringify([provider, model]);
    const prior = models.get(key);
    if (prior) return prior;
    const row = { provider, model, wins: 0, ties: 0, losses: 0, neither: 0, adopted: 0, undone: 0 };
    models.set(key, row);
    return row;
  }
  return { report, questions: new Set<string>(), models, modelFor };
}

function countCost(view: AuditionView, cost: AuditionTaskSummary["cost"]) {
  cost.finished++;
  const receipts = view.outcome
    ? [...view.outcome.writers, ...(view.outcome.readings ?? []).map((reading) => reading.receipt)]
    : view.unsuccessful ?? [];
  if (view.state === "interrupted" || receipts.some((r) => r.attempts > 0 && !r.tokens)) cost.unknownUsage++;
  for (const receipt of receipts) cost.tokens += receipt.tokens?.total ?? 0;
  if (view.editingMinutes != null) {
    cost.minutes += view.editingMinutes;
    cost.timed++;
  }
  if (view.bill) {
    const { currency, micros } = view.bill;
    cost.totals[currency] = (cost.totals[currency] ?? 0) + micros;
    cost.bills++;
  }
}

function countTrial(
  group: ReturnType<typeof groupFor>, data: RecordData, states: ApplicationStates, comparisons: DirectComparisons,
) {
  const { report, modelFor, questions } = group;
  const { view } = data;
  if (view.state === "saved" || view.state === "running" || view.state === "blind") {
    report.waiting++;
    return;
  }
  countCost(view, report.cost);
  const result = view.outcome;
  if (view.state !== "revealed" || !result || !view.candidates?.every((text) => text.trim())) {
    report.failed++;
    return;
  }
  const [first, second] = result.writers;
  if (!first.actual || !second.actual || sameModel(first.actual, second.actual)
    || result.writers.some((r) => r.status !== "complete" || !r.actual || !sameModel(r.actual, r.target))) {
    report.failed++;
    return;
  }

  // A vote and a manuscript edit are independent. Only count edits backed by an application receipt.
  const slots = { a: first.actual, b: second.actual };
  for (const slot of data.pastUndone ?? []) {
    const row = modelFor(slots[slot]);
    row.adopted++;
    row.undone++;
  }
  const state = data.applied && states.get(data.applied.snapshotId)?.get(data.applied.proposalId);
  if (data.applied) {
    if (state === "adopted" || state === "undone") {
      const row = modelFor(slots[data.applied.candidate]);
      row.adopted++;
      if (state === "undone") row.undone++;
    } else report.unavailable++;
  }
  if (view.voteChanged || result.vote === "withdrawn") {
    report.amended++;
    return;
  }
  if (result.vote === "skip") {
    report.skipped++;
    return;
  }
  comparisons.add(data, first.actual, second.actual, state);
  report.valid++;
  report.firstChapter = Math.min(report.firstChapter ?? view.chapterOrder, view.chapterOrder);
  report.lastChapter = Math.max(report.lastChapter ?? view.chapterOrder, view.chapterOrder);
  questions.add(computeExactProseHash(JSON.stringify([view.source.chapterId, view.excerpt, view.question, view.language])));
  for (const slot of ["a", "b"] as const) {
    const row = modelFor(slots[slot]);
    if (result.vote === "tie") row.ties++;
    else if (result.vote === "neither") row.neither++;
    else if (result.vote === slot) row.wins++;
    else row.losses++;
  }
}

function summarize({ report, models, questions }: ReturnType<typeof groupFor>) {
  report.distinct = questions.size;
  report.models = [...models.values()].sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  const retained = report.models.reduce((sum, row) => sum + row.adopted - row.undone, 0);
  const { cost } = report;
  const units = Object.keys(cost.totals) as AuditionBill["currency"][];
  if (retained > 0 && !report.unavailable && cost.bills === cost.finished && units.length === 1) {
    const currency = units[0];
    cost.perRetained = { currency, micros: Math.round(cost.totals[currency]! / retained) };
  }
  return report;
}

export async function collectAuditionInsights(novelId: string) {
  const comparisons = new DirectComparisons();
  const groups = new Map<AuditionTask, ReturnType<typeof groupFor>>();
  let reworked = 0;
  let lastId: string | undefined;
  // Bound memory even for long-running books. Do not return raw prompts, drafts, ids or individual ballots.
  while (true) {
    const rows: Array<{ id: string; snapshotData: string }> = await prisma.novelSnapshot.findMany({
      where: { novelId, triggerType, ...(lastId ? { id: { gt: lastId } } : {}) },
      orderBy: { id: "asc" }, take: 32, select: { id: true, snapshotData: true },
    });
    if (!rows.length) break;
    const batch = rows.map((row) => JSON.parse(row.snapshotData) as RecordData);
    const states = await getSecondDraftApplicationStates(novelId,
      batch.flatMap((data) => data.applied && !data.view.reworked && !data.view.challengeOf ? [data.applied] : []));
    for (const data of batch) {
      if (data.view.challengeOf) continue;
      if (data.view.reworked) {
        reworked++;
        continue;
      }
      const task = data.view.source.task ?? "scene";
      const group = groups.get(task) ?? groupFor(task);
      groups.set(task, group);
      countTrial(group, data, states, comparisons);
    }
    lastId = rows[rows.length - 1].id;
    if (rows.length < 32) break;
  }
  const tasks = auditionTasks.flatMap((task) => {
    const group = groups.get(task);
    return group ? [summarize(group)] : [];
  });
  return { tasks, reworked, pairs: comparisons.pairs() };
}
