import { AIMessage, AIMessageChunk, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import type { AgentSelection, LocalAgentId } from "@ai-novel/shared/types/localAgents";
import { AppError } from "../../middleware/errorHandler";
import { resolveDefaultLlmRequestTimeoutMs } from "../invokeTimeout";
import { agentError, requireLocalAgents } from "./boundary";
import { checkSelection, savedAgent } from "./catalog";
import { runCodex } from "./codex";
import { OpenCodeConnectionError, OpenCodeRejectionError, runOpenCode } from "./opencode";
import type { AgentOutput, AgentRequest, AgentUsage } from "./types";
import { runWorkBuddy } from "./workbuddy";

const runners = {
  "local-codex": runCodex,
  "local-opencode": runOpenCode,
  "local-workbuddy": runWorkBuddy,
} satisfies Record<LocalAgentId, (request: AgentRequest) => AsyncIterable<AgentOutput>>;

function convertMessages(messages: BaseMessage[]) {
  const system: string[] = [];
  const conversation: Array<{ role: string; content: string }> = [];
  for (const message of messages) {
    const role = message.type ?? (message as { role?: string }).role ?? "user";
    const content = typeof message.content === "string" ? message.content : message.content.map(part => {
      if (typeof part === "string") return part;
      if (part.type === "text" && typeof part.text === "string") return part.text;
      throw agentError("textOnly");
    }).join("\n");
    if (role === "system") system.push(content);
    else conversation.push({ role: role === "ai" ? "assistant" : role === "human" ? "user" : role, content });
  }
  if (!conversation.length && system.length) conversation.push({ role: "user", content: system.pop()! });
  const text = conversation.length === 1 && conversation[0].role === "user" ? conversation[0].content
    : conversation.map(({ role, content }) => "[" + role + "]\n" + content).join("\n\n");
  return { system: system.join("\n\n"), text };
}

async function* generate(selection: AgentSelection, messages: BaseMessage[], timeoutMs: number, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    combined.throwIfAborted();
    await checkSelection(selection);
    combined.throwIfAborted();
    const request = { ...selection, ...convertMessages(messages), signal: combined };
    const source = runners[selection.provider](request);
    let visible = false;
    for await (const chunk of source) {
      combined.throwIfAborted();
      if (chunk.text.trim()) visible = true;
      yield chunk;
    }
    if (!visible) throw agentError("incomplete");
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw agentError("timeout");
    if (error instanceof AppError || error instanceof OpenCodeConnectionError || error instanceof OpenCodeRejectionError) throw error;
    throw agentError("failed");
  }
}

const probes = new Set<LocalAgentId>();
export async function testAgent(input: AgentSelection, signal: AbortSignal) {
  if (probes.has(input.provider)) throw agentError("busy");
  probes.add(input.provider);
  try {
    const started = Date.now();
    let answer = "";
    let contextWindow: number | undefined;
    const probe = new HumanMessage('Return only this JSON object: {"connected":true}');
    for await (const chunk of generate(input, [probe], 90_000, signal)) {
      answer += chunk.text;
      contextWindow = chunk.contextWindow ?? contextWindow;
    }
    let structured = false;
    try { structured = JSON.parse(answer.trim())?.connected === true; }
    catch { structured = false; }
    return { structured, contextWindow, elapsedMs: Date.now() - started };
  } catch (error) {
    if (error instanceof OpenCodeConnectionError) {
      throw new AppError(error.message, 502, {
        uiMessage: { key: "settingsPages:localAgents.errors.openCodeConnection", params: { code: error.code } },
      });
    }
    throw error;
  } finally {
    probes.delete(input.provider);
  }
}

interface AgentClient {
  invoke(messages: BaseMessage[], options?: { signal?: AbortSignal }): Promise<AIMessage>;
  stream(messages: BaseMessage[], options?: { signal?: AbortSignal }): Promise<AsyncIterable<AIMessageChunk>>;
  batch(inputs: BaseMessage[][], options?: { signal?: AbortSignal }): Promise<AIMessage[]>;
}

export function createAgentClient(provider: LocalAgentId, model: string, effort?: string | null, timeoutMs?: number): AgentClient {
  async function* run(messages: BaseMessage[], signal?: AbortSignal): AsyncGenerator<AgentOutput> {
    requireLocalAgents();
    const saved = await savedAgent(provider);
    if (!saved) throw agentError("disabled");
    yield* generate({ provider, model, effort: effort ?? undefined }, messages, resolveDefaultLlmRequestTimeoutMs(timeoutMs), signal);
  }
  return {
    async invoke(messages, options) {
      let content = "";
      let usage: AgentUsage | undefined;
      for await (const chunk of run(messages, options?.signal)) {
        content += chunk.text;
        usage = chunk.usage ?? usage;
      }
      return new AIMessage({ content, usage_metadata: usage, response_metadata: { finish_reason: "stop" } });
    },
    async stream(messages, options) {
      return (async function* () {
        let usage: AgentUsage | undefined;
        for await (const chunk of run(messages, options?.signal)) {
          usage = chunk.usage ?? usage;
          if (chunk.text) yield new AIMessageChunk({ content: chunk.text });
        }
        yield new AIMessageChunk({ content: "", usage_metadata: usage, response_metadata: { finish_reason: "stop" } });
      })();
    },
    async batch(inputs, options) {
      return Promise.all(inputs.map(messages => this.invoke(messages, options)));
    },
  };
}
