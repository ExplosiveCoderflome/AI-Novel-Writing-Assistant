import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import { agentError } from "../localAgents";
import { implicatesStructuredMode, thinkingControlKwargs } from "./adapter";
import { HumanMessage } from "@langchain/core/messages";
import { z } from "zod";
import { prisma } from "../../db/prisma";
import { withRequiredLlmOutputLimit } from "../../platform/llm/execution";
import { createLLMFromResolvedOptions, resolveLLMClientOptions } from "../factory";
import { createStreamTimeoutController } from "../invokeTimeout";
import { detectReasoningField, ReasoningStreamCollector, ThinkTagStreamFilter } from "../reasoning";
import { buildStructuredResponseFormat, classifyStructuredOutputFailure, type StructuredOutputStrategy } from "../structuredOutput";
import { identityKey, providerIdentityPrefix, type ModelIdentity, type ModelCapabilityProfile, type StructuredMode } from "./profile";
import { deleteCapabilityProfiles, loadObservedCapability, saveCapability } from "./store";

const schema = z.object({ ok: z.literal(true) });
const running = new Map<string, Promise<void>>();
export interface ProbeStatus { state: "idle" | "running" | "succeeded" | "failed"; checkedAt?: string; message?: string }
const statuses = new Map<string, ProbeStatus>();
const probePrefix = "modelCompatibility.probe.";
const statusKey = (input: ModelIdentity) => probePrefix + identityKey(input);
const enabledKey = (provider: string) => "modelCompatibility.autoProbe." + provider;
export async function autoProbeEnabled(provider: string): Promise<boolean> {
  return (await prisma.appSetting.findUnique({ where: { key: enabledKey(provider) } }))?.value === "true";
}
export async function setAutoProbe(provider: string, enabled: boolean): Promise<void> {
  const key = enabledKey(provider);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: String(enabled) }, update: { value: String(enabled) } });
}
export async function probeStatus(input: ModelIdentity): Promise<ProbeStatus> {
  const local = statuses.get(identityKey(input));
  if (local) return local;
  const row = await prisma.appSetting.findUnique({ where: { key: statusKey(input) } });
  return row ? JSON.parse(row.value) as ProbeStatus : { state: "idle" };
}
export function clearProbeStatusCache(): void {
  statuses.clear();
}

// The probe answer is one tiny JSON object, but a thinking model spends output
// budget on reasoning before emitting it. 512 leaves room for the answer
// behind the reasoning while staying cheap.
const PROBE_MAX_TOKENS = 512;
// Trials run back to back by default; pacing keeps a burst of probe requests
// from tripping a per-second rate limit on the endpoint.
const PROBE_REQUEST_DELAY_MS = 500;
// Rate limits and server errors are transient: retry them with backoff before
// giving up. Auth failures and malformed output are never retried.
const PROBE_RETRY_DELAYS_MS = [1000, 2000];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function isRetryableProbeError(error: unknown): boolean {
  const status = (error as { status?: number }).status;
  return status === 429 || (typeof status === "number" && status >= 500);
}

// Explicit network opt-in is required by every entrypoint, including CLI and tests.
export async function probeModel(input: ModelIdentity, options: { allowNetwork: boolean; requestDelayMs?: number }): Promise<ModelCapabilityProfile> {
  if (isLocalAgent(input.provider)) throw agentError("unavailable");
  if (!options.allowNetwork) throw new Error("Compatibility probes require explicit network opt-in.");
  const requestDelayMs = options.requestDelayMs ?? PROBE_REQUEST_DELAY_MS;
  const base = await withRequiredLlmOutputLimit(() => resolveLLMClientOptions(input.provider, { model: input.model, baseURL: input.baseURL,
    requestProtocol: input.requestProtocol ?? (input.provider === "anthropic" ? "anthropic" : undefined),
    maxTokens: PROBE_MAX_TOKENS, timeoutMs: 20000, reasoningEnabled: false }));
  const resolvedIdentity: ModelIdentity = {
    ...input,
    model: base.model ?? input.model,
    baseURL: base.baseURL ?? input.baseURL,
    requestProtocol: base.requestProtocol,
  };
  const previous = await loadObservedCapability(resolvedIdentity);
  // LangChain drops vendor reasoning fields unless the original delta is retained.
  base.includeRawResponse = true;
  let observedReasoningField = previous.reasoningField;
  const toggle = { ...previous.thinkingToggle };
  if (base.requestProtocol !== "openai_responses" && toggle.control !== "none") {
    base.modelKwargs = { ...base.modelKwargs, ...thinkingControlKwargs({ ...toggle, supported: true }, false) };
  }
  const run = async (mode: StructuredMode, modelKwargs = base.modelKwargs) => {
    const strategy: StructuredOutputStrategy = mode === "prompt_only" ? "prompt_json" : mode;
    const llm = createLLMFromResolvedOptions({ ...base, modelKwargs });
    // Pause the probe deadline while waiting for a limiter slot so queue time
    // does not burn the 20s budget (AbortSignal.timeout cannot pause).
    const timeoutGuard = createStreamTimeoutController({
      label: "compat_probe",
      timeoutMs: 20_000,
    });
    try {
      const callOptions: Record<string, unknown> = {
        ...(timeoutGuard.signal ? { signal: timeoutGuard.signal } : {}),
      };
      const format = buildStructuredResponseFormat({ strategy, schema, label: "compat_probe" });
      if (format) callOptions.response_format = format;
      if (mode === "tool_calling") {
        callOptions.tools = [{ type: "function", function: { name: "compat_probe", description: "Report success", parameters: z.toJSONSchema(schema) } }];
        callOptions.tool_choice = { type: "function", function: { name: "compat_probe" } };
      }
      let content = "";
      let reasoning = "";
      const collector = new ReasoningStreamCollector();
      const stream = await timeoutGuard.raceWithTimeout(
        timeoutGuard.runWithQueuePause(() => llm.stream([new HumanMessage('Return only JSON {"ok":true}.')], callOptions)),
      );
      for await (const chunk of stream) {
        timeoutGuard.touchActivity();
        if (["length", "max_tokens", "content_filter"].includes(String(chunk.response_metadata?.finish_reason ?? chunk.response_metadata?.stop_reason))) {
          throw new Error("Probe output is incomplete or blocked.");
        }
        observedReasoningField = detectReasoningField(chunk) ?? observedReasoningField;
        reasoning += collector.push(chunk, typeof chunk.content === "string" ? chunk.content : "");
        content += mode === "tool_calling" ? (chunk.tool_call_chunks ?? []).map((call) => call.args ?? "").join("") : typeof chunk.content === "string" ? chunk.content : "";
      }
      reasoning += collector.flush();
      const filter = new ThinkTagStreamFilter();
      const filtered = filter.push(content);
      const tail = filter.flush();
      schema.parse(JSON.parse(filtered.text + tail.text));
      return { reasoningChars: reasoning.length };
    } finally {
      timeoutGuard.dispose();
    }
  };
  let probeRequestSent = false;
  const pacedRun = async (mode: StructuredMode, modelKwargs = base.modelKwargs) => {
    if (probeRequestSent && requestDelayMs > 0) await sleep(requestDelayMs);
    probeRequestSent = true;
    let lastError: unknown;
    for (let attempt = 0; attempt <= PROBE_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await run(mode, modelKwargs);
      } catch (error) {
        lastError = error;
        if (attempt < PROBE_RETRY_DELAYS_MS.length && isRetryableProbeError(error)) {
          await sleep(PROBE_RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw error;
      }
    }
    throw lastError;
  };
  const supported: StructuredMode[] = [];
  const failed: StructuredMode[] = [];
  let reasoningChars = 0;
  for (const mode of ["json_object", "json_schema", "tool_calling"] as const) {
    if (base.requestProtocol === "anthropic") break; // The existing Anthropic transport supports text only.
    try { const result = await pacedRun(mode); supported.push(mode); reasoningChars = Math.max(reasoningChars, result.reasoningChars); }
    catch (error) {
      // Auth, rate limits and outages are not evidence that a mode is unsupported.
      const status = (error as { status?: number }).status;
      const category = classifyStructuredOutputFailure({ error });
      const invalidResult = error instanceof SyntaxError || error instanceof z.ZodError;
      if (status && status >= 500 || !invalidResult && ![400, 422].includes(status ?? 0) && !implicatesStructuredMode({ category,
        message: error instanceof Error ? error.message : String(error), httpStatus: status })) {
        throw new Error("探测请求未完成，请检查连接或稍后重试。");
      }
      failed.push(mode);
    }
  }
  const plain = await pacedRun("prompt_only");
  reasoningChars = Math.max(reasoningChars, plain.reasoningChars);
  if (base.requestProtocol !== "openai_responses" && toggle.control === "none" && plain.reasoningChars > 2) {
    for (const control of ["enable_thinking", "thinking", "thinking_boolean", "reasoning_effort"] as const) {
      try {
        const result = await pacedRun("prompt_only", { ...base.modelKwargs, ...thinkingControlKwargs({ supported: true, control, effort: false }, false) });
        if (result.reasoningChars <= 2) { toggle.control = control; toggle.supported = true; reasoningChars = 0; break; }
      } catch { /* This control is not usable on this endpoint. */ }
    }
  }
  const structuredModes = (["json_schema", "json_object", "tool_calling"] as const).filter((mode) => supported.includes(mode)) as StructuredMode[];
  structuredModes.push("prompt_only");
  return saveCapability(resolvedIdentity, { ...previous, source: "probed", structuredModes, failedModes: failed,
    reasoningField: observedReasoningField,
    reasoningRequired: reasoningChars > 2 ? true : undefined,
    thinkingToggle: { ...toggle, supported: toggle.control !== "none" && reasoningChars <= 2 },
    probedAt: new Date().toISOString() });
}
export async function startProbe(input: ModelIdentity, allowNetwork: boolean): Promise<void> {
  if (!allowNetwork) throw new Error("Compatibility probes require explicit network opt-in.");
  const id = identityKey(input);
  if (running.has(id)) return;
  statuses.set(id, { state: "running" });
  const task = (async () => {
    let status: ProbeStatus;
    try { await probeModel(input, { allowNetwork }); status = { state: "succeeded", checkedAt: new Date().toISOString(), message: "探测完成" }; }
    catch { status = { state: "failed", checkedAt: new Date().toISOString(), message: "探测未完成，请检查连接后重试。" }; }
    statuses.set(id, status);
    const key = statusKey(input);
    await prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(status) }, update: { value: JSON.stringify(status) } });
  })().finally(() => running.delete(id));
  running.set(id, task);
  void task.catch(() => { statuses.set(id, { state: "failed", message: "探测结果保存失败，请重试。" }); });
}
export async function probeIfEnabled(input: ModelIdentity): Promise<void> {
  if (!isLocalAgent(input.provider) && await autoProbeEnabled(input.provider)) {
    const resolved = await resolveLLMClientOptions(input.provider, {
      model: input.model,
      baseURL: input.baseURL,
      requestProtocol: input.requestProtocol,
    });
    await startProbe({ ...input, model: resolved.model, baseURL: resolved.baseURL, requestProtocol: resolved.requestProtocol }, true);
  }
}

export async function deleteProviderCapabilities(provider: string): Promise<void> {
  const start = providerIdentityPrefix(provider);
  await Promise.all([...running].filter(([id]) => id.startsWith(start)).map(([, task]) => task));
  await deleteCapabilityProfiles(start);
  const statusPrefix = probePrefix + start;
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: statusPrefix } }, select: { key: true } });
  const keys = rows.map(row => row.key).filter(key => key.startsWith(statusPrefix));
  await prisma.appSetting.deleteMany({ where: { key: { in: [enabledKey(provider), ...keys] } } });
  for (const id of statuses.keys()) if (id.startsWith(start)) statuses.delete(id);
}
