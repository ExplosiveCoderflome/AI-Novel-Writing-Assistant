import { isLocalAgent, LOCAL_AGENT_NAMES } from "@ai-novel/shared/types/localAgents";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { MAX_MODEL_TOKEN_LIMIT, type LLMProvider } from "@ai-novel/shared/types/llm";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  type APIKeyStatus,
  getAPIKeySettings,
  refreshProviderModelList,
  saveLLMSelectionSetting,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  getProviderSelectionModels,
  isRunnableProviderConfig,
  resolveModel,
  sanitizeModelList,
} from "@/lib/llmSelection";
import { useLLMStore } from "@/store/llmStore";
import SearchableSelect from "./SearchableSelect";

const NO_PROVIDER_VALUE = "__no_runnable_provider__";

export interface LLMSelectorValue {
  provider: LLMProvider;
  model: string;
  temperature?: number;
  maxTokens?: number;
}

interface LLMSelectorProps {
  value?: LLMSelectorValue;
  onChange?: (value: LLMSelectorValue) => void;
  showModel?: boolean;
  showParameters?: boolean;
  showCompactTemperature?: boolean;
  compact?: boolean;
  showBadge?: boolean;
  showHelperText?: boolean;
  className?: string;
}

function clampTemperature(value: number): number {
  return Math.min(2, Math.max(0, value));
}

function clampMaxTokens(value: number): number {
  return Math.min(MAX_MODEL_TOKEN_LIMIT, Math.max(256, Math.floor(value)));
}

export default function LLMSelector({
  value,
  onChange,
  showModel = true,
  showParameters = false,
  showCompactTemperature = false,
  compact = false,
  showBadge = true,
  showHelperText = true,
  className,
}: LLMSelectorProps) {
  useUiTranslation("commonControls");
  const store = useLLMStore();
  const queryClient = useQueryClient();
  const refreshRequestTokenRef = useRef(0);
  const currentValue = value ?? {
    provider: store.provider,
    model: store.model,
    temperature: store.temperature,
    maxTokens: store.maxTokens,
  };

  const resolvedTemperature = currentValue.temperature ?? store.temperature;
  const resolvedMaxTokens = currentValue.maxTokens ?? store.maxTokens;

  const apiKeySettingsQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
    staleTime: 5 * 60 * 1000,
  });

  const saveSelectionMutation = useMutation({
    mutationFn: saveLLMSelectionSetting,
    onSuccess: (response) => {
      queryClient.setQueryData(queryKeys.settings.llmSelection, response);
    },
  });

  const refreshProviderModelsMutation = useMutation({
    mutationFn: refreshProviderModelList,
    onSuccess: (response) => {
      const refreshed = response.data;
      if (!refreshed) {
        return;
      }
      queryClient.setQueryData<ApiResponse<APIKeyStatus[]>>(
        queryKeys.settings.apiKeys,
        (previous) => {
          if (!previous?.data) {
            return previous;
          }
          return {
            ...previous,
            data: previous.data.map((item) => {
              if (item.provider !== refreshed.provider) {
                return item;
              }
              return {
                ...item,
                currentModel: refreshed.currentModel,
                models: Array.from(new Set([
                  refreshed.currentModel,
                  ...refreshed.models,
                ].filter(Boolean))),
              };
            }),
          };
        },
      );
    },
  });

  const providerConfigs = useMemo(
    () => (apiKeySettingsQuery.data?.data ?? []).filter(isRunnableProviderConfig),
    [apiKeySettingsQuery.data?.data],
  );

  const providerOptions = useMemo(
    () => providerConfigs.map((item) => item.provider),
    [providerConfigs],
  );

  const providerNameMap = useMemo(
    () => new Map(providerConfigs.map((item) => [item.provider, item.displayName ?? item.name])),
    [providerConfigs],
  );

  const providerModelsMap = useMemo(() => {
    const entries = providerConfigs.map((config) => (
      [config.provider, getProviderSelectionModels(config)] as const
    ));
    return Object.fromEntries(entries) as Record<string, string[]>;
  }, [providerConfigs]);

  const hasRunnableProviders = providerOptions.length > 0;

  const unavailableAgent = isLocalAgent(currentValue.provider) && !providerOptions.includes(currentValue.provider)
    ? currentValue.provider : null;
  const effectiveProvider = useMemo(() => {
    if (unavailableAgent) return unavailableAgent;
    if (providerOptions.includes(currentValue.provider)) {
      return currentValue.provider;
    }
    return providerOptions[0] ?? currentValue.provider;
  }, [currentValue.provider, providerOptions, unavailableAgent]);

  const selectedModel = effectiveProvider === currentValue.provider ? currentValue.model : "";
  const models = useMemo(() => {
    const providerModels = providerModelsMap[effectiveProvider] ?? [];
    const currentModel = selectedModel.trim();
    if (!currentModel || providerModels.includes(currentModel)) {
      return providerModels;
    }
    return [currentModel, ...providerModels];
  }, [selectedModel, effectiveProvider, providerModelsMap]);

  const resolvedModel = useMemo(
    () => resolveModel(selectedModel, models),
    [selectedModel, models],
  );
  const providerSelectValue = hasRunnableProviders || unavailableAgent ? effectiveProvider : NO_PROVIDER_VALUE;
  const shouldWaitForGlobalHydration = !value && !onChange && !store.hasHydratedSelection;
  const latestSelectionRef = useRef<LLMSelectorValue>({
    provider: effectiveProvider,
    model: resolvedModel,
    temperature: resolvedTemperature,
    maxTokens: resolvedMaxTokens,
  });
  latestSelectionRef.current = {
    provider: effectiveProvider,
    model: resolvedModel,
    temperature: resolvedTemperature,
    maxTokens: resolvedMaxTokens,
  };

  const updateValue = useCallback((next: LLMSelectorValue) => {
    const normalizedModel = resolveModel(next.model, providerModelsMap[next.provider] ?? []);
    const normalizedTemperature = next.temperature !== undefined
      ? clampTemperature(next.temperature)
      : undefined;
    const normalizedMaxTokens = next.maxTokens !== undefined
      ? clampMaxTokens(next.maxTokens)
      : undefined;
    const normalizedNext: LLMSelectorValue = {
      ...next,
      model: normalizedModel,
      temperature: normalizedTemperature,
      maxTokens: normalizedMaxTokens,
    };
    latestSelectionRef.current = normalizedNext;
    if (onChange) {
      onChange(normalizedNext);
      return;
    }
    store.setSelection({
      provider: normalizedNext.provider,
      model: normalizedNext.model,
      temperature: normalizedNext.temperature,
      maxTokens: normalizedNext.maxTokens,
    });
    saveSelectionMutation.mutate({
      provider: normalizedNext.provider,
      model: normalizedNext.model,
      temperature: normalizedNext.temperature ?? store.temperature,
      ...(normalizedNext.maxTokens !== undefined ? { maxTokens: normalizedNext.maxTokens } : {}),
    });
  }, [onChange, providerModelsMap, saveSelectionMutation, store]);
  const updateValueRef = useRef(updateValue);
  updateValueRef.current = updateValue;

  useEffect(() => {
    // QuickSetup can select a new provider before the cached list has refreshed.
    if (shouldWaitForGlobalHydration || !apiKeySettingsQuery.isSuccess || apiKeySettingsQuery.isFetching) {
      return;
    }
    if (!hasRunnableProviders) {
      return;
    }
    if (effectiveProvider === currentValue.provider && resolvedModel === currentValue.model) {
      return;
    }
    updateValue({
      provider: effectiveProvider,
      model: resolvedModel,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
    });
  }, [
    apiKeySettingsQuery.isFetching,
    apiKeySettingsQuery.isSuccess,
    currentValue.model,
    currentValue.provider,
    effectiveProvider,
    hasRunnableProviders,
    resolvedMaxTokens,
    resolvedModel,
    resolvedTemperature,
    shouldWaitForGlobalHydration,
    updateValue,
  ]);

  const onProviderChange = (provider: string) => {
    if (provider === NO_PROVIDER_VALUE) {
      return;
    }
    const typedProvider = provider as LLMProvider;
    const nextModel = resolveModel("", providerModelsMap[typedProvider] ?? []);
    updateValue({
      provider: typedProvider,
      model: nextModel,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
    });
    const requestToken = refreshRequestTokenRef.current + 1;
    refreshRequestTokenRef.current = requestToken;
    void refreshProviderModelsMutation.mutateAsync(typedProvider).then((response) => {
      if (refreshRequestTokenRef.current !== requestToken) {
        return;
      }
      const refreshed = response.data;
      if (!refreshed?.models.length && !refreshed?.currentModel) {
        return;
      }
      const liveSelection = latestSelectionRef.current;
      if (liveSelection.provider !== typedProvider) {
        return;
      }
      const refreshedModels = sanitizeModelList([refreshed.currentModel, ...(refreshed.models ?? [])]);
      if (refreshedModels.length === 0) {
        return;
      }
      const currentLiveModel = liveSelection.model.trim();
      if (currentLiveModel && refreshedModels.includes(currentLiveModel)) {
        return;
      }
      updateValueRef.current({
        provider: typedProvider,
        model: resolveModel(refreshed.currentModel, refreshedModels),
        temperature: liveSelection.temperature,
        maxTokens: liveSelection.maxTokens,
      });
    }).catch(() => undefined);
  };

  const onModelChange = (model: string) => {
    updateValue({
      provider: effectiveProvider,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
    });
  };

  return (
    <div className={cn("space-y-2", compact && "space-y-1", className)}>
      <div className={cn("flex min-w-0 items-center gap-2", compact ? "flex-nowrap gap-1.5" : "flex-wrap")}>
        {showBadge ? <Badge variant="secondary">{uiI18n.t("modelBadge", {ns: "commonControls"})}</Badge> : null}
        <Select
          value={providerSelectValue}
          onValueChange={onProviderChange}
          disabled={!hasRunnableProviders}
        >
          <SelectTrigger className={cn(compact ? "min-h-9 h-auto w-[148px] py-1.5 lg:w-[164px]" : "min-h-10 h-auto w-full sm:w-[180px]")}>
            <SelectValue placeholder={hasRunnableProviders ? uiI18n.t("selectProvider", {ns: "commonControls"}) : uiI18n.t("configureProviderFirst", {ns: "commonControls"})} />
          </SelectTrigger>
          <SelectContent>
            {!hasRunnableProviders ? (
              <SelectItem value={NO_PROVIDER_VALUE} disabled>{uiI18n.t("configureProviderFirst", {ns: "commonControls"})}</SelectItem>
            ) : null}
            {unavailableAgent && <SelectItem value={unavailableAgent} disabled>{LOCAL_AGENT_NAMES[unavailableAgent]}</SelectItem>}
            {providerOptions.map((provider) => (
              <SelectItem key={provider} value={provider}>
                {providerNameMap.get(provider) ?? provider}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {showModel ? (
          <SearchableSelect
            value={resolvedModel}
            onValueChange={onModelChange}
            options={models.map((model) => ({ value: model }))}
            placeholder={hasRunnableProviders ? uiI18n.t("selectModel", {ns: "commonControls"}) : uiI18n.t("noModelsAvailable", {ns: "commonControls"})}
            searchPlaceholder={uiI18n.t("searchModels", {ns: "commonControls"})}
            emptyText={uiI18n.t("noModelsAvailableEmpty", {ns: "commonControls"})}
            className={cn(compact ? "w-[184px] lg:w-[220px]" : "w-full sm:w-[240px]")}
            triggerClassName={compact ? "min-h-9 h-auto px-2.5 py-1.5" : "min-h-10 h-auto"}
            disabled={!hasRunnableProviders || Boolean(unavailableAgent)}
          />
        ) : null}

        {showCompactTemperature && !isLocalAgent(effectiveProvider) ? (
          <label
            className="flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:border-foreground/25"
            title={uiI18n.t("temperatureTooltip", {ns: "commonControls"})}
          >
            <span className="whitespace-nowrap">{uiI18n.t("temperature", {ns: "commonControls"})}</span>
            <Input
              aria-label={uiI18n.t("modelTemperature", {ns: "commonControls"})}
              type="number"
              step="0.1"
              min={0}
              max={2}
              value={resolvedTemperature}
              className="h-7 min-w-[3.5rem] w-14 border-0 bg-transparent px-1 text-center text-xs text-foreground shadow-none focus-visible:ring-1"
              onChange={(event) => {
                const parsed = Number(event.target.value);
                if (!Number.isFinite(parsed)) {
                  return;
                }
                updateValue({
                  provider: effectiveProvider,
                  model: resolvedModel,
                  temperature: parsed,
                  maxTokens: resolvedMaxTokens,
                });
              }}
              onBlur={() => {
                updateValue({
                  provider: effectiveProvider,
                  model: resolvedModel,
                  temperature: clampTemperature(resolvedTemperature),
                  maxTokens: resolvedMaxTokens,
                });
              }}
              disabled={!hasRunnableProviders}
            />
          </label>
        ) : null}
      </div>

      {unavailableAgent && apiKeySettingsQuery.isSuccess && <p role="status" className="text-xs text-warning">
        {uiI18n.t("localAgents.offline", { ns: "settingsPages" })}
      </p>}
      {showHelperText && !hasRunnableProviders && !apiKeySettingsQuery.isLoading ? (
        <div className="text-xs text-muted-foreground">{uiI18n.t("noEnabledProviders", {ns: "commonControls"})}</div>
      ) : null}

      {showHelperText && hasRunnableProviders && !onChange ? (
        <div className="text-xs text-muted-foreground">{uiI18n.t("newTasksOnlyScopeHint", {ns: "commonControls"})}</div>
      ) : null}

      {showParameters && !isLocalAgent(effectiveProvider) ? (
        <div className="grid gap-2 md:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{uiI18n.t("temperatureRange", {ns: "commonControls"})}</span>
            <Input
              type="number"
              step="0.1"
              min={0}
              max={2}
              value={resolvedTemperature}
              onChange={(event) => {
                const parsed = Number(event.target.value);
                if (!Number.isFinite(parsed)) {
                  return;
                }
                updateValue({
                  provider: effectiveProvider,
                  model: resolvedModel,
                  temperature: parsed,
                  maxTokens: resolvedMaxTokens,
                });
              }}
              onBlur={() => {
                updateValue({
                  provider: effectiveProvider,
                  model: resolvedModel,
                  temperature: clampTemperature(resolvedTemperature),
                  maxTokens: resolvedMaxTokens,
                });
              }}
              disabled={!hasRunnableProviders}
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{uiI18n.t("maxTokensOptional", {ns: "commonControls"})}</span>
            <Input
              type="number"
              step="1"
              min={256}
              max={MAX_MODEL_TOKEN_LIMIT}
              value={resolvedMaxTokens ?? ""}
              disabled={!hasRunnableProviders}
              onChange={(event) => {
                if (!event.target.value.trim()) {
                  updateValue({
                    provider: effectiveProvider,
                    model: resolvedModel,
                    temperature: resolvedTemperature,
                    maxTokens: undefined,
                  });
                  return;
                }
                const parsed = Number(event.target.value);
                if (!Number.isFinite(parsed)) {
                  return;
                }
                updateValue({
                  provider: effectiveProvider,
                  model: resolvedModel,
                  temperature: resolvedTemperature,
                  maxTokens: parsed,
                });
              }}
              onBlur={() => {
                if (resolvedMaxTokens === undefined) {
                  updateValue({
                    provider: effectiveProvider,
                    model: resolvedModel,
                    temperature: resolvedTemperature,
                    maxTokens: undefined,
                  });
                  return;
                }
                updateValue({
                  provider: effectiveProvider,
                  model: resolvedModel,
                  temperature: resolvedTemperature,
                  maxTokens: clampMaxTokens(resolvedMaxTokens),
                });
              }}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
