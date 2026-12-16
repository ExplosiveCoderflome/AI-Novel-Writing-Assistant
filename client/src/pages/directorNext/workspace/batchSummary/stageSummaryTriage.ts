import type {
  BatchStageSummaryFollowUp,
  BatchStageSummaryFreshness,
} from "@ai-novel/shared/types/director/batchStageSummary";

export type StageSummaryFollowUpTriageStatus =
  | "open"
  | "resolved"
  | "kept_original"
  | "deferred";

export type StageSummaryTriageMap = Record<string, StageSummaryFollowUpTriageStatus>;

const VALID_STATUSES = new Set<StageSummaryFollowUpTriageStatus>([
  "open",
  "resolved",
  "kept_original",
  "deferred",
]);

export function buildStageSummaryTriageStorageKey(novelId: string, recordId: string): string {
  return `ai-novel:director-v2:stage-summary-triage:${novelId}:${recordId}`;
}

export function loadStageSummaryTriage(
  novelId: string,
  recordId: string,
  storage: Pick<Storage, "getItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): StageSummaryTriageMap {
  if (!novelId || !recordId || !storage) {
    return {};
  }
  try {
    const raw = storage.getItem(buildStageSummaryTriageStorageKey(novelId, recordId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: StageSummaryTriageMap = {};
    for (const [id, status] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof status === "string" && VALID_STATUSES.has(status as StageSummaryFollowUpTriageStatus)) {
        clean[id] = status as StageSummaryFollowUpTriageStatus;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveStageSummaryTriage(
  novelId: string,
  recordId: string,
  triage: StageSummaryTriageMap,
  storage: Pick<Storage, "setItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): void {
  if (!novelId || !recordId || !storage) {
    return;
  }
  try {
    storage.setItem(buildStageSummaryTriageStorageKey(novelId, recordId), JSON.stringify(triage));
  } catch {
    // Ignore storage quota/availability errors so triage remains usable in-memory.
  }
}

export function resolveFollowUpTriageState(
  item: Pick<BatchStageSummaryFollowUp, "id" | "affectedChapterOrders">,
  triage: StageSummaryTriageMap,
  freshness: Pick<BatchStageSummaryFreshness, "status" | "changedChapterOrders">,
): {
  status: StageSummaryFollowUpTriageStatus;
  needsRecheck: boolean;
} {
  const status = triage[item.id] ?? "open";
  const changedSet = new Set(freshness.changedChapterOrders);
  const touchesChangedChapter =
    freshness.status === "stale"
    && item.affectedChapterOrders.some((order) => changedSet.has(order));
  return {
    status,
    needsRecheck: touchesChangedChapter,
  };
}

export function isFollowUpHandled(status: StageSummaryFollowUpTriageStatus): boolean {
  return status === "resolved" || status === "kept_original";
}
