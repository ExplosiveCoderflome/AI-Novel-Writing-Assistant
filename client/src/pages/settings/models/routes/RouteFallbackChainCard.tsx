import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import type { APIKeyStatus } from "@/api/settings";
import { getRouteFallbackConfig, saveRouteFallbackConfig } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation, type UiFeedback, presentUiFeedback } from "@/i18n";
import ModelRouteFields from "../../ModelRouteFields";
import { MODEL_ROUTE_LABELS } from "../../modelRouteLabels";
import type { RouteDraft } from "../../modelRoutes.utils";
import {
  buildRouteFallbackSavePayload,
  MAX_COOLDOWN_SECONDS,
  MAX_FAILURE_THRESHOLD,
  MIN_COOLDOWN_SECONDS,
  MIN_FAILURE_THRESHOLD,
  moveArrayItem,
  routeFallbackDraftHasErrors,
  routeFallbackSettingsToDraft,
  validateChainEntryDraft,
  validateHealthCooldownDraft,
  type HealthCooldownDraft,
  type RouteFallbackSettingsDraft,
} from "./fallbackConfig.utils";

interface RouteFallbackChainCardProps {
  taskTypes: ModelRouteTaskType[];
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  defaultProvider: string;
  defaultModel: string;
  useProviderDefaultOutputLimit: boolean;
}

export function RouteFallbackChainCard({
  taskTypes,
  providerConfigs,
  providerOptions,
  defaultProvider,
  defaultModel,
  useProviderDefaultOutputLimit,
}: RouteFallbackChainCardProps) {
  useUiTranslation("settingsPages");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<RouteFallbackSettingsDraft | null>(null);
  const [selectedTaskToAdd, setSelectedTaskToAdd] = useState<string>("");
  const [feedback, setFeedback] = useState<UiFeedback>("");

  const fallbackQuery = useQuery({
    queryKey: queryKeys.settings.routeFallback,
    queryFn: getRouteFallbackConfig,
    refetchOnWindowFocus: false,
  });

  const savedData = fallbackQuery.data?.data;
  const isConfigReady = fallbackQuery.isSuccess && savedData != null;
  const isLoadError = fallbackQuery.isError || (fallbackQuery.isSuccess && savedData == null);
  const isConfigLoading = !isConfigReady && !isLoadError;
  const activeDraft = useMemo(
    () => draft ?? routeFallbackSettingsToDraft(savedData),
    [draft, savedData],
  );
  const coolingDownTargets = savedData?.coolingDownTargets ?? [];
  const configuredKeys = Object.keys(activeDraft.chains);
  const availableTaskTypes = taskTypes.filter((taskType) => !Object.prototype.hasOwnProperty.call(activeDraft.chains, taskType));
  const addTargetKey = availableTaskTypes.includes(selectedTaskToAdd as ModelRouteTaskType)
    ? selectedTaskToAdd
    : (availableTaskTypes[0] ?? "");
  const cooldownErrors = validateHealthCooldownDraft(activeDraft.healthCooldown);

  const saveMutation = useMutation({
    mutationFn: saveRouteFallbackConfig,
    onSuccess: async (response) => {
      if (response.data) {
        queryClient.setQueryData(queryKeys.settings.routeFallback, response);
      } else {
        await queryClient.invalidateQueries({ queryKey: queryKeys.settings.routeFallback });
      }
      setDraft(null);
      setFeedback({ key: "settingsPages:routeFallbackSaved", fallback: "任务路由降级链配置已保存。" });
    },
    onError: () => {
      setFeedback({ key: "settingsPages:routeFallbackSaveFailed", fallback: "保存任务路由降级链配置失败。" });
    },
  });

  const createDefaultEntry = (): RouteDraft => ({
    provider: defaultProvider,
    model: defaultModel,
    temperature: "",
    maxTokens: "",
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
    reasoningEffort: "",
  });

  const updateDraft = (updater: (current: RouteFallbackSettingsDraft) => RouteFallbackSettingsDraft) => {
    if (!isConfigReady) return;
    setDraft((prev) => updater(prev ?? routeFallbackSettingsToDraft(savedData)));
  };

  const patchCooldown = (patch: Partial<HealthCooldownDraft>) => {
    updateDraft((current) => ({
      ...current,
      healthCooldown: { ...current.healthCooldown, ...patch },
    }));
  };

  const handleAddChain = () => {
    if (!isConfigReady || !addTargetKey) return;
    updateDraft((current) => ({
      ...current,
      chains: {
        ...current.chains,
        [addTargetKey]: [createDefaultEntry()],
      },
    }));
    setSelectedTaskToAdd("");
  };

  const handleRemoveChain = (key: string) => {
    updateDraft((current) => {
      const nextChains = { ...current.chains };
      delete nextChains[key];
      return { ...current, chains: nextChains };
    });
  };

  const handleAddEntry = (key: string) => {
    updateDraft((current) => ({
      ...current,
      chains: {
        ...current.chains,
        [key]: [...(current.chains[key] ?? []), createDefaultEntry()],
      },
    }));
  };

  const handlePatchEntry = (key: string, index: number, patch: Partial<RouteDraft>) => {
    updateDraft((current) => {
      const list = [...(current.chains[key] ?? [])];
      if (!list[index]) return current;
      list[index] = { ...list[index], ...patch };
      return { ...current, chains: { ...current.chains, [key]: list } };
    });
  };

  const handleMoveEntry = (key: string, index: number, delta: -1 | 1) => {
    updateDraft((current) => ({
      ...current,
      chains: {
        ...current.chains,
        [key]: moveArrayItem(current.chains[key] ?? [], index, delta),
      },
    }));
  };

  const handleRemoveEntry = (key: string, index: number) => {
    updateDraft((current) => {
      const list = (current.chains[key] ?? []).filter((_, idx) => idx !== index);
      const nextChains = { ...current.chains };
      if (list.length === 0) {
        delete nextChains[key];
      } else {
        nextChains[key] = list;
      }
      return { ...current, chains: nextChains };
    });
  };

  const resolveTaskTitle = (key: string): string => (
    key in MODEL_ROUTE_LABELS
      ? MODEL_ROUTE_LABELS[key as ModelRouteTaskType].title
      : key
  );

  const handleSave = () => {
    if (!isConfigReady) return;
    if (routeFallbackDraftHasErrors(activeDraft)) {
      setFeedback({
        key: "settingsPages:routeFallbackValidationFailed",
        fallback: "请先修正降级链或冷却参数中的无效内容再保存。",
      });
      return;
    }
    saveMutation.mutate(buildRouteFallbackSavePayload(activeDraft));
  };

  const thresholdErrorText = uiI18n.t("healthCooldownThresholdError", {
    ns: "settingsPages",
    min: MIN_FAILURE_THRESHOLD,
    max: MAX_FAILURE_THRESHOLD,
  });
  const cooldownErrorText = uiI18n.t("healthCooldownDurationError", {
    ns: "settingsPages",
    min: MIN_COOLDOWN_SECONDS,
    max: MAX_COOLDOWN_SECONDS,
  });
  const temperatureErrorText = uiI18n.t("routesTemperatureMustBeBetweenZeroAndTwo", { ns: "settingsPages" });
  const maxTokensErrorText = uiI18n.t("routesMaxTokensMustBeAPositiveInteger", { ns: "settingsPages" });

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>{uiI18n.t("routeFallbackTitle", { ns: "settingsPages" })}</span>
            {isConfigReady ? (
              <Badge variant={activeDraft.enabled ? "secondary" : "outline"}>
                {uiI18n.t(activeDraft.enabled ? "enabled" : "routeFallbackStatusOff", { ns: "settingsPages" })}
              </Badge>
            ) : null}
            {draft ? <Badge variant="secondary">{uiI18n.t("unsaved", { ns: "settingsPages" })}</Badge> : null}
          </CardTitle>
        </div>
        <CardDescription>{uiI18n.t("routeFallbackDescription", { ns: "settingsPages" })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-medium">{uiI18n.t("routeFallbackEnableLabel", { ns: "settingsPages" })}</div>
            <div className="text-xs text-muted-foreground">{uiI18n.t("routeFallbackEnableHint", { ns: "settingsPages" })}</div>
          </div>
          <Switch
            checked={activeDraft.enabled}
            disabled={!isConfigReady}
            aria-label={uiI18n.t("routeFallbackEnableLabel", { ns: "settingsPages" })}
            onCheckedChange={(checked) => updateDraft((current) => ({ ...current, enabled: checked }))}
          />
        </div>

        <div className="space-y-3 rounded-lg bg-muted/35 p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-medium">{uiI18n.t("healthCooldownEnableLabel", { ns: "settingsPages" })}</div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("healthCooldownEnableHint", { ns: "settingsPages" })}</div>
            </div>
            <Switch
              checked={activeDraft.healthCooldown.enabled}
              disabled={!isConfigReady}
              aria-label={uiI18n.t("healthCooldownEnableLabel", { ns: "settingsPages" })}
              onCheckedChange={(checked) => patchCooldown({ enabled: checked })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="route-fallback-threshold" className="text-xs text-muted-foreground">
                {uiI18n.t("healthCooldownThresholdLabel", { ns: "settingsPages" })}
              </label>
              <Input
                id="route-fallback-threshold"
                type="number"
                min={MIN_FAILURE_THRESHOLD}
                max={MAX_FAILURE_THRESHOLD}
                step={1}
                disabled={!isConfigReady}
                value={activeDraft.healthCooldown.failureThreshold}
                aria-invalid={cooldownErrors.failureThreshold ? true : undefined}
                onChange={(event) => patchCooldown({ failureThreshold: event.target.value })}
              />
              {cooldownErrors.failureThreshold ? <p role="alert" className="text-xs text-destructive">{thresholdErrorText}</p> : null}
            </div>
            <div className="space-y-1">
              <label htmlFor="route-fallback-cooldown" className="text-xs text-muted-foreground">
                {uiI18n.t("healthCooldownDurationLabel", { ns: "settingsPages" })}
              </label>
              <Input
                id="route-fallback-cooldown"
                type="number"
                min={MIN_COOLDOWN_SECONDS}
                max={MAX_COOLDOWN_SECONDS}
                step={1}
                disabled={!isConfigReady}
                value={activeDraft.healthCooldown.cooldownSeconds}
                aria-invalid={cooldownErrors.cooldownSeconds ? true : undefined}
                onChange={(event) => patchCooldown({ cooldownSeconds: event.target.value })}
              />
              {cooldownErrors.cooldownSeconds ? <p role="alert" className="text-xs text-destructive">{cooldownErrorText}</p> : null}
            </div>
          </div>

          {coolingDownTargets.length > 0 ? (
            <div className="space-y-1.5 border-t border-border/50 pt-2.5 text-xs">
              <div className="font-medium text-muted-foreground">
                {uiI18n.t("healthCooldownActiveTargetsTitle", { ns: "settingsPages" })}
              </div>
              <ul className="space-y-1">
                {coolingDownTargets.map((target) => (
                  <li key={`${target.provider}:${target.model}`} className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                    <span className="font-medium text-foreground">{target.provider} / {target.model}</span>
                    <span className="tabular-nums">
                      {uiI18n.t("healthCooldownTargetSummary", {
                        ns: "settingsPages",
                        failures: formatNumber(target.consecutiveFailures),
                        seconds: formatNumber(Math.max(1, Math.ceil(target.remainingCooldownMs / 1000))),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="space-y-3 border-t border-border/50 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-medium">{uiI18n.t("routeFallbackChainsHeading", { ns: "settingsPages" })}</div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("routeFallbackChainsHint", { ns: "settingsPages" })}</div>
            </div>
            {availableTaskTypes.length > 0 ? (
              <div className="flex items-center gap-2">
                <Select value={addTargetKey} disabled={!isConfigReady} onValueChange={setSelectedTaskToAdd}>
                  <SelectTrigger className="w-44" aria-label={uiI18n.t("routeFallbackSelectTask", { ns: "settingsPages" })}>
                    <SelectValue placeholder={uiI18n.t("routeFallbackSelectTask", { ns: "settingsPages" })} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableTaskTypes.map((taskType) => (
                      <SelectItem key={taskType} value={taskType}>
                        {MODEL_ROUTE_LABELS[taskType].title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" size="sm" variant="outline" disabled={!isConfigReady || !addTargetKey} onClick={handleAddChain}>
                  <Plus className="h-4 w-4" />
                  {uiI18n.t("routeFallbackAddChain", { ns: "settingsPages" })}
                </Button>
              </div>
            ) : null}
          </div>

          {configuredKeys.length === 0 ? (
            <p className="rounded-lg bg-muted/25 px-3.5 py-3 text-xs text-muted-foreground">
              {uiI18n.t("routeFallbackEmptyChains", { ns: "settingsPages" })}
            </p>
          ) : (
            <div className="divide-y divide-border/50">
              {configuredKeys.map((key) => {
                const entries = activeDraft.chains[key] ?? [];
                return (
                  <div key={key} className="space-y-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{resolveTaskTitle(key)}</span>
                        <span className="text-xs text-muted-foreground">{key}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button type="button" size="sm" variant="outline" disabled={!isConfigReady} onClick={() => handleAddEntry(key)}>
                          <Plus className="h-3.5 w-3.5" />
                          {uiI18n.t("routeFallbackAddTarget", { ns: "settingsPages" })}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" disabled={!isConfigReady} onClick={() => handleRemoveChain(key)}>
                          <Trash2 className="h-3.5 w-3.5" />
                          {uiI18n.t("routeFallbackRemoveChain", { ns: "settingsPages" })}
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {entries.map((entry, index) => {
                        const entryErrors = validateChainEntryDraft(entry);
                        return (
                          <div key={`${key}:${index}`} className="space-y-2 rounded-lg bg-muted/25 p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-medium text-muted-foreground">
                                {uiI18n.t("routeFallbackTargetOrder", { ns: "settingsPages", order: index + 1 })}
                              </span>
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={!isConfigReady || index === 0}
                                  aria-label={uiI18n.t("routeFallbackMoveUp", { ns: "settingsPages" })}
                                  onClick={() => handleMoveEntry(key, index, -1)}
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={!isConfigReady || index === entries.length - 1}
                                  aria-label={uiI18n.t("routeFallbackMoveDown", { ns: "settingsPages" })}
                                  onClick={() => handleMoveEntry(key, index, 1)}
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={!isConfigReady}
                                  aria-label={uiI18n.t("routeFallbackRemoveTarget", { ns: "settingsPages" })}
                                  onClick={() => handleRemoveEntry(key, index)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </div>
                            <ModelRouteFields
                              useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
                              draft={entry}
                              disabled={!isConfigReady}
                              providerConfigs={providerConfigs}
                              providerOptions={providerOptions}
                              onPatch={(patch) => handlePatchEntry(key, index, patch)}
                              temperaturePlaceholder={uiI18n.t("routeFallbackInheritPlaceholder", { ns: "settingsPages" })}
                              maxTokensPlaceholder={uiI18n.t("routesLeaveBlankForTheSystemDefault", { ns: "settingsPages" })}
                              modelEmptyText={uiI18n.t("routesNoModelsAvailableForThisProvider", { ns: "settingsPages" })}
                              manualModelPlaceholder={uiI18n.t("routesYouCanAlsoEnterAModelName", { ns: "settingsPages" })}
                              temperatureError={entryErrors.temperature ? temperatureErrorText : undefined}
                              maxTokensError={entryErrors.maxTokens ? maxTokensErrorText : undefined}
                            />
                            {entryErrors.model ? (
                              <p role="alert" className="text-xs text-destructive">
                                {uiI18n.t("routeFallbackModelRequired", { ns: "settingsPages" })}
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
          {isLoadError ? (
            <p role="alert" className="text-xs text-destructive">
              {uiI18n.t("routeFallbackLoadFailed", { ns: "settingsPages" })}
            </p>
          ) : isConfigLoading ? (
            <p role="status" className="text-xs text-muted-foreground">
              {uiI18n.t("routeFallbackLoading", { ns: "settingsPages" })}
            </p>
          ) : feedback ? (
            <div className="text-xs text-muted-foreground">{presentUiFeedback(feedback)}</div>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            {isLoadError ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={fallbackQuery.isFetching}
                onClick={() => {
                  void fallbackQuery.refetch();
                }}
              >
                {uiI18n.t("reload", { ns: "settingsPages" })}
              </Button>
            ) : null}
            <Button type="button" size="sm" disabled={!isConfigReady || saveMutation.isPending} onClick={handleSave}>
              <Save className="h-4 w-4" />
              {saveMutation.isPending
                ? uiI18n.t("savingEllipsis", { ns: "settingsPages" })
                : uiI18n.t("routeFallbackSaveButton", { ns: "settingsPages" })}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
