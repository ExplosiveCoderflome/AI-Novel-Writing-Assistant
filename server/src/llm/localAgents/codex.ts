import { z } from "zod";
import type { AgentCatalog, AgentModel } from "@ai-novel/shared/types/localAgents";
import { cli } from "./process";
import { agentError, agentFailure } from "./boundary";
import { effortId, modelId, type AgentRequest, type AgentOutput } from "./types";

const provider = "local-codex";
const modelPage = z.object({
  nextCursor: z.string().nullish(),
  data: z.array(z.object({
    model: modelId, displayName: z.string(), hidden: z.boolean().optional(), isDefault: z.boolean().optional(),
    supportedReasoningEfforts: z.array(z.object({ reasoningEffort: effortId })).default([]),
    defaultReasoningEffort: effortId.optional(), modelContextWindow: z.number().positive().nullish(),
  })),
});

const sandbox = {
  sandbox_mode: "read-only", approval_policy: "never", web_search: "disabled",
  project_doc_max_bytes: 0, mcp_servers: {}, features: {
    hooks: false, apps: false, plugins: false, shell_tool: false, multi_agent: false,
    browser_use: false, computer_use: false, code_mode: false, js_repl: false,
  },
};
function appServer(signal: AbortSignal) {
  return cli({
    provider, signal, interactive: true,
    args: ["app-server", "--listen", "stdio://", "-c", "mcp_servers={}", "-c", "features.hooks=false",
      "-c", "features.plugins=false", "-c", "features.apps=false", "-c", "features.shell_tool=false"],
    input: JSON.stringify({ id: 1, method: "initialize", params: {
      clientInfo: { name: "ai_novel_writer", title: "AI Novel", version: "1.0.0" },
    } }) + "\n",
  });
}

const envelope = z.object({
  id: z.union([z.number(), z.string()]).optional(), method: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(), result: z.unknown(), error: z.unknown(),
}).partial();

function packet(line: string) {
  const message = envelope.parse(JSON.parse(line));
  if (message.error) {
    const failure = z.object({ code: z.number(), data: z.object({ codexErrorInfo: z.unknown() }).nullish() }).safeParse(message.error);
    throw agentFailure(failure.success ? failure.data.data?.codexErrorInfo ?? failure.data.code : undefined);
  }
  // A request from the server would require user interaction, tools or credentials.
  if (message.method && message.id !== undefined) throw agentError("tool");
  return message;
}

export async function discoverCodex(signal: AbortSignal): Promise<AgentCatalog> {
  const models: AgentModel[] = [];
  let defaultModel: string | undefined;
  let page = 3;
  for await (const { line, send } of appServer(signal)) {
    const { id, result } = packet(line);
    if (id === 1) {
      send({ method: "initialized" });
      send({ id: 2, method: "account/read", params: { refreshToken: false } });
    } else if (id === 2) {
      const account = z.object({ account: z.unknown(), requiresOpenaiAuth: z.boolean() }).parse(result);
      if (!account.account && account.requiresOpenaiAuth) return { provider, models, state: "login" };
      send({ id: page, method: "model/list", params: { limit: 100, includeHidden: false } });
    } else if (id === page) {
      const { data, nextCursor } = modelPage.parse(result);
      for (const item of data) {
        if (item.hidden || models.some(model => model.id === item.model)) continue;
        if (item.isDefault) defaultModel = item.model;
        models.push({ id: item.model, name: item.displayName || item.model,
          efforts: item.supportedReasoningEfforts.map(entry => entry.reasoningEffort),
          defaultEffort: item.defaultReasoningEffort, contextWindow: item.modelContextWindow ?? undefined });
      }
      if (!nextCursor) return { provider, models, defaultModel, state: models.length ? "ready" : "empty" };
      if (++page > 53) throw agentError("failed");
      send({ id: page, method: "model/list", params: { cursor: nextCursor, limit: 100, includeHidden: false } });
    }
  }
  throw agentError("failed");
}

const itemSchema = z.object({
  id: z.string(), type: z.string(), text: z.string().optional(), phase: z.string().nullish(),
});
const usageSchema = z.object({ totalTokens: z.number(), inputTokens: z.number(), outputTokens: z.number() });
const turnSchema = z.object({ status: z.string(), error: z.object({ codexErrorInfo: z.unknown() }).nullish() });

export async function* runCodex(request: AgentRequest): AsyncGenerator<AgentOutput> {
  let threadId: string | undefined;
  let activeItem: string | undefined;
  let sent = "";
  let usage: AgentOutput["usage"];
  let contextWindow: number | undefined;
  for await (const { line, send, cwd } of appServer(request.signal)) {
    const { id, result, method, params } = packet(line);
    if (id === 1) {
      send({ method: "initialized" });
      send({ id: 2, method: "config/read", params: { includeLayers: false } });
    } else if (id === 2) {
      // Config tables are merged. Explicitly disable every inherited MCP server.
      const { config } = z.object({ config: z.record(z.string(), z.unknown()) }).parse(result);
      const servers = Object.keys(config.mcp_servers ?? {});
      send({ id: 3, method: "thread/start", params: {
        model: request.model, cwd, ephemeral: true, approvalPolicy: "never", sandbox: "read-only",
        baseInstructions: request.system || undefined,
        config: { ...sandbox, mcp_servers: Object.fromEntries(servers.map(key => [key, { enabled: false }])) },
      } });
    } else if (id === 3) {
      const started = z.object({ thread: z.object({ id: z.string() }), model: z.string() }).parse(result);
      if (started.model !== request.model) throw agentError("model");
      threadId = started.thread.id;
      send({ id: 4, method: "turn/start", params: {
        threadId, model: request.model, effort: request.effort, approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
        input: [{ type: "text", text: request.text, text_elements: [] }],
      } });
    }
    if (!params || !threadId || params.threadId !== threadId) continue;
    if (method === "item/started" || method === "item/completed") {
      const item = itemSchema.parse(params.item);
      if (!["userMessage", "agentMessage", "reasoning", "contextCompaction"].includes(item.type)) throw agentError("tool");
      if (item.type !== "agentMessage" || (item.phase && item.phase !== "final_answer")) continue;
      if (method === "item/started") {
        activeItem = item.id;
        sent = "";
      } else {
        // Older app servers can send the complete message without deltas.
        const full = item.text ?? "";
        if (full && !full.startsWith(sent)) throw agentError("incomplete");
        if (full.length > sent.length) yield { text: full.slice(sent.length) };
        activeItem = undefined;
        sent = "";
      }
    } else if (method === "item/agentMessage/delta" && activeItem && params.itemId === activeItem) {
      const text = z.string().parse(params.delta);
      sent += text;
      yield { text };
    } else if (method === "thread/tokenUsage/updated") {
      const parsed = z.object({ total: usageSchema, modelContextWindow: z.number().nullish() }).safeParse(params.tokenUsage);
      if (parsed.success) {
        contextWindow = parsed.data.modelContextWindow ?? contextWindow;
        const tokens = parsed.data.total;
        usage = { input_tokens: tokens.inputTokens, output_tokens: tokens.outputTokens, total_tokens: tokens.totalTokens };
      }
    } else if (method === "turn/completed") {
      const turn = turnSchema.parse(params.turn);
      if (turn.status !== "completed") throw agentFailure(turn.error?.codexErrorInfo);
      if (usage) yield { text: "", usage, contextWindow };
      return;
    }
  }
  throw agentError("incomplete");
}
