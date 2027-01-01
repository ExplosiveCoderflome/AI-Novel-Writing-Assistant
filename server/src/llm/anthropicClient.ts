import {applyCacheRequestPolicy,getPromptCacheBoundary,resolveCacheCapability} from "../platform/llm/cache";
import { IterableReadableStream } from "@langchain/core/utils/stream";
import { modelFetch } from "../services/settings/modelProxy";
import { DEFAULT_MODEL_OUTPUT_TOKENS } from "@ai-novel/shared/types/llm";
import {
  getActiveEnforcedSilentTimeoutMs,
  resolveDefaultLlmRequestTimeoutMs,
  shouldDisableDefaultTransportTimeouts,
} from "./invokeTimeout";
import { resolveProviderAuthHeaders } from "./authHeaders";
import type { LLMProvider, ProviderAuthMode } from "@ai-novel/shared/types/llm";
import {
  AIMessage,
  AIMessageChunk,
  SystemMessage,
  type BaseMessage,
  type MessageContent,
} from "@langchain/core/messages";

interface AnthropicLLMOptions {
  apiKey?: string;
  model: string;
  baseURL: string;
  temperature: number;
  maxTokens?: number;
  timeoutMs?: number;
  modelKwargs?: Record<string, unknown>;
  provider: LLMProvider;
  builtIn: boolean;
  authMode: ProviderAuthMode;
}

type AnthropicRole = "user" | "assistant";

type AnthropicContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } };

interface AnthropicMessage {
  role: AnthropicRole;
  content: AnthropicContentBlock[];
}

function parseDataUrlForAnthropic(url: string): { mediaType: string; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(url.trim());
  if (!match) return null;
  return {
    mediaType: match[1].toLowerCase(),
    data: match[2],
  };
}

function extractAnthropicContentBlocks(content: MessageContent | unknown): AnthropicContentBlock[] {
  if (typeof content === "string") {
    const trimmed = content.trim();
    return trimmed ? [{ type: "text", text: trimmed }] : [];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const blocks: AnthropicContentBlock[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      const trimmed = part.trim();
      if (trimmed) blocks.push({ type: "text", text: trimmed });
      continue;
    }
    if (!part || typeof part !== "object") continue;
    const record = part as {
      type?: unknown;
      text?: unknown;
      image_url?: { url?: unknown } | string;
    };
    if (typeof record.text === "string" && (record.type === undefined || record.type === "text")) {
      const trimmed = record.text.trim();
      if (trimmed) blocks.push({ type: "text", text: trimmed });
      continue;
    }
    if (record.type === "image_url") {
      const rawUrl = typeof record.image_url === "string"
        ? record.image_url
        : typeof record.image_url?.url === "string"
          ? record.image_url.url
          : "";
      const parsed = rawUrl ? parseDataUrlForAnthropic(rawUrl) : null;
      if (parsed) {
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: parsed.mediaType,
            data: parsed.data,
          },
        });
      }
    }
  }
  return blocks;
}

function stringifyMessageContent(content: MessageContent | unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") {
        return part;
      }
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
        return part.text;
      }
      return "";
    }).join("\n");
  }
  return "";
}

function detectRole(message: BaseMessage): "system" | AnthropicRole {
  if (message instanceof SystemMessage || message.type === "system") {
    return "system";
  }
  if (message instanceof AIMessage || message.type === "ai") {
    return "assistant";
  }
  return "user";
}

function normalizeBaseURL(baseURL: string): string {
  const trimmed = baseURL.trim().replace(/\/+$/u, "");
  if (/\/v1\/messages$/i.test(trimmed)) {
    return trimmed.slice(0, -"/messages".length);
  }
  if (/\/messages$/i.test(trimmed)) {
    return trimmed.slice(0, -"/messages".length);
  }
  return /\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

function convertMessages(messages: BaseMessage[]): { system?: {type:"text";text:string}[]; messages: AnthropicMessage[]; cacheBoundary: import("../platform/llm/cache").PromptCacheBoundary|null } {
  const systemParts: string[] = [];
  const converted: AnthropicMessage[] = [];

  const declared=getPromptCacheBoundary(messages);
  let cacheBoundary:import("../platform/llm/cache").PromptCacheBoundary|null=null;
  for (const [sourceIndex,message] of messages.entries()) {
    const role = detectRole(message);
    if (role === "system") {
      const content = stringifyMessageContent(message.content).trim();
      if (!content) {
        continue;
      }
      if(declared?.messageIndex===sourceIndex && (declared.contentBlockIndex??0)===0)cacheBoundary={messageIndex:0,contentBlockIndex:systemParts.length};
      systemParts.push(content);
      continue;
    }
    const blocks = extractAnthropicContentBlocks(message.content);
    if (blocks.length === 0) {
      continue;
    }
    const previous = converted[converted.length - 1];
    if (previous && previous.role === role) {
      if(declared?.messageIndex===sourceIndex && (declared.contentBlockIndex??0)===0)cacheBoundary={messageIndex:converted.length,contentBlockIndex:previous.content.length};
      previous.content.push(...blocks);
    } else {
      if(declared?.messageIndex===sourceIndex && (declared.contentBlockIndex??0)===0)cacheBoundary={messageIndex:converted.length+1,contentBlockIndex:0};
      converted.push({ role, content: blocks });
    }
  }

  return {
    system: systemParts.length > 0 ? systemParts.map(text=>({type:"text" as const,text})) : undefined,
    messages: converted,
    cacheBoundary,
  };
}

function extractTextContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "";
  }
  const content = (payload as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return "";
  }
  return content.map((part) => {
    if (!part || typeof part !== "object") {
      return "";
    }
    const candidate = part as { type?: unknown; text?: unknown };
    return candidate.type === "text" && typeof candidate.text === "string" ? candidate.text : "";
  }).join("");
}

function extractThinkingContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "";
  }
  const content = (payload as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return "";
  }
  return content.map((part) => {
    if (!part || typeof part !== "object") {
      return "";
    }
    const candidate = part as { type?: unknown; thinking?: unknown };
    return candidate.type === "thinking" && typeof candidate.thinking === "string" ? candidate.thinking : "";
  }).join("");
}

function parseStreamLine(line: string): unknown | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) {
    return null;
  }
  const raw = trimmed.slice("data:".length).trim();
  if (!raw || raw === "[DONE]") {
    return null;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function extractDeltaText(event: unknown): string {
  if (!event || typeof event !== "object") {
    return "";
  }
  const record = event as { type?: unknown; delta?: unknown; content_block?: unknown };
  if (record.type === "content_block_start" && record.content_block && typeof record.content_block === "object") {
    const block = record.content_block as { type?: unknown; text?: unknown };
    if (block.type === "text" && typeof block.text === "string") {
      return block.text;
    }
  }
  const delta = record.delta;
  if (!delta || typeof delta !== "object") {
    return "";
  }
  const candidate = delta as { type?: unknown; text?: unknown };
  return candidate.type === "text_delta" && typeof candidate.text === "string" ? candidate.text : "";
}

function extractDeltaThinking(event: unknown): string {
  if (!event || typeof event !== "object") {
    return "";
  }
  const record = event as { type?: unknown; delta?: unknown; content_block?: unknown };
  if (record.type === "content_block_start" && record.content_block && typeof record.content_block === "object") {
    const block = record.content_block as { type?: unknown; thinking?: unknown };
    if (block.type === "thinking" && typeof block.thinking === "string") {
      return block.thinking;
    }
  }
  const delta = record.delta;
  if (!delta || typeof delta !== "object") {
    return "";
  }
  const candidate = delta as { type?: unknown; thinking?: unknown };
  return candidate.type === "thinking_delta" && typeof candidate.thinking === "string" ? candidate.thinking : "";
}

export function createAnthropicLLM(options: AnthropicLLMOptions): {
  invoke: (messages: BaseMessage[], callOptions?: { signal?: AbortSignal }) => Promise<AIMessage>;
  stream: (messages: BaseMessage[], callOptions?: { signal?: AbortSignal }) => Promise<AsyncIterable<AIMessageChunk>>;
  batch: (messages: BaseMessage[][], callOptions?: { signal?: AbortSignal }) => Promise<AIMessage[]>;
} {
  async function postMessages(messages: BaseMessage[], callOptions?: { signal?: AbortSignal }, stream = false) {
    const converted = convertMessages(messages);
    if (converted.messages.length === 0) {
      throw new Error("Anthropic request requires at least one user or assistant message.");
    }
    const controller = new AbortController();
    const signal = callOptions?.signal;
    const cleanup = () => {
      if (timeout) clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      controller.abort(signal?.reason);
      cleanup();
    };
    const effectiveTimeoutMs = stream
      ? options.timeoutMs
      : resolveDefaultLlmRequestTimeoutMs(options.timeoutMs);
    const timeout = effectiveTimeoutMs
      ? setTimeout(() => {
        controller.abort(new Error("Anthropic request timed out."));
        cleanup();
      }, effectiveTimeoutMs)
      : null;
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    try {
      controller.signal.throwIfAborted();
      const activeSilentTimeoutMs = getActiveEnforcedSilentTimeoutMs();
      const effectiveSilentTimeoutMs = activeSilentTimeoutMs !== null && effectiveTimeoutMs !== undefined
        ? Math.min(activeSilentTimeoutMs, effectiveTimeoutMs)
        : (activeSilentTimeoutMs ?? effectiveTimeoutMs ?? null);
      const disableDefaultTimeouts = shouldDisableDefaultTransportTimeouts(effectiveSilentTimeoutMs);
      const response = await modelFetch(`${normalizeBaseURL(options.baseURL)}/messages`, {
        method: "POST",
        signal: controller.signal,
        ...(disableDefaultTimeouts ? { disableDefaultTimeouts: true } : {}),
        headers: {
          "content-type": "application/json",
          ...resolveProviderAuthHeaders({
            provider: options.provider,
            builtIn: options.builtIn,
            protocol: "anthropic",
            authMode: options.authMode,
            apiKey: options.apiKey,
          }),
          "anthropic-version": process.env.ANTHROPIC_VERSION ?? "2023-06-01",
        },
        body: JSON.stringify(applyCacheRequestPolicy({
          ...(options.modelKwargs ?? {}),
          model: options.model,
          max_tokens: options.maxTokens ?? DEFAULT_MODEL_OUTPUT_TOKENS,
          temperature: options.temperature,
          stream,
          ...(converted.system ? { system: converted.system } : {}),
          messages: converted.messages,
        },resolveCacheCapability({model:options.model,protocol:"anthropic",baseURL:options.baseURL}),converted.cacheBoundary)),
      });
      if (!response.ok) {
        const detail = await response.text();
        const error = new Error(`Anthropic request failed (${response.status}): ${detail || response.statusText}`) as Error & {
          status?: number;
          statusCode?: number;
          headers?: Headers;
        };
        error.status = response.status;
        error.statusCode = response.status;
        error.headers = response.headers;
        throw error;
      }
      return { response, controller, cleanup };
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  return {
    async invoke(messages, callOptions) {
      const { response, cleanup } = await postMessages(messages, callOptions, false);
      try {
        const payload = await response.json();
        const thinking = extractThinkingContent(payload);
        return new AIMessage({
          content: extractTextContent(payload),
          additional_kwargs: thinking ? { reasoning_content: thinking } : {},
          response_metadata: payload && typeof payload === "object" ? payload as Record<string, unknown> : {},
        });
      } finally {
        cleanup();
      }
    },
    async stream(messages, callOptions) {
      const { response, controller, cleanup } = await postMessages(messages, callOptions, true);
      const body = response.body;
      if (!body) {
        cleanup();
        throw new Error("Anthropic stream response body is empty.");
      }
      const reader = body.getReader();
      let finished = false;
      const finish = async () => {
        if (finished) return;
        finished = true;
        cleanup();
        controller.signal.removeEventListener("abort", onStreamAbort);
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      };
      const onStreamAbort = () => { void finish().catch(() => undefined); };
      controller.signal.addEventListener("abort", onStreamAbort, { once: true });
      if (controller.signal.aborted) await finish();
      const chunks = (async function* () {
          const decoder = new TextDecoder();
          let buffer = "";
          let stopped = false;
          let usage: Record<string, unknown> = {};
          function eventChunk(event: unknown): AIMessageChunk | null {
            if (!event || typeof event !== "object") return null;
            const control=event as {type?:string;error?:{message?:string;type?:string}};
            if(control.type === "error") {
              const streamErr = new Error(control.error?.message ?? "Anthropic stream error.") as Error & {
                code?: string;
                type?: string;
              };
              if (control.error?.type) {
                streamErr.code = control.error.type;
                streamErr.type = control.error.type;
              }
              throw streamErr;
            }
            if(control.type === "message_stop") stopped=true;
            const e = event as { message?: { usage?: Record<string, unknown> }; usage?: Record<string, unknown>; delta?: { stop_reason?: string } };
            const reported = e.message?.usage ?? e.usage;
            if (reported) usage = { ...usage, ...reported };
            const text = extractDeltaText(event);
            const thinking = extractDeltaThinking(event);
            const stopReason = control.type === "message_delta" ? e.delta?.stop_reason : undefined;
            return text || thinking || reported || stopReason ? new AIMessageChunk({
              content: text,
              additional_kwargs: thinking ? { reasoning_content: thinking } : {},
              response_metadata: { ...(reported ? { usage } : {}), ...(stopReason ? { stop_reason: stopReason } : {}) },
            }) : null;
          }
          try {
            while (true) {
              controller.signal.throwIfAborted();
              const { value, done } = await reader.read();
              controller.signal.throwIfAborted();
              if (done) {
                break;
              }
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split(/\r?\n/u);
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                const chunk = eventChunk(parseStreamLine(line));
                if (chunk) yield chunk;
              }
              if (stopped) break;
            }
            const tail = decoder.decode();
            if (tail) {
              buffer += tail;
            }
            for (const line of buffer.split(/\r?\n/u)) {
              const chunk = eventChunk(parseStreamLine(line));
              if (chunk) yield chunk;
            }
            if (!stopped) throw new Error("Anthropic stream interrupted before message_stop.");
          } finally {
            await finish();
          }
      })();
      return new IterableReadableStream<AIMessageChunk>({
        async pull(output) {
          try {
            controller.signal.throwIfAborted();
            const result = await chunks.next();
            if (result.done) output.close();
            else output.enqueue(result.value);
          } catch (error) {
            output.error(error);
          }
        },
        async cancel(reason) {
          controller.abort(reason);
          // A generator returned before its first next() never enters finally.
          await finish();
          await chunks.return();
        },
      }, { highWaterMark: 0 });
    },
    async batch(messages, callOptions) {
      return Promise.all(messages.map((entry) => this.invoke(entry, callOptions)));
    },
  };
}
