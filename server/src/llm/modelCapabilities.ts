import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import type { UiMessage } from "@ai-novel/shared/types/api";
import {
  isBuiltinLLMProvider,
  type LLMProvider,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
} from "@ai-novel/shared/types/llm";
import type {
  CapabilitySupportState,
  CapacityValueSource,
  EffectiveModelConfigSummary,
  ModelCapabilities,
  ModelCapabilityRequirement,
  ModelCapacitySummary,
  ModelRouteCompatibilityCheckResult,
  RouteFallbackCandidate,
  RouteFallbackPolicy,
} from "@ai-novel/shared/types/novel/executionPlan";
import { getJsonCapability } from "./capabilities";
import {
  normalizeCapabilityProtocol,
  resolveCapability,
  storedCapability,
  storedCapacityOverride,
  type StructuredMode,
} from "./compatibility";
import { resolveStructuredOutputProfile } from "./structuredOutput";
import { TargetHealthRegistry, type TargetFailureRecordOptions } from "./targetHealthRegistry";

export interface ModelCapabilityQuery {
  provider: LLMProvider;
  model?: string;
  baseURL?: string;
  requestProtocol?: ProviderRequestProtocol | "auto";
}

export type ModelCapabilityAdapter = (
  query: ModelCapabilityQuery,
) => Partial<ModelCapabilities> | null | undefined;

const customAdapters = new Map<string, ModelCapabilityAdapter>();

/**
 * Registers a provider capability adapter without modifying any business module.
 */
export function registerModelCapabilityAdapter(
  provider: string,
  adapter: ModelCapabilityAdapter,
): void {
  customAdapters.set(provider.trim().toLowerCase(), adapter);
}

export function unregisterModelCapabilityAdapter(provider: string): void {
  customAdapters.delete(provider.trim().toLowerCase());
}

function isCustomRelayBaseUrl(provider: LLMProvider, baseURL?: string): boolean {
  const trimmed = (baseURL ?? "").trim();
  if (!trimmed) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (provider === "deepseek") return !host.endsWith("deepseek.com");
    if (provider === "openai") return !host.endsWith("openai.com");
    if (provider === "anthropic") return !host.endsWith("anthropic.com");
    if (provider === "gemini") return !host.endsWith("googleapis.com");
    if (provider === "kimi") return !host.endsWith("moonshot.cn");
    if (provider === "qwen") return !host.endsWith("aliyuncs.com");
    if (provider === "glm") return !host.endsWith("bigmodel.cn");
    if (provider === "grok") return !host.endsWith("x.ai");
    if (provider === "minimax") return !host.endsWith("minimax.io") && !host.endsWith("minimaxi.com");
    if (provider === "siliconflow") return !host.endsWith("siliconflow.cn");
    if (provider === "ollama") return false;
    return true;
  } catch {
    return true;
  }
}

function collectUnknownFields(cap: Omit<ModelCapabilities, "unknownFields">): string[] {
  const unknown: string[] = [];
  if (cap.contextWindow === null) unknown.push("contextWindow");
  if (cap.maxOutputTokens === null) unknown.push("maxOutputTokens");
  if (cap.structuredOutput.jsonObject === "unknown") unknown.push("structuredOutput.jsonObject");
  if (cap.structuredOutput.jsonSchema === "unknown") unknown.push("structuredOutput.jsonSchema");
  if (cap.structuredOutput.toolCalling === "unknown") unknown.push("structuredOutput.toolCalling");
  if (cap.reasoning.supported === "unknown") unknown.push("reasoning.supported");
  if (cap.streaming === "unknown") unknown.push("streaming");
  if (cap.toolCalling === "unknown") unknown.push("toolCalling");
  if (cap.caching.promptCache === "unknown") unknown.push("caching.promptCache");
  return unknown;
}

function buildKnownCloudCatalog(
  provider: LLMProvider,
  normalizedModel: string,
): {
  contextWindow: number | null;
  maxOutputTokens: number | null;
  promptCache: CapabilitySupportState;
  toolCalling: CapabilitySupportState;
  modalities: ModelCapabilities["modalities"];
} | null {
  if (provider === "deepseek") {
    const isLongV4 = normalizedModel.includes("v4");
    return {
      contextWindow: isLongV4 ? 1_000_000 : 128_000,
      maxOutputTokens: isLongV4 ? 64_000 : 8_192,
      promptCache: "supported",
      toolCalling: "supported",
      modalities: ["text"],
    };
  }
  if (provider === "anthropic") {
    return {
      contextWindow: 200_000,
      maxOutputTokens: 16_384,
      promptCache: "supported",
      toolCalling: "supported",
      modalities: ["text", "image"],
    };
  }
  if (provider === "openai") {
    return {
      contextWindow: 400_000,
      maxOutputTokens: 32_768,
      promptCache: "supported",
      toolCalling: "supported",
      modalities: ["text", "image"],
    };
  }
  if (provider === "gemini") {
    return {
      contextWindow: 1_000_000,
      maxOutputTokens: 65_536,
      promptCache: "supported",
      toolCalling: "supported",
      modalities: ["text", "image", "audio", "video"],
    };
  }
  if (provider === "kimi") {
    const supportsVision = /vision|kimi-latest|kimi-k2\.5|kimi-2\.5|kimi2\.5/.test(normalizedModel);
    return {
      contextWindow: normalizedModel.includes("8k") ? 8_192 : normalizedModel.includes("32k") ? 32_768 : 128_000,
      maxOutputTokens: 16_384,
      promptCache: "unknown",
      toolCalling: "supported",
      modalities: supportsVision ? ["text", "image"] : ["text"],
    };
  }
  if (provider === "qwen") {
    const supportsVision = /(?:^|[-_])vl(?:$|[-_0-9])|omni|qvq|vision/.test(normalizedModel);
    return {
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      promptCache: "unknown",
      toolCalling: "supported",
      modalities: supportsVision ? ["text", "image"] : ["text"],
    };
  }
  if (provider === "glm") {
    const supportsVision = /4v|4\.5v|4\.6v|vision/.test(normalizedModel);
    return {
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      promptCache: "unknown",
      toolCalling: "supported",
      modalities: supportsVision ? ["text", "image"] : ["text"],
    };
  }
  if (provider === "grok") {
    const supportsVision = /vision|grok-3|grok-4/.test(normalizedModel);
    return {
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      promptCache: "unknown",
      toolCalling: "supported",
      modalities: supportsVision ? ["text", "image"] : ["text"],
    };
  }
  if (provider === "minimax") {
    const supportsVision = /vision|(?:^|[-_])vl(?:$|[-_0-9])/.test(normalizedModel);
    return {
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      promptCache: "unknown",
      toolCalling: "supported",
      modalities: supportsVision ? ["text", "image"] : ["text"],
    };
  }
  return null;
}

/**
 * Resolves effective per-model context window & max output token limits with source provenance.
 * Precedence per field: user_override > probed > builtin_default > unknown (null).
 * Never substitutes DEFAULT_MODEL_OUTPUT_TOKENS as a model capability ceiling.
 */
export function resolveModelCapacitySummary(query: ModelCapabilityQuery): ModelCapacitySummary {
  const model = (query.model ?? "").trim();
  const normalizedModel = model.toLowerCase();
  const isBuiltin = isBuiltinLLMProvider(query.provider);
  const isRelay = !isBuiltin || query.provider === "siliconflow" || isCustomRelayBaseUrl(query.provider, query.baseURL);
  const isLocal = query.provider === "ollama";
  const catalog = (isLocal || isRelay) ? null : buildKnownCloudCatalog(query.provider, normalizedModel);
  const capOverride = storedCapacityOverride({
    provider: query.provider,
    model,
    baseURL: query.baseURL,
    requestProtocol: query.requestProtocol,
  });
  const stored = storedCapability({
    provider: query.provider,
    model,
    baseURL: query.baseURL,
    requestProtocol: query.requestProtocol,
  });

  const resolveField = (
    userValue: number | undefined,
    probedValue: number | undefined,
    recommendedValue: number | null,
  ): { value: number | null; source: CapacityValueSource; userOverride: number | null; recommended: number | null } => {
    if (typeof userValue === "number" && userValue > 0) {
      return {
        value: userValue,
        source: "user_override",
        userOverride: userValue,
        recommended: recommendedValue,
      };
    }
    if (stored?.source === "probed" && typeof probedValue === "number" && probedValue > 0) {
      return {
        value: probedValue,
        source: "probed",
        userOverride: null,
        recommended: recommendedValue,
      };
    }
    if (typeof recommendedValue === "number" && recommendedValue > 0) {
      return {
        value: recommendedValue,
        source: "builtin_default",
        userOverride: null,
        recommended: recommendedValue,
      };
    }
    return {
      value: null,
      source: "unknown",
      userOverride: null,
      recommended: null,
    };
  };

  return {
    contextWindow: resolveField(
      capOverride.maxContext,
      stored?.maxContext,
      catalog?.contextWindow ?? null,
    ),
    maxOutputTokens: resolveField(
      capOverride.maxOutputTokens,
      stored?.maxOutputTokens,
      catalog?.maxOutputTokens ?? null,
    ),
  };
}

/**
 * Centralized model capability resolution (F5).
 * Precedence: registered adapter / user override > compatibility probe > builtin catalog > unknown.
 * Never falsely claims support for unknown custom relays or local models.
 */
export function resolveModelCapabilities(query: ModelCapabilityQuery): ModelCapabilities {
  const providerKey = String(query.provider ?? "").trim().toLowerCase();
  const model = (query.model ?? "").trim();
  const normalizedModel = model.toLowerCase();
  const capacity = resolveModelCapacitySummary(query);
  const stored = storedCapability({
    provider: query.provider,
    model,
    baseURL: query.baseURL,
    requestProtocol: query.requestProtocol,
  });
  const hasUserCapacityOverride = capacity.contextWindow.source === "user_override"
    || capacity.maxOutputTokens.source === "user_override";

  // Agent transports expose only their text channel, even for a multimodal model ID.
  if (isLocalAgent(query.provider)) {
    const base: Omit<ModelCapabilities, "unknownFields"> = {
      provider: query.provider, model, capabilitySource: hasUserCapacityOverride ? "user_override" : "unknown",
      contextWindow: capacity.contextWindow.value, maxOutputTokens: capacity.maxOutputTokens.value,
      structuredOutput: { jsonObject: "unsupported", jsonSchema: "unsupported", toolCalling: "unsupported", preferredStrategy: "prompt_json" },
      reasoning: { supported: "unknown", toggleable: "unknown" }, streaming: "supported", toolCalling: "unsupported",
      caching: { promptCache: "unsupported" }, modalities: ["text"],
    };
    return { ...base, unknownFields: collectUnknownFields(base) };
  }
  const adapter = customAdapters.get(providerKey);
  if (adapter) {
    const custom = adapter(query);
    if (custom) {
      const base: Omit<ModelCapabilities, "unknownFields"> = {
        provider: query.provider,
        model,
        capabilitySource: hasUserCapacityOverride
          ? "user_override"
          : (custom.capabilitySource ?? "registered_adapter"),
        contextWindow: capacity.contextWindow.source === "user_override"
          ? capacity.contextWindow.value
          : (custom.contextWindow ?? capacity.contextWindow.value),
        maxOutputTokens: capacity.maxOutputTokens.source === "user_override"
          ? capacity.maxOutputTokens.value
          : (custom.maxOutputTokens ?? capacity.maxOutputTokens.value),
        structuredOutput: custom.structuredOutput ?? {
          jsonObject: "unknown",
          jsonSchema: "unknown",
          toolCalling: "unknown",
          preferredStrategy: "unknown",
        },
        reasoning: custom.reasoning ?? {
          supported: "unknown",
          toggleable: "unknown",
        },
        streaming: custom.streaming ?? "unknown",
        toolCalling: custom.toolCalling ?? "unknown",
        caching: custom.caching ?? { promptCache: "unknown" },
        modalities: custom.modalities ?? ["text"],
      };
      return {
        ...base,
        unknownFields: collectUnknownFields(base),
      };
    }
  }

  const isBuiltin = isBuiltinLLMProvider(query.provider);
  const isRelay = !isBuiltin || query.provider === "siliconflow" || isCustomRelayBaseUrl(query.provider, query.baseURL);
  const isLocal = query.provider === "ollama";

  // 2. Unknown / custom relay / local models: preserve unknown state honestly, while honoring explicit user/probed capabilities!
  if (isLocal || isRelay) {
    const isAnthropicProtocol = normalizeCapabilityProtocol(query) === "anthropic";
    const hasStoredProfile = stored?.source === "user_override" || stored?.source === "probed";
    const usableModes = hasStoredProfile
      ? stored.structuredModes.filter((mode) => !stored.failedModes.includes(mode))
      : [];
    const preferredStrategy: ModelCapabilities["structuredOutput"]["preferredStrategy"] = isAnthropicProtocol
      ? "prompt_json"
      : hasStoredProfile
        ? (usableModes[0] === "prompt_only" || !usableModes[0] ? "prompt_json" : usableModes[0])
        : "prompt_json";
    const capabilitySource: ModelCapabilities["capabilitySource"] =
      (stored?.source === "user_override" || hasUserCapacityOverride)
        ? "user_override"
        : stored?.source === "probed"
          ? "compatibility_probe"
          : "unknown";
    const base: Omit<ModelCapabilities, "unknownFields"> = {
      provider: query.provider,
      model,
      capabilitySource,
      contextWindow: capacity.contextWindow.value,
      maxOutputTokens: capacity.maxOutputTokens.value,
      structuredOutput: isAnthropicProtocol
        ? {
          jsonObject: "unsupported",
          jsonSchema: "unsupported",
          toolCalling: hasStoredProfile ? "unsupported" : "unknown",
          preferredStrategy: "prompt_json",
        }
        : hasStoredProfile
          ? {
            jsonObject: usableModes.includes("json_object") ? "supported" : "unsupported",
            jsonSchema: usableModes.includes("json_schema") ? "supported" : "unsupported",
            toolCalling: usableModes.includes("tool_calling") ? "supported" : "unsupported",
            preferredStrategy,
          }
          : {
            jsonObject: "unknown",
            jsonSchema: "unknown",
            toolCalling: "unknown",
            preferredStrategy: "prompt_json",
          },
      reasoning: hasStoredProfile
        ? {
          supported: stored.thinkingToggle.supported || stored.reasoningRequired ? "supported" : "unknown",
          toggleable: stored.thinkingToggle.supported ? "supported" : "unsupported",
        }
        : {
          supported: "unknown",
          toggleable: "unknown",
        },
      streaming: isLocal ? "supported" : "unknown",
      toolCalling: isAnthropicProtocol
        ? (hasStoredProfile ? "unsupported" : "unknown")
        : hasStoredProfile
          ? (usableModes.includes("tool_calling") ? "supported" : "unsupported")
          : "unknown",
      caching: { promptCache: "unknown" },
      modalities: ["text"],
    };
    const unknownFields = collectUnknownFields(base);
    if (!unknownFields.includes("modalities")) {
      unknownFields.push("modalities");
    }
    return {
      ...base,
      unknownFields,
    };
  }

  // 3. Built-in official cloud providers: merge user/probed overrides + structured profile + json capabilities + catalog
  const profile = resolveStructuredOutputProfile({
    provider: query.provider,
    model,
    baseURL: query.baseURL,
    requestProtocol: query.requestProtocol,
    executionMode: "structured",
  });
  const jsonCap = getJsonCapability(query.provider, model, query.baseURL, query.requestProtocol);
  const catalog = buildKnownCloudCatalog(query.provider, normalizedModel);
  const capabilitySource: ModelCapabilities["capabilitySource"] =
    (stored?.source === "user_override" || hasUserCapacityOverride)
      ? "user_override"
      : stored?.source === "probed"
        ? "compatibility_probe"
        : "builtin_catalog";

  const base: Omit<ModelCapabilities, "unknownFields"> = {
    provider: query.provider,
    model,
    capabilitySource,
    contextWindow: capacity.contextWindow.value,
    maxOutputTokens: capacity.maxOutputTokens.value,
    structuredOutput: {
      jsonObject: jsonCap.supportsJsonObject ? "supported" : "unsupported",
      jsonSchema: jsonCap.supportsJsonSchema ? "supported" : "unsupported",
      toolCalling: catalog?.toolCalling ?? "unknown",
      preferredStrategy: profile.preferredStructuredStrategy,
    },
    reasoning: {
      supported: profile.supportsReasoningToggle || normalizedModel.includes("reasoner") || normalizedModel.includes("thinking")
        ? "supported"
        : "unknown",
      toggleable: profile.supportsReasoningToggle ? "supported" : "unsupported",
    },
    streaming: "supported",
    toolCalling: catalog?.toolCalling ?? "unknown",
    caching: {
      promptCache: catalog?.promptCache ?? "unknown",
    },
    modalities: catalog?.modalities ?? ["text"],
  };

  return {
    ...base,
    unknownFields: collectUnknownFields(base),
  };
}

/**
 * Preflight compatibility check before saving or invoking a model route (#607).
 */
export function checkModelRouteCompatibility(input: {
  provider: LLMProvider;
  model?: string;
  baseURL?: string;
  requestProtocol?: ProviderRequestProtocol | "auto";
  requirements: ModelCapabilityRequirement;
}): ModelRouteCompatibilityCheckResult {
  const capabilities = resolveModelCapabilities(input);
  const blockingIssues: string[] = [];
  const warnings: string[] = [];
  const blockingIssueUiMessages: UiMessage[] = [];
  const warningUiMessages: UiMessage[] = [];
  const unknownCapabilities: string[] = [];
  const req = input.requirements;

  const pushBlocking = (fallback: string, key: string, params?: UiMessage["params"]) => {
    blockingIssues.push(fallback);
    blockingIssueUiMessages.push({ key, ...(params ? { params } : {}), fallback });
  };

  const pushWarning = (fallback: string, key: string, params?: UiMessage["params"]) => {
    warnings.push(fallback);
    warningUiMessages.push({ key, ...(params ? { params } : {}), fallback });
  };

  if (req.strictJsonSchema) {
    if (capabilities.structuredOutput.jsonSchema === "unsupported") {
      const target = `${capabilities.provider}/${capabilities.model || "(default)"}`;
      pushBlocking(
        `模型 ${target} 不支持原生 JSON Schema 输出`,
        "settingsPages:modelManagement.routePreflight.issues.strictJsonSchemaUnsupported",
        { target },
      );
    } else if (capabilities.structuredOutput.jsonSchema === "unknown") {
      unknownCapabilities.push("structuredOutput.jsonSchema");
      pushWarning(
        "未确认该目标是否支持原生 JSON Schema，运行期将按保守策略校验并在必要时触发结构化修复",
        "settingsPages:modelManagement.routePreflight.warnings.strictJsonSchemaUnknown",
      );
    }
  } else if (req.structuredOutput) {
    if (capabilities.structuredOutput.jsonObject === "unknown" && capabilities.structuredOutput.jsonSchema === "unknown") {
      unknownCapabilities.push("structuredOutput");
      pushWarning(
        "目标结构化输出能力未知，将回退至 prompt_json + Zod 强校验",
        "settingsPages:modelManagement.routePreflight.warnings.structuredOutputUnknown",
      );
    }
  }

  if (req.streaming) {
    if (capabilities.streaming === "unsupported") {
      pushBlocking(
        "当前模型不支持流式输出",
        "settingsPages:modelManagement.routePreflight.issues.streamingUnsupported",
      );
    } else if (capabilities.streaming === "unknown") {
      unknownCapabilities.push("streaming");
      pushWarning(
        "未确认该中转/自定义目标的流式兼容性，建议先执行连通性测试",
        "settingsPages:modelManagement.routePreflight.warnings.streamingUnknown",
      );
    }
  }

  if (req.toolCalling) {
    if (capabilities.toolCalling === "unsupported") {
      pushBlocking(
        "当前模型不支持工具调用",
        "settingsPages:modelManagement.routePreflight.issues.toolCallingUnsupported",
      );
    } else if (capabilities.toolCalling === "unknown") {
      unknownCapabilities.push("toolCalling");
      pushWarning(
        "当前模型工具调用能力未知",
        "settingsPages:modelManagement.routePreflight.warnings.toolCallingUnknown",
      );
    }
  }

  if (typeof req.minContextWindow === "number" && req.minContextWindow > 0) {
    if (capabilities.contextWindow === null) {
      unknownCapabilities.push("contextWindow");
      pushWarning(
        `上下文窗口长度未知，无法保证满足 ${req.minContextWindow} tokens 需求`,
        "settingsPages:modelManagement.routePreflight.warnings.contextWindowUnknown",
        { required: req.minContextWindow },
      );
    } else if (capabilities.contextWindow < req.minContextWindow) {
      pushBlocking(
        `上下文窗口不足：模型上限 ${capabilities.contextWindow} < 任务需求 ${req.minContextWindow}`,
        "settingsPages:modelManagement.routePreflight.issues.contextWindowInsufficient",
        { limit: capabilities.contextWindow, required: req.minContextWindow },
      );
    }
  }

  if (typeof req.minOutputTokens === "number" && req.minOutputTokens > 0) {
    if (capabilities.maxOutputTokens === null) {
      unknownCapabilities.push("maxOutputTokens");
      pushWarning(
        `最大输出额度未知，无法保证满足 ${req.minOutputTokens} tokens 需求`,
        "settingsPages:modelManagement.routePreflight.warnings.maxOutputTokensUnknown",
        { required: req.minOutputTokens },
      );
    } else if (capabilities.maxOutputTokens < req.minOutputTokens) {
      pushWarning(
        `模型最大输出额度（${capabilities.maxOutputTokens}）低于推荐值（${req.minOutputTokens}），可能触发分片或续写`,
        "settingsPages:modelManagement.routePreflight.warnings.maxOutputTokensBelowRecommended",
        { limit: capabilities.maxOutputTokens, recommended: req.minOutputTokens },
      );
    }
  }

  return {
    compatible: blockingIssues.length === 0,
    blockingIssues,
    warnings,
    blockingIssueUiMessages,
    warningUiMessages,
    unknownCapabilities,
    capabilities,
  };
}

/**
 * Builds an auditable summary of the effective model runtime configuration (#605, #620, #738).
 */
export function buildEffectiveModelConfigSummary(input: {
  taskType: string;
  provider: LLMProvider;
  model: string;
  baseURL?: string;
  requestProtocol?: ProviderRequestProtocol | "auto";
  authMode?: ProviderAuthMode;
  explicitMaxTokens?: number | null;
  routeMaxTokens?: number | null;
  effectiveMaxTokensOverride?: number | null;
  budgetSourceOverride?: EffectiveModelConfigSummary["budgetSource"];
  providerDefaultLimitNote?: string | null;
  temperature?: number | null;
  fallbackEnabled?: boolean;
  fallbackUsed?: boolean;
  fallbackScope?: EffectiveModelConfigSummary["fallbackScope"];
  fallbackTarget?: { provider: LLMProvider; model: string } | null;
  fallbackReason?: string | null;
}): EffectiveModelConfigSummary {
  const capabilities = resolveModelCapabilities({
    provider: input.provider,
    model: input.model,
    baseURL: input.baseURL,
    requestProtocol: input.requestProtocol,
  });
  const capacity = resolveModelCapacitySummary({
    provider: input.provider,
    model: input.model,
    baseURL: input.baseURL,
    requestProtocol: input.requestProtocol,
  });

  let budgetSource: EffectiveModelConfigSummary["budgetSource"] = "unknown";
  let effectiveMaxTokens: number | null = null;
  if (input.budgetSourceOverride) {
    budgetSource = input.budgetSourceOverride;
    effectiveMaxTokens = input.effectiveMaxTokensOverride ?? null;
  } else if (typeof input.explicitMaxTokens === "number" && input.explicitMaxTokens > 0) {
    budgetSource = "explicit_request";
    effectiveMaxTokens = input.explicitMaxTokens;
    if (typeof capabilities.maxOutputTokens === "number" && capabilities.maxOutputTokens > 0 && effectiveMaxTokens > capabilities.maxOutputTokens) {
      effectiveMaxTokens = capabilities.maxOutputTokens;
      budgetSource = "endpoint_cap";
    }
  } else if (typeof input.routeMaxTokens === "number" && input.routeMaxTokens > 0) {
    budgetSource = "saved_task_route";
    effectiveMaxTokens = input.routeMaxTokens;
    if (typeof capabilities.maxOutputTokens === "number" && capabilities.maxOutputTokens > 0 && effectiveMaxTokens > capabilities.maxOutputTokens) {
      effectiveMaxTokens = capabilities.maxOutputTokens;
      budgetSource = "endpoint_cap";
    }
  } else if (typeof capabilities.maxOutputTokens === "number" && capabilities.maxOutputTokens > 0) {
    budgetSource = "model_default";
    effectiveMaxTokens = capabilities.maxOutputTokens;
  }

  return {
    taskType: input.taskType,
    provider: input.provider,
    model: input.model,
    requestProtocol: input.requestProtocol ?? "auto",
    authMode: input.authMode ?? (input.provider === "anthropic" ? "x-api-key" : input.provider === "ollama" ? "none" : "bearer"),
    budgetSource,
    effectiveMaxTokens,
    temperature: input.temperature ?? null,
    capabilitySource: capabilities.capabilitySource,
    contextWindow: capacity.contextWindow.value,
    contextWindowSource: capacity.contextWindow.source,
    maxOutputTokens: capacity.maxOutputTokens.value,
    maxOutputTokensSource: capacity.maxOutputTokens.source,
    fallbackEnabled: Boolean(input.fallbackEnabled),
    fallbackUsed: Boolean(input.fallbackUsed),
    ...(input.fallbackScope !== undefined ? { fallbackScope: input.fallbackScope } : {}),
    fallbackTarget: input.fallbackTarget ?? null,
    fallbackReason: input.fallbackReason ?? null,
    ...(input.providerDefaultLimitNote !== undefined ? { providerDefaultLimitNote: input.providerDefaultLimitNote } : {}),
  };
}

/**
 * Unified, opt-in (default disabled) route-level fallback health registry with cooldown (#618, #549).
 */
export class RouteFallbackHealthRegistry extends TargetHealthRegistry {
  override recordFailure(
    target: { provider: LLMProvider; model: string },
    policy: Pick<RouteFallbackPolicy, "cooldownMs" | "failureThreshold">,
    reason: string,
    nowMs = Date.now(),
    options?: TargetFailureRecordOptions,
  ): void {
    super.recordFailure(target, policy, reason, nowMs, options);
  }

  /**
   * Selects the active target respecting explicit primary choice vs opt-in fallback chain.
   * When `policy.enabled === false` (default), ALWAYS returns primary without silently switching!
   */
  selectTarget(
    primary: RouteFallbackCandidate,
    policy?: RouteFallbackPolicy | null,
    nowMs = Date.now(),
  ): {
    target: RouteFallbackCandidate;
    usedFallback: boolean;
    reason: string | null;
  } {
    if (!policy || !policy.enabled) {
      return {
        target: primary,
        usedFallback: false,
        reason: null,
      };
    }

    if (!this.isCoolingDown(primary, nowMs)) {
      return {
        target: primary,
        usedFallback: false,
        reason: null,
      };
    }

    for (const candidate of policy.candidates) {
      if (!this.isCoolingDown(candidate, nowMs)) {
        const primaryState = this.getState(primary, nowMs);
        return {
          target: candidate,
          usedFallback: true,
          reason: `主目标 ${primary.provider}/${primary.model} 冷却中（${primaryState?.lastError ?? "连续失败"}），已按授权降级链切换至 ${candidate.provider}/${candidate.model}`,
        };
      }
    }

    // All candidates cooling down: return primary so caller observes real error rather than hiding failure
    return {
      target: primary,
      usedFallback: false,
      reason: "主目标与全部备用目标均处于冷却期，回落主目标执行探测",
    };
  }
}

export interface FallbackCandidateFilterRequirements extends ModelCapabilityRequirement {
  requiredStructuredMode?: StructuredMode | null;
  requireThinkingToggle?: boolean;
}

/**
 * Stage 2 capability-profile filtering for fallback candidates (#618).
 * Reuses the exact same `checkModelRouteCompatibility` rule as #607 preflight
 * together with compatibility store fields (`structuredModes`, `failedModes`,
 * `thinkingToggle`, `maxContext`, `maxOutputTokens`).
 */
export function filterCompatibleFallbackCandidates<
  T extends RouteFallbackCandidate & {
    requestProtocol?: ProviderRequestProtocol | "auto";
    structuredResponseFormat?: string;
  },
>(
  candidates: readonly T[],
  requirements: FallbackCandidateFilterRequirements = {},
): {
  compatible: T[];
  skipped: Array<{ candidate: T; reasons: string[] }>;
} {
  const compatible: T[] = [];
  const skipped: Array<{ candidate: T; reasons: string[] }> = [];

  for (const candidate of candidates) {
    const reasons: string[] = [];
    const preflight = checkModelRouteCompatibility({
      provider: candidate.provider,
      model: candidate.model,
      baseURL: candidate.baseURL,
      requestProtocol: candidate.requestProtocol,
      requirements,
    });
    if (!preflight.compatible) {
      reasons.push(...preflight.blockingIssues);
    }

    const compatProfile = resolveCapability({
      provider: candidate.provider,
      model: candidate.model,
      baseURL: candidate.baseURL,
      requestProtocol: candidate.requestProtocol,
    });
    if (
      typeof requirements.minContextWindow === "number"
      && requirements.minContextWindow > 0
      && compatProfile.maxContext != null
      && compatProfile.maxContext < requirements.minContextWindow
    ) {
      reasons.push(`兼容性画像上下文上限（${compatProfile.maxContext}）低于需求（${requirements.minContextWindow}）`);
    }
    if (
      typeof requirements.minOutputTokens === "number"
      && requirements.minOutputTokens > 0
      && compatProfile.maxOutputTokens != null
      && compatProfile.maxOutputTokens < requirements.minOutputTokens
    ) {
      reasons.push(`兼容性画像最大输出上限（${compatProfile.maxOutputTokens}）低于需求（${requirements.minOutputTokens}）`);
    }
    if (requirements.requireThinkingToggle && !compatProfile.thinkingToggle.supported) {
      reasons.push(`模型 ${candidate.provider}/${candidate.model} 不支持思考开关控制`);
    }
    if (requirements.structuredOutput && requirements.requiredStructuredMode) {
      const mode = requirements.requiredStructuredMode;
      if (compatProfile.failedModes.includes(mode)) {
        reasons.push(`模型 ${candidate.provider}/${candidate.model} 的 ${mode} 结构化模式已记录失败`);
      } else if (requirements.strictJsonSchema && !compatProfile.structuredModes.includes(mode)) {
        reasons.push(`模型 ${candidate.provider}/${candidate.model} 的能力画像不支持 ${mode}`);
      }
    }
    if (requirements.structuredOutput) {
      const usableModes = compatProfile.structuredModes.filter((mode) => !compatProfile.failedModes.includes(mode));
      if (usableModes.length === 0) {
        reasons.push(`模型 ${candidate.provider}/${candidate.model} 无可用结构化输出模式`);
      }
    }

    if (reasons.length > 0) {
      skipped.push({ candidate, reasons: [...new Set(reasons)] });
    } else {
      compatible.push(candidate);
    }
  }

  return { compatible, skipped };
}

export function classifyVisionSupport(capabilities: ModelCapabilities): CapabilitySupportState {
  if (capabilities.modalities.includes("image")) {
    return "supported";
  }
  if (capabilities.capabilitySource === "unknown" || capabilities.unknownFields.includes("modalities")) {
    return "unknown";
  }
  return "unsupported";
}

export const routeFallbackHealthRegistry = new RouteFallbackHealthRegistry();
