import {formatConnectivityStatus} from "./models/routes/presentation";
import { ModelRoutePreflightBadge } from "./models/routes/ModelRoutePreflightBadge";
import { RouteFallbackChainCard } from "./models/routes/RouteFallbackChainCard";
import { StructuredFallbackAdvancedSection } from "./models/routes/StructuredFallbackAdvancedSection";
import {
  buildHealthCooldownPayload,
  buildStructuredOverridesPatch,
  healthCooldownHasErrors,
  healthCooldownToDraft,
  structuredOverrideToDraft,
  validateStructuredOverrideDraft,
  type HealthCooldownDraft,
  type StructuredOverrideDraft,
} from "./models/routes/fallbackConfig.utils";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatDateTime, presentUiFeedback, type UiFeedback } from "@/i18n";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CopyCheck, RefreshCw, Save } from "lucide-react";
import type { ModelRoutesResponse, SaveStructuredFallbackPayload } from "@/api/settings";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  getAPIKeySettings,
  getModelRoutes,
  getModelRouteConnectivity,
  getStructuredFallbackConfig,
   saveModelRoute, saveModelRoutes,
  saveProviderDefaultOutputLimit,
  saveStructuredFallbackConfig,
  testModelRouteConnectivity,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import ModelRouteFields from "./ModelRouteFields";
import { MODEL_ROUTE_LABELS } from "./modelRouteLabels";
import {
  buildRouteSavePayload,
  validateRouteDraft,
  routeDraftHasErrors,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
  isSameRouteDraft,
  parseStructuredRetryCount,
  resolveConnectivityState,
  type ConnectivityState,
  type RouteDraft,
  type RouteSavePayload,
  type StructuredFallbackDraft,
} from "./modelRoutes.utils";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";

function RouteStatusDot({ state }: { state: ConnectivityState }) {
  useUiTranslation("settingsPages");
  const colorClass = state === "healthy"
    ? "bg-emerald-500"
    : state === "failed"
      ? "bg-red-500"
      : state === "checking"
        ? "bg-amber-400"
        : "bg-slate-300";

  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${colorClass}`} aria-hidden="true" />;
}

export default function ModelRoutesPage() {
  useUiTranslation("settingsPages");
  const queryClient = useQueryClient();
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

  const saveOutputLimit = useMutation({
    mutationFn: saveProviderDefaultOutputLimit,
    onSuccess: async (response) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.settings.modelRoutes });
      queryClient.setQueryData<ApiResponse<ModelRoutesResponse>>(queryKeys.settings.modelRoutes, (current) =>
        current?.data && response.data ? { ...current, data: { ...current.data, ...response.data } } : current);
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
    onSuccess: async result => {
      await queryClient.cancelQueries({ queryKey: queryKeys.settings.modelRouteConnectivity });
      queryClient.setQueryData(queryKeys.settings.modelRouteConnectivity, result);
    },
  });

  const structuredFallbackQuery = useQuery({
    queryKey: queryKeys.settings.structuredFallback,
    queryFn: getStructuredFallbackConfig,
    refetchOnWindowFocus: false,
  });

  const saveModelRouteMutation = useMutation({
    mutationFn: (payload: RouteSavePayload) => saveModelRoute(payload),
    onSuccess: async () => {
      setActionResult({key:"settingsPages:routesSavedThisTaskWillUseTheNewRoute",fallback:"保存完成，这个任务会使用新路由。"});
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutes }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRouteConnectivity }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.quickSetup }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboarding.firstNovel }),
      ]);
    },
  });

  const saveAllModelRoutesMutation = useMutation({
    mutationFn: async (payloads: RouteSavePayload[]) => {
      await saveModelRoutes({ routes: payloads });
      return payloads.length;
    },
    onSuccess: async (count) => {
      setActionResult({key:"settingsPages:routesSavedTasksWillUseTheNewRoutes",params:{count},fallback:`保存完成，${count} 个任务会使用新路由。`});
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutes }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRouteConnectivity }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.quickSetup }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboarding.firstNovel }),
      ]);
    },
  });

  const saveStructuredFallbackMutation = useMutation({
    mutationFn: (payload: SaveStructuredFallbackPayload) => saveStructuredFallbackConfig(payload),
    onSuccess: async () => {
      setStructuredCooldownDraft(null);
      setStructuredOverridesDraft(null);
      setActionResult({key:"settingsPages:routesStructuredRequestRecoverySettingsSaved",fallback:"结构化调用容错设置已保存。"});
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.structuredFallback }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRouteConnectivity }),
      ]);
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
  const taskTypes = modelRoutes?.taskTypes ?? [];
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

  function applyBulkDraftToRoutes(targetTaskTypes: ModelRouteTaskType[]) {
    if (targetTaskTypes.length === 0) {
      setActionResult({key:"settingsPages:routesNoTasksNeedTheseSettings",fallback:"没有需要套用的任务。"});
      return;
    }
    const draft = getBulkDraft();
    if (routeDraftHasErrors(draft)) {
      setActionResult({key:"settingsPages:routesFixInvalidRouteValuesBeforeSaving",fallback:"请先改正无效的温度或输出上限，再保存。"});
      return;
    }
    setRouteDrafts((prev) => {
      const next = { ...prev };
      targetTaskTypes.forEach((taskType) => {
        next[taskType] = { ...draft };
      });
      return next;
    });
    setActionResult({key:"settingsPages:routesModelSettingsFilledInForTasksSaveTo",params:{length:targetTaskTypes.length},fallback:`模型设置填入 ${targetTaskTypes.length} 个任务，保存后生效。`});
  }

  function getStructuredFallbackDraft(): StructuredFallbackDraft {
    if (structuredFallbackDraft) {
      return structuredFallbackDraft;
    }
    return {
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
  }

  function patchStructuredFallbackDraft(patch: Partial<StructuredFallbackDraft>) {
    if (!isStructuredFallbackReady) return;
    const current = getStructuredFallbackDraft();
    setStructuredFallbackDraft({
      ...current,
      ...patch,
    });
  }

  const fallbackDraft = getStructuredFallbackDraft();
  const fallbackErrors = validateRouteDraft(fallbackDraft);
  const activeStructuredCooldownDraft = structuredCooldownDraft ?? healthCooldownToDraft(structuredFallback?.healthCooldown);
  const activeStructuredOverridesDraft = useMemo(() => {
    if (structuredOverridesDraft) return structuredOverridesDraft;
    const mapped: Record<string, StructuredOverrideDraft> = {};
    for (const [key, override] of Object.entries(structuredFallback?.overrides ?? {})) {
      if (!override || typeof override !== "object") continue;
      mapped[key] = structuredOverrideToDraft(override);
    }
    return mapped;
  }, [structuredFallback?.overrides, structuredOverridesDraft]);
  const routeBulkDraft = getBulkDraft();
  const routeBulkErrors = validateRouteDraft(routeBulkDraft);
  const temperatureErrorText = uiI18n.t("routesTemperatureMustBeBetweenZeroAndTwo", {ns: "settingsPages"});
  const maxTokensErrorText = uiI18n.t("routesMaxTokensMustBeAPositiveInteger", {ns: "settingsPages"});

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 px-1 py-3">
        <div className="space-y-1">
          <label htmlFor="provider-default-output-limit" className="text-sm font-medium">
            {uiI18n.t("routesUseProviderDefaultOutputLimit", { ns: "settingsPages" })}
          </label>
          <p id="provider-default-output-help" className="max-w-prose text-sm text-muted-foreground">
            {uiI18n.t("routesProviderDefaultOutputLimitHelp", { ns: "settingsPages" })}
          </p>
          {saveOutputLimit.isError || modelRoutesQuery.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {uiI18n.t(saveOutputLimit.isError ? "routesProviderDefaultOutputLimitSaveFailed" : "routesProviderDefaultOutputLimitLoadFailed", { ns: "settingsPages" })}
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
      <Card>
        <CardHeader>
          <CardTitle>{uiI18n.t("routesConnectionCheck", {ns: "settingsPages"})}</CardTitle>
          <CardDescription>{uiI18n.t("routesCheckingSendsChatAndStructuredRequestsToSaved", {ns: "settingsPages"})}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2 text-sm text-muted-foreground">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span role="status" className="inline-flex items-center gap-2">
                <RouteStatusDot
                  state={checkConnectivity.isPending
                    ? "checking"
                    : connectivitySummary.failed > 0
                      ? "failed"
                      : connectivitySummary.total > 0
                        ? "healthy"
                        : "idle"}
                />
                {checkConnectivity.isPending
                  ? uiI18n.t("checkingActiveRoutes", {ns: "settingsPages"})
                  : connectivitySummary.total > 0
                    ? uiI18n.t("routesLastCheckRoutesHealthyWithIssues", {ns: "settingsPages", total: uiTextValue((connectivitySummary.total), "template"), healthy: uiTextValue((connectivitySummary.healthy), "template"), failed: uiTextValue((connectivitySummary.failed), "template")})
                    : modelRouteConnectivityQuery.isLoading || modelRoutesQuery.isLoading ? uiI18n.t("routesLoadingTheLastCheckResults", {ns: "settingsPages"})
                      : modelRouteConnectivityQuery.isError || modelRoutesQuery.isError ? uiI18n.t("routesNoCheckResultsToDisplay", {ns: "settingsPages"}) : uiI18n.t("modelCompatibilityHasNotBeenChecked", {ns: "settingsPages"})}
              </span>
              {checkConnectivity.isError || modelRouteConnectivityQuery.isError ? <span role="alert" className="text-destructive">
                {checkConnectivity.isError ? uiI18n.t("routesThisCheckDidNotFinishRunItAgain", {ns: "settingsPages"}) : uiI18n.t("routesTheLastCheckResultsCouldNotBeLoaded", {ns: "settingsPages"})}
              </span> : null}
              {connectivitySummary.testedAt ? (
                <span><UiText namespace="settingsPages" messageKey="checked" values={{value1: (formatDateTime(connectivitySummary.testedAt))}} /></span>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => checkConnectivity.mutate()}
              disabled={checkConnectivity.isPending || !modelRoutesQuery.isSuccess}
            >
              <RefreshCw className={`h-4 w-4 ${checkConnectivity.isPending ? "animate-spin" : ""}`} />
              {checkConnectivity.isPending ? uiI18n.t("routesChecking", {ns: "settingsPages"}) : uiI18n.t("routesCheckConnections", {ns: "settingsPages"})}
            </Button>
            <Button asChild variant="outline">
              <Link to="/settings">
                <ArrowLeft className="h-4 w-4" />
                {uiI18n.t("backToSystemSettings", {ns: "settingsPages"})}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CopyCheck className="h-5 w-5" />
            {uiI18n.t("applyAModelToMultipleTasks", {ns: "settingsPages"})}</CardTitle>
          <CardDescription>{uiI18n.t("chooseAModelConfigurationAndApplyItToMultiple", {ns: "settingsPages"})}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ModelRouteFields
            useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
            draft={routeBulkDraft}
            providerConfigs={providerConfigs}
            providerOptions={providerOptions}
            onPatch={patchBulkDraft}
            temperaturePlaceholder="0.7"
            maxTokensPlaceholder={uiI18n.t("routesLeaveBlankForTheSystemDefault",{ns:"settingsPages"})}
            modelEmptyText={uiI18n.t("routesNoModelsAvailableForThisProvider",{ns:"settingsPages"})}
            manualModelPlaceholder={uiI18n.t("routesYouCanAlsoEnterAModelName",{ns:"settingsPages"})}
            showProtocolFields={false}
            temperatureError={routeBulkErrors.temperature ? temperatureErrorText : undefined}
            maxTokensError={routeBulkErrors.maxTokens ? maxTokensErrorText : undefined}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-muted-foreground"><UiText namespace="settingsPages" messageKey="tasksWithUnsavedChangesTasksWithIssuesEmptyRoutes" values={{length: (dirtyTaskTypes.length), length2: (failedTaskTypes.length), length3: (emptyRouteTaskTypes.length)}} /></div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyBulkDraftToRoutes(taskTypes)}
                disabled={!routeBulkDraft.provider.trim() || !routeBulkDraft.model.trim() || taskTypes.length === 0}
              >
                <CopyCheck className="h-4 w-4" />
                {uiI18n.t("applyToAllTasks", {ns: "settingsPages"})}</Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyBulkDraftToRoutes(failedTaskTypes)}
                disabled={!routeBulkDraft.provider.trim() || !routeBulkDraft.model.trim() || failedTaskTypes.length === 0}
              >
                <CopyCheck className="h-4 w-4" />
                {uiI18n.t("applyToTasksWithIssues", {ns: "settingsPages"})}</Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyBulkDraftToRoutes(emptyRouteTaskTypes)}
                disabled={!routeBulkDraft.provider.trim() || !routeBulkDraft.model.trim() || emptyRouteTaskTypes.length === 0}
              >
                <CopyCheck className="h-4 w-4" />
                {uiI18n.t("fillEmptyTaskRoutes", {ns: "settingsPages"})}</Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  const drafts = dirtyTaskTypes.map((taskType) => getRouteDraft(taskType));
                  if (drafts.some((draft) => routeDraftHasErrors(draft))) {
                    setActionResult({key:"settingsPages:routesFixInvalidRouteValuesBeforeSaving",fallback:"请先改正无效的温度或输出上限，再保存。"});
                    return;
                  }
                  saveAllModelRoutesMutation.mutate(
                    dirtyTaskTypes.map((taskType) => buildRouteSavePayload(taskType, getRouteDraft(taskType), getRouteDefaultTemperature(taskType))),
                  );
                }}
                disabled={isSavingRoutes || dirtyTaskTypes.length === 0}
              >
                <Save className="h-4 w-4" />
                {saveAllModelRoutesMutation.isPending ? uiI18n.t("savingEllipsis", {ns: "settingsPages"}) : uiI18n.t("saveAllChanges", {ns: "settingsPages", value1: uiTextValue((dirtyTaskTypes.length > 0 ? ` (${dirtyTaskTypes.length})` : ""), "template")})}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{uiI18n.t("structuredRequestRecovery", {ns: "settingsPages"})}</CardTitle>
          <CardDescription>{uiI18n.t("whenTheServerIsBusyARequestTimesOut", {ns: "settingsPages"})}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex flex-wrap items-center justify-between gap-3">
            <span className="space-y-1">
              <span className="block font-medium">{uiI18n.t("retriesForServerErrors", {ns: "settingsPages"})}</span>
              <span className="block text-sm text-muted-foreground">{uiI18n.t("useForNoRetriesEachRetryMakesAnotherModel", {ns: "settingsPages"})}</span>
            </span>
            <span className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                max="3"
                step="1"
                disabled={!isStructuredFallbackReady}
                value={fallbackDraft.retryCount}
                onChange={(event) => patchStructuredFallbackDraft({ retryCount: event.target.value })}
                className="h-9 w-20 rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                aria-label={uiI18n.t("retriesForServerErrors", {ns: "settingsPages"})}
              />
              <span className="text-sm text-muted-foreground">{uiI18n.t("times", {ns: "settingsPages"})}</span>
            </span>
          </label>

          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-medium">{uiI18n.t("enableFallbackModel", {ns: "settingsPages"})}</div>
              <div className="text-sm text-muted-foreground">{uiI18n.t("theFallbackModelIsUsedOnlyAfterTheCurrent", {ns: "settingsPages"})}</div>
            </div>
            <Switch
              checked={fallbackDraft.enabled}
              disabled={!isStructuredFallbackReady}
              onCheckedChange={(checked) => patchStructuredFallbackDraft({ enabled: checked })}
            />
          </div>

          <ModelRouteFields
            useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
            draft={fallbackDraft}
            disabled={!isStructuredFallbackReady}
            providerConfigs={providerConfigs}
            providerOptions={providerOptions}
            onPatch={patchStructuredFallbackDraft}
            temperaturePlaceholder="0.2"
            maxTokensPlaceholder={uiI18n.t("routesLeaveBlankForTheSystemDefault",{ns:"settingsPages"})}
            modelEmptyText={uiI18n.t("routesNoModelsAvailableForThisProvider",{ns:"settingsPages"})}
            manualModelPlaceholder={uiI18n.t("routesYouCanAlsoEnterAModelName",{ns:"settingsPages"})}
            temperatureError={fallbackErrors.temperature ? temperatureErrorText : undefined}
            maxTokensError={fallbackErrors.maxTokens ? maxTokensErrorText : undefined}
          />

          <StructuredFallbackAdvancedSection
            taskTypes={taskTypes}
            providerConfigs={providerConfigs}
            providerOptions={providerOptions}
            defaultProvider={defaultProvider}
            defaultModel={defaultModel}
            useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
            healthCooldown={activeStructuredCooldownDraft}
            overrides={activeStructuredOverridesDraft}
            disabled={!isStructuredFallbackReady}
            onPatchHealthCooldown={(patch) => {
              if (!isStructuredFallbackReady) return;
              setStructuredCooldownDraft((prev) => ({
                ...(prev ?? healthCooldownToDraft(structuredFallback?.healthCooldown)),
                ...patch,
              }));
            }}
            onAddOverride={(key, entry) => {
              if (!isStructuredFallbackReady) return;
              setStructuredOverridesDraft((prev) => ({
                ...(prev ?? activeStructuredOverridesDraft),
                [key]: entry,
              }));
            }}
            onPatchOverride={(key, patch) => {
              if (!isStructuredFallbackReady) return;
              setStructuredOverridesDraft((prev) => {
                const current = prev ?? activeStructuredOverridesDraft;
                if (!current[key]) return current;
                return { ...current, [key]: { ...current[key], ...patch } };
              });
            }}
            onRemoveOverride={(key) => {
              if (!isStructuredFallbackReady) return;
              setStructuredOverridesDraft((prev) => {
                const next = { ...(prev ?? activeStructuredOverridesDraft) };
                delete next[key];
                return next;
              });
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
            {isStructuredFallbackLoadError ? (
              <p role="alert" className="text-xs text-destructive">
                {uiI18n.t("structuredFallbackLoadFailed", { ns: "settingsPages" })}
              </p>
            ) : isStructuredFallbackLoading ? (
              <p role="status" className="text-xs text-muted-foreground">
                {uiI18n.t("structuredFallbackLoading", { ns: "settingsPages" })}
              </p>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-2">
              {isStructuredFallbackLoadError ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={structuredFallbackQuery.isFetching}
                  onClick={() => {
                    void structuredFallbackQuery.refetch();
                  }}
                >
                  {uiI18n.t("reload", { ns: "settingsPages" })}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (!isStructuredFallbackReady) return;
                  const hasBaseRouteErrors = routeDraftHasErrors(fallbackDraft);
                  const overrideErrorsList = Object.values(activeStructuredOverridesDraft).map(validateStructuredOverrideDraft);
                  const hasOverrideRouteFieldErrors = overrideErrorsList.some((err) => Boolean(err.temperature || err.maxTokens));
                  const hasOverrideRetryErrors = overrideErrorsList.some((err) => Boolean(err.retryCount));
                  const hasCooldownErrors = healthCooldownHasErrors(activeStructuredCooldownDraft);
                  if (hasCooldownErrors || hasOverrideRetryErrors) {
                    setActionResult({
                      key: "settingsPages:routeFallbackValidationFailed",
                      fallback: "请先修正降级链或冷却参数中的无效内容再保存。",
                    });
                    return;
                  }
                  if (hasBaseRouteErrors || hasOverrideRouteFieldErrors) {
                    setActionResult({
                      key: "settingsPages:routesFixInvalidRouteValuesBeforeSaving",
                      fallback: "请先改正无效的温度或输出上限，再保存。",
                    });
                    return;
                  }
                  const payload: SaveStructuredFallbackPayload = {
                    enabled: fallbackDraft.enabled,
                    provider: fallbackDraft.provider,
                    model: fallbackDraft.model,
                    temperature: fallbackDraft.temperature.trim() ? Number(fallbackDraft.temperature) : 0.2,
                    maxTokens: fallbackDraft.maxTokens.trim() ? Number(fallbackDraft.maxTokens) : null,
                    retryCount: parseStructuredRetryCount(fallbackDraft.retryCount),
                    requestProtocol: fallbackDraft.requestProtocol,
                    structuredResponseFormat: fallbackDraft.structuredResponseFormat,
                    reasoningEffort: fallbackDraft.reasoningEffort || null,
                    ...(structuredOverridesDraft !== null
                      ? { overrides: buildStructuredOverridesPatch(structuredFallback?.overrides, structuredOverridesDraft) }
                      : {}),
                    ...(structuredCooldownDraft !== null
                      ? { healthCooldown: buildHealthCooldownPayload(structuredCooldownDraft) }
                      : {}),
                  };
                  saveStructuredFallbackMutation.mutate(payload);
                }}
                disabled={!isStructuredFallbackReady || saveStructuredFallbackMutation.isPending || !fallbackDraft.provider.trim() || !fallbackDraft.model.trim()}
              >
                {saveStructuredFallbackMutation.isPending ? uiI18n.t("savingEllipsis", {ns: "settingsPages"}) : uiI18n.t("saveRecoverySettings", {ns: "settingsPages"})}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <RouteFallbackChainCard
        taskTypes={taskTypes}
        providerConfigs={providerConfigs}
        providerOptions={providerOptions}
        defaultProvider={defaultProvider}
        defaultModel={defaultModel}
        useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
      />

      {taskTypes.map((taskType) => {
        const draft = getRouteDraft(taskType);
        const draftErrors = validateRouteDraft(draft);
        const label = MODEL_ROUTE_LABELS[taskType];
        const providerConfig = getProviderConfig(providerConfigs, draft.provider);
        const providerName = getProviderDisplayName(providerConfigs, draft.provider);
        const effectiveRoute = effectiveRouteMap.get(taskType);
        const isUsingDefaultRoute = !routeMap.has(taskType) && effectiveRoute?.source === "default";
        const connectivity = connectivityMap.get(taskType);
        const connectivityState = resolveConnectivityState(
          connectivity,
          checkConnectivity.isPending,
        );
        const isDirty = dirtyTaskTypeSet.has(taskType);
        const matchesTest = connectivity && draft.provider === connectivity.provider && draft.model.trim() === connectivity.model
          && draft.requestProtocol === connectivity.testedProtocol && draft.structuredResponseFormat === connectivity.testedFormat
          && connectivity.testedReasoningEffort !== undefined
          && (draft.reasoningEffort || null) === (connectivity.testedReasoningEffort ?? null);
        const recommendation = connectivity?.recommendation;
        const justCheckedDefault = checkConnectivity.data?.data?.testedAt === connectivitySummary.testedAt
          && !routeMap.has(taskType) && !isDirty;
        const canUseRecommendation = recommendation && (matchesTest || justCheckedDefault);

        return (
          <Card key={taskType}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <span>{label.title}</span>
                {isUsingDefaultRoute ? (
                  <Badge variant="outline">
                    {uiI18n.t("modelManagement.routePreflight.usingDefaultBadge", { ns: "settingsPages" })}
                  </Badge>
                ) : null}
                <span className="inline-flex items-center gap-2 rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground">
                  <RouteStatusDot state={connectivityState} />
                  {connectivityState === "healthy"
                    ? uiI18n.t("routesLastCheckPassed", {ns: "settingsPages"})
                    : connectivityState === "failed"
                      ? uiI18n.t("routesLastCheckFoundIssues", {ns: "settingsPages"})
                      : connectivityState === "checking"
                        ? uiI18n.t("checking2", {ns: "settingsPages"})
                        : uiI18n.t("notChecked", {ns: "settingsPages"})}
                </span>
                {isDirty ? <Badge variant="secondary">{uiI18n.t("unsaved", {ns: "settingsPages"})}</Badge> : null}
              </CardTitle>
              <CardDescription>
                {label.description}
                <span className="ml-2 text-xs"><UiText namespace="settingsPages" messageKey="id" values={{taskType: (taskType)}} /></span>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <ModelRouteFields
                useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
                draft={draft}
                providerConfigs={providerConfigs}
                providerOptions={providerOptions}
                onPatch={(patch) => patchDraft(taskType, patch)}
                temperaturePlaceholder={String(getRouteDefaultTemperature(taskType))}
                maxTokensPlaceholder={uiI18n.t("routesLeaveBlankForTheSystemDefault",{ns:"settingsPages"})}
                modelEmptyText={uiI18n.t("routesNoModelsAvailableForThisProvider",{ns:"settingsPages"})}
                manualModelPlaceholder={uiI18n.t("routesYouCanAlsoEnterAModelName",{ns:"settingsPages"})}
                temperatureError={draftErrors.temperature ? temperatureErrorText : undefined}
                maxTokensError={draftErrors.maxTokens ? maxTokensErrorText : undefined}
              />

              <div className="flex items-center justify-between gap-3">
                <div className="space-y-1 text-xs text-muted-foreground">
                  <div>
                    {isDirty
                      ? uiI18n.t("formChangesTakeEffectAfterSaving", { ns: "settingsPages" })
                      : isUsingDefaultRoute && draft.provider.trim() && draft.model.trim()
                        ? uiI18n.t("modelManagement.routePreflight.usingDefaultHint", {
                          ns: "settingsPages",
                          provider: uiTextValue(providerName, "template"),
                          model: uiTextValue(draft.model.trim(), "template"),
                        })
                        : uiI18n.t("taskProvider", { ns: "settingsPages", providerName: uiTextValue((providerName), "template") })}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <RouteStatusDot state={connectivityState} />
                    <span>{formatConnectivityStatus(connectivity)}</span>
                  </div>
                  {connectivity?.structured ? (
                    <div><UiText namespace="settingsPages" messageKey="protocolStructuredStrategy" values={{value1: (connectivity.structured.requestProtocol ?? connectivity.requestProtocol ?? uiI18n.t("none", {ns: "settingsPages"})), value2: (connectivity.structured.strategy ?? uiI18n.t("none", {ns: "settingsPages"})), value3: (connectivity.structured.reasoningForcedOff ? uiI18n.t("disableThinking", {ns: "settingsPages"}) : uiI18n.t("keepThinking", {ns: "settingsPages"})), value4: (connectivity.structured.fallbackAvailable ? uiI18n.t("fallbackModelAvailable", {ns: "settingsPages"}) : uiI18n.t("fallbackModelDisabled", {ns: "settingsPages"}))}} /></div>
                  ) : null}
                  {connectivity && !matchesTest && !justCheckedDefault ? <div>{uiI18n.t("routesTheLastCheckUsedTheConfigurationSavedAt", {ns: "settingsPages"})}</div> : null}
                  {canUseRecommendation ? <div className="flex flex-wrap items-center gap-2">
                    <span><UiText namespace="settingsPages" messageKey="routesRecommendedProtocolOutputFormat" values={{requestProtocol: (recommendation.requestProtocol), structuredResponseFormat: (recommendation.structuredResponseFormat)}} /></span>
                    <Button type="button" variant="outline" size="sm" onClick={() => patchDraft(taskType, {
                      provider: connectivity!.provider, model: connectivity!.model, ...recommendation,
                    })}>{uiI18n.t("routesUseRecommendation", {ns: "settingsPages"})}</Button>
                    <span>{uiI18n.t("routesSaveTheRouteToApplyIt", {ns: "settingsPages"})}</span>
                  </div> : null}
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    if (!routeDraftHasErrors(draft)) {
                      saveModelRouteMutation.mutate(buildRouteSavePayload(taskType, draft, getRouteDefaultTemperature(taskType)));
                    } else {
                      setActionResult({key:"settingsPages:routesFixInvalidRouteValuesBeforeSaving",fallback:"请先改正无效的温度或输出上限，再保存。"});
                    }
                  }}
                  disabled={isSavingRoutes || !draft.provider.trim() || !draft.model.trim()}
                >
                  <Save className="h-4 w-4" />
                  {uiI18n.t("saveRoute", {ns: "settingsPages"})}</Button>
              </div>
              <ModelRoutePreflightBadge
                taskType={taskType}
                draft={draft}
                disabled={isSavingRoutes}
                providerConfig={providerConfig}
                providerName={providerName}
                effectiveRoute={effectiveRoute}
              />
            </CardContent>
          </Card>
        );
      })}

      {actionResult ? <div className="text-sm text-muted-foreground">{presentUiFeedback(actionResult)}</div> : null}
    </div>
  );
}
