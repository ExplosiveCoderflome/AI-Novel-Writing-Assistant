import type { BookEditOperation } from "@ai-novel/shared/types/director/bookEditAgent";
import type {
  WriteGuardDecision,
  WriteGuardItemOutcome,
  WriteGuardReasonCode,
  WriteGuardSummary,
  WriteGuardTargetType,
} from "@ai-novel/shared/types/writeGuard";
import { AppError } from "../../../middleware/errorHandler";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../../../services/novel/writeGuard";

function resolveBookEditTargetMeta(op: BookEditOperation): {
  targetType: WriteGuardTargetType;
  targetId: string;
  field: string;
  label: string;
  before?: string;
  after?: string;
} {
  switch (op.targetType) {
    case "book_goal":
      return {
        targetType: "book_goal",
        targetId: "book_goal",
        field: op.field,
        label: `全书目标 · ${op.label}`,
        before: op.before,
        after: op.after,
      };
    case "book_roadmap":
      return {
        targetType: "book_roadmap",
        targetId: "book_roadmap",
        field: "roadmap",
        label: "全书发展路线",
        before: op.before,
        after: op.bookBounds || (op.stages ? `${op.stages.length} 个阶段` : op.stageScopeMode || ""),
      };
    case "book_contract":
      return {
        targetType: "book_contract",
        targetId: "book_contract",
        field: op.field,
        label: op.label,
        before: op.before,
        after: op.after,
      };
    case "character":
      return {
        targetType: "character",
        targetId: op.characterId,
        field: op.field,
        label: `${op.characterName} · ${op.label}`,
        before: op.before,
        after: op.after,
      };
    case "character_create":
      return {
        targetType: "character",
        targetId: op.id,
        field: "create",
        label: `新增角色 · ${op.name}`,
        after: `${op.name}（${op.role}）`,
      };
    case "character_relation":
      return {
        targetType: "character_relation",
        targetId: op.relationId ?? `${op.sourceCharacterId}:${op.targetCharacterId}`,
        field: op.action,
        label: `${op.sourceCharacterName} ↔ ${op.targetCharacterName}`,
        before: op.before,
        after: op.surfaceRelation,
      };
    case "volume":
      return {
        targetType: "volume_plan",
        targetId: op.volumeId,
        field: op.field,
        label: `第 ${op.volumeOrder} 卷 · ${op.label}`,
        before: op.before,
        after: op.after,
      };
    case "chapter_plan":
      return {
        targetType: "chapter_plan",
        targetId: op.planId,
        field: op.field,
        label: `第 ${op.chapterOrder} 章 · ${op.label}`,
        before: op.before,
        after: op.after,
      };
    case "world":
      return {
        targetType: "world",
        targetId: op.worldId,
        field: op.field,
        label: `${op.worldName} · ${op.label}`,
        before: op.before,
        after: op.after,
      };
    case "world_force":
      return {
        targetType: "world_force",
        targetId: op.forceId ?? op.id,
        field: op.action,
        label: `${op.worldName} · ${op.name}`,
        before: op.before,
        after: op.summary || op.name,
      };
    case "payoff_ledger":
      return {
        targetType: "ledger_item",
        targetId: op.ledgerId ?? op.id,
        field: `payoff:${op.action}`,
        label: `伏笔 · ${op.title}`,
        before: op.before,
        after: op.summary || op.title,
      };
    case "resource_ledger":
      return {
        targetType: "ledger_item",
        targetId: op.resourceId ?? op.id,
        field: `resource:${op.action}`,
        label: `资源 · ${op.name}`,
        before: op.before,
        after: op.summary || op.name,
      };
    case "chapter_plan_structure":
      return {
        targetType: "chapter_plan",
        targetId: op.planId ?? `${op.volumeId}:${op.chapterOrder}`,
        field: `structure:${op.action}`,
        label: `第 ${op.chapterOrder} 章结构 · ${op.title}`,
        before: op.before,
        after: op.title,
      };
    case "outline_range_replan":
      return {
        targetType: "volume_plan",
        targetId: op.volumeId,
        field: `range:${op.fromChapterOrder}-${op.toChapterOrder}`,
        label: `第 ${op.fromChapterOrder}–${op.toChapterOrder} 章重排`,
        before: op.before,
        after: `${op.chapters.length} 章新章纲`,
      };
    case "steering_directive":
      return {
        targetType: "book_contract",
        targetId: op.directiveId ?? op.id,
        field: `steering:${op.action}`,
        label: `后续创作要求 · ${op.title}`,
        after: op.content,
      };
  }
}

export function assertBookEditFieldGuard(params: {
  op: BookEditOperation;
  currentValue: string;
  message: string;
  sourceVersion?: string | null;
  currentVersion?: string | null;
  manualLock?: boolean;
}): void {
  const meta = resolveBookEditTargetMeta(params.op);
  const outcome = evaluateWriteGuard({
    targetType: meta.targetType,
    targetId: meta.targetId,
    field: meta.field,
    label: meta.label,
    sourceVersion: params.sourceVersion,
    currentVersion: params.currentVersion,
    expectedValue: meta.before,
    currentValue: params.currentValue,
    nextValue: meta.after,
    manualLock: params.manualLock,
    conflictMode: "conflict",
    canRegenerate: !params.manualLock,
  });
  if (outcome.decision === "conflict") {
    throw new AppError(params.message, 409, {
      writeGuardSummary: summarizeWriteGuardOutcomes("book_edit", [outcome]),
    });
  }
}

export function buildBookEditWriteGuardSummary(params: {
  appliedOps: readonly BookEditOperation[];
  skippedOps: readonly BookEditOperation[];
  queuedOps: readonly BookEditOperation[];
}): WriteGuardSummary {
  const items: WriteGuardItemOutcome[] = [];
  const push = (
    op: BookEditOperation,
    decision: WriteGuardDecision,
    reason: WriteGuardReasonCode,
    message?: string,
  ) => {
    const meta = resolveBookEditTargetMeta(op);
    items.push({
      targetType: meta.targetType,
      targetId: meta.targetId,
      field: meta.field,
      label: meta.label,
      decision,
      reason,
      ...(message ? { message } : {}),
      ...(meta.before !== undefined ? { expectedValue: meta.before } : {}),
      ...(meta.after !== undefined ? { proposedValue: meta.after } : {}),
      canRegenerate: decision === "conflict",
    });
  };

  for (const op of params.appliedOps) {
    push(op, "apply", "ok");
  }
  for (const op of params.skippedOps) {
    push(op, "skip", "duplicate_or_noop", "该修改项此前已应用，已自动跳过重复写入。");
  }
  for (const op of params.queuedOps) {
    push(op, "pending_confirm", "related_context_changed", "当前存在运行中任务，已加入安全边界队列等待应用。");
  }

  return summarizeWriteGuardOutcomes("book_edit", items);
}
