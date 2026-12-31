import { z } from "zod";
import { formatModelError } from "@ai-novel/shared/errors";
import type { AgentCatalog, AgentModel } from "@ai-novel/shared/types/localAgents";
import { cli, collect } from "./process";
import { agentError, agentFailure } from "./boundary";
import { contextWindow, effortId, modelId, type AgentOutput, type AgentRequest } from "./types";

const provider = "local-opencode";
const metadata = z.object({
  id: z.string(), providerID: z.string(), name: z.string().optional(), status: z.string().optional(),
  limit: z.object({ context: z.number().optional() }).optional(),
  variants: z.record(z.string(), z.unknown()).nullish(),
  capabilities: z.object({ output: z.object({ text: z.boolean().optional() }).optional() }).optional(),
});

// Each verbose entry starts with the full model ID. Do not log raw entries or
// parse errors: either may include provider options and request headers.
function readDetails(output: string) {
  const details = new Map<string, z.infer<typeof metadata>>();
  for (const entry of output.split(/\r?\n(?=[^\s/]+\/[^\r\n]+\r?\n\{)/)) {
    const start = entry.indexOf("\n{");
    if (start < 0) continue;
    const id = entry.slice(0, start).trim();
    let raw: unknown;
    try {
      raw = JSON.parse(entry.slice(start));
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
    const parsed = metadata.safeParse(raw);
    if (parsed.success && parsed.data.providerID + "/" + parsed.data.id === id) details.set(id, parsed.data);
  }
  return details;
}

export async function discoverOpenCode(signal: AbortSignal): Promise<AgentCatalog> {
  const list = await collect({ provider, args: ["models", "--pure"], signal });
  const ids = new Set(list.split(/\r?\n/).map(line => line.trim())
    .filter(id => /^[^\s/]+\/\S/.test(id) && modelId.safeParse(id).success));
  if (!ids.size) {
    if (list.trim()) throw agentError("failed");
    return { provider, models: [], state: "empty" };
  }

  const detailSignal = AbortSignal.any([signal, AbortSignal.timeout(9_000)]);
  const output = await collect({ provider, args: ["models", "--verbose", "--pure"], signal: detailSignal })
    .catch((error: unknown) => {
      signal.throwIfAborted();
      if (detailSignal.aborted || (error instanceof Error && "agentReason" in error && error.agentReason === "failed")) {
        return ""; // The verified list is usable, but every entry must show the missing details.
      }
      throw error;
    });
  const details = readDetails(output);
  const models: AgentModel[] = [];
  for (const id of ids) {
    const model = details.get(id);
    if (!model) {
      models.push({ id, name: id, efforts: [], detailsUnavailable: true });
      continue;
    }
    if (model.status === "deprecated" || model.capabilities?.output?.text === false) continue;
    models.push({ id, name: model.name || model.id, contextWindow: contextWindow.safeParse(model.limit?.context).data,
      efforts: Object.keys(model.variants ?? {}).filter(key => effortId.safeParse(key).success) });
  }
  return { provider, models, state: models.length ? "ready" : "empty" };
}

const eventSchema = z.object({
  type: z.string(),
  part: z.object({
    text: z.string().optional(), reason: z.string().optional(),
    tokens: z.object({
      input: z.number(), output: z.number(), reasoning: z.number().optional(), total: z.number().optional(),
      cache: z.object({ read: z.number(), write: z.number() }).optional(),
    }).optional(),
  }).optional(),
  error: z.object({ name: z.string().optional(),
    data: z.object({ statusCode: z.number().optional(), message: z.string().optional() }).optional() }).optional(),
});

// Keep transport errors free of HTTP status codes. Structured calls use the code
// to distinguish connection failures from rejected requests and idle timeouts.
export class OpenCodeConnectionError extends Error {
  constructor(readonly code: string) {
    super("OpenCode connection error (" + code + ").");
  }
}

function connectionCode(message?: string) {
  return message?.match(/\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNABORTED|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_SOCKET)\b/)?.[0];
}

type RejectionCode = "opencode_free_usage_limit" | "opencode_tools_required" | "rate_limit_exceeded";

export class OpenCodeRejectionError extends Error {
  constructor(readonly code: RejectionCode, readonly status?: number) {
    super(formatModelError({ code, status }) ?? code);
    this.name = "OpenCodeRejectionError";
  }
}

// These API responses have no specific machine-readable error code. Match only
// their fixed prefixes on the error channel and discard the rest of the payload.
function apiRejection(message?: string, status?: number) {
  if (message?.startsWith("Free usage limit reached")) {
    return new OpenCodeRejectionError("opencode_free_usage_limit", status);
  }
  if (message?.startsWith("本站仅支持带工具调用的编程 Agent 客户端，不支持纯聊天/无工具调用")) {
    return new OpenCodeRejectionError("opencode_tools_required", status);
  }
  if (status === 429) return new OpenCodeRejectionError("rate_limit_exceeded", status);
}

export async function* runOpenCode(request: AgentRequest): AsyncGenerator<AgentOutput> {
  const args = ["run", "--pure", "--agent", "novel-text", "--format", "json", "--model", request.model,
    "--print-logs", "--log-level", "ERROR"];
  if (request.effort) args.push("--variant", request.effort);
  let finished = false;
  let failures = 0;
  const failure = new AbortController();
  const signal = AbortSignal.any([request.signal, failure.signal]);
  function onDiagnostic(prefix: string) {
    // During internal backoff OpenCode may emit no JSON events at all.
    if (finished || signal.aborted || !/\blevel=ERROR\b/.test(prefix)
      || !prefix.includes('message="stream error"') || !/\sagent=novel-text\s/.test(prefix)) return;
    const diagnostic = prefix.match(/\serror\.error="([^"]*)/)?.[1];
    const rejection = apiRejection(diagnostic?.match(/^AI_APICallError: (.*)/)?.[1]);
    if (rejection) return failure.abort(rejection);
    const code = connectionCode(diagnostic);
    if (code && ++failures >= 2) failure.abort(new OpenCodeConnectionError(code));
  }
  const input = [request.system, request.text].filter(Boolean).join("\n\n");
  for await (const { line } of cli({ provider, args, input, signal, onDiagnostic })) {
    const event = eventSchema.parse(JSON.parse(line));
    if (event.type === "error") {
      const data = event.error?.data;
      if (event.error?.name === "APIError") {
        const rejection = apiRejection(data?.message, data?.statusCode);
        if (rejection) throw rejection;
        const code = !data?.statusCode && connectionCode(data?.message);
        if (code) throw new OpenCodeConnectionError(code);
      }
      throw agentFailure(data?.statusCode ?? event.error?.name);
    }
    if (event.type === "tool_use") throw agentError("tool");
    if (event.type === "text" && event.part?.text) {
      failures = 0;
      yield { text: event.part.text };
    }
    if (event.type === "step_finish") {
      if (event.part?.reason !== "stop") throw agentError("incomplete");
      finished = true;
      const tokens = event.part.tokens;
      if (tokens) {
        const inputTokens = tokens.input + (tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0);
        const outputTokens = tokens.output + (tokens.reasoning ?? 0);
        yield { text: "", usage: { input_tokens: inputTokens, output_tokens: outputTokens,
          total_tokens: tokens.total ?? inputTokens + outputTokens } };
      }
    }
  }
  if (!finished) throw agentError("incomplete");
}
