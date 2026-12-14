import type {
  WriteGuardCheckInput,
  WriteGuardDecision,
  WriteGuardItemOutcome,
  WriteGuardReasonCode,
  WriteGuardSource,
  WriteGuardSummary,
} from "@ai-novel/shared/types/writeGuard";

function normalizeValue(value: string | null | undefined, normalizeWhitespace = true): string {
  const raw = String(value ?? "");
  if (!normalizeWhitespace) {
    return raw.replace(/\r\n?/g, "\n");
  }
  return raw.replace(/\r\n?/g, "\n").trim();
}

function buildOutcome(
  input: WriteGuardCheckInput,
  decision: WriteGuardDecision,
  reason: WriteGuardReasonCode,
  message?: string,
  canRegenerate = input.canRegenerate ?? decision !== "apply",
): WriteGuardItemOutcome {
  return {
    targetType: input.targetType,
    targetId: input.targetId,
    field: input.field,
    ...(input.label ? { label: input.label } : {}),
    decision,
    reason,
    ...(message ? { message } : {}),
    ...(input.sourceVersion !== undefined ? { sourceVersion: input.sourceVersion } : {}),
    ...(input.currentVersion !== undefined ? { currentVersion: input.currentVersion } : {}),
    ...(input.expectedValue !== undefined ? { expectedValue: input.expectedValue } : {}),
    ...(input.currentValue !== undefined ? { currentValue: input.currentValue } : {}),
    ...(input.nextValue !== undefined ? { proposedValue: input.nextValue } : {}),
    ...(input.manualLock ? { manualLocked: true } : {}),
    canRegenerate,
  };
}

/**
 * Evaluates a single guarded write against latest persisted state, source version,
 * manual locks, drafted-prose protection, and concurrent edits.
 */
export function evaluateWriteGuard(input: WriteGuardCheckInput): WriteGuardItemOutcome {
  const blockedDecision: WriteGuardDecision = input.conflictMode === "conflict" ? "conflict" : "skip";
  const normalizeWs = input.normalizeWhitespace !== false;

  if (input.targetMissing) {
    return buildOutcome(
      input,
      blockedDecision,
      "target_missing",
      input.label ? `目标「${input.label}」不存在或已被移除，已跳过写入。` : "目标不存在或已被移除，已跳过写入。",
      false,
    );
  }

  if (
    input.sourceVersion !== undefined
    && input.currentVersion !== undefined
    && (input.sourceVersion ?? null) !== (input.currentVersion ?? null)
  ) {
    return buildOutcome(
      input,
      blockedDecision,
      "version_switched",
      input.label
        ? `「${input.label}」所属版本已切换，已保留当前最新内容。`
        : "所属版本已切换，已保留当前最新内容。",
      true,
    );
  }

  if (input.manualLock) {
    return buildOutcome(
      input,
      blockedDecision,
      "manual_locked",
      input.manualLockReason
        || (input.label
          ? `「${input.label}」已人工锁定或设为保留，已自动保留作者修改。`
          : "该字段已人工锁定或设为保留，已自动保留作者修改。"),
      false,
    );
  }

  if (input.proseProtected) {
    return buildOutcome(
      input,
      blockedDecision,
      "drafted_prose_protected",
      input.label
        ? `「${input.label}」已包含正文，为保护已写内容已跳过覆盖。`
        : "目标已包含正文，为保护已写内容已跳过覆盖。",
      false,
    );
  }

  if (input.expectedValue !== undefined && input.currentValue !== undefined) {
    const expectedNormalized = normalizeValue(input.expectedValue, normalizeWs);
    const currentNormalized = normalizeValue(input.currentValue, normalizeWs);
    if (expectedNormalized !== currentNormalized) {
      return buildOutcome(
        input,
        blockedDecision,
        "field_modified_concurrently",
        input.label
          ? `「${input.label}」在生成期间已有新修改，已保留当前最新内容。`
          : "该字段在生成期间已有新修改，已保留当前最新内容。",
        true,
      );
    }
  }

  if (input.relatedContextChanged) {
    return buildOutcome(
      input,
      blockedDecision,
      "related_context_changed",
      input.relatedContextReason
        || (input.label
          ? `「${input.label}」依赖的上下文已变化，已保留当前内容。`
          : "依赖的上下文已变化，已保留当前内容。"),
      true,
    );
  }

  if (input.duplicateOrNoop) {
    return buildOutcome(
      input,
      "skip",
      "duplicate_or_noop",
      input.duplicateOrNoopReason || "内容无变化或命中去重约束，无需重复写入。",
      false,
    );
  }

  if (input.currentValue !== undefined && input.nextValue !== undefined) {
    const currentNormalized = normalizeValue(input.currentValue, normalizeWs);
    const nextNormalized = normalizeValue(input.nextValue, normalizeWs);
    if (currentNormalized === nextNormalized) {
      return buildOutcome(
        input,
        "skip",
        "duplicate_or_noop",
        "内容与当前版本一致，无需重复写入。",
        false,
      );
    }
  }

  if (input.policyRejected) {
    return buildOutcome(
      input,
      "skip",
      "policy_rejected",
      input.policyRejectedReason || "候选结果未通过质量校验，已保留原内容。",
      true,
    );
  }

  return buildOutcome(input, "apply", "ok", undefined, false);
}

export function summarizeWriteGuardOutcomes(
  source: WriteGuardSource,
  items: readonly WriteGuardItemOutcome[],
): WriteGuardSummary {
  let appliedCount = 0;
  let skippedCount = 0;
  let conflictCount = 0;
  let pendingCount = 0;
  for (const item of items) {
    if (item.decision === "apply") {
      appliedCount += 1;
    } else if (item.decision === "skip") {
      skippedCount += 1;
    } else if (item.decision === "conflict") {
      conflictCount += 1;
    } else if (item.decision === "pending_confirm") {
      pendingCount += 1;
    }
  }
  return {
    source,
    appliedCount,
    skippedCount,
    conflictCount,
    pendingCount,
    items: [...items],
  };
}
