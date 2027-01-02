import type { AuditionTarget, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import type { RechallengeProblem } from "@ai-novel/shared/types/novel/modelRechallenge";
import { computeExactProseHash } from "../../context";
import { trialPages } from "../store";
import { sameModel } from "../trial";

export function openProblem(view: AuditionView) {
  return view.revisit && !view.resolved && !view.reworked && !view.challengeOf
    && view.state !== "blind" && view.state !== "running";
}

/** Group only by the inputs the writer actually receives, independent of the A/B order. */
export async function listProblems(novelId: string): Promise<RechallengeProblem[]> {
  const pending = new Map<string, { problem: RechallengeProblem; revealed: boolean; createdAt: string }>();
  const attempted = new Map<string, AuditionTarget[]>();
  for await (const batch of trialPages(novelId)) {
    for (const { view } of batch) {
      if (view.reworked || view.avoid || view.guidance || view.state === "blind" || view.state === "running") continue;
      const { question, excerpt, language, chapterOrder, id, version } = view;
      const key = computeExactProseHash(JSON.stringify([excerpt, question, language]));
      const tried = attempted.get(key) ?? [];
      attempted.set(key, tried);
      const receipts = view.state === "revealed" ? view.outcome?.writers
        : view.state === "drafted" && view.draft ? [view.draft.receipt] : [];
      for (const receipt of receipts ?? []) {
        const { actual, target, status } = receipt;
        if (status === "complete" && actual && sameModel(actual, target) && !tried.some((m) => sameModel(m, actual))) {
          tried.push({ provider: actual.provider, model: actual.model });
        }
      }
      if (!openProblem(view)) continue;
      // Prefer a comparable pair of earlier drafts, then the most recent equivalent original.
      const current = pending.get(key);
      const revealed = view.state === "revealed";
      if (!current || (revealed !== current.revealed ? revealed : view.createdAt > current.createdAt)) {
        pending.set(key, {
          problem: { id, version, chapterOrder, question, excerpt, language, tried }, revealed, createdAt: view.createdAt,
        });
      }
    }
  }
  return [...pending.values()].map((row) => row.problem).sort((a, b) => a.chapterOrder - b.chapterOrder || a.id.localeCompare(b.id));
}
