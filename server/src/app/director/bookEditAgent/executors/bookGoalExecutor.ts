import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  BookEditGoalField,
  BookEditOperation,
  BookEditRoadmapStageDraft,
  BookEditStageScopeMode,
} from "@ai-novel/shared/types/director/bookEditAgent";
import {
  BOOK_GOAL_ITEM_KEYS,
  createEmptyBookGoal,
  hasBookGoalContent,
  normalizeBookGoal,
  parseBookGoalJson,
  serializeBookGoal,
  type BookGoal,
  type BookGoalItemKey,
  type GoalSource,
} from "@ai-novel/shared/types/director/bookGoal";
import type { BookRoadmap, BookStagePlanItem } from "@ai-novel/shared/types/storyMacro";
import { AppError } from "../../../../middleware/errorHandler";
import { extractBookRoadmapFromConstraintEngineJson } from "../../../../services/novel/storyMacro/storyMacroPlanSchema";
import { getLatestVersionRow } from "../../../../services/novel/volume/volumeWorkspacePersistence";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../../../../services/novel/writeGuard";
import { assertBookEditFieldGuard } from "../writeGuardAdapter";

export const BOOK_GOAL_REVISION_ARTIFACT_TYPE = "book_goal_revision";
export const BOOK_ROADMAP_REVISION_ARTIFACT_TYPE = "book_roadmap_revision";
const BOOK_REVISION_SCOPE = "book";

export type BookGoalOp = Extract<BookEditOperation, { targetType: "book_goal" }>;
export type BookRoadmapOp = Extract<BookEditOperation, { targetType: "book_roadmap" }>;

export const BOOK_EDIT_GOAL_FIELD_LABELS: Record<BookEditGoalField, string> = {
  authorStatement: "全书终局说明",
  scaleLabel: "故事格局规模",
  protagonist_end_state: "主角最终状态",
  final_conflict: "终局核心对决",
  world_reach: "全书舞台与世界边界",
  core_relationship_end: "核心关系归宿",
  must_deliver: "必须兑现的看点",
  avoid: "明确不要走的方向",
  final_emotion: "结局情绪余味",
};

function hashValue(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function isBookGoalItemKey(field: BookEditGoalField): field is BookGoalItemKey {
  return (BOOK_GOAL_ITEM_KEYS as readonly string[]).includes(field);
}

export function readBookGoalFieldValue(goal: BookGoal | null | undefined, field: BookEditGoalField): string {
  if (!goal) return "";
  if (field === "authorStatement") return goal.authorStatement.trim();
  if (field === "scaleLabel") return goal.scaleLabel.trim();
  return goal.items.find((item) => item.key === field)?.value.trim() ?? "";
}

type RawRoadmapStageInput = Omit<BookEditRoadmapStageDraft, "stageId"> & {
  stageId?: string | null;
};

function normalizeRoadmapStageDrafts(
  stages: readonly RawRoadmapStageInput[],
  existingStages: readonly BookStagePlanItem[],
): BookStagePlanItem[] {
  return stages.slice(0, 6).map((stage, index) => ({
    stageId: stage.stageId?.trim() || existingStages[index]?.stageId || `stage_${index + 1}`,
    name: stage.name.trim(),
    stageScope: stage.stageScope.trim(),
    changeFocus: stage.changeFocus.trim(),
    triggerAndDecision: stage.triggerAndDecision.trim(),
    costAndConsequence: stage.costAndConsequence.trim(),
    exitEvidence: stage.exitEvidence.trim(),
  }));
}

export function fingerprintBookRoadmap(roadmap: BookRoadmap): string {
  return hashValue({
    stageScopeMode: roadmap.stageScopeMode,
    bookBounds: roadmap.bookBounds.trim(),
    stages: roadmap.stages.map((stage, index) => ({
      stageId: stage.stageId?.trim() || `stage_${index + 1}`,
      name: stage.name.trim(),
      stageScope: stage.stageScope.trim(),
      changeFocus: stage.changeFocus.trim(),
      triggerAndDecision: stage.triggerAndDecision.trim(),
      costAndConsequence: stage.costAndConsequence.trim(),
      exitEvidence: stage.exitEvidence.trim(),
    })),
  });
}

export function formatBookRoadmapBeforeSummary(roadmap: BookRoadmap, isEn = false): string {
  const parts: string[] = [];
  if (roadmap.bookBounds.trim()) {
    parts.push(isEn ? `Bounds: ${roadmap.bookBounds.trim()}` : `全书格局：${roadmap.bookBounds.trim()}`);
  }
  if (roadmap.stages.length > 0) {
    const names = roadmap.stages.map((stage, idx) => `${idx + 1}. ${stage.name}`).join(isEn ? " → " : " → ");
    parts.push(isEn ? `Stages (${roadmap.stages.length}): ${names}` : `阶段（${roadmap.stages.length} 段）：${names}`);
  }
  return parts.join(isEn ? "; " : "；") || roadmap.stageScopeMode;
}

function goalFieldSource(goal: BookGoal | null | undefined, field: BookEditGoalField): GoalSource | undefined {
  if (field === "authorStatement") {
    return goal?.authorStatementSource ?? (goal?.authorStatement.trim() ? "author_locked" : "open");
  }
  if (field === "scaleLabel") return undefined;
  return goal?.items.find((item) => item.key === field)?.source ?? "open";
}

export function resolveBookGoalOperation(params: {
  id: string;
  field: BookEditGoalField;
  after: string;
  source?: GoalSource | null;
  reason: string;
  currentGoal: BookGoal | null | undefined;
}): BookGoalOp | null {
  const before = readBookGoalFieldValue(params.currentGoal, params.field);
  const after = params.after.trim();
  const currentSource = goalFieldSource(params.currentGoal, params.field);
  const resolvedSource: GoalSource | undefined = after
    ? (params.source === "ai_suggested" ? "ai_suggested" : "author_locked")
    : "open";
  const sameValue = before === after;
  const sameSource = currentSource === undefined || !params.source || currentSource === resolvedSource;
  if (sameValue && sameSource) {
    return null;
  }
  return {
    id: params.id,
    targetType: "book_goal",
    field: params.field,
    label: BOOK_EDIT_GOAL_FIELD_LABELS[params.field],
    before,
    after,
    ...(currentSource !== undefined ? { beforeSource: currentSource, source: resolvedSource } : {}),
    reason: params.reason,
  };
}

export function resolveBookRoadmapOperation(params: {
  id: string;
  stageScopeMode?: BookEditStageScopeMode | null;
  bookBounds?: string | null;
  stages?: readonly RawRoadmapStageInput[] | null;
  reason: string;
  currentRoadmap: BookRoadmap | null | undefined;
  isEn: boolean;
}): BookRoadmapOp | null {
  const current = params.currentRoadmap;
  if (!current) return null;

  const nextMode = params.stageScopeMode ?? undefined;
  const nextBounds = params.bookBounds?.trim() || undefined;
  const nextStages = params.stages && params.stages.length > 0
    ? normalizeRoadmapStageDrafts(params.stages, current.stages)
    : undefined;

  if (!nextMode && !nextBounds && !nextStages) {
    return null;
  }

  const candidate: BookRoadmap = {
    ...current,
    ...(nextMode ? { stageScopeMode: nextMode } : {}),
    ...(nextBounds ? { bookBounds: nextBounds } : {}),
    ...(nextStages ? { stages: nextStages } : {}),
  };

  const beforeFingerprint = fingerprintBookRoadmap(current);
  if (fingerprintBookRoadmap(candidate) === beforeFingerprint) {
    return null;
  }

  return {
    id: params.id,
    targetType: "book_roadmap",
    ...(nextMode && nextMode !== current.stageScopeMode ? { stageScopeMode: nextMode } : {}),
    ...(nextBounds && nextBounds !== current.bookBounds.trim() ? { bookBounds: nextBounds } : {}),
    ...(nextStages ? { stages: nextStages } : {}),
    before: formatBookRoadmapBeforeSummary(current, params.isEn),
    beforeFingerprint,
    reason: params.reason,
  };
}

async function archiveDirectorBookArtifactSnapshot(
  tx: Prisma.TransactionClient,
  novelId: string,
  artifactType: string,
  payload: unknown,
): Promise<void> {
  const latest = await tx.directorNextArtifact.findFirst({
    where: { novelId, type: artifactType, scope: BOOK_REVISION_SCOPE },
    orderBy: { version: "desc" },
    select: { version: true, contentHash: true },
  });
  const contentHash = hashValue(payload);
  if (latest?.contentHash === contentHash) {
    return;
  }
  const nextVersion = (latest?.version ?? 0) + 1;
  await tx.directorNextArtifact.create({
    data: {
      id: `${novelId}:${artifactType}:${nextVersion}`,
      novelId,
      type: artifactType,
      scope: BOOK_REVISION_SCOPE,
      version: nextVersion,
      status: "confirmed",
      protectedUserContent: true,
      contentRef: JSON.stringify(payload),
      contentHash,
    },
  });
}

export async function applyBookGoalOps(
  novelId: string,
  ops: BookGoalOp[],
  tx: Prisma.TransactionClient,
): Promise<BookGoal | null> {
  if (ops.length === 0) return null;
  const novel = await tx.novel.findUnique({
    where: { id: novelId },
    select: { id: true, bookGoalJson: true },
  });
  if (!novel) {
    throw new AppError("小说不存在，无法更新全书目标。", 404, { uiMessage: { key: "serviceErrors:bookNotFoundCouldntUpdateTheBookGoal" } });
  }
  const currentGoal = parseBookGoalJson(novel.bookGoalJson);
  const nowIso = new Date().toISOString();
  const working: BookGoal = currentGoal
    ? normalizeBookGoal(currentGoal, currentGoal.updatedAt)
    : createEmptyBookGoal(nowIso);

  for (const op of ops) {
    const currentValue = readBookGoalFieldValue(currentGoal, op.field);
    const currentSource = goalFieldSource(currentGoal, op.field);
    assertBookEditFieldGuard({
      op,
      currentValue,
      sourceVersion: op.beforeSource,
      currentVersion: currentSource,
      manualLock: op.beforeSource === undefined && currentSource === "author_locked",
      message: `全书目标「${op.label}」在生成方案后已变化，请重新生成方案后再应用。`,
    });
    const nextVal = op.after.trim();
    if (op.field === "authorStatement") {
      working.authorStatement = nextVal;
      working.authorStatementSource = nextVal
        ? (op.source === "ai_suggested" ? "ai_suggested" : "author_locked")
        : "open";
    } else if (op.field === "scaleLabel") {
      working.scaleLabel = nextVal;
    } else if (isBookGoalItemKey(op.field)) {
      const nextSource: GoalSource = nextVal
        ? (op.source === "ai_suggested" ? "ai_suggested" : "author_locked")
        : "open";
      working.items = working.items.map((item) => (
        item.key === op.field
          ? { key: item.key, value: nextVal, source: nextSource }
          : item
      ));
    }
  }

  if (currentGoal && hasBookGoalContent(currentGoal)) {
    await archiveDirectorBookArtifactSnapshot(tx, novelId, BOOK_GOAL_REVISION_ARTIFACT_TYPE, currentGoal);
  }

  const normalizedNext = normalizeBookGoal({ ...working, updatedAt: nowIso }, nowIso);
  const nextJson = hasBookGoalContent(normalizedNext) ? serializeBookGoal(normalizedNext) : null;
  const updated = await tx.novel.updateMany({
    where: { id: novelId, bookGoalJson: novel.bookGoalJson },
    data: { bookGoalJson: nextJson },
  });
  if (updated.count !== 1) {
    throw new AppError("全书目标在保存期间发生并发修改，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theBookGoalChangedWhileSavingRefreshAndTryAgain" } });
  }
  return nextJson ? normalizedNext : null;
}

export async function applyBookRoadmapOps(
  novelId: string,
  ops: BookRoadmapOp[],
  tx: Prisma.TransactionClient,
): Promise<BookRoadmap | null> {
  if (ops.length === 0) return null;
  const row = await tx.storyMacroPlan.findUnique({
    where: { novelId },
    select: { id: true, constraintEngineJson: true, updatedAt: true },
  });
  const currentRoadmap = extractBookRoadmapFromConstraintEngineJson(row?.constraintEngineJson);
  if (!row || !currentRoadmap) {
    throw new AppError("当前作品尚未生成全书发展路线，无法应用路线调整。", 409, { uiMessage: { key: "serviceErrors:generateTheBookRoadmapBeforeApplyingChangesToIt" } });
  }

  const currentFingerprint = fingerprintBookRoadmap(currentRoadmap);
  let workingRoadmap: BookRoadmap = {
    ...currentRoadmap,
    stages: currentRoadmap.stages.map((stage) => ({ ...stage })),
  };

  for (const op of ops) {
    if (op.beforeFingerprint) {
      const outcome = evaluateWriteGuard({
        targetType: "book_roadmap",
        targetId: novelId,
        field: "roadmap",
        label: "全书发展路线",
        expectedValue: op.beforeFingerprint,
        currentValue: currentFingerprint,
        nextValue: op.reason,
        conflictMode: "conflict",
        canRegenerate: true,
      });
      if (outcome.decision === "conflict") {
        throw new AppError(
          "全书发展路线在生成方案后已变化，请重新预览后再应用。",
          409,
          { uiMessage: { key: "serviceErrors:theRoadmapChangedAfterThisPlanWasGeneratedPreviewAgain" }, writeGuardSummary: summarizeWriteGuardOutcomes("book_edit", [outcome]) },
        );
      }
    }
    workingRoadmap = {
      ...workingRoadmap,
      ...(op.stageScopeMode ? { stageScopeMode: op.stageScopeMode } : {}),
      ...(op.bookBounds?.trim() ? { bookBounds: op.bookBounds.trim() } : {}),
      ...(op.stages && op.stages.length > 0
        ? { stages: normalizeRoadmapStageDrafts(op.stages, workingRoadmap.stages) }
        : {}),
    };
  }

  await archiveDirectorBookArtifactSnapshot(tx, novelId, BOOK_ROADMAP_REVISION_ARTIFACT_TYPE, currentRoadmap);

  let parsedEngine: Record<string, unknown> = {};
  if (row.constraintEngineJson?.trim()) {
    try {
      const parsed = JSON.parse(row.constraintEngineJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsedEngine = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      parsedEngine = {};
    }
  }
  if (
    parsedEngine.engine
    && typeof parsedEngine.engine === "object"
    && !Array.isArray(parsedEngine.engine)
  ) {
    parsedEngine.engine = {
      ...(parsedEngine.engine as Record<string, unknown>),
      roadmap: workingRoadmap,
    };
    delete parsedEngine.roadmap;
  } else {
    parsedEngine.roadmap = workingRoadmap;
  }

  const updated = await tx.storyMacroPlan.updateMany({
    where: { id: row.id, updatedAt: row.updatedAt },
    data: { constraintEngineJson: JSON.stringify(parsedEngine) },
  });
  if (updated.count !== 1) {
    throw new AppError("全书发展路线在保存期间发生并发修改，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theBookRoadmapChangedWhileSavingRefreshAndTryAgain" } });
  }
  return workingRoadmap;
}

export async function archiveVolumePlanVersionBeforeBookEdit(
  novelId: string,
  activeVersion: { version: number; contentJson: string },
  tx: Prisma.TransactionClient,
  diffSummary = "改书助手调整分卷前的旧版本快照（可回看）",
): Promise<void> {
  const latestFrozen = await tx.volumePlanVersion.findFirst({
    where: { novelId, status: "frozen" },
    orderBy: [{ version: "desc" }],
    select: { contentJson: true },
  });
  if (latestFrozen?.contentJson === activeVersion.contentJson) {
    return;
  }
  const latest = await getLatestVersionRow(novelId, tx);
  await tx.volumePlanVersion.create({
    data: {
      novelId,
      version: Math.max(latest?.version ?? 0, activeVersion.version) + 1,
      status: "frozen",
      contentJson: activeVersion.contentJson,
      diffSummary,
    },
  });
}
