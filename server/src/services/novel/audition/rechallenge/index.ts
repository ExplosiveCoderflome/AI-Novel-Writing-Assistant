import { randomUUID } from "node:crypto";
import type { AuditionView, ChallengeStart } from "@ai-novel/shared/types/novel/modelAudition";
import {
  rechallengeSchema, type RechallengeBoard, type RechallengeRequest, type RechallengeRun,
} from "@ai-novel/shared/types/novel/modelRechallenge";
import { AppError } from "../../../../middleware/errorHandler";
import { computeExactProseHash } from "../../context";
import { rechallengeCatalog } from "../recommendations/catalog";
import { loadTrial, saveChallenge } from "../store";
import { sameModel } from "../trial";
import { listProblems, openProblem } from "./problems";
import { busy, finish, readProgress } from "./progress";

export { latestRechallenge } from "./progress";

type Writer = (novelId: string, store: Awaited<ReturnType<typeof loadTrial>>,
  request: ChallengeStart, signal: AbortSignal) => Promise<AuditionView>;

function stale(): never {
  throw new AppError("Rechallenge selection changed", 409, undefined, {
    uiMessage: { key: "serviceErrors:rechallengeStale" },
  });
}

async function prepare(novelId: string) {
  const progress = await readProgress(novelId);
  const problems = await listProblems(novelId);
  const { catalog, writer } = await rechallengeCatalog();
  const targets = [...catalog].flatMap(([provider, row]) => [...row.models].map((model) => ({ provider, model })));
  const revision = computeExactProseHash(JSON.stringify([
    novelId, progress.latest?.id, problems, writer, targets, [...catalog.values()].map((row) => row.baseURL),
  ]));
  const board: RechallengeBoard = { revision, writer, targets, problems, latest: progress.latest };
  return { board, catalog, progress };
}

export async function getRechallengeBoard(novelId: string) {
  return (await prepare(novelId)).board;
}

export async function runRechallenge(
  novelId: string, input: RechallengeRequest, signal: AbortSignal, write: Writer,
): Promise<RechallengeRun> {
  const request = rechallengeSchema.parse(input);
  const { target, outputLimit, totalOutputLimit } = request;
  const { board, catalog, progress } = await prepare(novelId);
  if (board.latest?.status === "running") busy();
  if (request.revision !== board.revision || !catalog.get(target.provider)?.models.has(target.model)) stale();
  const selected = request.problems.map((id) => {
    const problem = board.problems.find((item) => item.id === id);
    if (!problem || problem.tried.some((model) => sameModel(model, target))) stale();
    return problem;
  });
  const run: RechallengeRun = {
    id: randomUUID(), startedAt: new Date().toISOString(), target, outputLimit, totalOutputLimit, status: "running",
    items: selected.map(({ id, chapterOrder }) => ({ problemId: id, chapterOrder, state: "waiting" })),
  };
  signal.throwIfAborted();
  await progress.write(run);
  try {
    for (const [index, problem] of selected.entries()) {
      if (signal.aborted) return finish(run, "cancelled");
      // Another window may have completed a separate draft while the previous request was running.
      if (index > 0) {
        const current = (await listProblems(novelId)).find((item) => item.id === problem.id);
        if (!current || current.tried.some((model) => sameModel(model, target))) return finish(run, "stale");
      }
      const now = (await rechallengeCatalog([target.provider])).catalog.get(target.provider);
      if (!now?.models.has(target.model) || now.baseURL !== catalog.get(target.provider)?.baseURL) {
        return finish(run, "stale");
      }
      const { data } = await loadTrial(novelId, problem.id);
      if (!openProblem(data.view) || data.view.version !== problem.version) return finish(run, "stale");
      if (signal.aborted) return finish(run, "cancelled");
      const attempt = await saveChallenge(novelId, data, "", "", undefined, run.id);
      const item = run.items[index];
      item.attemptId = attempt.id;
      item.state = "running";
      await progress.write(run);
      const store = await loadTrial(novelId, attempt.id);
      if (store.data.view.version !== attempt.version) return finish(run, "stale");
      const result = await write(novelId, store, {
        action: "solve", id: attempt.id, version: attempt.version, confirmed: true, target, outputLimit,
      }, AbortSignal.any([signal, AbortSignal.timeout(100_000)]));
      const receipt = result.draft?.receipt ?? result.unsuccessful?.[0];
      if (receipt) item.requests = receipt.attempts;
      if (receipt?.tokens) item.tokens = receipt.tokens.total;
      if (result.state === "drafted") item.state = "drafted";
      else {
        item.state = signal.aborted || result.state === "cancelled" ? "cancelled" : "failed";
        return finish(run, item.state);
      }
    }
    return finish(run, "completed");
  } catch (error) {
    finish(run, signal.aborted ? "cancelled" : "interrupted");
    throw error;
  } finally {
    await progress.write(run);
  }
}
