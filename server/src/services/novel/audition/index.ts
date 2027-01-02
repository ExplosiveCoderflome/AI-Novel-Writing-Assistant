import { randomInt } from "node:crypto";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type { AuditionCommand, AuditionStart, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { AppError } from "../../../middleware/errorHandler";
import { adoptScene, withAdoption } from "./adoption";
import { capture, conflict, loadTrial, repeat } from "./store";
import { readScene, sameModel, writeScene, type SealedTask } from "./trial";

export { getPassage } from "./adoption";
export { listTrials } from "./store";
export { getAuditionInsights, recommendWritingModels } from "./recommendations";

type Store = Awaited<ReturnType<typeof loadTrial>>;
const active = new Map<string, AbortController>();
const maxDuration = 420_000;

async function checkInterrupted(store: Store) {
  const { data } = store;
  if (data.view.state !== "running" || active.has(data.view.id)) return;
  const started = data.startedAt ?? 0;
  // A peer can own a trial started before this worker booted. Allow time to save the final receipt.
  const age = Date.now() - started;
  const mayBeRunning = process.env.AI_NOVEL_MULTI_INSTANCE === "true" || age < process.uptime() * 1000;
  if (mayBeRunning && age < maxDuration + 30_000) return;
  data.view.state = "interrupted";
  data.view.unsuccessful = data.progress;
  await store.save();
}

export async function getTrial(novelId: string, id: string) {
  const store = await loadTrial(novelId, id);
  await checkInterrupted(store);
  return publicView(await withAdoption(novelId, store.data));
}

async function start(novelId: string, store: Store, command: AuditionStart, disconnected: AbortSignal) {
  const { data } = store;
  const { view } = data;
  if (view.state !== "saved") conflict();
  if (sameModel(...command.targets)) {
    throw new AppError("Two distinct models required", 400, undefined, {
      uiMessage: { key: "serviceErrors:auditionSameTarget" },
    });
  }
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, disconnected, AbortSignal.timeout(maxDuration)]);
  const task: SealedTask = {
    novelId, language: normalizeWritingLanguage(view.language),
    excerpt: view.excerpt, question: view.question, chapterOrder: view.chapterOrder,
  };
  view.state = "running";
  view.outputLimit = command.outputLimit;
  data.startedAt = Date.now();
  data.progress = [];
  await store.save(); // Claim before any external effect. Only one window can spend this budget.
  active.set(view.id, controller);
  try {
    const completed: Array<Awaited<ReturnType<typeof writeScene>>> = [];
    for (const target of command.targets) {
      if (signal.aborted) break;
      const result = await writeScene({ task, target, limit: command.outputLimit, signal });
      data.progress.push(result.receipt);
      if (!result.output) break;
      completed.push(result);
      await store.save();
    }
    const [a, b] = randomInt(2) ? completed.reverse() : completed;
    if (a?.output && b?.output && !signal.aborted) {
      const candidates: [string, string] = [a.output, b.output];
      const readings = [];
      if (command.reader) {
        for (const scene of candidates) {
          if (signal.aborted) break;
          const read = await readScene({ task, target: command.reader, limit: command.outputLimit, signal }, scene);
          readings.push(read);
          data.progress.push(read.receipt);
          await store.save();
        }
      }
      if (!signal.aborted) {
        data.sealed = { writers: [a.receipt, b.receipt], ...(command.reader ? { readings } : {}) };
        view.candidates = candidates;
        view.state = "blind";
      }
    }
    if (view.state === "running") {
      view.state = controller.signal.aborted || disconnected.aborted ? "cancelled" : "failed";
      view.unsuccessful = data.progress;
    }
    delete data.progress;
    await store.save();
    return view;
  } finally {
    active.delete(view.id);
  }
}

function publicView(view: AuditionView): AuditionView {
  if (view.state !== "blind" && view.state !== "running") return view;
  const { chapterId, chapterOrder, question } = view.source;
  return { ...view, source: { chapterId, chapterOrder, question, task: view.source.task, note: "" } };
}

export async function actOnTrial(
  novelId: string, command: AuditionCommand, signal: AbortSignal,
): Promise<AuditionView | null> {
  const view = await executeCommand(novelId, command, signal);
  return view && publicView(view);
}

async function executeCommand(
  novelId: string, command: AuditionCommand, signal: AbortSignal,
): Promise<AuditionView | null> {
  if (command.action === "save") return capture(novelId, command.source);
  const store = await loadTrial(novelId, command.id);
  await checkInterrupted(store);
  const { data } = store;
  const { view } = data;
  if (command.action === "cancel") {
    // Each run has a unique id. A retry always creates a separate record.
    if (view.state !== "running") return withAdoption(novelId, data);
    if (view.version !== command.version) conflict();
    const controller = active.get(command.id);
    if (!controller) conflict();
    controller.abort();
    return view;
  }
  if (view.version !== command.version || view.state === "running") conflict();
  switch (command.action) {
    case "adopt":
      return adoptScene(novelId, store, command);
    case "forget":
      await store.forget();
      return null;
    case "bookmark":
      if (view.state === "blind") conflict();
      view.revisit = command.revisit;
      await store.save();
      return withAdoption(novelId, data);
    case "amend": {
      if (view.state === "blind" || view.state === "saved") conflict();
      if (command.decision) {
        if (!view.outcome) conflict();
        // Once a model identity is known, a changed decision can never become a blind vote again.
        if (view.outcome.vote !== command.decision.vote) view.voteChanged = true;
        Object.assign(view.outcome, command.decision);
      }
      view.source.note = command.note;
      view.editingMinutes = command.editingMinutes ?? undefined;
      view.bill = command.bill ?? undefined;
      await store.save();
      return withAdoption(novelId, data);
    }
    case "rework":
      if (view.state === "blind" || command.question === view.question) conflict();
      return repeat(novelId, data, command.question);
    case "retry":
      if (view.state === "blind" || view.state === "saved") conflict();
      return repeat(novelId, data);
    case "start":
      return start(novelId, store, command, signal);
    case "vote":
      if (view.state !== "blind" || !data.sealed || !view.candidates) conflict();
      view.outcome = { ...data.sealed, vote: command.vote, reason: command.reason };
      view.state = "revealed";
      delete data.sealed;
      await store.save();
      return view;
  }
}
