import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import { agentProviders } from "../../../../llm/localAgents";
import { ensureUniqueCustomProviderId } from "../../../../services/settings/CustomProviderId";
import type {
  CompleteQuickSetupRequest,
  CompleteQuickSetupResult,
  QuickSetupProviderOption,
  QuickSetupStatus,
} from "@ai-novel/shared/types/onboarding";
import { PROVIDER_REQUEST_PROTOCOLS, type LLMProvider, type ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { isDemoReadOnly, isDemoSandbox } from "../../../../platform/deployment/demo";
import { demoModel } from "../../../../platform/deployment/demo/config";
import { reloadProviderSecretCache } from "../../../../llm/factory";
import { llmConnectivityService } from "../../../../llm/connectivity";
import {
  MODEL_ROUTE_TASK_TYPES,
  resolveModel,
  upsertModelRouteConfig,
} from "../../../../llm/modelRouter";
import { evictSharedLimiters } from "../../../../llm/requestLimiter";
import {
  getProviderEnvApiKey,
  getProviderEnvBaseUrl,
  getProviderEnvModel,
  isBuiltInProvider,
  providerRequiresApiKey,
  PROVIDERS,
  SUPPORTED_PROVIDERS,
} from "../../../../llm/providers";
import { AppError } from "../../../../middleware/errorHandler";
import {
  getLLMSelectionSettings,
  saveLLMSelectionSettings,
} from "../../../../services/settings/LLMSelectionSettingsService";
import { saveProviderRequestProtocol } from "../../../../services/settings/ProviderProtocolSettingsService";
import {
  assertProviderBaseUrlKeyGuard,
  type ProviderBaseUrlGuardRecord,
} from "../../../../services/settings/ProviderBaseUrlGuard";
import { secretStore } from "../../../../services/settings/secretStore";

const ROUTE_TEMPERATURES: Record<ModelRouteTaskType, number> = {
  planner: 0.3,
  writer: 0.8,
  review: 0.2,
  light_review: 0.2,
  critical_review: 0.1,
  repair: 0.4,
  replan: 0.2,
  state_resolution: 0.1,
  summary: 0.2,
  fact_extraction: 0.2,
  chat: 0.7,
};

function normalizeOptionalText(value: string | null | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized || undefined;
}

async function listProviderOptions(): Promise<QuickSetupProviderOption[]> {
  const records = await secretStore.listProviders();
  const recordByProvider = new Map(records.map((record) => [record.provider, record]));
  const builtins: QuickSetupProviderOption[] = SUPPORTED_PROVIDERS.map((provider) => {
    const config = PROVIDERS[provider];
    const record = recordByProvider.get(provider);
    const environmentModel = getProviderEnvModel(provider);
    const environmentBaseURL = getProviderEnvBaseUrl(provider);
    const requiresApiKey = providerRequiresApiKey(provider);
    const currentModel = normalizeOptionalText(record?.model)
      ?? environmentModel
      ?? config.defaultModel;
    const currentBaseURL = normalizeOptionalText(record?.baseURL)
      ?? environmentBaseURL
      ?? config.baseURL;
    const hasRequiredKey = !requiresApiKey
      || Boolean(normalizeOptionalText(record?.key) ?? getProviderEnvApiKey(provider));
    // A bundled local model name does not mean its service is installed or configured.
    const hasConnection = requiresApiKey || Boolean(record || environmentModel || environmentBaseURL);
    return {
      id: provider,
      kind: "builtin",
      name: config.name,
      requiresApiKey,
      hasApiKey: Boolean(normalizeOptionalText(record?.key) ?? getProviderEnvApiKey(provider)),
      configured: (record?.isActive ?? true) && hasConnection && hasRequiredKey && Boolean(currentModel),
      active: record?.isActive ?? true,
      currentModel,
      defaultModel: config.defaultModel,
      currentBaseURL,
      defaultBaseURL: config.baseURL,
      models: Array.from(new Set([...(config.models ?? []), currentModel].filter(Boolean))),
    };
  });
  const customs: QuickSetupProviderOption[] = records
    .filter((record) => !isBuiltInProvider(record.provider))
    .map((record) => {
      const currentModel = normalizeOptionalText(record.model) ?? "";
      const currentBaseURL = normalizeOptionalText(record.baseURL) ?? "";
      return {
        id: record.provider,
        kind: "custom",
        name: normalizeOptionalText(record.displayName) ?? record.provider,
        requiresApiKey: false,
        hasApiKey: Boolean(normalizeOptionalText(record.key)),
        configured: record.isActive && Boolean(currentModel && currentBaseURL),
        active: record.isActive,
        currentModel,
        defaultModel: currentModel,
        currentBaseURL,
        defaultBaseURL: currentBaseURL,
        models: currentModel ? [currentModel] : [],
      };
    });
  return [...builtins, ...customs];
}

export async function getQuickSetupStatus(): Promise<QuickSetupStatus> {
  if (isDemoReadOnly()) {
    return {
      readyForCreation: false,
      providers: [],
      selectedProvider: null,
      selectedModel: null,
      routeCoverage: { configured: 0, total: MODEL_ROUTE_TASK_TYPES.length, missingTaskTypes: [...MODEL_ROUTE_TASK_TYPES] },
      blockingReasons: ["生成新内容前，请在当前标签页连接你的模型。"],
      recommendedAction: "configure_provider",
    };
  }
  if (isDemoSandbox()) {
    const {provider, model} = demoModel();
    return {readyForCreation: true, selectedProvider: provider, selectedModel: model, recommendedAction: "start_creating",
      providers: [{id: provider, kind: "builtin", name: "体验模型", configured: true, active: true, requiresApiKey: false,
        currentModel: model, defaultModel: model, models: [model], currentBaseURL: "", defaultBaseURL: ""}],
      routeCoverage: {configured: MODEL_ROUTE_TASK_TYPES.length, total: MODEL_ROUTE_TASK_TYPES.length, missingTaskTypes: []},
      blockingReasons: []};
  }
  const [providers, selection, resolvedRoutes] = await Promise.all([
    listProviderOptions(),
    getLLMSelectionSettings(),
    Promise.all(MODEL_ROUTE_TASK_TYPES.map(async (taskType) => ({
      taskType,
      route: await resolveModel(taskType),
    }))),
  ]);
  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  // Count enabled agents for readiness without offering them in the API key form.
  for (const agent of await agentProviders()) {
    providerById.set(agent.provider, { ...agent, id: agent.provider, configured: agent.isConfigured, active: true });
  }
  const missingTaskTypes = resolvedRoutes
    .filter(({ route }) => {
      const provider = providerById.get(route.provider);
      return !provider?.configured || !route.model.trim() || (isLocalAgent(route.provider) && !provider.models.includes(route.model));
    })
    .map(({ taskType }) => taskType);
  const plannerRoute = resolvedRoutes.find(({ taskType }) => taskType === "planner")?.route;
  const fallbackProvider = plannerRoute && providerById.get(plannerRoute.provider)?.configured
    ? providerById.get(plannerRoute.provider)
    : providers.find((provider) => provider.configured);
  const selectedProviderOption = selection && (isLocalAgent(selection.provider) || providerById.get(selection.provider)?.configured)
    ? providerById.get(selection.provider)
    : fallbackProvider;
  const selectedProvider = selectedProviderOption?.id ?? null;
  const selectedModel = selection && selectedProvider === selection.provider
    ? selection.model
    : selectedProviderOption?.currentModel ?? null;
  const hasUsableSelection = Boolean(
    selectedModel?.trim()
    && selectedProviderOption?.configured
    && (!isLocalAgent(selectedProvider) || selectedProviderOption.models.includes(selectedModel!)),
  );
  const readyForCreation = hasUsableSelection && missingTaskTypes.length === 0;
  const blockingReasonUiMessages: Array<UiMessage & {fallback: string}> = [];
  if (!hasUsableSelection) {
    blockingReasonUiMessages.push({key: "onboarding:completion.missingDefaultModel", fallback: "还没有可用于创作的默认文本模型。"});
  }
  if (missingTaskTypes.length > 0) {
    blockingReasonUiMessages.push({
      key: "onboarding:completion.unroutedTasks", params: {count: missingTaskTypes.length},
      fallback: `还有 ${missingTaskTypes.length} 类创作任务没有可用模型路由。`,
    });
  }
  return {
    readyForCreation,
    providers,
    selectedProvider,
    selectedModel,
    routeCoverage: {
      configured: MODEL_ROUTE_TASK_TYPES.length - missingTaskTypes.length,
      total: MODEL_ROUTE_TASK_TYPES.length,
      missingTaskTypes,
    },
    blockingReasons: blockingReasonUiMessages.map(message => message.fallback),
    blockingReasonUiMessages,
    recommendedAction: !hasUsableSelection
      ? "configure_provider"
      : missingTaskTypes.length > 0
        ? "repair_routes"
        : "start_creating",
  };
}

async function resolveProviderInput(input: CompleteQuickSetupRequest): Promise<{
  provider: LLMProvider;
  displayName?: string;
  existingKey?: string;
  existingBaseURL?: string;
  existingRecord?: ProviderBaseUrlGuardRecord | null;
}> {
  if (input.providerKind === "builtin") {
    if (!input.provider || !isBuiltInProvider(input.provider)) {
      throw new AppError("请选择一个可用的内置模型厂商。", 400, { uiMessage: { key: "serviceErrors:chooseAnAvailableBuiltInModelProvider" } });
    }
    const existing = await secretStore.getProvider(input.provider);
    return {
      provider: input.provider,
      existingKey: normalizeOptionalText(existing?.key) ?? getProviderEnvApiKey(input.provider),
      existingBaseURL: normalizeOptionalText(existing?.baseURL) ?? getProviderEnvBaseUrl(input.provider),
      existingRecord: existing ? {
        key: existing.key ?? null,
        baseURL: existing.baseURL ?? null,
        isActive: existing.isActive,
      } : null,
    };
  }
  const displayName = normalizeOptionalText(input.customProviderName);
  if (!displayName) {
    throw new AppError("请填写自定义厂商名称。", 400, { uiMessage: { key: "serviceErrors:enterACustomProviderName" } });
  }
  if (!input.provider) return { provider: await ensureUniqueCustomProviderId(displayName), displayName, existingRecord: null };
  const provider = input.provider;
  const existing = !isBuiltInProvider(provider) && await secretStore.getProvider(provider);
  if (!existing) {
    throw new AppError("没有找到这个自定义厂商。", 404, { uiMessage: { key: "settingsPages:modelManagement.providerMissing" } });
  }
  return {
    provider,
    displayName,
    existingKey: normalizeOptionalText(existing?.key),
    existingBaseURL: normalizeOptionalText(existing?.baseURL),
    existingRecord: {
      key: existing.key ?? null,
      baseURL: existing.baseURL ?? null,
      isActive: existing.isActive,
    },
  };
}

export async function completeQuickSetup(
  input: CompleteQuickSetupRequest,
): Promise<CompleteQuickSetupResult> {
  const resolvedInput = await resolveProviderInput(input);
  const provider = resolvedInput.provider;
  const model = input.model.trim();
  const apiKey = normalizeOptionalText(input.apiKey) ?? resolvedInput.existingKey;
  const baseURL = normalizeOptionalText(input.baseURL)
    ?? resolvedInput.existingBaseURL
    ?? (isBuiltInProvider(provider) ? PROVIDERS[provider].baseURL : undefined);
  assertProviderBaseUrlKeyGuard({
    provider,
    record: resolvedInput.existingRecord,
    requestedBaseURL: baseURL,
    providedKey: input.apiKey,
    includeInactiveStoredKey: true,
  });
  if (!model) {
    throw new AppError("请选择或填写一个文本模型。", 400, { uiMessage: { key: "serviceErrors:chooseOrEnterATextModel" } });
  }
  if (isBuiltInProvider(provider) && providerRequiresApiKey(provider) && !apiKey) {
    throw new AppError("请填写 API Key。", 400, { uiMessage: { key: "serviceErrors:enterAnApiKey" } });
  }
  if (!baseURL) {
    throw new AppError("请填写 API 地址。", 400, { uiMessage: { key: "serviceErrors:enterAnApiEndpoint" } });
  }

  const probe = await llmConnectivityService.testConnection({
    provider,
    apiKey,
    model,
    baseURL,
    requestProtocol: "auto",
    probeMode: "both",
  });
  const plainReady = probe.plain?.ok === true;
  const structuredReady = probe.structured?.ok === true;
  if (!plainReady || !structuredReady) {
    const details = [
      !plainReady ? `普通文本：${probe.plain?.error ?? probe.error ?? "连接失败"}` : "",
      !structuredReady ? `结构化输出：${probe.structured?.error ?? probe.error ?? "连接失败"}` : "",
    ].filter(Boolean).join("；");
    throw new AppError(`模型检测未通过。${details}`, 400, { uiMessage: { key: "serviceErrors:modelCheckFailed", params: { value: String(details) } } });
  }

  const write = input.providerKind === "builtin" ? "upsertProvider" : input.provider ? "updateProvider" : "createProvider";
  await secretStore[write](provider, {
    ...(resolvedInput.displayName ? { displayName: resolvedInput.displayName } : {}),
    key: apiKey ?? null,
    model,
    baseURL,
    isActive: true,
    ...(write === "updateProvider" ? {} : { reasoningEnabled: true, hiddenModels: "[]" }),
  });

  const initializeOnly = write === "createProvider";
  const probedProtocol = probe.structured?.requestProtocol ?? probe.requestProtocol;
  if (probedProtocol && (PROVIDER_REQUEST_PROTOCOLS as readonly string[]).includes(probedProtocol)) {
    await saveProviderRequestProtocol(provider, probedProtocol as ProviderRequestProtocol);
  }
  await reloadProviderSecretCache(provider);
  evictSharedLimiters(provider);
  const activeSelection = await saveLLMSelectionSettings({ provider, model }, { initializeOnly });
  await Promise.all(MODEL_ROUTE_TASK_TYPES.map((taskType) => upsertModelRouteConfig(taskType, {
    provider,
    model,
    temperature: ROUTE_TEMPERATURES[taskType],
    requestProtocol: probedProtocol,
    structuredResponseFormat: probe.structured?.strategy,
  }, { initializeOnly })));

  return {
    status: await getQuickSetupStatus(),
    provider,
    model,
    activeSelection,
    plainConnectionReady: plainReady,
    structuredConnectionReady: structuredReady,
  };
}
