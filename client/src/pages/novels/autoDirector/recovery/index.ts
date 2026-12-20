import type { DirectorVersion } from "@ai-novel/shared/types/director/version";

/** The saved task version owns recovery, including tasks created before a book exists. */
export function usesOpeningRetry(task: { resumeTarget?: { novelId?: string | null } | null; meta?: Record<string, unknown> } | null | undefined,
  selectedVersion: DirectorVersion): boolean {
  return !task?.resumeTarget?.novelId && (task?.meta?.directorVersion ?? selectedVersion) === "v2";
}

type Model = { provider?: string | null; model?: string | null };
type RetrySource = "current" | "planner" | "saved";

export function openingRetryChoices(
  models: Partial<Record<RetrySource, Model | null>>,
  available: ReadonlySet<string>,
) {
  const choices: Array<{ source: RetrySource; provider: string; model: string }> = [];
  for (const source of ["current", "planner", "saved"] as const) {
    const provider = models[source]?.provider?.trim();
    const model = models[source]?.model?.trim();
    if (!provider || !model || !available.has(provider)) continue;
    if (choices.some(choice => choice.provider === provider && choice.model === model)) continue;
    choices.push({ source, provider, model });
  }
  return choices;
}
