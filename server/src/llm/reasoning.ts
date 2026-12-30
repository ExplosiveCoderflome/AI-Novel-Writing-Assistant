import type { BaseMessageChunk } from "@langchain/core/messages";
import {
  REASONING_EFFORTS,
  type LLMProvider,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import { isOfficialDeepSeekThinkingModel, normalizeCapabilityProtocol, resolveCapability, thinkingControlKwargs } from "./compatibility";

const THINK_OPEN_TAG = "<think>";
const THINK_CLOSE_TAG = "</think>";
export interface ProviderReasoningBehavior {
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort | null;
  modelKwargs?: Record<string, unknown>;
  includeRawResponse: boolean;
  usesAccumulatedStreamDeltas: boolean;
}

export function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value)
    ? value as ReasoningEffort
    : "high";
}

export function normalizeOptionalReasoningEffort(value: unknown): ReasoningEffort | null {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value)
    ? value as ReasoningEffort
    : null;
}

export function normalizeDeepSeekReasoningEffort(value: unknown): ReasoningEffort {
  return value === "low" || value === "max" ? value : "high";
}

export function supportsProviderReasoningEffort(
  provider: LLMProvider,
  baseURL?: string,
  model?: string,
  requestProtocol?: ModelRouteRequestProtocol,
): boolean {
  const effectiveProtocol = normalizeCapabilityProtocol({ provider, baseURL, requestProtocol });
  if (effectiveProtocol === "anthropic") {
    return false;
  }
  if (effectiveProtocol === "openai_responses") {
    return true;
  }
  const profile = resolveCapability({ provider, baseURL, model, requestProtocol: effectiveProtocol });
  if (profile.family === "ollama") {
    return false;
  }
  return true;
}

export interface StreamFilterResult {
  text: string;
  reasoning: string;
}

export interface MiniMaxStreamState {
  contentBuffer: string;
  reasoningBuffer: string;
}

function collectTextArray(value: unknown): string[] {
  if (typeof value === "string") {
    return value.trim() ? [value] : [];
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (typeof item === "string") {
      return item.trim() ? [item] : [];
    }
    if (!item || typeof item !== "object") {
      return [];
    }
    if ("text" in item && typeof item.text === "string" && item.text.trim()) {
      return [item.text];
    }
    if ("reasoning" in item && typeof item.reasoning === "string" && item.reasoning.trim()) {
      return [item.reasoning];
    }
    return [];
  });
}

function extractReasoningTextFromSummary(reasoning: unknown): string[] {
  if (!reasoning || typeof reasoning !== "object") {
    return [];
  }
  if ("summary" in reasoning) {
    return collectTextArray((reasoning as { summary?: unknown }).summary);
  }
  if ("text" in reasoning && typeof reasoning.text === "string" && reasoning.text.trim()) {
    return [reasoning.text];
  }
  return [];
}

function uniqueJoinedText(parts: string[]): string {
  return Array.from(new Set(parts.map((item) => item.trim()).filter(Boolean))).join("");
}

export function isMiniMaxCompatibleProvider(
  provider: LLMProvider,
  baseURL?: string,
  model?: string,
  requestProtocol?: ModelRouteRequestProtocol,
): boolean {
  return resolveCapability({ provider, baseURL, model, requestProtocol }).family === "minimax";
}
export function isDeepSeekThinkingModeProvider(provider: LLMProvider, baseURL?: string, model?: string): boolean {
  return isOfficialDeepSeekThinkingModel({ provider, baseURL, model });
}
export function isGlmThinkingModeProvider(
  provider: LLMProvider,
  baseURL?: string,
  model?: string,
  requestProtocol?: ModelRouteRequestProtocol,
): boolean {
  const profile = resolveCapability({ provider, baseURL, model, requestProtocol });
  return profile.family === "glm" && profile.thinkingToggle.supported;
}
export function resolveProviderReasoningBehavior(input: {
  provider: LLMProvider;
  baseURL: string;
  model: string;
  reasoningEnabled: boolean;
  reasoningEffort?: ReasoningEffort | null;
  minimizeRequiredThinking?: boolean;
  requestProtocol?: ModelRouteRequestProtocol;
}): ProviderReasoningBehavior {
  const profile = resolveCapability(input);
  const toggle = profile.thinkingToggle;
  const enabled = input.reasoningEnabled;
  const explicitEffort = normalizeOptionalReasoningEffort(input.reasoningEffort);
  const protocol = normalizeCapabilityProtocol(input);
  const isDeepSeek = profile.family === "deepseek" && toggle.supported;
  // Preserve DeepSeek default ("high") and limit DeepSeek to its documented low/high/max tiers.
  // For generic OpenAI-compatible/Responses providers, only send effort when explicitly configured.
  const deepSeekEffort: ReasoningEffort | null = isDeepSeek && toggle.effort
    ? normalizeDeepSeekReasoningEffort(explicitEffort)
    : null;
  const effectiveEffort: ReasoningEffort | null = isDeepSeek ? deepSeekEffort : explicitEffort;

  if (protocol === "anthropic") {
    // The Anthropic-compatible endpoint keeps thinking on unless thinking.type is sent.
    return {
      reasoningEnabled: enabled,
      reasoningEffort: null,
      modelKwargs: !enabled && isOfficialDeepSeekThinkingModel(input)
        ? { thinking: { type: "disabled" } }
        : undefined,
      includeRawResponse: false,
      usesAccumulatedStreamDeltas: false,
    };
  }

  if (protocol === "openai_responses") {
    // Official Flash/Pro on /v1/responses stay in thinking mode unless effort is none.
    // reasoningRequired must not replace that with low or turn thinking back on.
    if (!enabled && isOfficialDeepSeekThinkingModel(input)) {
      return {
        reasoningEnabled: false,
        reasoningEffort: null,
        modelKwargs: { reasoning: { effort: "none" } },
        includeRawResponse: true,
        usesAccumulatedStreamDeltas: false,
      };
    }
    const minimized = Boolean(input.minimizeRequiredThinking && !enabled && profile.reasoningRequired);
    const responsesEffort = minimized
      ? "low"
      : enabled
        ? effectiveEffort
        : null;
    const modelKwargs = responsesEffort ? { reasoning: { effort: responsesEffort } } : undefined;
    return {
      reasoningEnabled: enabled || minimized,
      reasoningEffort: responsesEffort,
      modelKwargs,
      includeRawResponse: true,
      usesAccumulatedStreamDeltas: false,
    };
  }

  let modelKwargs = profile.family === "ollama" && enabled
    ? undefined
    : thinkingControlKwargs(toggle, enabled, effectiveEffort ?? "high");
  // When toggle does not own reasoning_effort (e.g., custom OpenAI-compatible relay or OpenAI),
  // forward explicit reasoning_effort only when the user explicitly selected a tier.
  if (enabled && effectiveEffort && (!modelKwargs || !("reasoning_effort" in modelKwargs)) && profile.family !== "ollama") {
    modelKwargs = { ...(modelKwargs ?? {}), reasoning_effort: effectiveEffort };
  }
  const geminiStructuredThinking = input.minimizeRequiredThinking && profile.family === "gemini"
    && new URL(input.baseURL).hostname === "generativelanguage.googleapis.com";
  const minimized = geminiStructuredThinking && profile.reasoningRequired;
  if (minimized) modelKwargs = { ...modelKwargs, reasoning_effort: "low" };
  if (geminiStructuredThinking && !minimized && /^gemini-2\.5-flash(?:[.-]|$)/i.test(input.model)) {
    modelKwargs = { ...modelKwargs, reasoning_effort: "none" };
  }
  const miniMax = profile.family === "minimax";
  if (miniMax) modelKwargs = { ...modelKwargs, reasoning_split: true };
  // Official Flash/Pro keep thinking on when the parameter is omitted. A saved
  // probe can mark the toggle unsupported after seeing residual reasoning, and
  // must not drop `thinking.type=disabled` once the caller asked for it off.
  if (!enabled && isOfficialDeepSeekThinkingModel(input)) {
    modelKwargs = { thinking: { type: "disabled" } };
  }
  return {
    reasoningEnabled: enabled || minimized === true,
    reasoningEffort: minimized ? "low" : enabled ? effectiveEffort : null,
    modelKwargs,
    includeRawResponse: miniMax || profile.reasoningField !== "none",
    usesAccumulatedStreamDeltas: miniMax,
  };
}

function reasoningSources(chunk: BaseMessageChunk): Record<string, unknown>[] {
  const extra = (chunk.additional_kwargs ?? {}) as Record<string, unknown>;
  const raw = extra.__raw_response as { choices?: Array<{ delta?: Record<string, unknown> }> } | undefined;
  return [extra, raw?.choices?.[0]?.delta ?? {}];
}

export function detectReasoningField(chunk: BaseMessageChunk): "reasoning_content" | "reasoning" | "reasoning_details" | "think_tags" | undefined {
  if (typeof chunk.content === "string" && chunk.content.includes("<think>")) return "think_tags";
  for (const source of reasoningSources(chunk)) {
    if (source.reasoning_content) return "reasoning_content";
    if (source.reasoning) return "reasoning";
    if (source.reasoning_details) return "reasoning_details";
  }
  return undefined;
}

export function extractReasoningTextFromChunk(chunk: BaseMessageChunk): string {
  const directReasoning = reasoningSources(chunk).flatMap((source) => [
    ...collectTextArray(source.reasoning_content),
    ...collectTextArray(source.reasoning_details),
    ...collectTextArray(source.reasoning),
    ...extractReasoningTextFromSummary(source.reasoning),
  ]);

  const contentReasoning = Array.isArray(chunk.content)
    ? chunk.content.flatMap((item) => {
      if (!item || typeof item !== "object") {
        return [];
      }
      if ("type" in item && item.type === "reasoning" && "reasoning" in item && typeof item.reasoning === "string") {
        return item.reasoning.trim() ? [item.reasoning] : [];
      }
      if ("reasoning" in item && typeof item.reasoning === "string") {
        return item.reasoning.trim() ? [item.reasoning] : [];
      }
      return [];
    })
    : [];

  return uniqueJoinedText([...directReasoning, ...contentReasoning]);
}

export function extractMiniMaxRawStreamData(rawResponse: unknown): {
  contentBuffer?: string;
  reasoningBuffer?: string;
} {
  if (!rawResponse || typeof rawResponse !== "object") {
    return {};
  }
  const choices = (rawResponse as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return {};
  }
  const delta = choices[0] && typeof choices[0] === "object"
    ? (choices[0] as { delta?: unknown }).delta
    : undefined;
  if (!delta || typeof delta !== "object") {
    return {};
  }
  const contentBuffer = typeof (delta as { content?: unknown }).content === "string"
    ? (delta as { content: string }).content
    : undefined;
  const reasoningBuffer = uniqueJoinedText(
    collectTextArray((delta as { reasoning_details?: unknown }).reasoning_details),
  ) || undefined;
  return {
    contentBuffer,
    reasoningBuffer,
  };
}

export function diffAccumulatedText(previousBuffer: string, nextBuffer?: string): {
  nextBuffer: string;
  delta: string;
} {
  if (!nextBuffer) {
    return {
      nextBuffer: previousBuffer,
      delta: "",
    };
  }
  if (!previousBuffer) {
    return {
      nextBuffer,
      delta: nextBuffer,
    };
  }
  if (nextBuffer === previousBuffer) {
    return {
      nextBuffer,
      delta: "",
    };
  }
  if (nextBuffer.startsWith(previousBuffer)) {
    return {
      nextBuffer,
      delta: nextBuffer.slice(previousBuffer.length),
    };
  }
  if (previousBuffer.startsWith(nextBuffer)) {
    return {
      nextBuffer,
      delta: "",
    };
  }
  return {
    nextBuffer,
    delta: nextBuffer,
  };
}

export class ThinkTagStreamFilter {
  private pending = "";

  private insideThink = false;

  push(input: string): StreamFilterResult {
    this.pending += input;
    return this.consume(false);
  }

  flush(): StreamFilterResult {
    return this.consume(true);
  }

  private consume(flush: boolean): StreamFilterResult {
    let text = "";
    let reasoning = "";

    while (this.pending.length > 0) {
      if (!this.insideThink && this.pending.startsWith(THINK_CLOSE_TAG)) {
        this.pending = this.pending.slice(THINK_CLOSE_TAG.length);
        continue;
      }

      if (this.insideThink) {
        const closeIndex = this.pending.indexOf(THINK_CLOSE_TAG);
        if (closeIndex >= 0) {
          reasoning += this.pending.slice(0, closeIndex);
          this.pending = this.pending.slice(closeIndex + THINK_CLOSE_TAG.length);
          this.insideThink = false;
          continue;
        }
        const safeLength = flush ? this.pending.length : Math.max(0, this.pending.length - (THINK_CLOSE_TAG.length - 1));
        if (safeLength === 0) {
          break;
        }
        reasoning += this.pending.slice(0, safeLength);
        this.pending = this.pending.slice(safeLength);
        continue;
      }

      const openIndex = this.pending.indexOf(THINK_OPEN_TAG);
      if (openIndex >= 0) {
        text += this.pending.slice(0, openIndex);
        this.pending = this.pending.slice(openIndex + THINK_OPEN_TAG.length);
        this.insideThink = true;
        continue;
      }

      const safeLength = flush ? this.pending.length : Math.max(0, this.pending.length - (THINK_OPEN_TAG.length - 1));
      if (safeLength === 0) {
        break;
      }
      text += this.pending.slice(0, safeLength);
      this.pending = this.pending.slice(safeLength);
    }

    return {
      text,
      reasoning,
    };
  }
}

export class ReasoningStreamCollector {
  private readonly thinkFilter = new ThinkTagStreamFilter();

  private miniMaxReasoningBuffer = "";

  push(chunk: BaseMessageChunk, text: string): string {
    const rawResponse = (chunk.additional_kwargs as { __raw_response?: unknown } | undefined)
      ?.__raw_response;
    const rawReasoning = extractMiniMaxRawStreamData(rawResponse).reasoningBuffer;
    const normalized = diffAccumulatedText(this.miniMaxReasoningBuffer, rawReasoning);
    this.miniMaxReasoningBuffer = normalized.nextBuffer;
    const direct = normalized.delta || extractReasoningTextFromChunk(chunk);
    return uniqueJoinedText([direct, this.thinkFilter.push(text).reasoning]);
  }

  flush(): string {
    return this.thinkFilter.flush().reasoning;
  }
}
