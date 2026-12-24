import { summarizeUsage } from "./summarizeUsage";
import { unknownCache, type LlmTokenUsageSnapshot } from "./types";
/** Provider stream snapshots are cumulative, never incremental charges. */
export function mergeStreamTokenUsage(current: LlmTokenUsageSnapshot | null, next: LlmTokenUsageSnapshot | null): LlmTokenUsageSnapshot | null {
    if (!current)
        return next;
    if (!next)
        return current;
    const promptTokens = Math.max(current.promptTokens, next.promptTokens);
    const completionTokens = Math.max(current.completionTokens, next.completionTokens);
    let inputCache = next.inputCache?.cacheUsageStatus === "reported" ? next.inputCache : current.inputCache ?? next.inputCache;
    const changed = current.promptTokens > 0 && next.promptTokens > 0 && current.promptTokens !== next.promptTokens;
    if (changed || current.inputCache?.cacheUsageStatus === "invalid" || next.inputCache?.cacheUsageStatus === "invalid"
        || (inputCache?.cacheUsageStatus === "reported" && inputCache.cacheHitTokens! + inputCache.cacheMissTokens! !== promptTokens)
        || (current.inputCache?.cacheUsageStatus === "reported" && next.inputCache?.cacheUsageStatus === "reported"
            && (current.inputCache.cacheHitTokens !== next.inputCache.cacheHitTokens
                || (current.inputCache.cacheWriteTokens != null && next.inputCache.cacheWriteTokens != null && current.inputCache.cacheWriteTokens !== next.inputCache.cacheWriteTokens))))
        inputCache = unknownCache("invalid");
    return { promptTokens, completionTokens,
        ...((current.reasoningTokens !== undefined || next.reasoningTokens !== undefined) ? { reasoningTokens: Math.max(current.reasoningTokens ?? 0, next.reasoningTokens ?? 0) } : {}),
        totalTokens: Math.max(current.totalTokens, next.totalTokens, promptTokens + completionTokens),
        ...(inputCache ? { inputCache } : {}),
    };
}

/** Separate physical LLM calls (e.g. initial + JSON repair, or semantic retries) are additive charges. */
export function sumTokenUsage(
    current: LlmTokenUsageSnapshot | null | undefined,
    next: LlmTokenUsageSnapshot | null | undefined,
): LlmTokenUsageSnapshot | null {
    if (!current) {
        return next ?? null;
    }
    if (!next) {
        return current;
    }
    const promptTokens = Math.max(0, current.promptTokens) + Math.max(0, next.promptTokens);
    const completionTokens = Math.max(0, current.completionTokens) + Math.max(0, next.completionTokens);
    const totalTokens = Math.max(
        Math.max(0, current.totalTokens) + Math.max(0, next.totalTokens),
        promptTokens + completionTokens,
    );
    const hasReasoning = current.reasoningTokens !== undefined || next.reasoningTokens !== undefined;
    const inputCache = current.inputCache || next.inputCache
        ? summarizeUsage([current, next])?.inputCache
        : undefined;
    return {
        promptTokens,
        completionTokens,
        ...(hasReasoning ? { reasoningTokens: (current.reasoningTokens ?? 0) + (next.reasoningTokens ?? 0) } : {}),
        totalTokens,
        ...(inputCache ? { inputCache } : {}),
    };
}
