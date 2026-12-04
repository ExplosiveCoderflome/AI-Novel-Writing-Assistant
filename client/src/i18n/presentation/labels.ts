import { i18n } from "../index.ts";

/** Labels are presentation only. Keep identifiers in the underlying records. */
export function presentLabel(labels: object, value: unknown, fallback: string): string {
  if (typeof value !== "string" || !Object.hasOwn(labels, value)) return fallback;
  const label = (labels as Record<string, unknown>)[value];
  return typeof label === "string" && label.trim() ? label : fallback;
}

const statusKeys = {
  draft: "runtimeDraft", planned: "runtimePlanned", not_started: "runtimePlanned",
  pending: "runtimePending", queued: "runtimeQueued", running: "runtimeRunning",
  ready: "runtimeReady", succeeded: "runtimeCompleted", completed: "runtimeCompleted",
  failed: "runtimeFailed", cancelled: "runtimeCancelled", canceled: "runtimeCancelled",
  blocked: "runtimeBlocked", paused: "runtimePaused", waiting_approval: "runtimeApproval",
  waiting_recovery: "runtimeRecovery", confirmed: "runtimeConfirmed", user_edited: "runtimeConfirmed",
} as const;
export function presentStatus(value: unknown): string {
  if (typeof value !== "string" || !Object.hasOwn(statusKeys, value)) return presentationFallback("status");
  return i18n.t(statusKeys[value as keyof typeof statusKeys], {ns: "commonControls"});
}
const fallbackKeys = {status:"runtimeUnknownStatus", stage:"runtimeStage", field:"runtimeField", item:"runtimeItem", event:"runtimeEvent", purpose:"runtimePurpose"} as const;
export function presentationFallback(kind: keyof typeof fallbackKeys): string {
  return i18n.t(fallbackKeys[kind], {ns:"commonControls"});
}
