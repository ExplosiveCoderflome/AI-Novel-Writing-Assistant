import { z } from "zod";
import type { AgentCatalog, AgentModel } from "@ai-novel/shared/types/localAgents";
import { agentError } from "./boundary";
import { cli } from "./process";
import { contextWindow, modelId, type AgentOutput, type AgentRequest } from "./types";

const provider = "local-workbuddy";
const initId = "novel-init";
const modelsId = "novel-models";

// WorkBuddy Code's SDK uses newline-delimited control packets. Never put
// system instructions or a manuscript on the command line or in a file.
function session(signal: AbortSignal, request?: AgentRequest) {
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json",
    "--verbose", "--tools", "", "--strict-mcp-config", "--permission-mode", "dontAsk",
    "--max-turns", "1", "--no-session-persistence", "--setting-sources", "user",
    "--settings", JSON.stringify({ disableAllHooks: true })];
  if (request) args.push("--model", request.model, "--include-partial-messages");
  if (request?.effort) args.push("--effort", request.effort);
  const init = {
    type: "control_request", request_id: initId,
    request: { subtype: "initialize", hasPrompt: !!request, systemPrompt: request?.system || undefined },
  };
  return cli({ provider, signal, args, interactive: true, input: JSON.stringify(init) + "\n" });
}

const control = z.object({
  request_id: z.string(), subtype: z.string(), response: z.unknown(),
});
const packetSchema = z.object({ type: z.string() }).passthrough();
function packet(line: string) {
  // Even a successful initialization may contain credentials. Never forward
  // CLI output, parse errors, account fields or diagnostics to the caller.
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { throw agentError("failed"); }
  const parsed = packetSchema.safeParse(raw);
  if (!parsed.success) throw agentError("failed");
  const event = parsed.data;
  if (event.type === "control_request" || event.type === "tool_progress" || event.parent_tool_use_id) {
    throw agentError("tool");
  }
  if (event.type === "error") throw agentError("failed");
  return event;
}

const identity = z.object({
  account: z.unknown().transform(value => !!value && typeof value === "object"
    && !Array.isArray(value) && Object.keys(value).length > 0),
  currentModelId: z.string().nullish(),
});
function initialized(response: z.infer<typeof control>) {
  if (response.subtype !== "success" || response.request_id !== initId) throw agentError("failed");
  const result = identity.safeParse(response.response);
  if (!result.success) throw agentError("failed");
  return { signedIn: result.data.account, currentModelId: result.data.currentModelId };
}

const level = z.enum(["minimal", "low", "medium", "high", "xhigh", "max"]);
const rawModel = z.object({
  id: modelId, disabled: z.boolean().optional(), configured: z.boolean().optional(),
  isDefault: z.boolean().optional(), credits: z.unknown().optional(),
  reasoning: z.object({
    supportedEfforts: z.array(z.string()).nullish(), defaultEffort: z.string().nullish(), effort: z.string().nullish(),
  }).nullish(),
  contextWindow: z.union([contextWindow, z.object({ defaultLength: contextWindow.optional() })]).nullish(),
});
const modelList = z.object({
  availableModels: z.array(z.object({ modelId, name: z.string().nullish() })),
  rawModels: z.array(rawModel).optional(),
});

function readModels(data: unknown, selected?: string | null): AgentCatalog {
  const result = modelList.safeParse(data);
  if (!result.success) throw agentError("failed");
  const details = new Map(result.data.rawModels?.map(model => [model.id, model] as const));
  const models = new Map<string, AgentModel>();
  let preferred: string | undefined;
  for (const { modelId: id, name } of result.data.availableModels) {
    const info = details.get(id);
    if (info?.disabled || info?.configured === false || models.has(id)) continue;
    const reasoning = info?.reasoning;
    const efforts = (reasoning?.supportedEfforts ?? []).filter(item => level.safeParse(item).success);
    const effort = reasoning?.defaultEffort ?? reasoning?.effort;
    const window = info?.contextWindow;
    // A missing rate or a new billing format must never imply free usage.
    const rate = typeof info?.credits === "string"
      ? /^[x×](\d+(?:\.\d+)?)(?:\s+credits)?$/i.exec(info.credits.trim()) : null;
    models.set(id, {
      id, name: name?.trim() || id, efforts,
      creditMultiplier: rate && Number.isFinite(Number(rate[1])) ? Number(rate[1]) : undefined,
      defaultEffort: effort && efforts.includes(effort) ? effort : undefined,
      contextWindow: typeof window === "number" ? window : window?.defaultLength,
    });
    if (info?.isDefault) preferred = id;
  }
  return { provider, state: models.size ? "ready" : "empty", models: [...models.values()],
    defaultModel: selected && models.has(selected) ? selected : preferred };
}

export async function discoverWorkBuddy(signal: AbortSignal): Promise<AgentCatalog> {
  let account: ReturnType<typeof initialized> | undefined;
  for await (const { line, send } of session(signal)) {
    const event = packet(line);
    if (event.type !== "control_response") continue;
    const response = control.parse(event.response);
    if (!account) {
      account = initialized(response);
      // The CLI can advertise its built-in catalog even when signed out.
      if (!account.signedIn) return { provider, state: "login", models: [] };
      send({ type: "control_request", request_id: modelsId, request: { subtype: "get_available_models" } });
    } else if (response.request_id === modelsId && response.subtype === "success") {
      return readModels(response.response, account.currentModelId);
    } else throw agentError("failed");
  }
  throw agentError("failed");
}

const usage = z.object({
  input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative(),
  cache_read_input_tokens: z.number().nullish(), cache_creation_input_tokens: z.number().nullish(),
});
const resultSchema = z.object({
  subtype: z.string(), is_error: z.boolean(), result: z.string().nullish(),
  terminal_reason: z.string().nullish(), permission_denials: z.array(z.unknown()).nullish(),
  errors_info: z.array(z.object({ code: z.union([z.number(), z.string()]).optional(), status: z.number().optional() }).nullable()).nullish(),
  usage: usage.nullish(), modelUsage: z.record(z.string(), z.object({ contextWindow: z.number().nullish() })).nullish(),
});

function finish(event: unknown, model: string, sent: string, full: string, interrupted: boolean): AgentOutput {
  const result = resultSchema.parse(event);
  if (result.permission_denials?.length) throw agentError("tool");
  if (result.is_error || result.subtype !== "success") {
    for (const error of result.errors_info ?? []) {
      if (!error) continue;
      const code = Number(error.code);
      if (error.status === 401 || code === 401) throw agentError("login");
      if (error.status === 402 || code === 14001 || (code >= 14012 && code <= 14019)
        || [14022, 14023, 14024].includes(code)) throw agentError("workBuddyQuota");
      if (error.status === 429 || code === 429 || (code >= 6000 && code <= 6008)
        || code === 6023 || code === 14003) throw agentError("workBuddyRateLimit");
      if (code === 11115) throw agentError("incomplete");
    }
    throw agentError(result.subtype === "error_max_turns" ? "incomplete" : "failed");
  }
  // Aborted turns also carry subtype=success. An incomplete stream must
  // never be committed as a finished draft.
  const text = result.result ?? full;
  if (interrupted || result.terminal_reason || !text.trim() || !text.startsWith(sent)) throw agentError("incomplete");
  const tokens = result.usage;
  const input = (tokens?.input_tokens ?? 0) + (tokens?.cache_read_input_tokens ?? 0) + (tokens?.cache_creation_input_tokens ?? 0);
  const window = contextWindow.safeParse(result.modelUsage?.[model]?.contextWindow);
  return {
    text: text.slice(sent.length), contextWindow: window.success ? window.data : undefined,
    usage: tokens ? { input_tokens: input, output_tokens: tokens.output_tokens, total_tokens: input + tokens.output_tokens } : undefined,
  };
}

const block = z.object({ type: z.string(), text: z.string().optional() });
const partial = z.object({
  type: z.string(), content_block: block.optional(),
  delta: z.object({ type: z.string().optional(), text: z.string().optional(), stop_reason: z.string().nullish() }).optional(),
});
const assistant = z.object({ content: z.array(block), stop_reason: z.string().nullish() });
function isIncompleteStop(reason?: string | null) {
  if (reason === "tool_use") throw agentError("tool");
  return !!reason && reason !== "end_turn" && reason !== "stop_sequence";
}

export async function* runWorkBuddy(request: AgentRequest): AsyncGenerator<AgentOutput> {
  let submitted = false;
  let interrupted = false;
  let sent = "";
  let full = "";
  for await (const { line, send } of session(request.signal, request)) {
    const event = packet(line);
    if (event.type === "control_response") {
      if (submitted) throw agentError("failed");
      const account = initialized(control.parse(event.response));
      if (!account.signedIn) throw agentError("login");
      if (account.currentModelId !== request.model) throw agentError("model");
      send({ type: "user", session_id: "", parent_tool_use_id: null,
        message: { role: "user", content: [{ type: "text", text: request.text }] } });
      submitted = true;
    } else if (event.type === "stream_event" && submitted) {
      const { type, content_block: start, delta } = partial.parse(event.event);
      if (start?.type === "tool_use" || delta?.type === "input_json_delta") throw agentError("tool");
      // The terminal result may carry a more specific account or quota error.
      if (isIncompleteStop(delta?.stop_reason)) interrupted = true;
      const text = type === "content_block_delta" && delta?.type === "text_delta" ? delta.text
        : type === "content_block_start" && start?.type === "text" ? start.text : undefined;
      if (text && !interrupted) {
        sent += text;
        yield { text };
      }
    } else if (event.type === "assistant" && submitted) {
      const message = assistant.parse(event.message);
      if (message.content.some(item => item.type === "tool_use")) throw agentError("tool");
      if (isIncompleteStop(message.stop_reason) || event.error) interrupted = true;
      full = message.content.filter(item => item.type === "text").map(item => item.text).join("");
    } else if (event.type === "result" && submitted) {
      yield finish(event, request.model, sent, full, interrupted);
      return;
    }
  }
  throw agentError("incomplete");
}
