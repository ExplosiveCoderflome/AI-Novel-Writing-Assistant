import { AsyncLocalStorage } from "node:async_hooks";

export const DEFAULT_WRITER_ENDING_HOOK_PREFERENCE =
  "结尾必须形成新的钩子（悬念、决策点、突发变化或压力升级），推动读者进入下一章。";

export const ENDING_HOOK_DOWNSTREAM_PROMPT_IDS = new Set<string>([
  "novel.chapter.acceptance_assessment",
  "novel.review.patch",
  "novel.review.repair",
]);

const legacyEndingHookConflictStore = new AsyncLocalStorage<boolean>();

/**
 * Evaluation-only scope to reproduce the pre-B1 baseline (B0) prompt conflict
 * alongside B1 on the same frozen input without mutating production defaults.
 */
export function withLegacyEndingHookConflictModeForEval<T>(run: () => T): T {
  return legacyEndingHookConflictStore.run(true, run);
}

export function isLegacyEndingHookConflictModeForEval(): boolean {
  return legacyEndingHookConflictStore.getStore() === true;
}

export function isCustomEndingHookPreference(value?: string | null): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== DEFAULT_WRITER_ENDING_HOOK_PREFERENCE;
}

export function resolveCustomEndingHookFromContext(
  inputPreference?: string | null,
  slotValue?: string | null,
): string | null {
  if (isLegacyEndingHookConflictModeForEval()) {
    return null;
  }
  if (isCustomEndingHookPreference(inputPreference)) {
    return inputPreference!.trim();
  }
  if (isCustomEndingHookPreference(slotValue)) {
    return slotValue!.trim();
  }
  return null;
}

export function resolveWriterCoreEndingConstraintLine(endingHook: string): string {
  if (isLegacyEndingHookConflictModeForEval() || !isCustomEndingHookPreference(endingHook)) {
    return "2. 必须严格服从 chapter mission、mustAdvance、mustPreserve 与 ending hook。";
  }
  return "2. 必须严格服从 chapter mission、mustAdvance、mustPreserve，以及已生效的章末偏好与本章明确结尾任务（不得为强造新钩子违背已生效的章末偏好）。";
}

export function resolveWriterEndingHookSelfCheckLine(input: {
  mode: "draft" | "continue";
  endingHook: string;
}): string {
  if (input.mode === "continue") {
    return "(1) 是否紧接末句、避免重复已有收束？";
  }
  if (isLegacyEndingHookConflictModeForEval() || !isCustomEndingHookPreference(input.endingHook)) {
    return "(1) 结尾是否形成了新的悬念或钩子？";
  }
  return "(1) 结尾是否符合已生效的章末偏好与本章明确任务（若未要求新悬念或要求平静收尾，不得强塞新危机；若本章明确指定章末事件或揭露，须在正文中兑现）？";
}
