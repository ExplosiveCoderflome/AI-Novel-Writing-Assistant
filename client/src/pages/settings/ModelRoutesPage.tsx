import { useContext, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RefreshCw, Route as RouteIcon, ShieldAlert } from "lucide-react";
import type { ModelRoutesResponse, SaveModelRoutePresetPayload, SaveStructuredFallbackPayload } from "@/api/settings";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { ModelRoutePreset, ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import {
  applyModelRoutePreset,
  deleteModelRoutePreset,
  getAPIKeySettings,
  getModelRouteConnectivity,
  getModelRoutePresets,
  getModelRoutes,
  getRouteFallbackConfig,
  getStructuredFallbackConfig,
  saveModelRoute,
  saveModelRoutePreset,
  saveModelRoutes,
  saveProviderDefaultOutputLimit,
  saveStructuredFallbackConfig,
  testModelRouteConnectivity,
} from "@/api/settings";
import { dependsOnAuditionSettings, queryKeys } from "@/api/queryKeys";
import UiText from "@/components/i18n/LocalizedText";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { formatDateTime, i18n as uiI18n, presentUiFeedback, toUiText as uiTextValue, useTranslation as useUiTranslation, type UiFeedback } from "@/i18n";
import { cn } from "@/lib/utils";
import { MODEL_ROUTE_LABELS } from "./modelRouteLabels";
import {
  buildRouteSavePayload,
  getModelOptions,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
  isSameRouteDraft,
  parseMaxTokens,
  parseStructuredRetryCount,
  parseTemperature,
  resolveConnectivityState,
  routeDraftHasErrors,
  type ConnectivityState,
  type RouteDraft,
  type RouteSavePayload,
  type StructuredFallbackDraft,
} from "./modelRoutes.utils";
import type { HealthCooldownDraft, StructuredOverrideDraft } from "./models/routes/fallbackConfig.utils";
import { DualModelRoutePanel } from "./models/routes/DualModelRoutePanel";
import { FunctionalTaskRoutesPanel } from "./models/routes/FunctionalTaskRoutesPanel";
import { ModelRoutePreflightBadge } from "./models/routes/ModelRoutePreflightBadge";
import { ModelRouteRow } from "./models/routes/ModelRouteRow";
import { ModelRoutesStickyBar } from "./models/routes/ModelRoutesStickyBar";
import { QuickProviderSwitchPanel, type QuickSwitchSubmitInput } from "./models/routes/QuickProviderSwitchPanel";
import { RouteFallbackChainCard } from "./models/routes/RouteFallbackChainCard";
import {
  buildQuickProviderSwitchDrafts,
  LIGHTWEIGHT_ROUTE_TASKS,
  summarizeActiveModelRouting,
} from "./models/routes/routeGroups";
import { RoutePresetsSection } from "./models/routes/RoutePresetsSection";
import { StructuredFallbackCard } from "./models/routes/StructuredFallbackCard";
import { InsideSettingsModalContext, useSettingsModal } from "./settingsModalState";

type ModelRoutesTab = "routes" | "resilience";
type RouteSetupViewMode = "unified" | "dual" | "tasks";

function RouteStatusDot({ state }: { state: ConnectivityState }) {
  const colorClass = state === "healthy"
    ? "bg-success"
    : state === "failed"
      ? "bg-destructive"
      : state === "checking"
        ? "bg-warning"
        : "bg-muted-foreground/35";

  return <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${colorClass}`} aria-hidden="true" />;
}

export default function ModelRoutesPage() {
  useUiTranslation("settingsPages");
  const insideModal = useContext(InsideSettingsModalContext);
  const { highlightTaskType } = useSettingsModal();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ModelRoutesTab>("routes");
  const [routeViewMode, setRouteViewMode] = useState<RouteSetupViewMode | null>(null);
  const [unifiedSelection, setUnifiedSelection] = useState<{ provider: string; model: string } | null>(null);
  const [actionResult, setActionResult] = useState<UiFeedback>("");
  const [routeDrafts, setRouteDrafts] = useState<Record<string, RouteDraft>>({});
  const [bulkDraft, setBulkDraft] = useState<RouteDraft | null>(null);
  const [structuredFallbackDraft, setStructuredFallbackDraft] = useState<StructuredFallbackDraft | null>(null);
  const [structuredCooldownDraft, setStructuredCooldownDraft] = useState<HealthCooldownDraft | null>(null);
  const [structuredOverridesDraft, setStructuredOverridesDraft] = useState<Record<string, StructuredOverrideDraft> | null>(null);

  const apiKeySettingsQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
  });

  const modelRoutesQuery = useQuery({
    queryKey: queryKeys.settings.modelRoutes,
    queryFn: getModelRoutes,
  });

  const presetsQuery = useQuery({
    queryKey: queryKeys.settings.modelRoutePresets,
    queryFn: getModelRoutePresets,
    refetchOnWindowFocus: false,
  });

  const saveOutputLimit = useMutation({
    mutationFn: saveProviderDefaultOutputLimit,
    onSuccess: async (response) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.settings.modelRoutes });
      queryClient.setQueryData<ApiResponse<ModelRoutesResponse>>(queryKeys.settings.modelRoutes, (current) => (
        current?.data && response.data ? { ...current, data: { ...current.data, ...response.data } } : current
      ));
    },
  });

  const modelRouteConnectivityQuery = useQuery({
    queryKey: queryKeys.settings.modelRouteConnectivity,
    queryFn: getModelRouteConnectivity,
    enabled: modelRoutesQuery.isSuccess,
    refetchOnWindowFocus: false,
  });

  const checkConnectivity = useMutation({
    mutationFn: testModelRouteConnectivity,
    onSuccess: async (result) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.settings.modelRouteConnectivity });
      queryClient.setQueryData(queryKeys.settings.modelRouteConnectivity, result);
    },
  });

  const structuredFallbackQuery = useQuery({
    queryKey: queryKeys.settings.structuredFallback,
    queryFn: getStructuredFallbackConfig,
    refetchOnWindowFocus: false,
  });

  const routeFallbackSummaryQuery = useQuery({
    queryKey: queryKeys.settings.routeFallback,
    queryFn: getRouteFallbackConfig,
    refetchOnWindowFocus: false,
  });

  const invalidateRouteQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutes }),
      queryClient.invalidateQueries({ predicate: dependsOnAuditionSettings }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRouteConnectivity }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.llmSelection }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.quickSetup }),
      queryClient.invalidateQueries({ queryKey: queryKeys.onboarding.firstNovel }),
    ]);
  };

  const notifySuccess = (feedback: UiFeedback) => {
    setActionResult(feedback);
    toast.success(presentUiFeedback(feedback));
  };

  const saveModelRouteMutation = useMutation({
    mutationFn: (payload: RouteSavePayload) => saveModelRoute(payload),
    onSuccess: async (_res, payload) => {
      setRouteDrafts((prev) => {
        if (!prev[payload.taskType]) return prev;
        const next = { ...prev };
        delete next[payload.taskType];
        return next;
      });
      notifySuccess({ key: "settingsPages:routesSavedThisTaskWillUseTheNewRoute", fallback: "保存完成，这个任务会使用新路由。" });
      await invalidateRouteQueries();
    },
  });

  const saveAllModelRoutesMutation = useMutation({
    mutationFn: async (payloads: RouteSavePayload[]) => {
      await saveModelRoutes({ routes: payloads });
      return payloads.map((item) => item.taskType);
    },
    onSuccess: async (savedTypes) => {
      setRouteDrafts((prev) => {
        const next = { ...prev };
        savedTypes.forEach((taskType) => {
          delete next[taskType];
        });
        return next;
      });
      notifySuccess({
        key: "settingsPages:routesSavedTasksWillUseTheNewRoutes",
        params: { count: savedTypes.length },
        fallback: `保存完成，${savedTypes.length} 个任务会使用新路由。`,
      });
      await invalidateRouteQueries();
    },
  });

  const saveStructuredFallbackMutation = useMutation({
    mutationFn: (payload: SaveStructuredFallbackPayload) => saveStructuredFallbackConfig(payload),
    onSuccess: async () => {
      setStructuredFallbackDraft(null);
      setStructuredCooldownDraft(null);
      setStructuredOverridesDraft(null);
      notifySuccess({
        key: "settingsPages:routesStructuredRequestRecoverySettingsSaved",
        fallback: "结构化调用容错设置已保存。",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.structuredFallback }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRouteConnectivity }),
      ]);
    },
  });

  const savePresetMutation = useMutation({
    mutationFn: (payload: SaveModelRoutePresetPayload) => saveModelRoutePreset(payload),
    onSuccess: async (response) => {
      const presetName = response.data?.name ?? "";
      notifySuccess({
        key: "settingsPages:routePresets.savedToast",
        params: { name: presetName },
        fallback: `已保存路由方案「${presetName}」。`,
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutePresets });
    },
    onError: (error) => {
      const feedback: UiFeedback = error instanceof Error
        ? error
        : { key: "settingsPages:routePresets.saveFailed" };
      setActionResult(feedback);
      toast.error(presentUiFeedback(feedback));
    },
  });

  const applyPresetMutation = useMutation({
    mutationFn: (preset: ModelRoutePreset) => applyModelRoutePreset(preset.id, { includeStructuredFallback: true }),
    onSuccess: async (response) => {
      setRouteDrafts({});
      setStructuredFallbackDraft(null);
      setStructuredCooldownDraft(null);
      setStructuredOverridesDraft(null);
      const presetName = response.data?.preset.name ?? "";
      const count = response.data?.appliedCount ?? 0;
      notifySuccess({
        key: "settingsPages:routePresets.appliedToast",
        params: { name: presetName, count },
        fallback: `已切换到方案「${presetName}」（${count} 个任务已生效）。`,
      });
      await Promise.all([
        invalidateRouteQueries(),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.structuredFallback }),
      ]);
    },
    onError: (error) => {
      const feedback: UiFeedback = error instanceof Error
        ? error
        : { key: "settingsPages:routePresets.applyFailed" };
      setActionResult(feedback);
      toast.error(presentUiFeedback(feedback));
    },
  });

  const deletePresetMutation = useMutation({
    mutationFn: (preset: ModelRoutePreset) => deleteModelRoutePreset(preset.id),
    onSuccess: async (_res, preset) => {
      notifySuccess({
        key: "settingsPages:routePresets.deletedToast",
        params: { name: preset.name },
        fallback: `已删除方案「${preset.name}」。`,
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutePresets });
    },
    onError: (error) => {
      const feedback: UiFeedback = error instanceof Error
        ? error
        : { key: "settingsPages:routePresets.deleteFailed" };
      setActionResult(feedback);
      toast.error(presentUiFeedback(feedback));
    },
  });

  const providerConfigs = useMemo(() => apiKeySettingsQuery.data?.data ?? [], [apiKeySettingsQuery.data?.data]);
  const modelRoutes = modelRoutesQuery.data?.data;
  const useProviderDefaultOutputLimit = modelRoutes?.useProviderDefaultOutputLimit ?? false;
  const modelRouteConnectivity = modelRouteConnectivityQuery.data?.data;
  const structuredFallback = structuredFallbackQuery.data?.data;
  const isStructuredFallbackReady = structuredFallbackQuery.isSuccess && structuredFallback != null;
  const isStructuredFallbackLoadError = structuredFallbackQuery.isError
    || (structuredFallbackQuery.isSuccess && structuredFallback == null);
  const isStructuredFallbackLoading = !isStructuredFallbackReady && !isStructuredFallbackLoadError;
  const taskTypes = useMemo(() => modelRoutes?.taskTypes ?? [], [modelRoutes?.taskTypes]);
  const providerOptions = useMemo(() => providerConfigs.map((item) => item.provider), [providerConfigs]);
  const routeMap = useMemo(() => new Map((modelRoutes?.routes ?? []).map((item) => [item.taskType, item])), [modelRoutes?.routes]);
  const effectiveRouteMap = useMemo(
    () => new Map((modelRoutes?.effectiveRoutes ?? []).map((item) => [item.taskType, item])),
    [modelRoutes?.effectiveRoutes],
  );
  const connectivityMap = useMemo(
    () => new Map((modelRouteConnectivity?.statuses ?? []).map((item) => [item.taskType, item])),
    [modelRouteConnectivity?.statuses],
  );
  const connectivitySummary = useMemo(() => {
    const statuses = modelRouteConnectivity?.statuses ?? [];
    return {
      total: statuses.length,
      healthy: statuses.filter((item) => (item.plain?.ok ?? true) && (item.structured?.ok ?? true)).length,
      failed: statuses.filter((item) => (item.plain && !item.plain.ok) || (item.structured && !item.structured.ok)).length,
      testedAt: modelRouteConnectivity?.testedAt ?? "",
    };
  }, [modelRouteConnectivity?.statuses, modelRouteConnectivity?.testedAt]);
  const preferredProviderConfig = useMemo(
    () => providerConfigs.find((item) => item.isConfigured && item.isActive && getPreferredModel(item))
      ?? providerConfigs.find((item) => getPreferredModel(item))
      ?? providerConfigs[0],
    [providerConfigs],
  );
  const defaultProvider = preferredProviderConfig?.provider ?? "deepseek";
  const defaultModel = getPreferredModel(preferredProviderConfig);

  function getRouteDefaultTemperature(taskType: ModelRouteTaskType): number {
    return effectiveRouteMap.get(taskType)?.temperature ?? routeMap.get(taskType)?.temperature ?? 0.7;
  }

  function getRouteDraft(taskType: ModelRouteTaskType): RouteDraft {
    const existing = routeDrafts[taskType];
    if (existing) {
      return existing;
    }
    const route = routeMap.get(taskType) ?? effectiveRouteMap.get(taskType);
    return {
      provider: route?.provider ?? "deepseek",
      model: route?.model ?? "",
      temperature: route?.temperature != null ? String(route.temperature) : "0.7",
      maxTokens: route?.maxTokens != null ? String(route.maxTokens) : "",
      requestProtocol: route?.requestProtocol ?? "auto",
      structuredResponseFormat: route?.structuredResponseFormat ?? "auto",
      reasoningEffort: route?.reasoningEffort ?? "",
    };
  }

  function getBulkDraft(): RouteDraft {
    if (bulkDraft) {
      return bulkDraft;
    }
    return {
      provider: defaultProvider,
      model: defaultModel,
      temperature: "0.7",
      maxTokens: "",
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: "",
    };
  }

  function patchDraft(taskType: ModelRouteTaskType, patch: Partial<RouteDraft>) {
    const current = getRouteDraft(taskType);
    setRouteDrafts((prev) => ({
      ...prev,
      [taskType]: {
        ...current,
        ...patch,
      },
    }));
  }

  function patchBulkDraft(patch: Partial<RouteDraft>) {
    const current = getBulkDraft();
    setBulkDraft({
      ...current,
      ...patch,
    });
  }

  function patchStructuredFallbackDraft(patch: Partial<StructuredFallbackDraft>) {
    if (!isStructuredFallbackReady) return;
    const current: StructuredFallbackDraft = structuredFallbackDraft ?? {
      enabled: structuredFallback?.enabled ?? false,
      provider: structuredFallback?.provider ?? "deepseek",
      model: structuredFallback?.model ?? "deepseek-chat",
      temperature: structuredFallback != null ? String(structuredFallback.temperature) : "0.2",
      maxTokens: structuredFallback?.maxTokens != null ? String(structuredFallback.maxTokens) : "",
      retryCount: structuredFallback != null ? String(structuredFallback.retryCount) : "1",
      requestProtocol: structuredFallback?.requestProtocol ?? "auto",
      structuredResponseFormat: structuredFallback?.structuredResponseFormat ?? "auto",
      reasoningEffort: structuredFallback?.reasoningEffort ?? "",
    };
    setStructuredFallbackDraft({ ...current, ...patch });
  }

  const dirtyTaskTypes = useMemo(
    () => taskTypes.filter((taskType) => {
      const draft = routeDrafts[taskType];
      return draft
        ? !isSameRouteDraft(
          draft,
          routeMap.get(taskType) ?? effectiveRouteMap.get(taskType),
          effectiveRouteMap.get(taskType)?.temperature ?? routeMap.get(taskType)?.temperature ?? 0.7,
        )
        : false;
    }),
    [effectiveRouteMap, routeDrafts, routeMap, taskTypes],
  );
  const dirtyTaskTypeSet = useMemo(() => new Set(dirtyTaskTypes), [dirtyTaskTypes]);
  const failedTaskTypes = useMemo(
    () => taskTypes.filter((taskType) => resolveConnectivityState(connectivityMap.get(taskType), false) === "failed"),
    [connectivityMap, taskTypes],
  );
  const emptyRouteTaskTypes = useMemo(
    () => taskTypes.filter((taskType) => {
      const route = routeMap.get(taskType) ?? effectiveRouteMap.get(taskType);
      return !route?.provider?.trim() || !route?.model?.trim();
    }),
    [effectiveRouteMap, routeMap, taskTypes],
  );
  const isSavingRoutes = saveModelRouteMutation.isPending || saveAllModelRoutesMutation.isPending;
  const resilienceActiveCount = Number(Boolean(structuredFallback?.enabled))
    + Number(Boolean(routeFallbackSummaryQuery.data?.data?.enabled));

  const handleSaveAllDirty = () => {
    const drafts = dirtyTaskTypes.map((taskType) => getRouteDraft(taskType));
    if (drafts.some((draft) => routeDraftHasErrors(draft))) {
      setActionResult({
        key: "settingsPages:routesFixInvalidRouteValuesBeforeSaving",
        fallback: "请先改正无效的温度或输出上限，再保存。",
      });
      return;
    }
    saveAllModelRoutesMutation.mutate(
      dirtyTaskTypes.map((taskType) => buildRouteSavePayload(taskType, getRouteDraft(taskType), getRouteDefaultTemperature(taskType))),
    );
  };

  const handleExecuteQuickSwitch = (input: QuickSwitchSubmitInput) => {
    if (input.targetTaskTypes.length === 0) {
      setActionResult({ key: "settingsPages:routesNoTasksNeedTheseSettings", fallback: "没有需要套用的任务。" });
      return;
    }
    if (!input.preserveTuning) {
      const testDraft: RouteDraft = {
        provider: input.provider,
        model: input.primaryModel,
        temperature: input.temperature,
        maxTokens: input.maxTokens,
        requestProtocol: "auto",
        structuredResponseFormat: "auto",
        reasoningEffort: "",
      };
      if (routeDraftHasErrors(testDraft)) {
        setActionResult({
          key: "settingsPages:routesFixInvalidRouteValuesBeforeSaving",
          fallback: "请先改正无效的温度或输出上限，再保存。",
        });
        return;
      }
    }

    const switchedDrafts = buildQuickProviderSwitchDrafts({
      targetTaskTypes: input.targetTaskTypes,
      getCurrentDraft: getRouteDraft,
      provider: input.provider,
      primaryModel: input.primaryModel,
      lightweightModel: input.lightweightModel,
      preserveTuning: input.preserveTuning,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
    });

    const fallbackModel = input.lightweightModel.trim() || input.primaryModel.trim();
    if (input.saveImmediately) {
      const payloads = input.targetTaskTypes.map((taskType) => buildRouteSavePayload(
        taskType,
        switchedDrafts[taskType],
        getRouteDefaultTemperature(taskType),
      ));
      saveAllModelRoutesMutation.mutate(payloads);
      if (input.syncStructuredFallback && isStructuredFallbackReady && structuredFallback) {
        saveStructuredFallbackMutation.mutate({
          enabled: structuredFallback.enabled,
          provider: input.provider,
          model: fallbackModel,
          temperature: structuredFallback.temperature,
          maxTokens: structuredFallback.maxTokens ?? null,
          retryCount: parseStructuredRetryCount(String(structuredFallback.retryCount)),
          requestProtocol: "auto",
          structuredResponseFormat: "auto",
          reasoningEffort: null,
        });
      }
      return;
    }

    setRouteDrafts((prev) => ({ ...prev, ...switchedDrafts }));
    if (input.syncStructuredFallback && isStructuredFallbackReady) {
      patchStructuredFallbackDraft({
        provider: input.provider,
        model: fallbackModel,
        requestProtocol: "auto",
        structuredResponseFormat: "auto",
        reasoningEffort: "",
      });
    }
    setActionResult({
      key: "settingsPages:routesModelSettingsFilledInForTasksSaveTo",
      params: { length: input.targetTaskTypes.length },
      fallback: `模型设置填入 ${input.targetTaskTypes.length} 个任务，保存后生效。`,
    });
  };

  const handleSavePreset = async (input: { id?: string; name: string; description?: string }) => {
    const routes = taskTypes
      .map((taskType) => buildRouteSavePayload(taskType, getRouteDraft(taskType), getRouteDefaultTemperature(taskType)))
      .filter((item) => item.provider.trim() && item.model.trim());
    const fallbackSnapshot = structuredFallback
      ? {
        enabled: structuredFallbackDraft?.enabled ?? structuredFallback.enabled,
        provider: structuredFallbackDraft?.provider ?? structuredFallback.provider,
        model: structuredFallbackDraft?.model ?? structuredFallback.model,
        temperature: structuredFallbackDraft
          ? (parseTemperature(structuredFallbackDraft.temperature) ?? structuredFallback.temperature)
          : structuredFallback.temperature,
        maxTokens: structuredFallbackDraft
          ? (parseMaxTokens(structuredFallbackDraft.maxTokens) ?? null)
          : (structuredFallback.maxTokens ?? null),
        retryCount: structuredFallbackDraft
          ? parseStructuredRetryCount(structuredFallbackDraft.retryCount)
          : structuredFallback.retryCount,
        requestProtocol: structuredFallbackDraft?.requestProtocol ?? structuredFallback.requestProtocol,
        structuredResponseFormat: structuredFallbackDraft?.structuredResponseFormat ?? structuredFallback.structuredResponseFormat,
        reasoningEffort: structuredFallbackDraft
          ? (structuredFallbackDraft.reasoningEffort || null)
          : (structuredFallback.reasoningEffort ?? null),
      }
      : null;

    await savePresetMutation.mutateAsync({
      id: input.id,
      name: input.name,
      description: input.description,
      routes,
      ...(fallbackSnapshot && fallbackSnapshot.provider && fallbackSnapshot.model
        ? { structuredFallback: fallbackSnapshot }
        : {}),
      useProviderDefaultOutputLimit,
    });
  };

  const canSavePreset = useMemo(
    () => taskTypes.some((taskType) => {
      const draft = getRouteDraft(taskType);
      return Boolean(draft.provider.trim() && draft.model.trim()) && !routeDraftHasErrors(draft);
    }),
    [effectiveRouteMap, routeDrafts, routeMap, taskTypes],
  );

  const overallConnectivityState: ConnectivityState = checkConnectivity.isPending
    ? "checking"
    : connectivitySummary.failed > 0
      ? "failed"
      : connectivitySummary.total > 0
        ? "healthy"
        : "idle";

  const distinctRouteTargets = useMemo(() => {
    const targets = new Map<string, { provider: string; model: string }>();
    for (const taskType of taskTypes) {
      const draft = getRouteDraft(taskType);
      const p = draft.provider.trim();
      const m = draft.model.trim();
      if (p && m) {
        targets.set(`${p}::${m}`, { provider: p, model: m });
      }
    }
    return [...targets.values()];
  }, [effectiveRouteMap, routeDrafts, routeMap, taskTypes]);

  const routingSummary = useMemo(
    () => summarizeActiveModelRouting(
      modelRoutes?.effectiveRoutes ?? [],
      providerConfigs.some((item) => item.isConfigured && item.isActive),
    ),
    [modelRoutes?.effectiveRoutes, providerConfigs],
  );

  useEffect(() => {
    if (highlightTaskType) {
      setActiveTab("routes");
      setRouteViewMode("tasks");
    }
  }, [highlightTaskType]);

  const effectiveRouteViewMode: RouteSetupViewMode = routeViewMode
    ?? (highlightTaskType
      ? "tasks"
      : routingSummary.mode === "dual"
        ? "dual"
        : routingSummary.mode === "multi"
          ? "tasks"
          : "unified");

  const unifiedProvider = unifiedSelection?.provider
    ?? distinctRouteTargets[0]?.provider
    ?? defaultProvider;
  const unifiedModel = unifiedSelection?.model
    ?? distinctRouteTargets[0]?.model
    ?? getPreferredModel(getProviderConfig(providerConfigs, unifiedProvider))
    ?? defaultModel;
  const unifiedModelOptions = useMemo(
    () => getModelOptions(providerConfigs, unifiedProvider, unifiedModel),
    [providerConfigs, unifiedProvider, unifiedModel],
  );

  const handleApplyUnifiedModel = () => {
    const provider = unifiedProvider.trim();
    const model = unifiedModel.trim();
    if (!provider || !model || taskTypes.length === 0) return;
    handleExecuteQuickSwitch({
      targetTaskTypes: [...taskTypes],
      provider,
      primaryModel: model,
      lightweightModel: "",
      preserveTuning: true,
      temperature: "",
      maxTokens: "",
      syncStructuredFallback: false,
      saveImmediately: true,
    });
  };

  const handleSaveDualModel = (input: {
    primaryProvider: string;
    primaryModel: string;
    lightweightProvider: string;
    lightweightModel: string;
  }) => {
    if (taskTypes.length === 0) return;
    const payloads = taskTypes.map((taskType) => {
      const current = getRouteDraft(taskType);
      const isLightweight = LIGHTWEIGHT_ROUTE_TASKS.has(taskType);
      const nextProvider = isLightweight ? input.lightweightProvider : input.primaryProvider;
      const nextModel = isLightweight ? input.lightweightModel : input.primaryModel;
      const providerChanged = current.provider !== nextProvider;
      return buildRouteSavePayload(
        taskType,
        {
          ...current,
          provider: nextProvider,
          model: nextModel,
          ...(providerChanged ? { requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: "" } : {}),
        },
        getRouteDefaultTemperature(taskType),
      );
    });
    saveAllModelRoutesMutation.mutate(payloads);
  };

  const handlePatchTaskTypes = (targets: readonly ModelRouteTaskType[], patch: Partial<RouteDraft>) => {
    setRouteDrafts((prev) => {
      const next = { ...prev };
      for (const taskType of targets) {
        const current = prev[taskType] ?? getRouteDraft(taskType);
        next[taskType] = {
          ...current,
          ...patch,
        };
      }
      return next;
    });
  };

  const handleSaveTaskTypes = (targets: readonly ModelRouteTaskType[]) => {
    const drafts = targets.map((taskType) => getRouteDraft(taskType));
    if (drafts.some((draft) => routeDraftHasErrors(draft))) {
      setActionResult({
        key: "settingsPages:routesFixInvalidRouteValuesBeforeSaving",
        fallback: "请先改正无效的温度或输出上限，再保存。",
      });
      return;
    }
    const payloads = targets.map((taskType) => buildRouteSavePayload(
      taskType,
      getRouteDraft(taskType),
      getRouteDefaultTemperature(taskType),
    ));
    if (payloads.length === 1) {
      saveModelRouteMutation.mutate(payloads[0]);
    } else if (payloads.length > 1) {
      saveAllModelRoutesMutation.mutate(payloads);
    }
  };

  const renderDetailedRouteRow = (taskType: ModelRouteTaskType) => {
    const draft = getRouteDraft(taskType);
    const label = MODEL_ROUTE_LABELS[taskType];
    const providerConfig = getProviderConfig(providerConfigs, draft.provider);
    const providerName = getProviderDisplayName(providerConfigs, draft.provider);
    const effectiveRoute = effectiveRouteMap.get(taskType);
    const isUsingDefaultRoute = !routeMap.has(taskType) && effectiveRoute?.source === "default";
    const connectivity = connectivityMap.get(taskType);
    const connectivityState = resolveConnectivityState(connectivity, checkConnectivity.isPending);
    const isDirty = dirtyTaskTypeSet.has(taskType);
    const matchesTest = Boolean(
      connectivity
      && draft.provider === connectivity.provider
      && draft.model.trim() === connectivity.model
      && draft.requestProtocol === connectivity.testedProtocol
      && draft.structuredResponseFormat === connectivity.testedFormat
      && connectivity.testedReasoningEffort !== undefined
      && (draft.reasoningEffort || null) === (connectivity.testedReasoningEffort ?? null),
    );
    const justCheckedDefault = checkConnectivity.data?.data?.testedAt === connectivitySummary.testedAt
      && !routeMap.has(taskType)
      && !isDirty;

    return (
      <ModelRouteRow
        key={taskType}
        taskType={taskType}
        title={label.title}
        description={label.description}
        draft={draft}
        defaultTemperature={getRouteDefaultTemperature(taskType)}
        useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
        providerConfigs={providerConfigs}
        providerOptions={providerOptions}
        providerName={providerName}
        isUsingDefaultRoute={isUsingDefaultRoute}
        isDirty={isDirty}
        isSaving={isSavingRoutes}
        connectivity={connectivity}
        connectivityState={connectivityState}
        matchesTest={matchesTest}
        justCheckedDefault={justCheckedDefault}
        onPatch={(patch) => patchDraft(taskType, patch)}
        onSave={() => {
          if (!routeDraftHasErrors(draft)) {
            saveModelRouteMutation.mutate(
              buildRouteSavePayload(taskType, draft, getRouteDefaultTemperature(taskType)),
            );
          } else {
            setActionResult({
              key: "settingsPages:routesFixInvalidRouteValuesBeforeSaving",
              fallback: "请先改正无效的温度或输出上限，再保存。",
            });
          }
        }}
        renderPreflight={(leadingSlot) => (
          <ModelRoutePreflightBadge
            taskType={taskType}
            draft={draft}
            disabled={isSavingRoutes}
            providerConfig={providerConfig}
            providerName={providerName}
            effectiveRoute={effectiveRoute}
            compact
            leadingSlot={leadingSlot}
          />
        )}
      />
    );
  };

  return (
    <div className="space-y-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
        <div role="tablist" aria-label={uiI18n.t("modelRouting2", { ns: "settingsPages" })} className="inline-flex items-center gap-1 rounded-lg bg-muted/50 p-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "routes"}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              activeTab === "routes"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setActiveTab("routes")}
          >
            <RouteIcon className="h-4 w-4" aria-hidden="true" />
            <span>{uiI18n.t("tabs.taskRoutes", { ns: "settingsPages" })}</span>
            {dirtyTaskTypes.length > 0 ? (
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                {dirtyTaskTypes.length}
              </Badge>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "resilience"}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              activeTab === "resilience"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setActiveTab("resilience")}
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>{uiI18n.t("tabs.resilience", { ns: "settingsPages" })}</span>
            {resilienceActiveCount > 0 ? (
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                {resilienceActiveCount}
              </Badge>
            ) : null}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
          <span role="status" className="inline-flex items-center gap-2">
            <RouteStatusDot state={overallConnectivityState} />
            {checkConnectivity.isPending
              ? uiI18n.t("checkingActiveRoutes", { ns: "settingsPages" })
              : connectivitySummary.total > 0
                ? uiI18n.t("routesLastCheckRoutesHealthyWithIssues", {
                  ns: "settingsPages",
                  total: uiTextValue(connectivitySummary.total, "template"),
                  healthy: uiTextValue(connectivitySummary.healthy, "template"),
                  failed: uiTextValue(connectivitySummary.failed, "template"),
                })
                : modelRouteConnectivityQuery.isLoading || modelRoutesQuery.isLoading
                  ? uiI18n.t("routesLoadingTheLastCheckResults", { ns: "settingsPages" })
                  : modelRouteConnectivityQuery.isError || modelRoutesQuery.isError
                    ? uiI18n.t("routesNoCheckResultsToDisplay", { ns: "settingsPages" })
                    : uiI18n.t("modelCompatibilityHasNotBeenChecked", { ns: "settingsPages" })}
          </span>
          {connectivitySummary.testedAt ? (
            <span className="hidden sm:inline">
              <UiText namespace="settingsPages" messageKey="checked" values={{ value1: formatDateTime(connectivitySummary.testedAt) }} />
            </span>
          ) : null}
          {checkConnectivity.isError || modelRouteConnectivityQuery.isError ? (
            <span role="alert" className="text-destructive">
              {checkConnectivity.isError
                ? uiI18n.t("routesThisCheckDidNotFinishRunItAgain", { ns: "settingsPages" })
                : uiI18n.t("routesTheLastCheckResultsCouldNotBeLoaded", { ns: "settingsPages" })}
            </span>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => checkConnectivity.mutate()}
            disabled={checkConnectivity.isPending || !modelRoutesQuery.isSuccess}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkConnectivity.isPending ? "animate-spin" : ""}`} />
            {checkConnectivity.isPending
              ? uiI18n.t("routesChecking", { ns: "settingsPages" })
              : uiI18n.t("routesCheckConnections", { ns: "settingsPages" })}
          </Button>
          {!insideModal ? (
            <Button asChild size="sm" variant="ghost">
              <Link to="/settings">
                <ArrowLeft className="h-3.5 w-3.5" />
                {uiI18n.t("backToSystemSettings", { ns: "settingsPages" })}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {actionResult ? (
        <div role="status" className="rounded-lg bg-muted/45 px-3.5 py-2 text-xs text-foreground">
          {presentUiFeedback(actionResult)}
        </div>
      ) : null}

      {activeTab === "routes" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted/45 p-1" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={effectiveRouteViewMode === "unified"}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  effectiveRouteViewMode === "unified"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setRouteViewMode("unified")}
              >
                {uiI18n.t("modelManagement.routeSetupMode.unifiedTab", { ns: "settingsPages" })}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveRouteViewMode === "dual"}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  effectiveRouteViewMode === "dual"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setRouteViewMode("dual")}
              >
                {uiI18n.t("modelManagement.routeSetupMode.dualTab", { ns: "settingsPages" })}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveRouteViewMode === "tasks"}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  effectiveRouteViewMode === "tasks"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setRouteViewMode("tasks")}
              >
                {uiI18n.t("modelManagement.routeSetupMode.tasksTab", { ns: "settingsPages" })}
              </button>
            </div>
            <span className="text-xs text-muted-foreground">
              {uiI18n.t("modelManagement.routeSetupMode.preserveNotice", { ns: "settingsPages" })}
            </span>
          </div>

          {effectiveRouteViewMode === "unified" ? (
            <section className="space-y-4 rounded-xl bg-muted/30 p-5" data-testid="unified-model-route-panel">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  {uiI18n.t("modelManagement.routeSetupMode.unifiedTitle", { ns: "settingsPages" })}
                </h2>
                <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
                  {uiI18n.t("modelManagement.routeSetupMode.unifiedDescription", { ns: "settingsPages" })}
                </p>
              </div>

              <div className="rounded-lg bg-background/75 px-3.5 py-2.5 text-xs text-muted-foreground">
                {distinctRouteTargets.length === 1
                  ? uiI18n.t("modelManagement.routeSetupMode.currentSummarySingle", {
                      ns: "settingsPages",
                      provider: getProviderDisplayName(providerConfigs, distinctRouteTargets[0].provider),
                      model: distinctRouteTargets[0].model,
                    })
                  : routingSummary.mode === "dual"
                    ? uiI18n.t("modelManagement.routeSetupMode.currentSummaryDual", {
                        ns: "settingsPages",
                        primary: routingSummary.primaryModel,
                        lightweight: routingSummary.lightweightModel,
                      })
                    : uiI18n.t("modelManagement.routeSetupMode.currentSummaryMixed", {
                        ns: "settingsPages",
                        count: distinctRouteTargets.length,
                      })}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("modelManagement.routeSetupMode.providerLabel", { ns: "settingsPages" })}
                  </span>
                  <Select
                    size="sm"
                    value={unifiedProvider}
                    onValueChange={(nextProvider) => {
                      const nextModel = getPreferredModel(getProviderConfig(providerConfigs, nextProvider));
                      setUnifiedSelection({ provider: nextProvider, model: nextModel });
                    }}
                    options={providerOptions.map((item) => ({
                      value: item,
                      label: getProviderDisplayName(providerConfigs, item),
                    }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("modelManagement.routeSetupMode.modelLabel", { ns: "settingsPages" })}
                  </span>
                  <SearchableSelect
                    value={unifiedModel}
                    onValueChange={(nextModel) => setUnifiedSelection({ provider: unifiedProvider, model: nextModel })}
                    options={unifiedModelOptions.map((item) => ({ value: item }))}
                    placeholder={uiI18n.t("selectModel", { ns: "settingsPages" })}
                    searchPlaceholder={uiI18n.t("routesSearchModels", { ns: "settingsPages" })}
                    emptyText={uiI18n.t("noModelsAvailableEmpty", { ns: "settingsPages" })}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={isSavingRoutes || !unifiedProvider.trim() || !unifiedModel.trim()}
                  onClick={handleApplyUnifiedModel}
                >
                  {isSavingRoutes
                    ? uiI18n.t("modelManagement.routeSetupMode.applyingButton", { ns: "settingsPages" })
                    : uiI18n.t("modelManagement.routeSetupMode.applyToAllButton", { ns: "settingsPages" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setRouteViewMode("tasks")}
                >
                  {uiI18n.t("modelManagement.routeSetupMode.expandAdvancedButton", { ns: "settingsPages" })}
                </Button>
              </div>
            </section>
          ) : effectiveRouteViewMode === "dual" ? (
            <DualModelRoutePanel
              providerConfigs={providerConfigs}
              providerOptions={providerOptions}
              initialPrimary={{
                provider: routingSummary.primaryProvider || defaultProvider,
                model: routingSummary.primaryModel || defaultModel,
              }}
              initialLightweight={{
                provider: routingSummary.lightweightProvider || defaultProvider,
                model: routingSummary.lightweightModel || defaultModel,
              }}
              isSaving={isSavingRoutes}
              onSaveDual={handleSaveDualModel}
            />
          ) : (
            <FunctionalTaskRoutesPanel
              taskTypes={taskTypes}
              providerConfigs={providerConfigs}
              providerOptions={providerOptions}
              highlightTaskType={highlightTaskType}
              getRouteDraft={getRouteDraft}
              dirtyTaskTypeSet={dirtyTaskTypeSet}
              connectivityMap={connectivityMap}
              isCheckingConnectivity={checkConnectivity.isPending}
              isSavingRoutes={isSavingRoutes}
              onPatchTaskTypes={handlePatchTaskTypes}
              onSaveTaskTypes={handleSaveTaskTypes}
              renderDetailedRouteRow={renderDetailedRouteRow}
              renderAdvancedTools={() => (
                <QuickProviderSwitchPanel
                  taskTypes={taskTypes}
                  providerConfigs={providerConfigs}
                  providerOptions={providerOptions}
                  routeBulkDraft={getBulkDraft()}
                  onPatchBulkDraft={patchBulkDraft}
                  getRouteDraft={getRouteDraft}
                  dirtyTaskTypes={dirtyTaskTypes}
                  failedTaskTypes={failedTaskTypes}
                  emptyRouteTaskTypes={emptyRouteTaskTypes}
                  isSavingRoutes={isSavingRoutes || saveStructuredFallbackMutation.isPending}
                  isStructuredFallbackReady={isStructuredFallbackReady}
                  onExecuteSwitch={handleExecuteQuickSwitch}
                  onSaveAllDirty={handleSaveAllDirty}
                />
              )}
            />
          )}

          <RoutePresetsSection
            presets={presetsQuery.data?.data ?? []}
            isLoading={presetsQuery.isLoading}
            isError={presetsQuery.isError}
            providerConfigs={providerConfigs}
            isSavingPreset={savePresetMutation.isPending}
            applyingPresetId={applyPresetMutation.isPending ? (applyPresetMutation.variables?.id ?? null) : null}
            deletingPresetId={deletePresetMutation.isPending ? (deletePresetMutation.variables?.id ?? null) : null}
            canSaveCurrent={canSavePreset}
            onSavePreset={handleSavePreset}
            onApplyPreset={async (preset) => {
              await applyPresetMutation.mutateAsync(preset);
            }}
            onDeletePreset={async (preset) => {
              await deletePresetMutation.mutateAsync(preset);
            }}
            onRetryLoad={() => {
              void presetsQuery.refetch();
            }}
          />

          <ModelRoutesStickyBar
            dirtyTaskTypes={dirtyTaskTypes}
            isSaving={isSavingRoutes}
            onDiscard={() => setRouteDrafts({})}
            onSaveAll={handleSaveAllDirty}
          />
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl bg-muted/35 p-4 text-xs leading-5 text-muted-foreground">
            <p className="font-medium text-foreground">
              {uiI18n.t("resilience.overviewTitle", { ns: "settingsPages" })}
            </p>
            <p className="mt-1">
              {uiI18n.t("resilience.overviewBody", { ns: "settingsPages" })}
            </p>
          </div>

          <div className="flex items-start justify-between gap-4 rounded-xl bg-muted/25 px-4 py-3.5">
            <div className="space-y-1">
              <label htmlFor="provider-default-output-limit" className="text-sm font-medium">
                {uiI18n.t("routesUseProviderDefaultOutputLimit", { ns: "settingsPages" })}
              </label>
              <p id="provider-default-output-help" className="max-w-prose text-xs leading-5 text-muted-foreground">
                {uiI18n.t("routesProviderDefaultOutputLimitHelp", { ns: "settingsPages" })}
              </p>
              {saveOutputLimit.isError || modelRoutesQuery.isError ? (
                <p role="alert" className="text-xs text-destructive">
                  {uiI18n.t(
                    saveOutputLimit.isError
                      ? "routesProviderDefaultOutputLimitSaveFailed"
                      : "routesProviderDefaultOutputLimitLoadFailed",
                    { ns: "settingsPages" },
                  )}
                </p>
              ) : null}
            </div>
            <Switch
              id="provider-default-output-limit"
              className="mt-1 shrink-0"
              aria-describedby="provider-default-output-help"
              aria-busy={saveOutputLimit.isPending}
              checked={useProviderDefaultOutputLimit}
              disabled={!modelRoutes || saveOutputLimit.isPending}
              onCheckedChange={(enabled) => saveOutputLimit.mutate(enabled)}
            />
          </div>

          <RouteFallbackChainCard
            taskTypes={taskTypes}
            providerConfigs={providerConfigs}
            providerOptions={providerOptions}
            defaultProvider={defaultProvider}
            defaultModel={defaultModel}
            useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
          />

          <StructuredFallbackCard
            taskTypes={taskTypes}
            providerConfigs={providerConfigs}
            providerOptions={providerOptions}
            defaultProvider={defaultProvider}
            defaultModel={defaultModel}
            useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
            structuredFallback={structuredFallback}
            isReady={isStructuredFallbackReady}
            isLoadError={isStructuredFallbackLoadError}
            isLoading={isStructuredFallbackLoading}
            isFetching={structuredFallbackQuery.isFetching}
            isSaving={saveStructuredFallbackMutation.isPending}
            draft={structuredFallbackDraft}
            cooldownDraft={structuredCooldownDraft}
            overridesDraft={structuredOverridesDraft}
            onPatchDraft={patchStructuredFallbackDraft}
            onSetCooldownDraft={(updater) => setStructuredCooldownDraft(updater)}
            onSetOverridesDraft={(updater) => setStructuredOverridesDraft(updater)}
            onRefetch={() => {
              void structuredFallbackQuery.refetch();
            }}
            onSave={(payload) => saveStructuredFallbackMutation.mutate(payload)}
            onValidationError={(feedback) => setActionResult(feedback)}
          />
        </div>
      )}
    </div>
  );
}
