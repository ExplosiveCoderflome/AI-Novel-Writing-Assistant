import { randomUUID } from "node:crypto";
import { z } from "zod";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import {
  auditionTasks, minimumComparisonBriefs, recommendationOutputLimit,
  type AuditionInsights, type AuditionRecommendations, type RequestRecommendation,
} from "@ai-novel/shared/types/novel/modelAudition";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import {
  modelRecommendationPrompt, recommendationSchema, type RecommendationOutput,
} from "../../../../prompting/prompts/novel/branching/modelRecommendation.prompts";
import { computeExactProseHash } from "../../context";
import { collectAuditionInsights } from "../insights";
import { boundedCall } from "../trial";
import { activePlanner, availableModels } from "./catalog";
import { anonymize, hasSupport, supports, type Pair } from "./evidence";

const triggerType = "model_audition_plan";
const plannerTimeoutMs = 90_000;
const storedPlan = z.object({ revision: z.string(), generatedAt: z.string(), output: recommendationSchema });
type Plan = z.infer<typeof storedPlan>;
type Status = AuditionRecommendations["tasks"][number];

function snapshotKey(novelId: string) {
  return { id: "audition-plan-" + novelId, novelId, triggerType };
}

function invalidResult(): never {
  throw new AppError("Invalid recommendation evidence", 422, undefined, {
    uiMessage: { key: "serviceErrors:auditionAdviceInvalid" },
  });
}

function stale(): never {
  throw new AppError("Recommendation context changed", 409, undefined, {
    uiMessage: { key: "serviceErrors:auditionAdviceStale" },
  });
}

function project(tasks: Status[], eligible: Pair[], output: RecommendationOutput): Status[] {
  const rows = anonymize(eligible);
  const choices = new Map(output.choices.map((item) => [item.task, item]));
  if (choices.size !== output.choices.length || choices.size !== tasks.filter((t) => t.state === "ready").length) {
    invalidResult();
  }
  return tasks.map((task) => {
    if (task.state !== "ready") return task;
    const choice = choices.get(task.task);
    if (!choice) invalidResult();
    const { side, basis } = choice;
    if (side === "none") {
      if (choice.pair !== "" || basis !== "uncertain") invalidResult();
      return { ...task, state: "abstained" };
    }
    const pair = eligible[rows.findIndex((row) => row.task === task.task && row.pair === choice.pair)];
    if (!pair || basis === "uncertain" || !supports(pair.counts, side, basis)) invalidResult();
    const other = side === "left" ? "right" : "left";
    const { distinct, ties, neither, mixed, outputLimit } = pair.counts;
    const primary = pair.counts[side];
    const alternative = pair.counts[other];
    return {
      task: task.task, state: "recommended", distinct,
      suggestion: {
        task: task.task, preferred: pair[side], alternative: pair[other], basis, outputLimit,
        distinct, ties, neither, mixed, wins: primary.wins, losses: alternative.wins,
        retained: primary.retained, alternativeRetained: alternative.retained,
        undone: primary.undone, alternativeUndone: alternative.undone,
      },
    };
  });
}

async function prepare(novelId: string) {
  const { pairs, ...insights } = await collectAuditionInsights(novelId);
  const sufficient = pairs.filter((p) => p.counts.distinct >= minimumComparisonBriefs);
  const available = sufficient.length ? await availableModels(sufficient) : () => false;
  const eligible: Pair[] = [];
  const tasks: Status[] = [];
  for (const task of auditionTasks) {
    const rows = pairs.filter((p) => p.counts.task === task);
    if (!rows.length) continue;
    const distinct = Math.max(...rows.map((p) => p.counts.distinct));
    const visible = rows.filter((p) => p.counts.distinct >= minimumComparisonBriefs
      && available(p.left) && available(p.right));
    const shortlist = visible.sort((a, b) => b.counts.distinct - a.counts.distinct).slice(0, 8);
    const state = distinct < minimumComparisonBriefs ? "insufficient" : !visible.length ? "unavailable"
      : shortlist.some(hasSupport) ? "ready" : "inconclusive";
    tasks.push({ task, distinct, state });
    if (state === "ready") {
      // Bound the planner context by sample coverage. Include counterevidence, even for pairs without a lead.
      eligible.push(...shortlist);
    }
  }
  const planner = eligible.length ? await activePlanner() : undefined;
  const revision = computeExactProseHash(JSON.stringify([novelId, modelRecommendationPrompt.version, planner, eligible]));
  const stored = await prisma.novelSnapshot.findFirst({
    where: snapshotKey(novelId), select: { snapshotData: true, label: true },
  });
  const saved = stored && storedPlan.nullable().parse(JSON.parse(stored.snapshotData));
  const plan = saved && saved.revision === revision ? saved : undefined;
  const recommendations: AuditionRecommendations = {
    revision, planner, generatedAt: plan?.generatedAt, stale: !!saved && !plan,
    tasks: plan ? project(tasks, eligible, plan.output) : tasks,
  };
  return { insights, recommendations, eligible, plan, stored };
}

export async function getAuditionInsights(novelId: string): Promise<AuditionInsights> {
  const { insights, recommendations } = await prepare(novelId);
  return { ...insights, recommendations };
}

function busy(): never {
  throw new AppError("Recommendation in progress", 409, undefined, {
    uiMessage: { key: "serviceErrors:auditionAdviceBusy" },
  });
}

// Claim the internal row before billing. Its label holds only a temporary owner and expiry.
// Keep the prior plan readable, including when generation fails or the worker exits.
async function claimPlan(novelId: string, stored: Awaited<ReturnType<typeof prepare>>["stored"]) {
  const where = snapshotKey(novelId);
  if (stored?.label && Number(stored.label.split(":")[0]) > Date.now()) busy();
  const label = String(Date.now() + plannerTimeoutMs + 30_000) + ":" + randomUUID();
  const snapshotData = stored?.snapshotData ?? "null";
  if (stored) {
    const claimed = await prisma.novelSnapshot.updateMany({
      where: { ...where, label: stored.label, snapshotData }, data: { label },
    });
    if (!claimed.count) busy();
  } else {
    try {
      await prisma.novelSnapshot.create({ data: { ...where, label, snapshotData } });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") busy();
      throw error;
    }
  }
  return { ...where, label, snapshotData };
}

/** Billable analysis is always explicit. Reads, retries of a completed decision and stale previews cost nothing. */
export async function recommendWritingModels(
  novelId: string, request: RequestRecommendation, signal: AbortSignal,
): Promise<AuditionInsights> {
  const { insights, recommendations, eligible, plan, stored } = await prepare(novelId);
  const { revision, planner } = recommendations;
  if (!request.confirmed || request.revision !== revision || !eligible.length || !planner) stale();
  if (plan) return { ...insights, recommendations };
  const novel = await prisma.novel.findUnique({ where: { id: novelId }, select: { writingLanguage: true } });
  if (!novel) stale();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(plannerTimeoutMs)]);
  deadline.throwIfAborted();
  const claim = await claimPlan(novelId, stored);
  let committed = false;
  try {
    const result = await boundedCall({
      task: { novelId, language: normalizeWritingLanguage(novel.writingLanguage) },
      target: planner, limit: recommendationOutputLimit, stage: "model_audition_plan", signal: deadline,
    }, (options) => runStructuredPrompt({
      asset: modelRecommendationPrompt,
      promptInput: { pairs: anonymize(eligible) },
      options: { ...options, temperature: 0 },
    }));
    if (!result.output || result.receipt.status !== "complete") {
      throw new AppError("Model recommendation failed", 502, undefined, {
        uiMessage: { key: "serviceErrors:auditionAdviceFailed" },
      });
    }
    const output = result.output;
    const current = await prepare(novelId);
    if (current.recommendations.revision !== revision || current.stored?.label !== claim.label) stale();
    const projected = project(current.recommendations.tasks, eligible, output);
    deadline.throwIfAborted();
    const generatedAt = new Date().toISOString();
    const snapshotData = JSON.stringify({ revision, generatedAt, output } satisfies Plan);
    const written = await prisma.novelSnapshot.updateMany({
      where: claim, data: { snapshotData, label: null },
    });
    if (written.count !== 1) stale();
    committed = true;
    return { ...current.insights, recommendations: { ...recommendations, stale: false, generatedAt, tasks: projected } };
  } finally {
    if (!committed) await prisma.novelSnapshot.updateMany({ where: claim, data: { label: null } });
  }
}
