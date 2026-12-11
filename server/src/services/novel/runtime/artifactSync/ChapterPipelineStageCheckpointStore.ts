import { createHash } from "node:crypto";
import { z } from "zod";
import type { ChapterRuntimePackage, GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import { prisma } from "../../../../db/prisma";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import type { FinalizedRuntimeResult } from "../chapterRuntimePipeline";
import type { ChapterRuntimeRequestInput } from "../chapterRuntimeSchema";
import { buildChapterArtifactContentHash } from "./ChapterArtifactContentVersion";

const DRAFT_CACHE_ARTIFACT_TYPE = "chapter_pipeline_draft_cache:v1";
const ACCEPTANCE_CACHE_ARTIFACT_TYPE = "chapter_pipeline_acceptance_cache:v1";

const scoreSchema = z.object({
  coherence: z.number(),
  pacing: z.number(),
  repetition: z.number(),
  engagement: z.number(),
  voice: z.number(),
  overall: z.number(),
});

const runtimePackageCheckpointSchema = z.object({
  novelId: z.string(),
  chapterId: z.string(),
  context: z.record(z.string(), z.unknown()),
  audit: z.object({
    score: scoreSchema,
    hasBlockingIssues: z.boolean(),
    openIssues: z.array(z.record(z.string(), z.unknown())),
    reports: z.array(z.record(z.string(), z.unknown())),
  }).passthrough(),
  meta: z.record(z.string(), z.unknown()),
}).passthrough();

const draftCheckpointSchema = z.object({
  schemaVersion: z.literal(1),
  content: z.string().min(1),
  lengthControl: z.custom<ChapterRuntimePackage["lengthControl"]>().optional(),
});

const acceptanceCheckpointSchema = z.object({
  schemaVersion: z.literal(1),
  contextFingerprint: z.string().min(1).optional(),
  evaluation: z.object({
    finalContent: z.string().min(1),
    runtimePackage: runtimePackageCheckpointSchema,
    needsRepair: z.boolean(),
    acceptanceResult: z.record(z.string(), z.unknown()).optional(),
    acceptancePersistenceDeferred: z.boolean().optional(),
  }),
});

export interface CachedDraftCheckpoint {
  content: string;
  lengthControl?: ChapterRuntimePackage["lengthControl"];
}

/**
 * Deterministic fingerprint covering model selection, cost mode, chapter mission,
 * obligations, previous-chapter tail, and style context so that plan/context/model
 * edits automatically invalidate cached initial acceptance evaluations.
 */
export function buildInitialAcceptanceContextFingerprint(input: {
  request?: Pick<ChapterRuntimeRequestInput, "provider" | "model" | "temperature" | "executionCostMode">;
  contextPackage?: GenerationContextPackage;
}): string {
  const writeContext = input.contextPackage?.chapterWriteContext;
  const payload = {
    provider: input.request?.provider ?? null,
    model: input.request?.model ?? null,
    temperature: input.request?.temperature ?? null,
    executionCostMode: input.request?.executionCostMode ?? null,
    chapterOrder: input.contextPackage?.chapter?.order ?? null,
    chapterMission: writeContext?.chapterMission ?? null,
    obligationContract: writeContext?.obligationContract ?? null,
    previousChapterTail: writeContext?.previousChapterTail ?? input.contextPackage?.previousChapterTail ?? null,
    previousChapterContent: writeContext?.previousChapterContent ?? input.contextPackage?.previousChapterContent ?? null,
    styleProfileId: input.contextPackage?.styleContext?.matchedBindings?.map((item) => item.styleProfileId) ?? null,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}

/**
 * Lightweight, fail-open intra-chapter stage checkpoint cache.
 * Stored in ChapterArtifactSyncCheckpoint with zero schema migration:
 * - Draft cache is keyed by baseline content hash + job scope.
 * - Initial acceptance cache is keyed by draft content hash + job scope AND
 *   verifies contextFingerprint (model + mission + obligations + previous tail),
 *   so edits to prose, plan, previous chapter, or model automatically invalidate it.
 * - Structural or JSON parse errors degrade cleanly to cache miss instead of
 *   bricking recovery or requiring manual claim confirmation.
 */
export class ChapterPipelineStageCheckpointStore {
  async loadDraft(
    novelId: string,
    chapterId: string,
    scope: string,
    baselineContentHash: string,
  ): Promise<CachedDraftCheckpoint | null> {
    if (!scope || !baselineContentHash) {
      return null;
    }
    try {
      const row = await prisma.chapterArtifactSyncCheckpoint.findUnique({
        where: this.where(novelId, chapterId, baselineContentHash, DRAFT_CACHE_ARTIFACT_TYPE, scope),
        select: { status: true, metadataJson: true },
      });
      if (!row || row.status !== "succeeded" || !row.metadataJson) {
        return null;
      }
      const parsed = draftCheckpointSchema.safeParse(JSON.parse(row.metadataJson));
      if (!parsed.success) {
        return null;
      }
      return {
        content: parsed.data.content,
        lengthControl: parsed.data.lengthControl,
      };
    } catch {
      return null;
    }
  }

  async saveDraft(
    novelId: string,
    chapterId: string,
    scope: string,
    baselineContentHash: string,
    payload: CachedDraftCheckpoint,
  ): Promise<void> {
    if (!scope || !baselineContentHash || !payload.content.trim()) {
      return;
    }
    try {
      const metadataJson = JSON.stringify(draftCheckpointSchema.parse({
        schemaVersion: 1,
        content: payload.content,
        ...(payload.lengthControl !== undefined ? { lengthControl: payload.lengthControl } : {}),
      }));
      const identity = this.where(novelId, chapterId, baselineContentHash, DRAFT_CACHE_ARTIFACT_TYPE, scope);
      await withSqliteRetry(
        () => prisma.chapterArtifactSyncCheckpoint.upsert({
          where: identity,
          create: {
            ...identity.novelId_chapterId_contentHash_artifactType_syncMode,
            status: "succeeded",
            sourceType: "director_v2_production",
            sourceStage: "chapter_draft_cache",
            metadataJson,
          },
          update: {
            status: "succeeded",
            metadataJson,
            updatedAt: new Date(),
          },
        }),
        { label: "chapterStageCheckpoint.saveDraft" },
      );
    } catch (error) {
      console.warn("[chapter-stage-checkpoint] failed to persist draft cache", {
        novelId,
        chapterId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async loadInitialAcceptance(
    novelId: string,
    chapterId: string,
    scope: string,
    content: string,
    contextFingerprint?: string,
  ): Promise<FinalizedRuntimeResult | null> {
    if (!scope || !content.trim()) {
      return null;
    }
    const contentHash = buildChapterArtifactContentHash(content);
    try {
      const row = await prisma.chapterArtifactSyncCheckpoint.findUnique({
        where: this.where(novelId, chapterId, contentHash, ACCEPTANCE_CACHE_ARTIFACT_TYPE, scope),
        select: { status: true, metadataJson: true },
      });
      if (!row || row.status !== "succeeded" || !row.metadataJson) {
        return null;
      }
      const parsed = acceptanceCheckpointSchema.safeParse(JSON.parse(row.metadataJson));
      if (!parsed.success || parsed.data.evaluation.finalContent !== content) {
        return null;
      }
      if (contextFingerprint && parsed.data.contextFingerprint !== contextFingerprint) {
        return null;
      }
      return parsed.data.evaluation as unknown as FinalizedRuntimeResult;
    } catch {
      return null;
    }
  }

  async saveInitialAcceptance(
    novelId: string,
    chapterId: string,
    scope: string,
    content: string,
    evaluation: FinalizedRuntimeResult,
    contextFingerprint?: string,
  ): Promise<void> {
    if (!scope || !content.trim()) {
      return;
    }
    // Never cache unavailable acceptance gates so resume retries the check cleanly.
    const riskTags = evaluation.runtimePackage.meta?.riskTags ?? [];
    if (riskTags.includes("acceptance_gate_unavailable") || riskTags.includes("style_review_unavailable")) {
      return;
    }
    const contentHash = buildChapterArtifactContentHash(content);
    try {
      const metadataJson = JSON.stringify(acceptanceCheckpointSchema.parse({
        schemaVersion: 1,
        ...(contextFingerprint ? { contextFingerprint } : {}),
        evaluation,
      }));
      const identity = this.where(novelId, chapterId, contentHash, ACCEPTANCE_CACHE_ARTIFACT_TYPE, scope);
      await withSqliteRetry(
        () => prisma.chapterArtifactSyncCheckpoint.upsert({
          where: identity,
          create: {
            ...identity.novelId_chapterId_contentHash_artifactType_syncMode,
            status: "succeeded",
            sourceType: "director_v2_production",
            sourceStage: "chapter_acceptance_cache",
            metadataJson,
          },
          update: {
            status: "succeeded",
            metadataJson,
            updatedAt: new Date(),
          },
        }),
        { label: "chapterStageCheckpoint.saveInitialAcceptance" },
      );
    } catch (error) {
      console.warn("[chapter-stage-checkpoint] failed to persist initial acceptance cache", {
        novelId,
        chapterId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private where(
    novelId: string,
    chapterId: string,
    contentHash: string,
    artifactType: string,
    scope: string,
  ) {
    return {
      novelId_chapterId_contentHash_artifactType_syncMode: {
        novelId,
        chapterId,
        contentHash,
        artifactType,
        syncMode: `director_v2:${scope}`,
      },
    };
  }
}
