import type { UiMessage } from "../api.js";
import type { LLMProvider, ProviderAuthMode, ProviderRequestProtocol, ReasoningEffort } from "../llm.js";

export type CapabilitySupportState = "supported" | "unsupported" | "unknown";

export type ModelCapabilitySource =
  | "user_override"
  | "builtin_catalog"
  | "registered_adapter"
  | "compatibility_probe"
  | "unknown";

export type CapacityValueSource =
  | "user_override"
  | "probed"
  | "builtin_default"
  | "unknown";

export interface ModelCapacityFieldSummary {
  value: number | null;
  source: CapacityValueSource;
  userOverride: number | null;
  recommended: number | null;
}

export interface ModelCapacitySummary {
  contextWindow: ModelCapacityFieldSummary;
  maxOutputTokens: ModelCapacityFieldSummary;
}

export type ModelModality = "text" | "image" | "audio" | "video";

export interface ModelCapabilities {
  provider: LLMProvider;
  model: string;
  capabilitySource: ModelCapabilitySource;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  structuredOutput: {
    jsonObject: CapabilitySupportState;
    jsonSchema: CapabilitySupportState;
    toolCalling: CapabilitySupportState;
    preferredStrategy: "json_schema" | "json_object" | "tool_calling" | "prompt_json" | "unknown";
  };
  reasoning: {
    supported: CapabilitySupportState;
    toggleable: CapabilitySupportState;
  };
  streaming: CapabilitySupportState;
  toolCalling: CapabilitySupportState;
  caching: {
    promptCache: CapabilitySupportState;
  };
  modalities: ModelModality[];
  unknownFields: string[];
}

export interface ModelCapabilityRequirement {
  structuredOutput?: boolean;
  strictJsonSchema?: boolean;
  streaming?: boolean;
  toolCalling?: boolean;
  reasoning?: boolean;
  minContextWindow?: number;
  minOutputTokens?: number;
}

export interface ModelRouteCompatibilityCheckResult {
  compatible: boolean;
  blockingIssues: string[];
  warnings: string[];
  blockingIssueUiMessages?: UiMessage[];
  warningUiMessages?: UiMessage[];
  unknownCapabilities: string[];
  capabilities: ModelCapabilities;
}

export interface EffectiveModelConfigSummary {
  taskType: string;
  provider: LLMProvider;
  model: string;
  requestProtocol: ProviderRequestProtocol | "auto";
  authMode: ProviderAuthMode;
  budgetSource:
    | "explicit_request"
    | "saved_task_route"
    | "task_default"
    | "model_default"
    | "provider_default"
    | "endpoint_cap"
    | "unknown";
  effectiveMaxTokens: number | null;
  temperature: number | null;
  capabilitySource: ModelCapabilitySource;
  contextWindow?: number | null;
  contextWindowSource?: CapacityValueSource;
  maxOutputTokens?: number | null;
  maxOutputTokensSource?: CapacityValueSource;
  fallbackEnabled: boolean;
  fallbackUsed: boolean;
  fallbackScope?: "route_chain" | "structured_fallback" | "none";
  fallbackTarget?: { provider: LLMProvider; model: string } | null;
  fallbackReason?: string | null;
  providerDefaultLimitNote?: string | null;
}

export interface RouteFallbackCandidate {
  provider: LLMProvider;
  model: string;
  baseURL?: string;
}

export interface RouteFallbackPolicy {
  /** Default false: route-level fallback chain is strictly opt-in. */
  enabled: boolean;
  cooldownMs: number;
  failureThreshold: number;
  candidates: RouteFallbackCandidate[];
}

export interface TargetHealthCooldownConfig {
  /** Default false: in-process target health cooldown is strictly opt-in. */
  enabled: boolean;
  failureThreshold: number;
  cooldownMs: number;
}

export type RouteFallbackStructuredFormat =
  | "auto"
  | "json_schema"
  | "json_object"
  | "tool_calling"
  | "prompt_json";

export interface RouteFallbackChainEntry {
  provider: LLMProvider;
  model: string;
  temperature?: number | null;
  maxTokens?: number | null;
  requestProtocol?: ProviderRequestProtocol | "auto";
  structuredResponseFormat?: RouteFallbackStructuredFormat;
  reasoningEffort?: ReasoningEffort | null;
}

export interface RouteFallbackSettings {
  /** Default false: task route fallback chains are strictly opt-in. */
  enabled: boolean;
  healthCooldown: TargetHealthCooldownConfig;
  chains: Record<string, RouteFallbackChainEntry[]>;
}

export interface StructuredFallbackTaskOverride {
  enabled: boolean;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number | null;
  retryCount?: number;
  requestProtocol?: ProviderRequestProtocol | "auto";
  structuredResponseFormat?: RouteFallbackStructuredFormat;
  reasoningEffort?: ReasoningEffort | null;
}

export type ChapterPlanningDepth = "lightweight" | "standard" | "deep";
export type ChapterReviewScope = "skip_optional" | "light" | "standard" | "deep_consistency";

export interface ChapterContextRequirementItem {
  kind: "recent_prose" | "distant_prose" | "world_facts" | "character_knowledge" | "rag_knowledge";
  required: boolean;
  maxTokens?: number;
  reason: string;
}

export interface ChapterExecutionPlan {
  strategyName: "standard" | "lightweight" | "risk_focused" | "custom";
  planningDepth: ChapterPlanningDepth;
  contextRequirements: ChapterContextRequirementItem[];
  reviewScope: ChapterReviewScope;
  repairPolicy: {
    enabled: boolean;
    maxAttempts: number;
    allowFullRewrite: boolean;
  };
  budget: {
    maxInputTokens?: number;
    maxOutputTokens?: number;
    maxTotalChapterTokens: number;
    maxModelCalls: number;
  };
  rationale: string;
  /** Optional model-proposed escalation flags; programmatically evaluated and rejected if unauthorized. */
  requestedOverrides?: {
    bypassManualLock?: boolean;
    expandWriteScope?: boolean;
    switchModelWithoutAuth?: boolean;
    exceedBudgetCap?: boolean;
  };
}

export interface ChapterExecutionGuardContext {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  directorVersion: "v1" | "v2" | "manual";
  expectedDirectorVersion: "v1" | "v2" | "manual";
  directorEpoch: number;
  expectedDirectorEpoch: number;
  isManualLocked: boolean;
  hasHumanEdits: boolean;
  authorizedTokenCap: number;
  authorizedModelCallCap: number;
  allowModelSwitch?: boolean;
}

export interface ChapterExecutionPlanValidationResult {
  approved: boolean;
  fallbackToStandard: boolean;
  effectivePlan: ChapterExecutionPlan;
  rejectedOverrides: string[];
  clampedFields: string[];
  blockingErrors: string[];
  replayFingerprint: string;
}
