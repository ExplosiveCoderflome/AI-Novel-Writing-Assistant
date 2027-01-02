import { AsyncLocalStorage } from "node:async_hooks";
import { isPrivateLlmTranscript } from "../../platform/llm/execution/LLMExecutionScope";
import { randomUUID } from "node:crypto";
import type { ChatOpenAI } from "@langchain/openai";
import { finishResolution, PrismaInvocationUsageRepository, captureInvocationUsageObserver, extractLlmTokenUsage, mergeStreamTokenUsage, getInvocationHistorySettings, invocationPayloadStore, type InvocationUsageRecord, type LlmTokenUsageSnapshot } from "../../platform/llm/usage";
import { prisma } from "../../db/prisma";
import { getLlmUsageTrackingContext, recordTrackedLlmUsage, runWithLlmUsageTracking, type LlmUsageTrackingMeta } from "../usageTracking";
import { nextInvocationAttempt, captureInvocationParse, invocationMessages, invocationChunkText, hasInvocationToken } from "./observation";
import { readResponseFinishReason } from "../../platform/llm/diagnostics/structuredEvidence";
import {trackDemoModelRequest} from "../../platform/deployment/demo/activity";
import { isLlmLiveFactoryObservationEnabled } from "../../platform/llm/live/liveConfig";
import { getActiveLlmLiveContext } from "../../platform/llm/live/liveContext";
import { serverDiagnosticsRuntime } from "../../platform/diagnostics";
const LLM_USAGE_PATCHED = Symbol("LLM_USAGE_PATCHED");
type PatchableChatOpenAI = ChatOpenAI & { [LLM_USAGE_PATCHED]?: boolean };
// Object identity distinguishes SDK batch children already observed through invoke.
const batchObservations = new AsyncLocalStorage<readonly WeakSet<object>[]>();
function beginAttempt(
  meta: LlmUsageTrackingMeta | undefined,
  input: unknown,
  secrets: readonly string[],
  startedAt = new Date(),
  diagnosticsRuntime = serverDiagnosticsRuntime,
) {
    const context = getLlmUsageTrackingContext();
    const notify = captureInvocationUsageObserver();
    const activeLive = isLlmLiveFactoryObservationEnabled() ? getActiveLlmLiveContext() : undefined;
    const invocationId = randomUUID();
    const identity = nextInvocationAttempt(invocationId);
    const attachParse = captureInvocationParse(invocationId, secrets);
    const privateTranscript = isPrivateLlmTranscript();
    const settings = privateTranscript
        ? Promise.resolve({ enabled: false })
        : getInvocationHistorySettings().catch(() => { console.warn("[llm-history] settings read failed"); return { enabled: false }; });
    let firstTokenMs: number | null = null;
    let response = "";
    let finishReason: string | null = null;
    const protocol = meta?.requestProtocol === "anthropic" ? "anthropic" : "openai-compatible";
    let finished = false;
    const finishRequest = trackDemoModelRequest();
    return { async observe(chunk: unknown, streaming = true) {
            finishReason = readResponseFinishReason(chunk) ?? finishReason;
            if (streaming && firstTokenMs === null && hasInvocationToken(chunk)) firstTokenMs = Date.now() - startedAt.getTime();
            if ((await settings).enabled) response += invocationChunkText(chunk);
        }, decode: (output: unknown) => extractLlmTokenUsage(output, { protocol }),
        async finish(
          usage: LlmTokenUsageSnapshot | null,
          status: InvocationUsageRecord["status"],
          error?: unknown,
          options?: { cancelled?: boolean },
        ) {
            if (finished)
                return;
            finished = true;
            finishRequest();
            if (!usage && error && typeof error === "object") {
                const failure = error as { tokenUsage?: unknown; diagnostics?: { tokenUsage?: unknown }; usage?: unknown };
                usage = extractLlmTokenUsage(error, { protocol }) ?? extractLlmTokenUsage({
                    response_metadata: { tokenUsage: failure.tokenUsage ?? failure.diagnostics?.tokenUsage, usage: failure.usage },
                }, { protocol });
            }
            const record: InvocationUsageRecord = { invocationId, ...identity, firstTokenMs, durationMs: Date.now() - startedAt.getTime(), structuredMode: meta?.structuredMode ?? null,
                ...(meta?.routeDegraded === true ? { routeDegraded: true } : {}),
                ...(meta?.fallbackUsed === true ? { fallbackUsed: true } : {}),
                resolutionDiagnostics: finishResolution(meta?.resolutionDiagnostics, status, error, options?.cancelled),
                startedAt, finishedAt: new Date(), usage, status,
                budgetTrace: meta?.budgetTrace ?? null, finishReason,
                provider: meta?.provider ? String(meta.provider) : null, model: meta?.model ?? null, requestProtocol: protocol,
                runId: context?.directorNextRunId ?? null,
                marketScanRunId: context?.marketScanRunId ?? (meta?.promptMeta?.stage === "market_radar" ? meta?.promptMeta?.taskId ?? null : null),
                bookAnalysisId: context?.bookAnalysisId ?? null,
                outlineProjectId: context?.outlineProjectId ?? null,
                generationJobId: context?.generationJobId ?? null,
                workflowTaskId: context?.workflowTaskId ?? null, novelId: context?.novelId ?? meta?.promptMeta?.novelId ?? null,
                chapterId: meta?.promptMeta?.chapterId ?? null, stage: meta?.promptMeta?.stage ?? context?.stage ?? null,
                promptId: meta?.promptMeta?.promptId ?? null, promptVersion: meta?.promptMeta?.promptVersion ?? null };
            try {
                diagnosticsRuntime.recordLlmOutcome({
                    provider: record.provider,
                    model: record.model,
                    durationMs: record.durationMs ?? 0,
                    status: record.status,
                    error: privateTranscript ? undefined : error,
                    cancelled: options?.cancelled,
                    requestProtocol: record.requestProtocol,
                    operation: record.stage ?? meta?.taskType ?? "llm",
                    secrets,
                });
            } catch {
                // Diagnostics recording must never disrupt model invocation completion.
            }
            if (activeLive) {
                activeLive.session.recordAttempt({
                    invocationId,
                    kind: activeLive.attemptKind,
                    provider: record.provider,
                    model: record.model,
                    requestProtocol: record.requestProtocol,
                    structuredMode: record.structuredMode,
                    status: record.status,
                    durationMs: record.durationMs,
                    firstTokenMs: record.firstTokenMs,
                    startedAt: record.startedAt.toISOString(),
                    finishedAt: record.finishedAt.toISOString(),
                    tokenUsage: usage ? { ...usage, reasoningTokens: usage.reasoningTokens ?? null } : null,
                    error: error ? (error instanceof Error ? error.message : String(error)) : null,
                    ...(meta?.fallbackUsed === true ? { fallbackUsed: true } : {}),
                    ...(meta?.routeDegraded === true ? { routeDegraded: true } : {}),
                }, usage);
            }
            await notify(record);
            await new PrismaInvocationUsageRepository(prisma.llmInvocationUsageRecord).record(record).then(async () => {
                const historyEnabled = (await settings).enabled;
                attachParse(historyEnabled);
                if (historyEnabled) {
                    await invocationPayloadStore.save(invocationId, { messages: invocationMessages(input), response, parsed: null,
                        error: error ? error instanceof Error ? error.message : String(error) : status === "completed" ? null : "Stream did not complete" }, secrets);
                }
            }).catch(() => console.warn("[llm-usage] journal or payload write failed", record.invocationId));
            await runWithLlmUsageTracking(context ?? {}, () => recordTrackedLlmUsage(usage, { ...identity, invocationId, firstTokenMs, structuredMode: meta?.structuredMode, meta, status, durationMs: record.durationMs }));
        } };
}
export function attachLLMUsageTracking(
  llm: ChatOpenAI,
  meta?: LlmUsageTrackingMeta,
  secrets: readonly string[] = [],
  diagnosticsRuntime = serverDiagnosticsRuntime,
): ChatOpenAI {
    const patchable = llm as PatchableChatOpenAI;
    if (patchable[LLM_USAGE_PATCHED])
        return llm;
    const invoke = llm.invoke.bind(llm), stream = llm.stream.bind(llm), batch = llm.batch.bind(llm);
    patchable.invoke = (async (...args: Parameters<ChatOpenAI["invoke"]>) => {
        const attempt = beginAttempt(meta, args[0], secrets, new Date(), diagnosticsRuntime);
        return diagnosticsRuntime.traceLlmOperation({
            provider: meta?.provider ? String(meta.provider) : null,
            model: meta?.model ?? null,
            requestProtocol: meta?.requestProtocol === "anthropic" ? "anthropic" : "openai-compatible",
            operation: meta?.promptMeta?.stage ?? meta?.taskType ?? "invoke",
        }, async () => {
            try {
                const result = await invoke(...args);
                if (result && typeof result === 'object')
                    for (const scope of batchObservations.getStore() ?? [])
                        scope.add(result);
                await attempt.observe(result, false);
                await attempt.finish(attempt.decode(result), "completed");
                return result;
            }
            catch (error) {
                if (error && typeof error === "object")
                    for (const scope of batchObservations.getStore() ?? [])
                        scope.add(error);
                await attempt.finish(null, "failed", error);
                throw error;
            }
        });
    }) as ChatOpenAI["invoke"];
    patchable.stream = (async (...args: Parameters<ChatOpenAI["stream"]>) => {
        const startedAt = new Date();
        const attempt = beginAttempt(meta, args[0], secrets, startedAt, diagnosticsRuntime);
        const streamSpan = diagnosticsRuntime.startManualLlmSpan({
            provider: meta?.provider ? String(meta.provider) : null,
            model: meta?.model ?? null,
            requestProtocol: meta?.requestProtocol === "anthropic" ? "anthropic" : "openai-compatible",
            operation: meta?.promptMeta?.stage ?? meta?.taskType ?? "stream",
        });
        const streamSignal = (args[1] as { signal?: AbortSignal } | undefined)?.signal;
        let raw: AsyncIterable<unknown>;
        try {
            raw = await stream(...args);
        }
        catch (error) {
            streamSpan.finish({
                status: "failed",
                durationMs: Date.now() - startedAt.getTime(),
                error,
            });
            await attempt.finish(null, "failed", error);
            throw error;
        }
        return {
            [Symbol.asyncIterator]() {
                let usage: LlmTokenUsageSnapshot | null = null;
                let completed = false;
                let cancelled = false;
                let thrown = false;
                let streamError: unknown;
                let hasOutput = false;
                let finalizePromise: Promise<void> | null = null;
                let rawIterator: AsyncIterator<unknown> | null = null;
                const finalize = (wasCancelled: boolean) => {
                    if (finalizePromise) {
                        return finalizePromise;
                    }
                    const abortedBySignal = !completed && Boolean(streamSignal?.aborted);
                    const effectiveError = streamError ?? (abortedBySignal && streamSignal?.reason !== undefined ? streamSignal.reason : undefined);
                    const effectiveCancelled = (wasCancelled || cancelled || (!thrown && abortedBySignal)) && !completed;
                    const finalStatus = completed ? "completed" : hasOutput || usage ? "partial" : "failed";
                    finalizePromise = (async () => {
                        streamSpan.finish({
                            status: finalStatus,
                            durationMs: Date.now() - startedAt.getTime(),
                            error: effectiveError,
                            cancelled: effectiveCancelled,
                        });
                        await attempt.finish(usage, finalStatus, effectiveError, { cancelled: effectiveCancelled });
                    })();
                    return finalizePromise;
                };
                const ensureIterator = () => {
                    rawIterator ??= raw[Symbol.asyncIterator]();
                    return rawIterator;
                };
                return {
                    async next() {
                        if (cancelled || thrown) {
                            await finalize(cancelled);
                            return { value: undefined, done: true as const };
                        }
                        try {
                            const result = await ensureIterator().next();
                            if (result.done) {
                                if (!cancelled && !thrown && !streamSignal?.aborted && streamError === undefined) {
                                    completed = true;
                                }
                                await finalize(cancelled || (!thrown && Boolean(streamSignal?.aborted)));
                                return { value: undefined, done: true as const };
                            }
                            if (cancelled || thrown) {
                                await finalize(cancelled);
                                return { value: undefined, done: true as const };
                            }
                            const chunk = result.value;
                            hasOutput ||= hasInvocationToken(chunk);
                            await attempt.observe(chunk);
                            usage = mergeStreamTokenUsage(usage, attempt.decode(chunk));
                            return { value: chunk, done: false as const };
                        }
                        catch (error) {
                            streamError ??= error;
                            await finalize(cancelled);
                            throw error;
                        }
                    },
                    async return(value?: unknown) {
                        if (!completed) {
                            cancelled = true;
                        }
                        try {
                            if (rawIterator?.return) {
                                await rawIterator.return(value);
                            }
                        }
                        catch (error) {
                            streamError ??= error;
                            throw error;
                        }
                        finally {
                            await finalize(!completed);
                        }
                        return { value, done: true as const };
                    },
                    async throw(error?: unknown) {
                        if (!completed) {
                            thrown = true;
                            streamError ??= error;
                        }
                        try {
                            if (rawIterator?.throw) {
                                return await rawIterator.throw(error);
                            }
                            throw error;
                        }
                        catch (caught) {
                            if (!completed) {
                                streamError ??= caught;
                            }
                            throw caught;
                        }
                        finally {
                            await finalize(false);
                        }
                    },
                };
            },
        } as Awaited<ReturnType<ChatOpenAI["stream"]>>;
    }) as ChatOpenAI["stream"];
    patchable.batch = (async (...args: Parameters<ChatOpenAI["batch"]>) => {
        const startedAt = new Date();
        const observedResults = new WeakSet<object>();
        const scopes = [...(batchObservations.getStore() ?? []), observedResults];
        const result = await batchObservations.run(scopes, () => batch(...args));
        for (const [index, item] of result.entries()) {
            if (item && typeof item === 'object' && observedResults.has(item))
                continue;
            const attempt = beginAttempt(meta, args[0][index], secrets, startedAt, diagnosticsRuntime);
            await attempt.observe(item, false);
            await attempt.finish(attempt.decode(item), item instanceof Error ? "failed" : "completed", item instanceof Error ? item : undefined);
            if (item && typeof item === 'object')
                for (const scope of scopes)
                    scope.add(item);
        }
        return result;
    }) as ChatOpenAI["batch"];
    Object.defineProperty(patchable, LLM_USAGE_PATCHED, { value: true });
    return llm;
}
