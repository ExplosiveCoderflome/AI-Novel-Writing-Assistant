import type {TaskStatus,UnifiedTaskSummary} from "@ai-novel/shared/types/task";

export interface ListTasksFilters {
  kind?: "book_analysis" | "novel_pipeline" | "knowledge_document" | "image_generation" | "agent_run" | "novel_workflow" | "style_extraction";
  status?: TaskStatus;
  keyword?: string;
  limit?: number;
  cursor?: string;
}

export interface CursorPayload {
  status: TaskStatus;
  updatedAt: string;
  id: string;
}

export const STATUS_RANK: Record<TaskStatus, number> = {
  running: 0,
  waiting_approval: 1,
  queued: 2,
  failed: 3,
  cancelled: 4,
  succeeded: 5,
};

export function normalizeKeyword(value: string | undefined): string | undefined {
  const keyword = value?.trim();
  return keyword ? keyword : undefined;
}

export function normalizeLimit(value: number | undefined): number {
  if (!value || Number.isNaN(value)) {
    return 30;
  }
  return Math.max(1, Math.min(100, Math.floor(value)));
}

export function statusRank(status: TaskStatus): number {
  return STATUS_RANK[status] ?? 99;
}

export function toCursor(summary: UnifiedTaskSummary): string {
  const payload: CursorPayload = {
    status: summary.status,
    updatedAt: summary.updatedAt,
    id: summary.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function parseCursor(cursor: string | undefined): CursorPayload | null {
  if (!cursor?.trim()) {
    return null;
  }
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as CursorPayload;
    if (!parsed?.status || !parsed.updatedAt || !parsed.id) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function compareTaskSummary(left: UnifiedTaskSummary, right: UnifiedTaskSummary): number {
  const leftRank = statusRank(left.status);
  const rightRank = statusRank(right.status);
  if (leftRank !== rightRank) {
    return leftRank - rightRank;
  }
  if (left.updatedAt !== right.updatedAt) {
    return right.updatedAt.localeCompare(left.updatedAt);
  }
  return right.id.localeCompare(left.id);
}

export function isAfterCursor(summary: UnifiedTaskSummary, cursor: CursorPayload): boolean {
  const rankDiff = statusRank(summary.status) - statusRank(cursor.status);
  if (rankDiff !== 0) {
    return rankDiff > 0;
  }
  if (summary.updatedAt !== cursor.updatedAt) {
    return summary.updatedAt < cursor.updatedAt;
  }
  return summary.id < cursor.id;
}

export function toLegacyTaskStatus(
  status: TaskStatus | undefined,
): "queued" | "running" | "succeeded" | "failed" | "cancelled" | undefined {
  if (!status || status === "waiting_approval") {
    return undefined;
  }
  return status;
}

export function mapBookStatusToTaskStatus(status: string): TaskStatus | null {
  if (status === "queued" || status === "running" || status === "succeeded" || status === "failed" || status === "cancelled") {
    return status;
  }
  return null;
}
