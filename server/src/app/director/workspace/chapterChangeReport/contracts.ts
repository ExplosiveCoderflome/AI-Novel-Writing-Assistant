import type { ChapterChangeDialogueInfluence } from "@ai-novel/shared/types/director/chapterChangeReport";
import type {
  ChapterInvocationReceiptEntry,
  StoredChapterContextDeliveryReceipt,
} from "../../../../services/novel/runtime/chapterContextDeliveryReceipt";

export function compact(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function parseJsonRecord(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function extractCheckpointReason(metadataJson: string | null | undefined): string | null {
  const parsed = parseJsonRecord(metadataJson);
  if (!parsed) return null;
  const direct = typeof parsed.reason === "string"
    ? compact(parsed.reason)
    : typeof parsed.error === "string"
      ? compact(parsed.error)
      : "";
  if (direct) return direct;
  const result = parsed.result && typeof parsed.result === "object"
    ? (parsed.result as Record<string, unknown>)
    : null;
  const nested = result && typeof result.reason === "string" ? compact(result.reason) : "";
  return nested || null;
}

export function parseEvidenceStrings(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const results: string[] = [];
    for (const item of parsed) {
      if (typeof item === "string") {
        const text = compact(item);
        if (text) results.push(text);
      } else if (item && typeof item === "object") {
        const record = item as { quote?: unknown; excerpt?: unknown; summary?: unknown; detail?: unknown };
        const text = compact(
          typeof record.quote === "string"
            ? record.quote
            : typeof record.excerpt === "string"
              ? record.excerpt
              : typeof record.summary === "string"
                ? record.summary
                : typeof record.detail === "string"
                  ? record.detail
                  : "",
        );
        if (text) results.push(text);
      }
    }
    return [...new Set(results)].slice(0, 4);
  } catch {
    return [];
  }
}


export interface ChapterChangeReportCheckpointInput {
  contentHash: string;
  artifactType: string;
  syncMode?: string | null;
  status: string;
  sourceStage: string | null;
  metadataJson?: string | null;
  updatedAt?: Date | null;
}

export interface ChapterChangeReportJobStatusInput {
  status: string;
  lastError: string | null;
  leaseExpiresAt?: Date | null;
  updatedAt?: Date | null;
}

export interface ChapterChangeReportNextChapterInput {
  id: string;
  order: number;
  title: string;
  hasProse: boolean;
  taskSheet: string | null;
  updatedAt: Date;
}

export interface ChapterChangeReportSourceInput {
  novelId: string;
  chapter: {
    id: string;
    order: number;
    title: string;
    content: string | null;
    humanEditedAt: Date | null;
    updatedAt: Date;
  };
  summaryText: string | null;
  summaryUpdatedAt?: Date | null;
  hasPendingRestoreFollowUp?: boolean;
  pendingRestoreArtifactError?: string | null;
  hasPendingRestoreVoiceFollowUp?: boolean;
  pendingRestoreVoiceError?: string | null;
  activeDirectorRunId?: string | null;
  isDirectorRunActive?: boolean;
  manualSyncJob?: ChapterChangeReportJobStatusInput | null;
  manualSyncJobMissing?: boolean;
  timelineSyncJob?: ChapterChangeReportJobStatusInput | null;
  timelineSyncJobMissing?: boolean;
  nextChapter?: ChapterChangeReportNextChapterInput | null;
  nextChapterDeliveryReceipt?: StoredChapterContextDeliveryReceipt | null;
  /** Sanitized per-attempt invocation ledger for the next chapter (read-only). */
  nextChapterInvocationReceipts?: ChapterInvocationReceiptEntry[];
  snapshot: {
    summary: string | null;
    updatedAt: Date;
    characterStates: Array<{
      characterId: string;
      characterName: string;
      summary: string | null;
      emotion: string | null;
      currentGoal: string | null;
    }>;
    relationStates: Array<{
      sourceCharacterName: string;
      targetCharacterName: string;
      summary: string | null;
    }>;
    foreshadowStates: Array<{
      id: string;
      title: string;
      summary: string | null;
      status: string;
      setupChapterId: string | null;
      payoffChapterId: string | null;
    }>;
  } | null;
  checkpoints: ChapterChangeReportCheckpointInput[];
  payoffItems: Array<{
    id: string;
    title: string;
    summary: string;
    currentStatus: string;
    setupChapterId: string | null;
    payoffChapterId: string | null;
    lastTouchedChapterId: string | null;
    evidenceJson: string | null;
  }>;
  resourceItems: Array<{
    id: string;
    name: string;
    summary: string;
    status: string;
    holderCharacterName: string | null;
    ownerName: string | null;
  }>;
  dialogueInfluences: Array<{
    id: string;
    characterId: string;
    characterName: string;
    summary: string;
    behaviorGuidance: string;
    emotionalGuidance: string | null;
    relationTension: string | null;
    status: ChapterChangeDialogueInfluence["status"];
    targetStartChapterOrder: number;
    targetEndChapterOrder: number;
    activatedAt?: Date | null;
    evidenceJson?: string | null;
    resolvedChapterId: string | null;
    resolutionEvidenceJson: string | null;
  }>;
}

