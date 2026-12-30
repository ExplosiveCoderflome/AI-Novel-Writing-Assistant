const EXECUTION_BUDGET_STOP_ERROR_NAMES = new Set([
  "ProductionBudgetExceededError",
  "ProductionBudgetNotDispatchedError",
  "BookAnalysisBudgetExceededError",
]);

const EXECUTION_CONFLICT_STOP_ERROR_NAMES = new Set([
  "ProductionVersionConflictError",
  "ProductionSnapshotConflictError",
]);

function readErrorName(error: unknown): string {
  if (error instanceof Error) {
    return error.name || error.constructor?.name || "";
  }
  if (error && typeof error === "object" && "name" in error && typeof (error as { name?: unknown }).name === "string") {
    return (error as { name: string }).name;
  }
  return "";
}

/**
 * Identifies budget-exhaustion errors that must stop retries and fallback immediately,
 * without importing business modules into the low-level LLM layer.
 */
export function isExecutionBudgetStopError(error: unknown): boolean {
  return EXECUTION_BUDGET_STOP_ERROR_NAMES.has(readErrorName(error));
}

/**
 * Identifies budget-exhaustion or snapshot/version-conflict stop errors across production kernels.
 */
export function isExecutionStopError(error: unknown): boolean {
  const name = readErrorName(error);
  return EXECUTION_BUDGET_STOP_ERROR_NAMES.has(name) || EXECUTION_CONFLICT_STOP_ERROR_NAMES.has(name);
}
