import { createHash } from "node:crypto";
import type { BaseMessage } from "@langchain/core/messages";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { resolveLLMClientOptions } from "../../../../llm/factory";
import { prepareEffectivePromptExecution } from "../../../../prompting/execution";
import { resolvePromptContextBlocksForAsset } from "../../../../prompting/context/promptContextResolution";
import type { PromptContextBlock } from "../../../../prompting/core/promptTypes";
import { buildChapterReviewContextBlocks } from "../../../../prompting/prompts/novel/chapterLayeredContext";
import { chapterAcceptanceAssessmentPrompt, resolveChapterAcceptanceOutputTokens } from "../../../../prompting/prompts/novel/chapterAcceptance.prompts";
import type { ChapterAcceptanceAssessmentInput } from "../ChapterAcceptanceAssessmentService";
import { applyAcceptanceStyleContext, isAcceptanceStyleReviewEnabled, getAcceptanceStyleRuleIds, buildAcceptanceStyleSignals, getAcceptanceNarrativePov } from "./styleReview";

export interface PreparedAcceptancePromptInputs {
  readonly promptInput: {
    novelTitle: string;
    chapterTitle: string;
    chapterOrder: number;
    targetWordCount: number | null;
    content: string;
    previousChapterContent: ChapterAcceptanceAssessmentInput["contextPackage"]["previousChapterContent"];
    repairReviewBaseline: ChapterAcceptanceAssessmentInput["repairReviewBaseline"];
    styleRewriteBaseline: ChapterAcceptanceAssessmentInput["styleRewriteBaseline"];
    styleReviewEnabled: boolean;
    styleRuleIds: string[];
    expectedNarrativePov: ReturnType<typeof getAcceptanceNarrativePov>;
    styleSignals: ReturnType<typeof buildAcceptanceStyleSignals>;
  };
  readonly contextBlocks: PromptContextBlock[];
  readonly temperature: number;
  readonly automaticMaxTokens: number;
}

export interface PreparedAcceptanceExecution extends PreparedAcceptancePromptInputs {
  readonly cacheIdentity: string;
  readonly messages: BaseMessage[];
  readonly resolvedModel: {
    provider?: LLMProvider;
    model?: string;
    baseURL?: string;
    temperature?: number;
    maxTokens?: number;
    reasoningEnabled?: boolean;
    reasoningEffort?: string | null;
    requestProtocol?: string | null;
    structuredStrategy?: string | null;
    structuredProfile?: unknown;
    modelKwargs?: Record<string, unknown>;
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

/**
 * Structural digest of a Zod (or Zod-like) output schema so cache identity
 * invalidates when the schema shape changes even if promptVersion is unchanged.
 */
export function digestOutputSchema(schema: unknown, depth = 0): string {
  const walk = (node: unknown, level: number): unknown => {
    if (node == null || level > 10) return null;
    if (typeof node !== "object") return typeof node;
    const candidate = node as {
      _def?: {
        typeName?: string;
        type?: unknown;
        innerType?: unknown;
        schema?: unknown;
        values?: unknown;
        shape?: (() => Record<string, unknown>) | Record<string, unknown>;
      };
      shape?: Record<string, unknown>;
      constructor?: { name?: string };
    };
    const typeName = candidate._def?.typeName ?? candidate.constructor?.name ?? "object";
    const rawShape = typeof candidate.shape === "object" && candidate.shape
      ? candidate.shape
      : typeof candidate._def?.shape === "function"
        ? candidate._def.shape()
        : candidate._def?.shape;
    if (rawShape && typeof rawShape === "object") {
      return {
        t: "object",
        k: Object.keys(rawShape).sort().map((key) => [key, walk((rawShape as Record<string, unknown>)[key], level + 1)]),
      };
    }
    if (candidate._def?.type) {
      return { t: typeName, i: walk(candidate._def.type, level + 1) };
    }
    if (candidate._def?.innerType) {
      return { t: typeName, i: walk(candidate._def.innerType, level + 1) };
    }
    if (candidate._def?.schema) {
      return { t: typeName, i: walk(candidate._def.schema, level + 1) };
    }
    if (Array.isArray(candidate._def?.values)) {
      return { t: typeName, v: [...candidate._def.values].map(String).sort() };
    }
    return { t: typeName };
  };
  return createHash("sha256").update(JSON.stringify(canonicalize(walk(schema, depth)))).digest("hex").slice(0, 24);
}

/**
 * Prepares acceptance prompt inputs and resolved context blocks without requiring
 * live provider credentials, allowing direct/uncached execution to delegate model
 * resolution to `runStructuredPrompt`.
 */
export async function prepareAcceptancePromptInputs(
  input: ChapterAcceptanceAssessmentInput,
): Promise<PreparedAcceptancePromptInputs> {
  const asset = chapterAcceptanceAssessmentPrompt;
  const fallbackBlocks = applyAcceptanceStyleContext(
    input.contextPackage,
    input.contextPackage.chapterReviewContext
      ? buildChapterReviewContextBlocks(input.contextPackage.chapterReviewContext)
      : [],
  );
  const context = await resolvePromptContextBlocksForAsset({
    asset,
    executionContext: {
      entrypoint: "chapter_pipeline",
      novelId: input.novelId,
      chapterId: input.chapterId,
      metadata: { chapterReviewContext: input.contextPackage.chapterReviewContext },
    },
    fallbackBlocks,
  });
  const contextBlocks = applyAcceptanceStyleContext(input.contextPackage, context.blocks);
  const promptInput = {
    novelTitle: input.novelTitle,
    chapterTitle: input.chapterTitle,
    chapterOrder: input.chapterOrder,
    targetWordCount: input.targetWordCount ?? null,
    content: input.content,
    previousChapterContent: input.contextPackage.previousChapterContent,
    repairReviewBaseline: input.repairReviewBaseline,
    styleRewriteBaseline: input.styleRewriteBaseline,
    styleReviewEnabled: isAcceptanceStyleReviewEnabled(input.contextPackage),
    styleRuleIds: getAcceptanceStyleRuleIds(input.contextPackage),
    expectedNarrativePov: getAcceptanceNarrativePov(input.contextPackage),
    styleSignals: buildAcceptanceStyleSignals(input.contextPackage, input.content),
  };
  const temperature = Math.min(input.temperature ?? 0.2, 0.35);
  const automaticMaxTokens = resolveChapterAcceptanceOutputTokens(input);
  return Object.freeze({
    promptInput,
    contextBlocks,
    temperature,
    automaticMaxTokens,
  });
}

/**
 * Unified single-pass acceptance preparation shared by cache identity and actual
 * structured execution. Volatile metadata (timestamps, trace IDs, credentials)
 * are excluded from the versioned fingerprint.
 */
export async function prepareAcceptanceExecution(
  input: ChapterAcceptanceAssessmentInput,
): Promise<PreparedAcceptanceExecution> {
  const asset = chapterAcceptanceAssessmentPrompt;
  const base = await prepareAcceptancePromptInputs(input);
  const { promptInput, contextBlocks, temperature, automaticMaxTokens } = base;
  const { messages } = await prepareEffectivePromptExecution({
    asset,
    promptInput,
    contextBlocks,
    options: { novelId: input.novelId, chapterId: input.chapterId },
  });
  const resolved = await resolveLLMClientOptions(input.provider, {
    model: input.model,
    temperature,
    automaticMaxTokens,
    taskType: asset.taskType,
    executionMode: "structured",
  });
  const resolvedModel = {
    provider: resolved.provider,
    model: resolved.model,
    baseURL: resolved.baseURL,
    temperature: resolved.temperature,
    maxTokens: resolved.maxTokens,
    reasoningEnabled: resolved.reasoningEnabled,
    reasoningEffort: resolved.reasoningEffort,
    requestProtocol: resolved.requestProtocol,
    structuredStrategy: resolved.structuredStrategy,
    structuredProfile: resolved.structuredProfile,
    modelKwargs: resolved.modelKwargs,
  };
  const identity = {
    version: 3,
    promptId: asset.id,
    promptVersion: asset.version,
    outputSchemaDigest: digestOutputSchema(asset.outputSchema),
    styleSignalPolicy: input.contextPackage.styleSignalPolicy,
    adaptationForbiddenSourceProperNouns: input.contextPackage.adaptationForbiddenSourceProperNouns,
    messages: messages.map((message) => ({ role: message.getType(), content: message.content })),
    model: resolvedModel,
  };
  const cacheIdentity = createHash("sha256").update(JSON.stringify(canonicalize(identity))).digest("hex");

  return Object.freeze({
    cacheIdentity,
    promptInput,
    contextBlocks,
    messages,
    temperature,
    automaticMaxTokens,
    resolvedModel,
  });
}

// Hash only effective input; timestamps on the surrounding runtime package are not inputs.
export async function buildAcceptanceCacheIdentity(input: ChapterAcceptanceAssessmentInput): Promise<string> {
  const prepared = await prepareAcceptanceExecution(input);
  return prepared.cacheIdentity;
}
