import { AsyncLocalStorage } from "node:async_hooks";
import type { LlmOutputBudgetTrace, LlmResolutionDiagnostics } from "@ai-novel/shared/types/llmUsage";
import type { LlmTokenUsageSnapshot, UsageProtocol } from "../domain/types";
export interface InvocationUsageRecord {
    resolutionDiagnostics?: LlmResolutionDiagnostics;
    invocationId: string;
    durationMs?: number | null;
    firstTokenMs?: number | null;
    attemptNumber?: number;
    chainId?: string | null;
    parentInvocationId?: string | null;
    structuredMode?: string | null;
    routeDegraded?: boolean;
    fallbackUsed?: boolean;
    budgetTrace?: LlmOutputBudgetTrace | null;
    finishReason?: string | null;
    provider: string | null;
    model: string | null;
    requestProtocol: UsageProtocol;
    runId: string | null;
    marketScanRunId?: string | null;
    bookAnalysisId?: string | null;
    outlineProjectId?: string | null;
    generationJobId: string | null;
    workflowTaskId: string | null;
    novelId: string | null;
    chapterId: string | null;
    stage: string | null;
    promptId: string | null;
    promptVersion: string | null;
    status: "completed" | "partial" | "failed";
    startedAt: Date;
    finishedAt: Date;
    usage: LlmTokenUsageSnapshot | null;
}
export type InvocationUsageListener = (record: InvocationUsageRecord) => void | Promise<void>;
export interface InvocationUsageObserverOptions {
    /** Replaces any outer observer sharing the same group (for example per-card live sessions) without affecting global budget observers. */
    exclusiveGroup?: string;
}
interface StoredInvocationUsageObserver {
    listener: InvocationUsageListener;
    exclusiveGroup?: string;
}
const store = new AsyncLocalStorage<readonly StoredInvocationUsageObserver[]>();
export function runWithInvocationUsageObserver<T>(
    listener: InvocationUsageListener,
    runner: () => T,
    options: InvocationUsageObserverOptions = {},
): T {
    const parent = store.getStore() ?? [];
    const inherited = options.exclusiveGroup
        ? parent.filter((entry) => entry.exclusiveGroup !== options.exclusiveGroup)
        : parent;
    return store.run([...inherited, { listener, exclusiveGroup: options.exclusiveGroup }], runner);
}
export function captureInvocationUsageObserver(): InvocationUsageListener {
    const entries = store.getStore() ?? [];
    return async (record) => { for (const { listener } of entries) {
        try {
            await listener(record);
        }
        catch {
            console.warn("[llm-usage] observer failed", record.invocationId);
        }
    } };
}
