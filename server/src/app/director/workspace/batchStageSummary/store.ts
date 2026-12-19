import { createHash, randomUUID } from "node:crypto";
import {
  batchStageSummarySettingsSchema,
  batchStageSummaryStoredPayloadSchema,
  getBatchStageSummaryCoverage,
  type BatchStageSummaryModelOutput,
  type BatchStageSummaryRange,
  type BatchStageSummarySettings,
  type BatchStageSummaryStoredPayload,
} from "@ai-novel/shared/types/director/batchStageSummary";
import {
  BATCH_STAGE_SUMMARY_ARTIFACT_TYPE,
  BATCH_STAGE_SUMMARY_SETTINGS_TYPE,
} from "../../../../modules/director";
import { prisma } from "../../../../db/prisma";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import {
  buildBatchStageFingerprint,
  buildBatchStageSummaryScope,
} from "./fingerprint";
import {
  loadScopedRangeAndBoundaryChapters,
  type BatchStageSummaryDb,
} from "./loader";

export { BATCH_STAGE_SUMMARY_ARTIFACT_TYPE, BATCH_STAGE_SUMMARY_SETTINGS_TYPE };
export const BATCH_STAGE_SUMMARY_SETTINGS_SCOPE = "book";

const DEFAULT_SETTINGS: BatchStageSummarySettings = {
  autoRunOnBatchComplete: false,
};

function hashValue(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function readBatchStageSummarySettings(
  novelId: string,
  db: BatchStageSummaryDb = prisma,
): Promise<BatchStageSummarySettings> {
  const row = await db.directorNextArtifact.findFirst({
    where: {
      novelId,
      type: BATCH_STAGE_SUMMARY_SETTINGS_TYPE,
      scope: BATCH_STAGE_SUMMARY_SETTINGS_SCOPE,
    },
    orderBy: { version: "desc" },
    select: { contentRef: true },
  });
  if (!row?.contentRef) {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const parsed = batchStageSummarySettingsSchema.safeParse(JSON.parse(row.contentRef));
    return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function writeBatchStageSummarySettings(
  novelId: string,
  settings: BatchStageSummarySettings,
): Promise<BatchStageSummarySettings> {
  const normalized = batchStageSummarySettingsSchema.parse(settings);
  return withSqliteRetry(
    () => prisma.$transaction(async (tx) => {
      await tx.novel.updateMany({
        where: { id: novelId },
        data: { directorEpoch: { increment: 0 } },
      });
      const latest = await tx.directorNextArtifact.findFirst({
        where: {
          novelId,
          type: BATCH_STAGE_SUMMARY_SETTINGS_TYPE,
          scope: BATCH_STAGE_SUMMARY_SETTINGS_SCOPE,
        },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const nextVersion = (latest?.version ?? 0) + 1;
      await tx.directorNextArtifact.create({
        data: {
          id: `${novelId}:${BATCH_STAGE_SUMMARY_SETTINGS_TYPE}:${nextVersion}`,
          novelId,
          type: BATCH_STAGE_SUMMARY_SETTINGS_TYPE,
          scope: BATCH_STAGE_SUMMARY_SETTINGS_SCOPE,
          version: nextVersion,
          status: "confirmed",
          protectedUserContent: true,
          contentRef: JSON.stringify(normalized),
          contentHash: hashValue(normalized),
        },
      });
      return normalized;
    }),
    { label: "director.batch_stage_summary.settings.write" },
  );
}

function readStoredPayload(content: string): BatchStageSummaryStoredPayload | null {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return null; // Ignore malformed historical entries in read projections.
  }
  const parsed = batchStageSummaryStoredPayloadSchema.safeParse(raw);
  if (!parsed.success) return null;
  const record = parsed.data;
  if (record.status === "failed") return record;
  const coverage = getBatchStageSummaryCoverage(record);
  if (!coverage.checked) return null;
  return { ...record, status: coverage.missingOrders.length ? "partial" : "completed" };
}

export async function readStoredBatchStageSummaries(
  novelId: string,
  options?: {
    range?: BatchStageSummaryRange;
    limit?: number;
  },
  db: BatchStageSummaryDb = prisma,
): Promise<BatchStageSummaryStoredPayload[]> {
  const limit = Math.max(1, Math.min(options?.limit ?? 20, 50));
  const scope = options?.range ? buildBatchStageSummaryScope(options.range) : undefined;
  const rows = await db.directorNextArtifact.findMany({
    where: {
      novelId,
      type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE,
      ...(scope ? { scope } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { version: "desc" }],
    take: limit,
    select: { contentRef: true },
  });

  const results: BatchStageSummaryStoredPayload[] = [];
  for (const row of rows) {
    const record = readStoredPayload(row.contentRef);
    if (record) results.push(record);
  }
  return results;
}

export interface PersistBatchStageSummaryInput {
  novelId: string;
  runId: string | null;
  range: BatchStageSummaryRange;
  status: BatchStageSummaryStoredPayload["status"];
  triggerMode: "auto" | "manual";
  fingerprint: string;
  chapterHashes: Record<string, string>;
  chapterOrdersById: Record<string, number>;
  planHashes: Record<string, string>;
  previousBoundary: import("@ai-novel/shared/types/director/batchStageSummary").BatchStageSummaryPreviousBoundary | null;
  coverageNote: string | null;
  coverageDetails?: BatchStageSummaryStoredPayload["coverageDetails"];
  error: string | null;
  errorUiMessage?: BatchStageSummaryStoredPayload["errorUiMessage"];
  summary: BatchStageSummaryModelOutput | null;
}

export interface PersistBatchStageSummaryResult {
  persisted: boolean;
  skippedReason: "stale_version" | "existing_completed_same_version" | "existing_partial_same_version" | null;
  record: BatchStageSummaryStoredPayload | null;
}

/**
 * Atomically verifies live chapter/plan hashes inside the write transaction before persisting.
 * Prevents stale in-flight LLM summaries (or stale failures) from overwriting newer manuscript versions.
 */
export async function persistBatchStageSummaryGuarded(
  input: PersistBatchStageSummaryInput,
): Promise<PersistBatchStageSummaryResult> {
  const scope = buildBatchStageSummaryScope(input.range);

  return withSqliteRetry(
    () => prisma.$transaction(async (tx) => {
      await tx.novel.updateMany({
        where: { id: input.novelId },
        data: { directorEpoch: { increment: 0 } },
      });

      const scopedLive = await loadScopedRangeAndBoundaryChapters(input.novelId, input.range, tx);
      const liveFingerprint = buildBatchStageFingerprint(
        input.range,
        scopedLive.chaptersInRange,
        scopedLive.previousBoundary,
      ).fingerprint;
      if (scopedLive.chaptersInRange.length === 0 || liveFingerprint !== input.fingerprint) {
        return {
          persisted: false,
          skippedReason: "stale_version" as const,
          record: null,
        };
      }

      const latest = await tx.directorNextArtifact.findFirst({
        where: {
          novelId: input.novelId,
          type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE,
          scope,
        },
        orderBy: { version: "desc" },
        select: {
          version: true,
          status: true,
          contentHash: true,
          contentRef: true,
        },
      });

      const previous = latest?.contentHash === input.fingerprint ? readStoredPayload(latest.contentRef) : null;
      const nextOrders = new Set(input.summary?.chapterChecks.map((check) => check.chapterOrder));
      const losesCoverage = previous?.summary?.chapterChecks.some((check) => !nextOrders.has(check.chapterOrder));
      if (previous && previous.status !== "failed" && input.status !== "completed"
        && (input.status === "failed" || previous.status === "completed" || losesCoverage)) {
        return {
          persisted: false,
          skippedReason: previous.status === "completed"
            ? "existing_completed_same_version" as const
            : "existing_partial_same_version" as const,
          record: null,
        };
      }

      let verifiedRunId: string | null = null;
      if (input.runId) {
        const existingRun = await tx.directorNextRun.findFirst({
          where: { id: input.runId, novelId: input.novelId },
          select: { id: true },
        });
        verifiedRunId = existingRun?.id ?? null;
      }

      const nextVersion = (latest?.version ?? 0) + 1;
      const generatedAt = new Date().toISOString();
      const recordId = `bss_${randomUUID()}`;
      const payload: BatchStageSummaryStoredPayload = {
        id: recordId,
        novelId: input.novelId,
        runId: verifiedRunId,
        scope,
        range: input.range,
        status: input.status,
        triggerMode: input.triggerMode,
        generatedAt,
        fingerprint: input.fingerprint,
        chapterHashes: input.chapterHashes,
        chapterOrdersById: input.chapterOrdersById,
        planHashes: input.planHashes,
        previousBoundary: input.previousBoundary,
        coverageNote: input.coverageNote,
        coverageDetails: input.coverageDetails,
        error: input.error,
        ...(input.errorUiMessage ? { errorUiMessage: input.errorUiMessage } : {}),
        summary: input.summary,
      };

      // DirectorNextArtifact.status must stay strictly within ArtifactStatus ("draft" | "confirmed" | "user_edited" | "stale")
      // so PrismaArtifactLedger.listByNovel / FactsLoader never reject auxiliary rows.
      await tx.directorNextArtifact.create({
        data: {
          id: `${input.novelId}:${BATCH_STAGE_SUMMARY_ARTIFACT_TYPE}:${scope}:${nextVersion}`,
          novelId: input.novelId,
          type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE,
          scope,
          version: nextVersion,
          status: input.status === "completed" ? "confirmed" : input.status === "partial" ? "draft" : "stale",
          protectedUserContent: false,
          contentRef: JSON.stringify(payload),
          contentHash: input.fingerprint,
          producedByRunId: verifiedRunId,
        },
      });

      return {
        persisted: true,
        skippedReason: null,
        record: payload,
      };
    }),
    { label: "director.batch_stage_summary.write" },
  );
}
