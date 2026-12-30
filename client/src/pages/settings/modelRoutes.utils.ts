import type {
  APIKeyStatus,
  ModelRouteConnectivityStatus,
  ModelRoutesResponse,
} from "@/api/settings";
import type { ReasoningEffort } from "@ai-novel/shared/types/llm";
import type {
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
  ModelRouteTaskType,
} from "@ai-novel/shared/types/novel";

export interface RouteDraft {
  provider: string;
  model: string;
  temperature: string;
  maxTokens: string;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | "";
}

export interface StructuredFallbackDraft extends RouteDraft {
  enabled: boolean;
  retryCount: string;
}

export type ConnectivityState = "idle" | "checking" | "healthy" | "failed";
type SavedModelRoute = ModelRoutesResponse["routes"][number];

export interface RouteSavePayload {
  taskType: ModelRouteTaskType;
  provider: string;
  model: string;
  temperature?: number;
  maxTokens?: number | null;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort?: ReasoningEffort | null;
}

export function getProviderConfig(providerConfigs: APIKeyStatus[], provider: string) {
  return providerConfigs.find((item) => item.provider === provider);
}

export function getProviderDisplayName(providerConfigs: APIKeyStatus[], provider: string): string {
  const config = getProviderConfig(providerConfigs, provider);
  return config?.displayName ?? config?.name ?? provider;
}

export function getPreferredModel(config: APIKeyStatus | undefined): string {
  return config?.currentModel || config?.models?.[0] || "";
}

export function getModelOptions(providerConfigs: APIKeyStatus[], provider: string, currentModel: string): string[] {
  const config = getProviderConfig(providerConfigs, provider);
  const models = config?.models ?? [];
  return [...new Set([currentModel, ...models].filter(Boolean))];
}

export function resolveEffectiveRouteProtocol(
  requestProtocol: ModelRouteRequestProtocol,
  providerConfig?: Pick<APIKeyStatus, "provider" | "requestProtocol">,
  provider?: string,
): ModelRouteRequestProtocol {
  if (requestProtocol !== "auto") {
    return requestProtocol;
  }
  if (providerConfig?.requestProtocol) {
    return providerConfig.requestProtocol;
  }
  return (providerConfig?.provider ?? provider) === "anthropic" ? "anthropic" : "auto";
}

export function getStructuredResponseFormatOptions(
  requestProtocol: ModelRouteRequestProtocol,
  providerConfig?: Pick<APIKeyStatus, "provider" | "requestProtocol">,
  provider?: string,
): ModelRouteStructuredResponseFormat[] {
  const effectiveProtocol = resolveEffectiveRouteProtocol(requestProtocol, providerConfig, provider);
  return effectiveProtocol === "anthropic"
    ? ["prompt_json"]
    : ["auto", "json_schema", "json_object", "tool_calling", "prompt_json"];
}

export function parseTemperature(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 2 ? parsed : undefined;
}

export function parseMaxTokens(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

export function validateRouteDraft(draft: RouteDraft): Partial<Record<"temperature" | "maxTokens", true>> {
  const errors: Partial<Record<"temperature" | "maxTokens", true>> = {};
  if (draft.temperature.trim() && parseTemperature(draft.temperature) === undefined) errors.temperature = true;
  if (draft.maxTokens.trim() && parseMaxTokens(draft.maxTokens) === undefined) errors.maxTokens = true;
  return errors;
}

export function routeDraftHasErrors(draft: RouteDraft): boolean {
  return Object.keys(validateRouteDraft(draft)).length > 0;
}

export function parseStructuredRetryCount(value: string, fallback = 1): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(3, Math.max(0, Math.floor(parsed)));
}

export function buildRouteSavePayload(
  taskType: ModelRouteTaskType,
  draft: RouteDraft,
  defaultTemperature?: number,
): RouteSavePayload {
  return {
    taskType,
    provider: draft.provider,
    model: draft.model,
    temperature: parseTemperature(draft.temperature) ?? defaultTemperature,
    maxTokens: parseMaxTokens(draft.maxTokens),
    requestProtocol: draft.requestProtocol,
    structuredResponseFormat: draft.structuredResponseFormat,
    reasoningEffort: draft.reasoningEffort || null,
  };
}

export function isSameRouteDraft(
  draft: RouteDraft,
  route: SavedModelRoute | undefined,
  defaultTemperature = route?.temperature ?? 0.7,
): boolean {
  if (!route) {
    return false;
  }
  return draft.provider === route.provider
    && draft.model.trim() === route.model
    && (parseTemperature(draft.temperature) ?? defaultTemperature) === route.temperature
    && (parseMaxTokens(draft.maxTokens) ?? null) === (route.maxTokens ?? null)
    && draft.requestProtocol === route.requestProtocol
    && draft.structuredResponseFormat === route.structuredResponseFormat
    && (draft.reasoningEffort || null) === (route.reasoningEffort ?? null);
}

export function resolveConnectivityState(
  status: ModelRouteConnectivityStatus | undefined,
  checking: boolean,
): ConnectivityState {
  if (checking) {
    return "checking";
  }
  if (!status) {
    return "idle";
  }
  if ((status.plain && !status.plain.ok) || (status.structured && !status.structured.ok)) {
    return "failed";
  }
  if (status.plain?.ok || status.structured?.ok) {
    return "healthy";
  }
  return "idle";
}

export {formatStructuredStatus,formatConnectivityStatus} from "./models/routes/index.ts";
