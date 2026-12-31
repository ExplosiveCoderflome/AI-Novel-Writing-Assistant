import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import { modelHost, modelId, normalizeCapabilityProtocol, type ModelIdentity, type ModelCapabilityProfile, type StructuredMode } from "./profile";

const OFFICIAL_DEEPSEEK_HOST = /(?:^|\.)api\.deepseek\.com$/;

/** Official DeepSeek Flash/Pro (including legacy V4 names) accept `thinking.type`. */
export function isOfficialDeepSeekThinkingModel(input: ModelIdentity): boolean {
  if (input.provider !== "deepseek") return false;
  let host = "";
  if (input.baseURL) {
    try { host = modelHost(input.baseURL); } catch { return false; }
  }
  if (host && !OFFICIAL_DEEPSEEK_HOST.test(host)) return false;
  const model = modelId(input.model);
  return model === "deepseek-reasoner"
    || /^deepseek-(?:flash|pro)(?:$|[-_.:])/.test(model)
    || /^deepseek-v4(?:\.\d+)?-(?:flash|pro)(?:$|[-_.:])/.test(model);
}

// Transport facts only: these rules never classify creative intent or route business tasks.
export function builtinCapability(input: ModelIdentity): ModelCapabilityProfile {
  if (isLocalAgent(input.provider)) return {
    family: "local_agent", structuredModes: ["prompt_only"], failedModes: [], reasoningField: "none",
    thinkingToggle: { supported: false, control: "none", effort: false },
    source: "builtin_default", updatedAt: "1970-01-01T00:00:00.000Z",
  };
  const model = modelId(input.model);
  const host = modelHost(input.baseURL);
  const direct = (provider: string, pattern: RegExp) => input.provider === provider && !host || pattern.test(host);
  let family = "unknown";
  let structuredModes: StructuredMode[] = ["prompt_only"];
  let control: ModelCapabilityProfile["thinkingToggle"]["control"] = "none";
  let effort = false;
  let reasoningRequired = false;
  let reasoningField: ModelCapabilityProfile["reasoningField"] = "reasoning_content";
  if (input.provider === "ollama") { family = "ollama"; control = "reasoning_effort"; }
  else if (input.provider === "deepseek" && direct("deepseek", /(?:^|\.)api\.deepseek\.com$/)) {
    family = "deepseek";
    structuredModes = ["json_object", "tool_calling", "prompt_only"];
    if (isOfficialDeepSeekThinkingModel(input)) { control = "thinking"; effort = true; }
  } else if (/(?:^|\.)modelscope\.cn$/.test(host) && /^deepseek-(?:v3\.[1-9]|v4(?:\.\d+)?|flash|pro)(?:$|[-_.:])/.test(model)) {
    family = "deepseek";
    control = "enable_thinking";
  } else if (input.provider === "glm" || /open\.bigmodel\.cn$/.test(host)) {
    family = "glm";
    structuredModes = ["json_object", "tool_calling", "prompt_only"];
    const version = model.match(/^glm-(\d+)(?:\.(\d+))?/);
    if (Number(version?.[1]) > 4 || Number(version?.[1]) === 4 && Number(version?.[2]) >= 5) control = "thinking";
  } else if (input.provider === "qwen" || model.startsWith("qwen")) {
    family = "qwen";
    if (direct("qwen", /dashscope\.aliyuncs\.com$/) && !model.includes("thinking")) structuredModes = ["json_object", "tool_calling", "prompt_only"];
    if ((direct("qwen", /dashscope\.aliyuncs\.com$/) || /modelscope\.cn$/.test(host))
      && /^qwen(?:3|-(?:plus|flash|turbo))/.test(model) && !model.includes("thinking")) control = "enable_thinking";
    reasoningRequired = /(?:^|[-_])thinking(?:$|[-_])/.test(model);
  } else if (input.provider === "kimi" || /moonshot\.(?:cn|ai)$/.test(host) || /^(?:kimi|moonshot)/.test(model)) {
    family = "kimi";
    if (!model.includes("thinking")) structuredModes = ["json_object", "tool_calling", "prompt_only"];
  } else if (direct("openai", /api\.openai\.com$/)) {
    family = "openai"; structuredModes = ["json_schema", "json_object", "tool_calling", "prompt_only"];
    reasoningField = "reasoning";
  } else if (input.provider === "anthropic" || model.startsWith("claude")) {
    family = "anthropic"; reasoningField = "reasoning";
  } else if (direct("gemini", /generativelanguage\.googleapis\.com$/)) {
    family = "gemini"; structuredModes = ["json_schema", "json_object", "tool_calling", "prompt_only"];
    reasoningRequired = /^gemini-(?:[34](?:[.-]|$)|2\.5-pro(?:[.-]|$))/.test(model);
  } else if (/xf-yun\.com$/.test(host) || /^(?:spark|xfyun)/.test(model) || /^(?:spark|xfyun)$/.test(input.provider)) {
    family = "spark"; // MaaS spark-x2.6 rejects response_format at the transport layer.
  } else if (input.provider === "minimax" || /minimax(?:i)?\.(?:io|com)$/.test(host) || /^minimax-m2(?:[.-]|$)/.test(model)) {
    family = "minimax"; reasoningField = "reasoning_details";
  } else if (input.provider === "grok" || /api\.x\.ai$/.test(host)) {
    family = "grok"; structuredModes = ["json_object", "tool_calling", "prompt_only"];
  }
  const effectiveProtocol = normalizeCapabilityProtocol(input);
  if (effectiveProtocol === "anthropic") {
    structuredModes = ["prompt_only"];
  } else if (effectiveProtocol === "openai_responses" && family !== "spark") {
    structuredModes = ["json_schema", "json_object", "tool_calling", "prompt_only"];
  }
  return { family, structuredModes, failedModes: [], thinkingToggle: { supported: control !== "none", control, effort },
    reasoningField, ...(reasoningRequired ? {reasoningRequired} : {}), source: "builtin_default", updatedAt: "1970-01-01T00:00:00.000Z" };
}
