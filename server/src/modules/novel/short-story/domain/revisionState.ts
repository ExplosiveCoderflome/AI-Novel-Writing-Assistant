import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  CreationDirection, CreationRevisionStrategy, ShortStoryPlanContract, ShortStoryRevisionImpact,
} from "@ai-novel/shared/types/creationStudio";

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

export interface RevisionBaseline {
  writingLanguage?: WritingLanguage;
  intentId: string;
  planId: string;
  planUpdatedAt: string;
  segments: Array<{ id: string; order: number; version: number }>;
  affectedIds: string[];
  checkpoint: {
    status: string;
    type: string | null;
    summary: string | null;
    operationId: string | null;
    pendingManualRecovery: boolean;
    cancelRequestedAt: string | null;
  };
}

export interface RevisionPreviewData {
  baseline: RevisionBaseline;
  originalIdea: string;
  mode: "revision" | "replan";
  candidatePlan: ShortStoryPlanContract | null;
  selectedDirectionId: string;
  revision: Pick<ShortStoryRevisionImpact, "understoodGoal" | "recommendedStrategy" | "recommendedTargetWordCount"
    | "changesEnding" | "changesScale" | "changesCoreIntent" | "summary"> & {
    affectedSegmentOrders: number[];
    revisedDirection: CreationDirection;
  };
}

export function projectRevisionPreview(
  intentVersionId: string, preview: RevisionPreviewData, plan: ShortStoryPlanContract,
): ShortStoryRevisionImpact {
  const { baseline, mode, revision, candidatePlan } = preview;
  return {
    intentVersionId, understoodGoal: revision.understoodGoal, affectedSegmentIds: baseline.affectedIds,
    changesEnding: revision.changesEnding, changesScale: revision.changesScale, changesCoreIntent: revision.changesCoreIntent,
    recommendedTargetWordCount: revision.recommendedTargetWordCount, recommendedStrategy: revision.recommendedStrategy,
    summary: revision.summary, mode, direction: revision.revisedDirection,
    endingPromise: candidatePlan?.endingPromise ?? plan.endingPromise,
    preservedFacts: candidatePlan?.causalContract?.fixedFacts ?? plan.causalContract?.fixedFacts ?? [],
    segmentPurposes: candidatePlan?.segments.map(({ order, purpose }) => ({ order, purpose })) ?? [],
  };
}

export function revisionVersionsMatch(
  baseline: Pick<RevisionBaseline, "planId" | "planUpdatedAt" | "intentId" | "segments">,
  plan: { id: string; updatedAt: Date; segments: RevisionBaseline["segments"] },
  intentId: string | undefined,
): boolean {
  return baseline.planId === plan.id && baseline.planUpdatedAt === plan.updatedAt.toISOString()
    && baseline.intentId === intentId && Array.isArray(baseline.segments) && baseline.segments.length === plan.segments.length
    && baseline.segments.every(({ id, order, version }, index) => {
      const current = plan.segments[index];
      return current.id === id && current.order === order && current.version === version;
    });
}

export function revisionCheckpoint(task: {
  status: string; checkpointType: string | null; checkpointSummary: string | null; shortStoryOperationId: string | null;
  pendingManualRecovery: boolean; cancelRequestedAt: Date | null;
}): RevisionBaseline["checkpoint"] {
  return {
    status: task.status,
    type: task.checkpointType,
    summary: task.checkpointSummary,
    operationId: task.shortStoryOperationId,
    pendingManualRecovery: task.pendingManualRecovery,
    cancelRequestedAt: task.cancelRequestedAt?.toISOString() ?? null,
  };
}

export function affectedSegmentIds(
  segments: RevisionBaseline["segments"],
  orders: number[],
  strategy: CreationRevisionStrategy,
): string[] {
  if (!orders.length || orders.some((order) => !segments.some((segment) => segment.order === order))) {
    throw new Error("修改范围无效，请重新生成修改预览。");
  }
  return segments.filter((segment) => strategy === "full_replan"
    || (strategy === "rewrite_downstream" ? segment.order >= Math.min(...orders) : orders.includes(segment.order)))
    .map((segment) => segment.id);
}

export function appendSnapshot(raw: string | null, content: string, version: number): string {
  const history = parseJson<Array<{ content: string; version: number; createdAt: string }>>(raw, []);
  return JSON.stringify([...history.slice(-9), { content, version, createdAt: new Date().toISOString() }]);
}

export function isLegacyRevision(task: { currentItemKey: string | null }, source?: string): boolean {
  return Boolean(task.currentItemKey?.startsWith("revision_")) || source === "revision";
}
