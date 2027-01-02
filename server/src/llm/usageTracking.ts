import { AsyncLocalStorage } from "node:async_hooks";
import { prisma } from "../db/prisma";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { LlmOutputBudgetTrace, LlmResolutionDiagnostics } from "@ai-novel/shared/types/llmUsage";
import type { LlmTokenUsageSnapshot } from "../platform/llm/usage";
export { extractLlmTokenUsage, mergeStreamTokenUsage, sumTokenUsage } from "../platform/llm/usage";
export type { LlmTokenUsageSnapshot } from "../platform/llm/usage";
export interface LlmUsageTrackingContext {
    workflowTaskId?: string | null;
    generationJobId?: string | null;
    styleExtractionTaskId?: string | null;
    directorTelemetry?: boolean | null;
    novelId?: string | null;
    directorRunId?: string | null;
    directorNextRunId?: string | null;
    marketScanRunId?: string | null;
    bookAnalysisId?: string | null;
    outlineProjectId?: string | null;
    stage?: string | null;
    directorStepIdempotencyKey?: string | null;
    directorNodeKey?: string | null;
}
export interface LlmUsageTrackingMeta {
    resolutionDiagnostics?: LlmResolutionDiagnostics;
    budgetTrace?: LlmOutputBudgetTrace;
    structuredMode?: string | null;
    requestProtocol?: "anthropic" | "openai_compatible" | "openai_responses" | "openai-compatible" | "auto";
    provider?: LLMProvider | string | null;
    model?: string | null;
    taskType?: string | null;
    modelRoute?: string | null;
    routeDegraded?: boolean | null;
    routeDegradedReason?: string | null;
    primaryErrorSummary?: string | null;
    fallbackUsed?: boolean | null;
    promptMeta?: {
        promptId?: string | null;
        promptVersion?: string | null;
        novelId?: string | null;
        taskId?: string | null;
        chapterId?: string | null;
        volumeId?: string | null;
        stage?: string | null;
        itemKey?: string | null;
        scope?: string | null;
        entrypoint?: string | null;
    } | null;
}
export interface TrackedUsageRecordInput {
    invocationId?: string;
    firstTokenMs?: number | null;
    attemptNumber?: number;
    chainId?: string | null;
    parentInvocationId?: string | null;
    structuredMode?: string | null;
    durationMs?: number | null;
    status?: string;
    meta?: LlmUsageTrackingMeta;
    metadata?: Record<string, unknown>;
}
const usageTrackingStore = new AsyncLocalStorage<LlmUsageTrackingContext>();
function mergeContextValue<T extends string | null | undefined>(current: T, next: T): string | null {
    if (next !== undefined) {
        return typeof next === "string" && next.trim().length > 0 ? next.trim() : null;
    }
    return typeof current === "string" && current.trim().length > 0 ? current.trim() : null;
}
function mergeBooleanValue(current: boolean | null | undefined, next: boolean | null | undefined): boolean | null {
    if (next !== undefined) {
        return next === true;
    }
    return current === true;
}
export function runWithLlmUsageTracking<T>(context: LlmUsageTrackingContext, runner: () => Promise<T>): Promise<T> {
    const current = usageTrackingStore.getStore();
    return usageTrackingStore.run({
        workflowTaskId: mergeContextValue(current?.workflowTaskId, context.workflowTaskId),
        generationJobId: mergeContextValue(current?.generationJobId, context.generationJobId),
        styleExtractionTaskId: mergeContextValue(current?.styleExtractionTaskId, context.styleExtractionTaskId),
        directorTelemetry: mergeBooleanValue(current?.directorTelemetry, context.directorTelemetry),
        novelId: mergeContextValue(current?.novelId, context.novelId),
        directorRunId: mergeContextValue(current?.directorRunId, context.directorRunId),
        directorNextRunId: mergeContextValue(current?.directorNextRunId, context.directorNextRunId),
        marketScanRunId: mergeContextValue(current?.marketScanRunId, context.marketScanRunId),
        bookAnalysisId: mergeContextValue(current?.bookAnalysisId, context.bookAnalysisId),
        outlineProjectId: mergeContextValue(current?.outlineProjectId, context.outlineProjectId),
        stage: mergeContextValue(current?.stage, context.stage),
        directorStepIdempotencyKey: mergeContextValue(current?.directorStepIdempotencyKey, context.directorStepIdempotencyKey),
        directorNodeKey: mergeContextValue(current?.directorNodeKey, context.directorNodeKey),
    }, runner);
}
function resolveAttributionStatus(context: LlmUsageTrackingContext): "step_attributed" | "task_only" | "unattributed" {
    if (context.directorStepIdempotencyKey?.trim()) {
        return "step_attributed";
    }
    if (context.workflowTaskId?.trim() || context.directorRunId?.trim() || context.directorNodeKey?.trim()) {
        return "task_only";
    }
    return "unattributed";
}
function buildPromptNodeKey(meta: LlmUsageTrackingMeta | undefined): string | null {
    const stage = meta?.promptMeta?.stage?.trim();
    const itemKey = meta?.promptMeta?.itemKey?.trim();
    if (stage && itemKey) {
        return `${stage}.${itemKey}`;
    }
    return stage || null;
}
function buildDirectorUsageMetadata(input: TrackedUsageRecordInput | undefined): string | null {
    const promptMeta = input?.meta?.promptMeta;
    const metadata = {
        ...(input?.metadata ?? {}),
        taskType: input?.meta?.taskType ?? null,
        modelRoute: input?.meta?.modelRoute ?? input?.meta?.taskType ?? null,
        routeDegraded: input?.meta?.routeDegraded === true,
        ...(input?.meta?.fallbackUsed === true ? { fallbackUsed: true } : {}),
        ...(input?.meta?.routeDegradedReason ? { routeDegradedReason: input.meta.routeDegradedReason } : {}),
        ...(input?.meta?.primaryErrorSummary ? { primaryErrorSummary: input.meta.primaryErrorSummary } : {}),
        chapterId: promptMeta?.chapterId ?? null,
        volumeId: promptMeta?.volumeId ?? null,
        stage: promptMeta?.stage ?? null,
        itemKey: promptMeta?.itemKey ?? null,
        scope: promptMeta?.scope ?? null,
        entrypoint: promptMeta?.entrypoint ?? null,
    };
    const meaningful = Object.values(metadata).some((value) => value !== null && value !== undefined && value !== "");
    return meaningful ? JSON.stringify(metadata) : null;
}
async function recordDirectorLlmUsage(input: {
    context: LlmUsageTrackingContext;
    usage: LlmTokenUsageSnapshot | null;
    record?: TrackedUsageRecordInput;
    recordedAt: Date;
}): Promise<void> {
    if (input.context.directorTelemetry !== true) {
        return;
    }
    const promptMeta = input.record?.meta?.promptMeta;
    await prisma.directorLlmUsageRecord.create({
        data: {
            id: input.record?.invocationId,
            firstTokenMs: input.record?.firstTokenMs,
            attemptNumber: input.record?.attemptNumber,
            chainId: input.record?.chainId,
            parentInvocationId: input.record?.parentInvocationId,
            structuredMode: input.record?.structuredMode,
            novelId: input.context.novelId ?? promptMeta?.novelId ?? null,
            taskId: input.context.workflowTaskId ?? promptMeta?.taskId ?? null,
            runId: input.context.directorRunId ?? null,
            stepIdempotencyKey: input.context.directorStepIdempotencyKey ?? null,
            nodeKey: input.context.directorNodeKey ?? buildPromptNodeKey(input.record?.meta) ?? null,
            promptAssetKey: promptMeta?.promptId ?? null,
            promptVersion: promptMeta?.promptVersion ?? null,
            modelRoute: input.record?.meta?.modelRoute ?? input.record?.meta?.taskType ?? null,
            provider: input.record?.meta?.provider ? String(input.record.meta.provider) : null,
            model: input.record?.meta?.model ?? null,
            status: input.record?.status ?? "recorded",
            attributionStatus: resolveAttributionStatus(input.context),
            durationMs: typeof input.record?.durationMs === "number"
                ? Math.max(0, Math.round(input.record.durationMs))
                : null,
            promptTokens: input.usage?.promptTokens ?? 0,
            completionTokens: input.usage?.completionTokens ?? 0,
            totalTokens: input.usage?.totalTokens ?? 0,
            metadataJson: buildDirectorUsageMetadata(input.record),
            recordedAt: input.recordedAt,
        },
    }).catch(() => undefined);
}
export async function recordTrackedLlmUsage(usage: LlmTokenUsageSnapshot | null, record?: TrackedUsageRecordInput): Promise<void> {
    const context = usageTrackingStore.getStore();
    if (!context) {
        return;
    }
    if (!context?.workflowTaskId && !context?.generationJobId) {
        if (!context?.styleExtractionTaskId && context?.directorTelemetry !== true) {
            return;
        }
    }
    const now = new Date();
    await Promise.all([
        context?.directorTelemetry === true
            ? recordDirectorLlmUsage({
                context,
                usage,
                record,
                recordedAt: now,
            })
            : Promise.resolve(null),
        usage && context.workflowTaskId
            ? prisma.novelWorkflowTask.updateMany({
                where: { id: context.workflowTaskId },
                data: {
                    promptTokens: { increment: usage.promptTokens },
                    completionTokens: { increment: usage.completionTokens },
                    totalTokens: { increment: usage.totalTokens },
                    llmCallCount: { increment: 1 },
                    lastTokenRecordedAt: now,
                },
            }).catch(() => null)
            : Promise.resolve(null),
        usage && context.generationJobId
            ? prisma.generationJob.updateMany({
                where: { id: context.generationJobId },
                data: {
                    promptTokens: { increment: usage.promptTokens },
                    completionTokens: { increment: usage.completionTokens },
                    totalTokens: { increment: usage.totalTokens },
                    llmCallCount: { increment: 1 },
                    lastTokenRecordedAt: now,
                },
            }).catch(() => null)
            : Promise.resolve(null),
        usage && context.styleExtractionTaskId
            ? prisma.styleExtractionTask.updateMany({
                where: { id: context.styleExtractionTaskId },
                data: {
                    promptTokens: { increment: usage.promptTokens },
                    completionTokens: { increment: usage.completionTokens },
                    totalTokens: { increment: usage.totalTokens },
                    llmCallCount: { increment: 1 },
                    lastTokenRecordedAt: now,
                },
            }).catch(() => null)
            : Promise.resolve(null),
    ]);
}
export { attachLLMUsageTracking } from "./compatibility/invocation";
export function getLlmUsageTrackingContext() { return usageTrackingStore.getStore(); }
