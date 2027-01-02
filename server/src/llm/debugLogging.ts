import { isPrivateLlmTranscript } from "../platform/llm/execution/LLMExecutionScope";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { ChatOpenAI } from "@langchain/openai";
import type { TaskType } from "./modelRouter";
import type { PromptInvocationMeta } from "../prompting/core/promptTypes";
import { appendLlmSessionLog } from "./sessionLogFile";
import { extractLlmTokenUsage, mergeStreamTokenUsage, type LlmTokenUsageSnapshot } from "./usageTracking";

const LLM_DEBUG_PATCHED = Symbol("LLM_DEBUG_PATCHED");
const LOG_TRUE_VALUES = new Set(["1", "true", "on", "yes"]);
const LOG_FALSE_VALUES = new Set(["0", "false", "off", "no"]);

let logSequence = 0;

interface LLMDebugMeta {
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens?: number;
  timeoutMs?: number;
  taskType?: TaskType;
  baseURL?: string;
  promptMeta?: PromptInvocationMeta;
}

interface MessageLogEntry {
  role: string;
  content: string;
}

type PatchableChatOpenAI = ChatOpenAI & {
  [LLM_DEBUG_PATCHED]?: boolean;
};

function shouldLogLLMRequests(): boolean {
  const raw = process.env.LLM_DEBUG_LOG?.trim().toLowerCase();
  if (raw && LOG_FALSE_VALUES.has(raw)) {
    return false;
  }
  if (raw && LOG_TRUE_VALUES.has(raw)) {
    return true;
  }
  return process.env.NODE_ENV !== "production";
}

function formatBase64ImagePlaceholder(mimeType: string, base64Data: string): string {
  const approxBytes = Math.floor((base64Data.length * 3) / 4);
  const approxKb = Math.max(1, Math.round(approxBytes / 1024));
  return `[image: ${mimeType.toLowerCase()}, ~${approxKb}KB]`;
}

const INLINE_IMAGE_DATA_URL_RE = /data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/gi;

export function redactInlineImageDataUrls(text: string): string {
  if (!text.includes("data:image/") || !text.includes(";base64,")) {
    return text;
  }
  return text.replace(INLINE_IMAGE_DATA_URL_RE, (_match, mime: string, data: string) =>
    formatBase64ImagePlaceholder(mime, data),
  );
}

export function formatImageContentPart(part: unknown): string | null {
  if (!part || typeof part !== "object") {
    return null;
  }
  const record = part as {
    type?: unknown;
    image_url?: { url?: unknown } | string;
    source?: { type?: unknown; media_type?: unknown; data?: unknown; url?: unknown };
    base64?: unknown;
    data?: unknown;
    mimeType?: unknown;
    mime_type?: unknown;
    inlineData?: { mimeType?: unknown; mime_type?: unknown; data?: unknown };
    inline_data?: { mimeType?: unknown; mime_type?: unknown; data?: unknown };
  };

  if (record.type === "image_url") {
    const rawUrl = typeof record.image_url === "string"
      ? record.image_url
      : typeof record.image_url?.url === "string"
        ? record.image_url.url
        : "";
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(rawUrl.trim());
    if (match) {
      return formatBase64ImagePlaceholder(match[1], match[2]);
    }
    return rawUrl ? "[image_url]" : "[image]";
  }

  if (record.type === "image") {
    if (record.source && typeof record.source === "object") {
      if (record.source.type === "base64" && typeof record.source.data === "string") {
        const mime = typeof record.source.media_type === "string" && record.source.media_type.trim()
          ? record.source.media_type
          : "image/unknown";
        return formatBase64ImagePlaceholder(mime, record.source.data);
      }
      if (record.source.type === "url" && typeof record.source.url === "string") {
        return "[image_url]";
      }
    }
    const rawData = typeof record.base64 === "string"
      ? record.base64
      : typeof record.data === "string"
        ? record.data
        : null;
    if (rawData) {
      const mime = typeof record.mimeType === "string" && record.mimeType.trim()
        ? record.mimeType
        : typeof record.mime_type === "string" && record.mime_type.trim()
          ? record.mime_type
          : "image/unknown";
      return formatBase64ImagePlaceholder(mime, rawData);
    }
    return "[image]";
  }

  const inline = record.inlineData ?? record.inline_data;
  if (inline && typeof inline === "object" && typeof inline.data === "string") {
    const mime = typeof inline.mimeType === "string" && inline.mimeType.trim()
      ? inline.mimeType
      : typeof inline.mime_type === "string" && inline.mime_type.trim()
        ? inline.mime_type
        : "image/unknown";
    return formatBase64ImagePlaceholder(mime, inline.data);
  }

  return null;
}

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (_key, currentValue) => {
      if (typeof currentValue === "function") {
        return `[Function ${currentValue.name || "anonymous"}]`;
      }
      if (typeof currentValue === "string") {
        return redactInlineImageDataUrls(currentValue);
      }
      if (typeof currentValue === "object" && currentValue !== null) {
        if (seen.has(currentValue)) {
          return "[Circular]";
        }
        const imageSummary = formatImageContentPart(currentValue);
        if (imageSummary !== null) {
          return imageSummary;
        }
        seen.add(currentValue);
      }
      return currentValue;
    }, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function stringifyContent(content: unknown): string {
  if (typeof content === "string") {
    return redactInlineImageDataUrls(content);
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") {
        return redactInlineImageDataUrls(part);
      }
      const imageSummary = formatImageContentPart(part);
      if (imageSummary !== null) {
        return imageSummary;
      }
      if (part && typeof part === "object" && "text" in part) {
        return stringifyContent((part as { text?: unknown }).text);
      }
      return safeStringify(part);
    }).join("\n");
  }
  const imageSummary = formatImageContentPart(content);
  if (imageSummary !== null) {
    return imageSummary;
  }
  return safeStringify(content);
}

function detectMessageRole(message: unknown, fallbackRole: string): string {
  if (!message || typeof message !== "object") {
    return fallbackRole;
  }

  const candidate = message as {
    role?: unknown;
    type?: unknown;
    getType?: unknown;
    _getType?: unknown;
    constructor?: { name?: unknown };
  };

  if (typeof candidate._getType === "function") {
    return String(candidate._getType());
  }
  if (typeof candidate.getType === "function") {
    return String(candidate.getType());
  }
  if (typeof candidate.role === "string" && candidate.role.trim()) {
    return candidate.role.trim();
  }
  if (typeof candidate.type === "string" && candidate.type.trim()) {
    return candidate.type.trim();
  }
  if (typeof candidate.constructor?.name === "string" && candidate.constructor.name.trim()) {
    return candidate.constructor.name.replace(/Message$/u, "").toLowerCase();
  }
  return fallbackRole;
}

function serializeMessages(messages: unknown[]): MessageLogEntry[] {
  return messages.map((message, index) => {
    if (typeof message === "string") {
      return {
        role: `message_${index + 1}`,
        content: message,
      };
    }
    if (!message || typeof message !== "object") {
      return {
        role: `message_${index + 1}`,
        content: safeStringify(message),
      };
    }

    const record = message as { content?: unknown };
    return {
      role: detectMessageRole(message, `message_${index + 1}`),
      content: stringifyContent(record.content),
    };
  });
}

function serializeSingleLLMInput(input: unknown): MessageLogEntry[] | string {
  if (Array.isArray(input)) {
    return serializeMessages(input);
  }

  if (input && typeof input === "object") {
    const candidate = input as {
      messages?: unknown;
      toChatMessages?: unknown;
      toString?: unknown;
    };

    if (Array.isArray(candidate.messages)) {
      return serializeMessages(candidate.messages);
    }

    if (typeof candidate.toChatMessages === "function") {
      try {
        return serializeMessages(candidate.toChatMessages() as unknown[]);
      } catch {
        return safeStringify(input);
      }
    }

    if (typeof candidate.toString === "function" && candidate.toString !== Object.prototype.toString) {
      const rendered = candidate.toString();
      if (typeof rendered === "string" && rendered !== "[object Object]") {
        return rendered;
      }
    }
  }

  if (typeof input === "string") {
    return input;
  }

  return safeStringify(input);
}

function formatSerializedPayload(payload: MessageLogEntry[] | string): string {
  if (!Array.isArray(payload)) {
    return payload;
  }

  return payload.map((entry, index) => {
    return `----- ${index + 1}. ${entry.role} -----\n${entry.content}`;
  }).join("\n");
}

function serializeLLMInputForJson(method: "invoke" | "stream" | "batch", input: unknown): unknown {
  if (method !== "batch" || !Array.isArray(input)) {
    return serializeSingleLLMInput(input);
  }

  return input.map((entry, index) => ({
    index,
    payload: serializeSingleLLMInput(entry),
  }));
}

function serializeLLMInput(method: "invoke" | "stream" | "batch", input: unknown): string {
  if (method !== "batch" || !Array.isArray(input)) {
    return formatSerializedPayload(serializeSingleLLMInput(input));
  }

  return input.map((entry, index) => {
    return [
      `===== batch_input_${index + 1} =====`,
      formatSerializedPayload(serializeSingleLLMInput(entry)),
    ].join("\n");
  }).join("\n");
}

function buildMetadataSections(value: unknown, label: string): string[] {
  if (value == null) {
    return [];
  }
  if (Array.isArray(value) && value.length === 0) {
    return [];
  }
  if (typeof value === "object" && value !== null && Object.keys(value as Record<string, unknown>).length === 0) {
    return [];
  }
  return [`----- ${label} -----\n${safeStringify(value)}`];
}

function serializeSingleLLMOutputForJson(output: unknown, fallbackRole: string): unknown {
  if (typeof output === "string") {
    return output;
  }

  if (!output || typeof output !== "object") {
    return safeStringify(output);
  }

  const record = output as {
    content?: unknown;
    response_metadata?: unknown;
    usage_metadata?: unknown;
    tool_calls?: unknown;
    invalid_tool_calls?: unknown;
    additional_kwargs?: unknown;
  };

  return {
    role: detectMessageRole(output, fallbackRole),
    content: stringifyContent(record.content),
    responseMetadata: record.response_metadata,
    usageMetadata: record.usage_metadata,
    toolCalls: record.tool_calls,
    invalidToolCalls: record.invalid_tool_calls,
    additionalKwargs: record.additional_kwargs,
  };
}

function serializeSingleLLMOutput(output: unknown, fallbackRole: string): string {
  if (typeof output === "string") {
    return output;
  }

  if (!output || typeof output !== "object") {
    return safeStringify(output);
  }

  const record = output as {
    content?: unknown;
    response_metadata?: unknown;
    usage_metadata?: unknown;
    tool_calls?: unknown;
    invalid_tool_calls?: unknown;
    additional_kwargs?: unknown;
  };
  const sections: string[] = [];

  if ("content" in record) {
    sections.push(
      `----- ${detectMessageRole(output, fallbackRole)} -----\n${stringifyContent(record.content)}`,
    );
  }

  sections.push(...buildMetadataSections(record.response_metadata, "response_metadata"));
  sections.push(...buildMetadataSections(record.usage_metadata, "usage_metadata"));
  sections.push(...buildMetadataSections(record.tool_calls, "tool_calls"));
  sections.push(...buildMetadataSections(record.invalid_tool_calls, "invalid_tool_calls"));
  sections.push(...buildMetadataSections(record.additional_kwargs, "additional_kwargs"));

  return sections.length > 0 ? sections.join("\n") : safeStringify(output);
}

function serializeLLMOutputForJson(method: "invoke" | "stream" | "batch", output: unknown): unknown {
  if (method !== "batch" || !Array.isArray(output)) {
    return serializeSingleLLMOutputForJson(output, "assistant");
  }

  return output.map((entry, index) => ({
    index,
    payload: serializeSingleLLMOutputForJson(entry, `assistant_${index + 1}`),
  }));
}

function serializeLLMOutput(method: "invoke" | "stream" | "batch", output: unknown): string {
  if (method !== "batch" || !Array.isArray(output)) {
    return serializeSingleLLMOutput(output, "assistant");
  }

  return output.map((entry, index) => {
    return [
      `===== batch_output_${index + 1} =====`,
      serializeSingleLLMOutput(entry, `assistant_${index + 1}`),
    ].join("\n");
  }).join("\n");
}

function buildHeader(method: "invoke" | "stream" | "batch", meta: LLMDebugMeta): string {
  const chunks = [
    `[llm.debug] ${method}`,
    `provider=${meta.provider}`,
    `model=${meta.model}`,
    `temperature=${meta.temperature}`,
  ];
  if (typeof meta.maxTokens === "number") {
    chunks.push(`maxTokens=${meta.maxTokens}`);
  }
  if (typeof meta.timeoutMs === "number") {
    chunks.push(`timeoutMs=${meta.timeoutMs}`);
  }
  if (meta.taskType) {
    chunks.push(`taskType=${meta.taskType}`);
  }
  if (meta.baseURL) {
    chunks.push(`baseURL=${meta.baseURL}`);
  }
  if (meta.promptMeta) {
    chunks.push(`promptId=${meta.promptMeta.promptId}`);
    chunks.push(`promptVersion=${meta.promptMeta.promptVersion}`);
    chunks.push(`estimatedInputTokens=${meta.promptMeta.estimatedInputTokens}`);
    if (meta.promptMeta.novelId) {
      chunks.push(`novelId=${meta.promptMeta.novelId}`);
    }
    if (meta.promptMeta.chapterId) {
      chunks.push(`chapterId=${meta.promptMeta.chapterId}`);
    }
    if (meta.promptMeta.stage) {
      chunks.push(`stage=${meta.promptMeta.stage}`);
    }
    if (typeof meta.promptMeta.sceneIndex === "number") {
      chunks.push(`sceneIndex=${meta.promptMeta.sceneIndex}`);
    }
    if (typeof meta.promptMeta.roundIndex === "number") {
      chunks.push(`roundIndex=${meta.promptMeta.roundIndex}`);
    }
    if (meta.promptMeta.triggerReason) {
      chunks.push(`triggerReason=${JSON.stringify(meta.promptMeta.triggerReason)}`);
    }
    chunks.push(`repairUsed=${meta.promptMeta.repairUsed}`);
    chunks.push(`repairAttempts=${meta.promptMeta.repairAttempts}`);
    chunks.push(`semanticRetryUsed=${meta.promptMeta.semanticRetryUsed}`);
    chunks.push(`semanticRetryAttempts=${meta.promptMeta.semanticRetryAttempts}`);
    if (meta.promptMeta.contextBlockIds.length > 0) {
      chunks.push(`contextBlockIds=${meta.promptMeta.contextBlockIds.join(",")}`);
    }
    if (meta.promptMeta.droppedContextBlockIds.length > 0) {
      chunks.push(`droppedContextBlockIds=${meta.promptMeta.droppedContextBlockIds.join(",")}`);
    }
    if (meta.promptMeta.summarizedContextBlockIds.length > 0) {
      chunks.push(`summarizedContextBlockIds=${meta.promptMeta.summarizedContextBlockIds.join(",")}`);
    }
  }
  return chunks.join(" ");
}

function buildRequestLogText(method: "invoke" | "stream" | "batch", input: unknown, meta: LLMDebugMeta): string {
  return `${buildHeader(method, meta)}\n${serializeLLMInput(method, input)}`;
}

function nextRequestId(method: "invoke" | "stream" | "batch"): string {
  logSequence += 1;
  return `${method}-${Date.now()}-${logSequence}`;
}

function extractActualPromptTokens(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const record = payload as {
    usage_metadata?: unknown;
    usageMetadata?: unknown;
    response_metadata?: unknown;
    responseMetadata?: unknown;
  };
  const usage = (record.usage_metadata ?? record.usageMetadata) as
    | { input_tokens?: unknown; prompt_tokens?: unknown }
    | undefined;
  const response = (record.response_metadata ?? record.responseMetadata) as
    | { tokenUsage?: { promptTokens?: unknown } }
    | undefined;
  const candidate = usage?.input_tokens
    ?? usage?.prompt_tokens
    ?? response?.tokenUsage?.promptTokens;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : null;
}

function buildFileLogBlock(input: {
  requestId: string;
  event: "request" | "response" | "error";
  method: "invoke" | "stream" | "batch";
  meta: LLMDebugMeta;
  payload?: unknown;
  latencyMs?: number;
  error?: unknown;
}): Record<string, unknown> {
  return {
    timestamp: new Date().toISOString(),
    event: input.event,
    requestId: input.requestId,
    method: input.method,
    provider: input.meta.provider,
    model: input.meta.model,
    temperature: input.meta.temperature,
    maxTokens: input.meta.maxTokens ?? null,
    timeoutMs: input.meta.timeoutMs ?? null,
    taskType: input.meta.taskType ?? null,
    baseURL: input.meta.baseURL ?? null,
    promptMeta: input.meta.promptMeta ?? null,
    actualPromptTokens: input.event !== "request" ? extractActualPromptTokens(input.payload) : null,
    latencyMs: input.latencyMs ?? null,
    payload: input.payload ?? null,
    error: input.error ?? null,
  };
}

function logLlmFileBlock(input: {
  requestId: string;
  event: "request" | "response" | "error";
  method: "invoke" | "stream" | "batch";
  meta: LLMDebugMeta;
  payload?: unknown;
  latencyMs?: number;
  error?: unknown;
}): void {
  appendLlmSessionLog(buildFileLogBlock(input));
}

function logLLMRequest(method: "invoke" | "stream" | "batch", input: unknown, meta: LLMDebugMeta, requestId: string): void {
  const rendered = buildRequestLogText(method, input, meta);
  console.info(rendered);
  logLlmFileBlock({
    requestId,
    event: "request",
    method,
    meta,
    payload: serializeLLMInputForJson(method, input),
  });
}

function logLLMResponse(method: "invoke" | "stream" | "batch", output: unknown, meta: LLMDebugMeta, requestId: string, latencyMs: number): void {
  const renderedOutput = serializeLLMOutput(method, output);
  console.info(
    [
      "[llm.debug]",
      `event=${method}_response`,
      `requestId=${requestId}`,
      `provider=${meta.provider}`,
      `model=${meta.model}`,
      `latencyMs=${latencyMs}`,
      `outputChars=${renderedOutput.length}`,
    ].join(" "),
  );
  logLlmFileBlock({
    requestId,
    event: "response",
    method,
    meta,
    payload: serializeLLMOutputForJson(method, output),
    latencyMs,
  });
}

function logLLMError(method: "invoke" | "stream" | "batch", error: unknown, meta: LLMDebugMeta, requestId: string, latencyMs: number, output?: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(
    [
      "[llm.debug]",
      `event=${method}_error`,
      `requestId=${requestId}`,
      `provider=${meta.provider}`,
      `model=${meta.model}`,
      `latencyMs=${latencyMs}`,
      `message=${JSON.stringify(message)}`,
    ].join(" "),
  );
  logLlmFileBlock({
    requestId,
    event: "error",
    method,
    meta,
    latencyMs,
    payload: output === undefined ? undefined : serializeLLMOutputForJson(method, output),
    error: error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack ?? null }
      : { message },
  });
}

function wrapLoggedStream(stream: AsyncIterable<unknown>, meta: LLMDebugMeta, requestId: string, startedAt: number): AsyncIterable<unknown> {
  return {
    async *[Symbol.asyncIterator]() {
      const chunks: string[] = [];
      let usage: LlmTokenUsageSnapshot | null = null;
      const output = () => ({ content: chunks.join(""), ...(usage ? { usage_metadata: {
        input_tokens: usage.promptTokens, output_tokens: usage.completionTokens, total_tokens: usage.totalTokens,
        ...(usage.inputCache ? { inputCache: usage.inputCache } : {}),
        ...(usage.reasoningTokens !== undefined ? { output_token_details: { reasoning: usage.reasoningTokens } } : {}),
      } } : {}) });
      try {
        for await (const chunk of stream) {
          usage = mergeStreamTokenUsage(usage, extractLlmTokenUsage(chunk));
          if (chunk && typeof chunk === "object" && "content" in (chunk as Record<string, unknown>)) {
            chunks.push(stringifyContent((chunk as { content?: unknown }).content));
          } else {
            chunks.push(safeStringify(chunk));
          }
          yield chunk;
        }
        logLLMResponse(
          "stream",
          output(),
          meta,
          requestId,
          Date.now() - startedAt,
        );
      } catch (error) {
        logLLMError("stream", error, meta, requestId, Date.now() - startedAt, output());
        throw error;
      }
    },
  };
}

export function attachLLMDebugLogging(llm: ChatOpenAI, meta: LLMDebugMeta): ChatOpenAI {
  if (isPrivateLlmTranscript() || !shouldLogLLMRequests()) {
    return llm;
  }

  const patchable = llm as PatchableChatOpenAI;
  if (patchable[LLM_DEBUG_PATCHED]) {
    return llm;
  }

  const originalInvoke = llm.invoke.bind(llm);
  const originalStream = llm.stream.bind(llm);
  const originalBatch = llm.batch.bind(llm);

  patchable.invoke = (async (...args: Parameters<ChatOpenAI["invoke"]>) => {
    const requestId = nextRequestId("invoke");
    const startedAt = Date.now();
    logLLMRequest("invoke", args[0], meta, requestId);
    try {
      const result = await originalInvoke(...args);
      logLLMResponse("invoke", result, meta, requestId, Date.now() - startedAt);
      return result;
    } catch (error) {
      logLLMError("invoke", error, meta, requestId, Date.now() - startedAt);
      throw error;
    }
  }) as ChatOpenAI["invoke"];

  patchable.stream = (async (...args: Parameters<ChatOpenAI["stream"]>) => {
    const requestId = nextRequestId("stream");
    const startedAt = Date.now();
    logLLMRequest("stream", args[0], meta, requestId);
    try {
      const stream = await originalStream(...args);
      return wrapLoggedStream(stream as AsyncIterable<unknown>, meta, requestId, startedAt) as Awaited<ReturnType<ChatOpenAI["stream"]>>;
    } catch (error) {
      logLLMError("stream", error, meta, requestId, Date.now() - startedAt);
      throw error;
    }
  }) as ChatOpenAI["stream"];

  patchable.batch = (async (...args: Parameters<ChatOpenAI["batch"]>) => {
    const requestId = nextRequestId("batch");
    const startedAt = Date.now();
    logLLMRequest("batch", args[0], meta, requestId);
    try {
      const result = await originalBatch(...args);
      logLLMResponse("batch", result, meta, requestId, Date.now() - startedAt);
      return result;
    } catch (error) {
      logLLMError("batch", error, meta, requestId, Date.now() - startedAt);
      throw error;
    }
  }) as ChatOpenAI["batch"];

  Object.defineProperty(patchable, LLM_DEBUG_PATCHED, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });

  return llm;
}
