import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import type {
  BugFeedbackSubmitInput,
  BugFeedbackSubmitResult,
  DiagnosticsStatusSnapshot,
  OneShotDiagnosticSendInput,
  OneShotDiagnosticSendResult,
} from "@ai-novel/shared/diagnostics";
import type {
  DirectorAutoApprovalPreferenceSettings,
} from "@ai-novel/shared/types/autoDirectorApproval";
import type { DirectorIssuePolicy } from "@ai-novel/shared/types/directorIssue";
import type {DirectorChapterBudgetSettings} from "@ai-novel/shared/types/director/chapterBudget";

import type {
  LLMProvider,
  ProviderAuthMode,
  ProviderRequestProtocol,
  ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import type {
  EffectiveModelConfigSummary,
  EffectiveModelRoute,
  ModelRouteCompatibilityCheckResult,
  ModelRouteConfig,
  ModelRoutePreset,
  ModelRoutePresetStructuredFallback,
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
  ModelRouteTaskType,
} from "@ai-novel/shared/types/novel";
import type {
  RouteFallbackChainEntry,
  RouteFallbackSettings,
  StructuredFallbackTaskOverride,
  TargetHealthCooldownConfig,
} from "@ai-novel/shared/types/novel/executionPlan";
import { apiClient } from "./client";

export async function getModelProxySettings() {
  return (await apiClient.get<ApiResponse<{ proxyUrl: string }>>("/settings/model-proxy")).data;
}

export async function saveModelProxySettings(proxyUrl: string) {
  return (await apiClient.put<ApiResponse<{ proxyUrl: string }>>("/settings/model-proxy", { proxyUrl })).data;
}

export async function getDiagnosticsStatus() {
  return (await apiClient.get<ApiResponse<DiagnosticsStatusSnapshot>>("/diagnostics/status")).data;
}

export async function setDesktopTelemetryEnabled(enabled: boolean) {
  return (await apiClient.put<ApiResponse<DiagnosticsStatusSnapshot>>("/diagnostics/telemetry", { enabled })).data;
}

export async function exportDiagnosticsReport() {
  const response = await apiClient.get<string>("/diagnostics/export", {
    responseType: "text",
  });
  return response.data;
}

export async function sendOneShotDiagnostic(payload: OneShotDiagnosticSendInput = {}) {
  return (await apiClient.post<ApiResponse<OneShotDiagnosticSendResult>>(
    "/diagnostics/send-once",
    payload,
    { errorPresentation: "inline" },
  )).data;
}

export async function submitBugFeedback(payload: BugFeedbackSubmitInput) {
  return (await apiClient.post<ApiResponse<BugFeedbackSubmitResult>>(
    "/diagnostics/feedback",
    payload,
    { errorPresentation: "inline" },
  )).data;
}

export async function getDirectorChapterBudgetSettings() {
  return (await apiClient.get<ApiResponse<DirectorChapterBudgetSettings>>("/settings/auto-director/chapter-budget")).data;
}

export async function saveDirectorChapterBudgetSettings(payload: DirectorChapterBudgetSettings) {
  return (await apiClient.put<ApiResponse<DirectorChapterBudgetSettings>>("/settings/auto-director/chapter-budget", payload)).data;
}

export type EmbeddingProvider = LLMProvider;

export interface APIKeyStatus {
  agentEfforts?: Record<string, string[]>;
  provider: LLMProvider;
  kind: "builtin" | "custom";
  name: string;
  displayName?: string;
  currentModel: string;
  currentImageModel: string | null;
  currentBaseURL: string;
  currentAuthMode: ProviderAuthMode;
  requestProtocol: ProviderRequestProtocol;
  models: string[];
  imageModels: string[];
  defaultModel: string;
  defaultImageModel: string | null;
  defaultBaseURL: string;
  requiresApiKey: boolean;
  hasApiKey?: boolean;
  isConfigured: boolean;
  isActive: boolean;
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort | null;
  supportsReasoningEffort: boolean;
  hiddenModels: string[];
  concurrencyLimit: number;
  requestIntervalMs: number;
  supportsImageGeneration: boolean;
}

export type ProviderBalanceStatusKind = "available" | "missing_api_key" | "unsupported" | "error";

export interface ProviderBalanceStatus {
  provider: LLMProvider;
  status: ProviderBalanceStatusKind;
  supported: boolean;
  canRefresh: boolean;
  source: "provider_api" | "aliyun_account" | "none";
  currency: string | null;
  availableBalance: number | null;
  totalBalance: number | null;
  cashBalance: number | null;
  voucherBalance: number | null;
  chargeBalance: number | null;
  toppedUpBalance: number | null;
  grantedBalance: number | null;
  fetchedAt: string;
  message: string;
  uiMessage?: UiMessage;
  error: string | null;
  errorUiMessage?: UiMessage;
}

export interface RagProviderStatus {
  baseURL?: string;
  provider: EmbeddingProvider;
  name: string;
  isConfigured: boolean;
  isActive: boolean;
}

export interface RagEmbeddingModelStatus {
  provider: EmbeddingProvider;
  name: string;
  models: string[];
  defaultModel: string;
  isConfigured: boolean;
  isActive: boolean;
  source: "remote" | "fallback";
}

export interface RagSettingsStatus {
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
  collectionVersion: number;
  collectionMode: "auto" | "manual";
  collectionName: string;
  collectionTag: string;
  autoReindexOnChange: boolean;
  embeddingBatchSize: number;
  embeddingTimeoutMs: number;
  embeddingMaxRetries: number;
  embeddingRetryBaseMs: number;
  embeddingConcurrency: number;
  enabled: boolean;
  qdrantUrl: string;
  qdrantApiKeyConfigured: boolean;
  qdrantTimeoutMs: number;
  qdrantUpsertMaxBytes: number;
  qdrantUpsertConcurrency: number;
  chunkSize: number;
  chunkOverlap: number;
  vectorCandidates: number;
  keywordCandidates: number;
  finalTopK: number;
  workerPollMs: number;
  workerMaxAttempts: number;
  workerRetryBaseMs: number;
  httpTimeoutMs: number;
  suggestedCollectionName: string;
  reindexQueuedCount?: number;
  providers: RagProviderStatus[];
}

export interface StyleEngineRuntimeSettingsStatus {
  styleExtractionTimeoutMs: number;
  defaultStyleExtractionTimeoutMs: number;
  minStyleExtractionTimeoutMs: number;
  maxStyleExtractionTimeoutMs: number;
}

export interface WorldGenerationTimeoutSettings {
  timeoutMs: number;
  defaultTimeoutMs: number;
  minTimeoutMs: number;
  maxTimeoutMs: number;
}

export interface LLMSelectionSettings {
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens?: number;
}

export interface ModelRoutesResponse {
  useProviderDefaultOutputLimit: boolean;
  taskTypes: ModelRouteTaskType[];
  routes: Array<{
    taskType: string;
    provider: string;
    model: string;
    temperature: number;
    maxTokens: number | null;
    requestProtocol: ModelRouteRequestProtocol;
    structuredResponseFormat: ModelRouteStructuredResponseFormat;
    reasoningEffort?: ReasoningEffort | null;
  }>;
  effectiveRoutes?: EffectiveModelRoute[];
}

export interface ModelRouteConnectivityStatus {
  testedProtocol: ModelRouteRequestProtocol;
  testedFormat: ModelRouteStructuredResponseFormat;
  testedReasoningEffort?: ReasoningEffort | null;
  recommendation: { requestProtocol: ModelRouteRequestProtocol; structuredResponseFormat: ModelRouteStructuredResponseFormat } | null;
  taskType: ModelRouteTaskType;
  provider: string;
  model: string;
  ok: boolean;
  latency: number | null;
  error: string | null;
  errorUiMessage?: UiMessage | null;
  requestProtocol: ModelRouteRequestProtocol | null;
  recommendedProtocol?: ProviderRequestProtocol | null;
  protocolMismatch?: boolean;
  configuredProtocolError?: string | null;
  plain: {
    ok: boolean;
    latency: number | null;
    error: string | null;
    errorUiMessage?: UiMessage | null;
    requestProtocol: ModelRouteRequestProtocol | null;
  } | null;
  structured: {
    ok: boolean;
    latency: number | null;
    error: string | null;
    errorUiMessage?: UiMessage | null;
    requestProtocol: ModelRouteRequestProtocol | null;
    strategy: string | null;
    reasoningForcedOff: boolean;
    fallbackAvailable: boolean;
    fallbackUsed: boolean;
    errorCategory: string | null;
    nativeJsonObject: boolean;
    nativeJsonSchema: boolean;
    profileFamily: string | null;
  } | null;
}

export interface ModelRouteConnectivityResponse {
  testedAt: string;
  statuses: ModelRouteConnectivityStatus[];
}

export interface StructuredFallbackSettings {
  enabled: boolean;
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens: number | null;
  retryCount: number;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | null;
  overrides?: Record<string, StructuredFallbackTaskOverride>;
  healthCooldown?: TargetHealthCooldownConfig;
}

export type SaveStructuredFallbackPayload = Omit<Partial<StructuredFallbackSettings>, "overrides" | "healthCooldown"> & {
  overrides?: Record<string, StructuredFallbackTaskOverride | null>;
  healthCooldown?: Partial<TargetHealthCooldownConfig>;
};

export interface TargetHealthSnapshot {
  provider: string;
  model: string;
  consecutiveFailures: number;
  coolingDown: boolean;
  cooldownUntilMs: number;
  remainingCooldownMs: number;
  lastError?: string;
  lastFailureReason?: string | null;
}

export interface RouteFallbackSettingsResponse extends RouteFallbackSettings {
  coolingDownTargets: TargetHealthSnapshot[];
}

export type SaveRouteFallbackPayload = {
  enabled?: boolean;
  healthCooldown?: Partial<TargetHealthCooldownConfig>;
  chains?: Record<string, RouteFallbackChainEntry[]>;
};

export interface AutoDirectorChannelConfig {
  secret?: string;
  webhookUrl: string;
  callbackToken: string;
  operatorMapJson: string;
  eventTypes: string[];
}

export interface FeishuChannelConfig {
  enabled: boolean;
  appId: string;
  appSecret: string;
  receiveId: string;
  receiveIdType: "chat_id" | "open_id" | "user_id";
  domain: "feishu" | "lark";
  operatorMapJson: string;
  eventTypes: string[];
}

export interface AutoDirectorChannelSettings {
  baseUrl: string;
  dingtalk: AutoDirectorChannelConfig;
  wecom: AutoDirectorChannelConfig;
  feishu: FeishuChannelConfig;
}

export interface PendingReviewAutoPromotionSettings {
  enabled: boolean;
  baselineAt: string | null;
  acknowledgementText: string;
}

export async function getAPIKeySettings() {
  const { data } = await apiClient.get<ApiResponse<APIKeyStatus[]>>("/settings/api-keys");
  return data;
}

export async function getProviderBalances() {
  const { data } = await apiClient.get<ApiResponse<ProviderBalanceStatus[]>>("/settings/api-keys/balances");
  return data;
}

export async function refreshProviderBalance(provider: LLMProvider) {
  const { data } = await apiClient.post<ApiResponse<ProviderBalanceStatus>>(`/settings/api-keys/${provider}/refresh-balance`);
  return data;
}

export async function getRagSettings() {
  const { data } = await apiClient.get<ApiResponse<RagSettingsStatus>>("/settings/rag");
  return data;
}

export async function saveRagSettings(payload: {
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
  /** Credentials here configure only the selected embedding connection. */
  embeddingApiKey?: string;
  embeddingBaseURL?: string;
  collectionMode: "auto" | "manual";
  collectionName: string;
  collectionTag: string;
  autoReindexOnChange: boolean;
  embeddingBatchSize: number;
  embeddingTimeoutMs: number;
  embeddingMaxRetries: number;
  embeddingRetryBaseMs: number;
  embeddingConcurrency: number;
  enabled: boolean;
  qdrantUrl: string;
  qdrantApiKey?: string;
  clearQdrantApiKey?: boolean;
  qdrantTimeoutMs: number;
  qdrantUpsertMaxBytes: number;
  qdrantUpsertConcurrency: number;
  chunkSize: number;
  chunkOverlap: number;
  vectorCandidates: number;
  keywordCandidates: number;
  finalTopK: number;
  workerPollMs: number;
  workerMaxAttempts: number;
  workerRetryBaseMs: number;
  httpTimeoutMs: number;
}) {
  const { data } = await apiClient.put<
    ApiResponse<
      Pick<
        RagSettingsStatus,
        | "embeddingProvider"
        | "embeddingModel"
        | "collectionVersion"
        | "collectionMode"
        | "collectionName"
        | "collectionTag"
        | "autoReindexOnChange"
        | "embeddingBatchSize"
        | "embeddingTimeoutMs"
        | "embeddingMaxRetries"
        | "embeddingRetryBaseMs"
        | "embeddingConcurrency"
        | "enabled"
        | "qdrantUrl"
        | "qdrantApiKeyConfigured"
        | "qdrantTimeoutMs"
        | "qdrantUpsertMaxBytes"
        | "qdrantUpsertConcurrency"
        | "chunkSize"
        | "chunkOverlap"
        | "vectorCandidates"
        | "keywordCandidates"
        | "finalTopK"
        | "workerPollMs"
        | "workerMaxAttempts"
        | "workerRetryBaseMs"
        | "httpTimeoutMs"
        | "suggestedCollectionName"
        | "reindexQueuedCount"
      >
    >
  >("/settings/rag", payload);
  return data;
}

export async function getRagEmbeddingModels(provider: EmbeddingProvider) {
  const { data } = await apiClient.get<ApiResponse<RagEmbeddingModelStatus>>(
    `/settings/rag/models/${encodeURIComponent(provider)}`,
  );
  return data;
}

export async function getStyleEngineRuntimeSettings() {
  const { data } = await apiClient.get<ApiResponse<StyleEngineRuntimeSettingsStatus>>("/settings/style-engine-runtime");
  return data;
}

export async function getLLMSelectionSetting() {
  const { data } = await apiClient.get<ApiResponse<LLMSelectionSettings | null>>("/settings/llm-selection");
  return data;
}

export async function saveLLMSelectionSetting(payload: LLMSelectionSettings) {
  const { data } = await apiClient.put<ApiResponse<LLMSelectionSettings>>("/settings/llm-selection", payload);
  return data;
}

export async function saveStyleEngineRuntimeSettings(payload: {
  styleExtractionTimeoutMs: number;
}) {
  const { data } = await apiClient.put<ApiResponse<StyleEngineRuntimeSettingsStatus>>(
    "/settings/style-engine-runtime",
    payload,
  );
  return data;
}

export async function getWorldGenerationTimeoutSettings() {
  const { data } = await apiClient.get<ApiResponse<WorldGenerationTimeoutSettings>>("/settings/world-generation-timeout");
  return data;
}

export async function saveWorldGenerationTimeoutSettings(payload: { timeoutMs: number }) {
  const { data } = await apiClient.put<ApiResponse<WorldGenerationTimeoutSettings>>(
    "/settings/world-generation-timeout",
    payload,
  );
  return data;
}

export async function saveAPIKeySetting(
  provider: LLMProvider,
  payload: {
    displayName?: string;
    key?: string;
    model?: string;
    imageModel?: string;
    baseURL?: string;
    authMode?: ProviderAuthMode;
    requestProtocol?: ProviderRequestProtocol;
    isActive?: boolean;
    reasoningEnabled?: boolean;
    reasoningEffort?: ReasoningEffort | null;
    hiddenModels?: string[];
    concurrencyLimit?: number;
    requestIntervalMs?: number;
  },
) {
  const { data } = await apiClient.put<
    ApiResponse<{
      provider: string;
      displayName: string | null;
      model: string | null;
      imageModel: string | null;
      baseURL: string | null;
      requestProtocol: ProviderRequestProtocol;
      isActive: boolean;
      reasoningEnabled: boolean;
      reasoningEffort: ReasoningEffort | null;
      supportsReasoningEffort: boolean;
      hiddenModels: string[];
      concurrencyLimit: number;
      requestIntervalMs: number;
      models: string[];
      imageModels: string[];
      supportsImageGeneration: boolean;
    }> & { warnings?: { key: string }[] }
  >(`/settings/api-keys/${provider}`, payload);
  return data;
}

export async function createCustomProvider(payload: {
  name: string;
  key?: string;
  model?: string;
  imageModel?: string;
  baseURL: string;
  authMode?: ProviderAuthMode;
  requestProtocol?: ProviderRequestProtocol;
  isActive?: boolean;
  reasoningEnabled?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  concurrencyLimit?: number;
  requestIntervalMs?: number;
}) {
  const { data } = await apiClient.post<
    ApiResponse<{
      provider: string;
      displayName: string | null;
      model: string | null;
      imageModel: string | null;
      baseURL: string | null;
      requestProtocol: ProviderRequestProtocol;
      isActive: boolean;
      reasoningEnabled: boolean;
      reasoningEffort: ReasoningEffort | null;
      supportsReasoningEffort: boolean;
      hiddenModels: string[];
      concurrencyLimit: number;
      requestIntervalMs: number;
      models: string[];
      imageModels: string[];
      supportsImageGeneration: boolean;
    }>
  >("/settings/custom-providers", payload);
  return data;
}

export async function previewCustomProviderModels(payload: {
  key?: string;
  baseURL: string;
  authMode?: ProviderAuthMode;
  requestProtocol?: ProviderRequestProtocol;
}) {
  const { data } = await apiClient.post<
    ApiResponse<{
      resolvedBaseURL?: string;
      models: string[];
      defaultModel: string;
    }>
  >("/settings/custom-providers/models", payload);
  return data;
}

export async function deleteCustomProvider(provider: LLMProvider) {
  const { data } = await apiClient.delete<ApiResponse<null>>(`/settings/custom-providers/${provider}`);
  return data;
}

export async function refreshProviderModelList(provider: LLMProvider) {
  const { data } = await apiClient.post<
    ApiResponse<{
      provider: string;
      resolvedBaseURL?: string;
      models: string[];
      currentModel: string;
    }>
  >(`/settings/api-keys/${provider}/refresh-models`);
  return data;
}

export async function getLLMProviders() {
  const { data } = await apiClient.get<ApiResponse<Record<string, unknown>>>("/llm/providers");
  return data;
}

export async function getModelRoutes() {
  const { data } = await apiClient.get<ApiResponse<ModelRoutesResponse>>("/llm/model-routes");
  return data;
}

export async function saveProviderDefaultOutputLimit(useProviderDefaultOutputLimit: boolean) {
  const { data } = await apiClient.put<ApiResponse<Pick<ModelRoutesResponse, "useProviderDefaultOutputLimit">>>(
    "/llm/model-routes/output-limit", { useProviderDefaultOutputLimit },
  );
  return data;
}

export async function getModelRouteConnectivity() {
  const { data } = await apiClient.get<ApiResponse<ModelRouteConnectivityResponse | null>>("/llm/model-routes/connectivity");
  return data;
}

export async function testModelRouteConnectivity() {
  const { data } = await apiClient.post<ApiResponse<ModelRouteConnectivityResponse>>("/llm/model-routes/connectivity");
  return data;
}

export interface ModelRoutePreflightResponse {
  compatibility: ModelRouteCompatibilityCheckResult;
  effectiveSummary: EffectiveModelConfigSummary;
}

export async function preflightModelRoute(payload: {
  taskType: string;
  provider: LLMProvider;
  model: string;
  baseURL?: string;
  requestProtocol?: ModelRouteRequestProtocol;
  authMode?: ProviderAuthMode;
  structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  maxTokens?: number | null;
  temperature?: number | null;
}) {
  const { data } = await apiClient.post<ApiResponse<ModelRoutePreflightResponse>>("/llm/model-routes/preflight", payload);
  return data;
}

export async function saveModelRoute(payload: Omit<ModelRouteConfig, "temperature"> & { temperature?: number }) {
  const { data } = await apiClient.put<ApiResponse<null>>("/llm/model-routes", payload);
  return data;
}

export async function saveModelRoutes(payload: { routes: Array<Omit<ModelRouteConfig, "temperature"> & { temperature?: number }> }) {
  const { data } = await apiClient.put<ApiResponse<null>>("/llm/model-routes/batch", payload);
  return data;
}

export interface SaveModelRoutePresetPayload {
  id?: string;
  name: string;
  description?: string;
  routes: Array<Omit<ModelRouteConfig, "temperature"> & { temperature?: number }>;
  structuredFallback?: ModelRoutePresetStructuredFallback | null;
  useProviderDefaultOutputLimit?: boolean;
}

export async function getModelRoutePresets() {
  const { data } = await apiClient.get<ApiResponse<ModelRoutePreset[]>>("/llm/model-routes/presets");
  return data;
}

export async function saveModelRoutePreset(payload: SaveModelRoutePresetPayload) {
  const { data } = await apiClient.post<ApiResponse<ModelRoutePreset>>("/llm/model-routes/presets", payload);
  return data;
}

export async function applyModelRoutePreset(id: string, payload?: { includeStructuredFallback?: boolean }) {
  const { data } = await apiClient.post<ApiResponse<{ preset: ModelRoutePreset; appliedCount: number }>>(
    `/llm/model-routes/presets/${encodeURIComponent(id)}/apply`,
    payload ?? {},
  );
  return data;
}

export async function deleteModelRoutePreset(id: string) {
  const { data } = await apiClient.delete<ApiResponse<{ deleted: boolean }>>(
    `/llm/model-routes/presets/${encodeURIComponent(id)}`,
  );
  return data;
}

export async function getStructuredFallbackConfig() {
  const { data } = await apiClient.get<ApiResponse<StructuredFallbackSettings>>("/llm/structured-fallback");
  return data;
}

export async function saveStructuredFallbackConfig(payload: SaveStructuredFallbackPayload) {
  const { data } = await apiClient.put<ApiResponse<StructuredFallbackSettings>>("/llm/structured-fallback", payload);
  return data;
}

export async function getRouteFallbackConfig() {
  const { data } = await apiClient.get<ApiResponse<RouteFallbackSettingsResponse>>("/llm/model-routes/fallback");
  return data;
}

export async function saveRouteFallbackConfig(payload: SaveRouteFallbackPayload) {
  const { data } = await apiClient.put<ApiResponse<RouteFallbackSettingsResponse>>("/llm/model-routes/fallback", payload);
  return data;
}

export async function getAutoDirectorChannelSettings() {
  const { data } = await apiClient.get<ApiResponse<AutoDirectorChannelSettings>>("/settings/auto-director/channels");
  return data;
}

export async function saveAutoDirectorChannelSettings(payload: Partial<AutoDirectorChannelSettings>) {
  const { data } = await apiClient.put<ApiResponse<AutoDirectorChannelSettings>>("/settings/auto-director/channels", payload);
  return data;
}

export async function getAutoDirectorIssuePolicy() {
  const { data } = await apiClient.get<ApiResponse<DirectorIssuePolicy>>(
    "/settings/auto-director/issue-policy",
  );
  return data;
}

export async function saveAutoDirectorIssuePolicy(payload: DirectorIssuePolicy) {
  const { data } = await apiClient.put<ApiResponse<DirectorIssuePolicy>>(
    "/settings/auto-director/issue-policy",
    payload,
  );
  return data;
}

export async function getAutoDirectorApprovalPreferenceSettings() {
  const { data } = await apiClient.get<ApiResponse<DirectorAutoApprovalPreferenceSettings>>(
    "/settings/auto-director/approval-preferences",
  );
  return data;
}

export async function saveAutoDirectorApprovalPreferenceSettings(payload: {
  approvalPointCodes: string[];
}) {
  const { data } = await apiClient.put<ApiResponse<DirectorAutoApprovalPreferenceSettings>>(
    "/settings/auto-director/approval-preferences",
    payload,
  );
  return data;
}

export async function getPendingReviewAutoPromotionSettings() {
  const { data } = await apiClient.get<ApiResponse<PendingReviewAutoPromotionSettings>>(
    "/settings/auto-director/pending-review-auto-promotion",
  );
  return data;
}

export async function savePendingReviewAutoPromotionSettings(payload: {
  enabled: boolean;
  acknowledgedRisks?: boolean;
  confirmationText?: string;
}) {
  const { data } = await apiClient.put<ApiResponse<PendingReviewAutoPromotionSettings>>(
    "/settings/auto-director/pending-review-auto-promotion",
    payload,
  );
  return data;
}

export async function testLLMConnection(payload: {
  provider: LLMProvider;
  apiKey?: string;
  model?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  requestProtocol?: ModelRouteRequestProtocol;
  reasoningEffort?: ReasoningEffort | null;
  probeMode?: "plain" | "structured" | "both";
}) {
  const { data } = await apiClient.post<
    ApiResponse<{
      success: boolean;
      model: string;
      latency: number | null;
      requestProtocol?: ModelRouteRequestProtocol | null;
      testedProtocol?: ModelRouteRequestProtocol | null;
      recommendedProtocol?: ProviderRequestProtocol | null;
      protocolMismatch?: boolean;
      configuredProtocolError?: string | null;
      plain: {
        ok: boolean;
        latency: number | null;
        error: string | null;
        errorUiMessage?: UiMessage | null;
        requestProtocol?: ModelRouteRequestProtocol | null;
      } | null;
      structured: {
        ok: boolean;
        latency: number | null;
        error: string | null;
        errorUiMessage?: UiMessage | null;
        requestProtocol?: ModelRouteRequestProtocol | null;
        strategy: string | null;
        reasoningForcedOff: boolean;
        fallbackAvailable: boolean;
        fallbackUsed: boolean;
        errorCategory: string | null;
        nativeJsonObject: boolean;
        nativeJsonSchema: boolean;
        profileFamily: string | null;
      } | null;
    }>
  >("/llm/test", payload);
  return data;
}
