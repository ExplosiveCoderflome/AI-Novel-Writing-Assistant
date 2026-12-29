import { useMemo, useState } from "react";
import { ArrowRightLeft, CopyCheck, Loader2, Save, Sparkles } from "lucide-react";
import type { APIKeyStatus } from "@/api/settings";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, toUiText as uiTextValue, useTranslation as useUiTranslation } from "@/i18n";
import {
  getModelOptions,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
  validateRouteDraft,
  type RouteDraft,
} from "../../modelRoutes.utils";
import { ROUTE_TASK_GROUPS, type RouteTaskGroupId } from "./routeGroups";

export type QuickSwitchScope =
  | "all"
  | "replace_provider"
  | RouteTaskGroupId
  | "failed"
  | "empty";

export interface QuickSwitchSubmitInput {
  targetTaskTypes: ModelRouteTaskType[];
  provider: string;
  primaryModel: string;
  lightweightModel: string;
  preserveTuning: boolean;
  temperature: string;
  maxTokens: string;
  syncStructuredFallback: boolean;
  saveImmediately: boolean;
}

interface QuickProviderSwitchPanelProps {
  taskTypes: ModelRouteTaskType[];
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  routeBulkDraft: RouteDraft;
  onPatchBulkDraft: (patch: Partial<RouteDraft>) => void;
  getRouteDraft: (taskType: ModelRouteTaskType) => RouteDraft;
  dirtyTaskTypes: ModelRouteTaskType[];
  failedTaskTypes: ModelRouteTaskType[];
  emptyRouteTaskTypes: ModelRouteTaskType[];
  isSavingRoutes: boolean;
  isStructuredFallbackReady: boolean;
  onExecuteSwitch: (input: QuickSwitchSubmitInput) => void;
  onSaveAllDirty: () => void;
}

export function QuickProviderSwitchPanel({
  taskTypes,
  providerConfigs,
  providerOptions,
  routeBulkDraft,
  onPatchBulkDraft,
  getRouteDraft,
  dirtyTaskTypes,
  failedTaskTypes,
  emptyRouteTaskTypes,
  isSavingRoutes,
  isStructuredFallbackReady,
  onExecuteSwitch,
  onSaveAllDirty,
}: QuickProviderSwitchPanelProps) {
  useUiTranslation("settingsPages");
  const [scope, setScope] = useState<QuickSwitchScope>("all");
  const [sourceProvider, setSourceProvider] = useState<string>("");
  const [lightweightModel, setLightweightModel] = useState<string>("");
  const [preserveTuning, setPreserveTuning] = useState<boolean>(true);
  const [syncStructuredFallback, setSyncStructuredFallback] = useState<boolean>(false);

  const usedProviders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const taskType of taskTypes) {
      const p = getRouteDraft(taskType).provider;
      if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([provider, count]) => ({ provider, count }));
  }, [getRouteDraft, taskTypes]);

  const effectiveSourceProvider = usedProviders.some((item) => item.provider === sourceProvider)
    ? sourceProvider
    : (usedProviders.find((item) => item.provider !== routeBulkDraft.provider)?.provider ?? usedProviders[0]?.provider ?? "");

  const modelOptions = useMemo(
    () => getModelOptions(providerConfigs, routeBulkDraft.provider, routeBulkDraft.model),
    [providerConfigs, routeBulkDraft.provider, routeBulkDraft.model],
  );
  const lightweightOptions = useMemo(
    () => getModelOptions(providerConfigs, routeBulkDraft.provider, lightweightModel),
    [providerConfigs, routeBulkDraft.provider, lightweightModel],
  );

  const targetTaskTypes = useMemo(() => {
    if (scope === "all") return [...taskTypes];
    if (scope === "failed") return [...failedTaskTypes];
    if (scope === "empty") return [...emptyRouteTaskTypes];
    if (scope === "replace_provider") {
      return effectiveSourceProvider
        ? taskTypes.filter((taskType) => getRouteDraft(taskType).provider === effectiveSourceProvider)
        : [];
    }
    const group = ROUTE_TASK_GROUPS.find((item) => item.id === scope);
    if (!group) return [];
    const allowed = new Set<ModelRouteTaskType>(group.taskTypes);
    return taskTypes.filter((taskType) => allowed.has(taskType));
  }, [effectiveSourceProvider, emptyRouteTaskTypes, failedTaskTypes, getRouteDraft, scope, taskTypes]);

  const bulkErrors = preserveTuning ? {} : validateRouteDraft(routeBulkDraft);
  const temperatureErrorText = uiI18n.t("routesTemperatureMustBeBetweenZeroAndTwo", { ns: "settingsPages" });
  const maxTokensErrorText = uiI18n.t("routesMaxTokensMustBeAPositiveInteger", { ns: "settingsPages" });
  const canApply = Boolean(routeBulkDraft.provider.trim() && routeBulkDraft.model.trim() && targetTaskTypes.length > 0);

  const submit = (saveImmediately: boolean, explicitTargets?: ModelRouteTaskType[]) => {
    const targets = explicitTargets ?? targetTaskTypes;
    onExecuteSwitch({
      targetTaskTypes: targets,
      provider: routeBulkDraft.provider,
      primaryModel: routeBulkDraft.model,
      lightweightModel,
      preserveTuning,
      temperature: routeBulkDraft.temperature,
      maxTokens: routeBulkDraft.maxTokens,
      syncStructuredFallback,
      saveImmediately,
    });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
              {uiI18n.t("applyAModelToMultipleTasks", { ns: "settingsPages" })}
            </CardTitle>
            <CardDescription>
              {uiI18n.t("quickSwitch.description", { ns: "settingsPages" })}
            </CardDescription>
          </div>
          <div className="text-xs text-muted-foreground">
            <UiText
              namespace="settingsPages"
              messageKey="tasksWithUnsavedChangesTasksWithIssuesEmptyRoutes"
              values={{
                length: dirtyTaskTypes.length,
                length2: failedTaskTypes.length,
                length3: emptyRouteTaskTypes.length,
              }}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">
              {uiI18n.t("quickSwitch.targetProviderLabel", { ns: "settingsPages" })}
            </div>
            <Select
              value={routeBulkDraft.provider}
              onValueChange={(value) => {
                const nextModel = getPreferredModel(getProviderConfig(providerConfigs, value));
                onPatchBulkDraft({
                  provider: value,
                  model: nextModel || routeBulkDraft.model,
                });
                setLightweightModel("");
              }}
            >
              <SelectTrigger aria-label={uiI18n.t("provider", { ns: "settingsPages" })}>
                <SelectValue placeholder={uiI18n.t("selectProvider", { ns: "settingsPages" })} />
              </SelectTrigger>
              <SelectContent>
                {providerOptions.map((provider) => {
                  const cfg = getProviderConfig(providerConfigs, provider);
                  const display = getProviderDisplayName(providerConfigs, provider);
                  const suffix = cfg && (!cfg.isConfigured || !cfg.isActive)
                    ? ` (${uiI18n.t("quickSwitch.providerNotReadyTag", { ns: "settingsPages" })})`
                    : "";
                  return (
                    <SelectItem key={provider} value={provider}>
                      {display}{suffix}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">
              {uiI18n.t("quickSwitch.primaryModelLabel", { ns: "settingsPages" })}
            </div>
            <SearchableSelect
              value={routeBulkDraft.model || undefined}
              onValueChange={(value) => onPatchBulkDraft({ model: value })}
              options={modelOptions.map((model) => ({ value: model }))}
              placeholder={uiI18n.t("selectModel", { ns: "settingsPages" })}
              searchPlaceholder={uiI18n.t("routesSearchModels", { ns: "settingsPages" })}
              emptyText={uiI18n.t("routesNoModelsAvailableForThisProvider", { ns: "settingsPages" })}
              allowCustomValue
              customValueLabel={(val) => uiI18n.t("quickSwitch.useCustomModel", { ns: "settingsPages", model: val })}
            />
            <Input
              value={routeBulkDraft.model}
              aria-label={uiI18n.t("routesEnterAModelNameManually", { ns: "settingsPages" })}
              placeholder={uiI18n.t("routesYouCanAlsoEnterAModelName", { ns: "settingsPages" })}
              className="h-8 text-xs"
              onChange={(event) => onPatchBulkDraft({ model: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">
              {uiI18n.t("quickSwitch.lightweightModelLabel", { ns: "settingsPages" })}
            </div>
            <SearchableSelect
              value={lightweightModel || undefined}
              onValueChange={setLightweightModel}
              options={lightweightOptions.map((model) => ({ value: model }))}
              placeholder={uiI18n.t("quickSwitch.lightweightModelPlaceholder", { ns: "settingsPages" })}
              searchPlaceholder={uiI18n.t("routesSearchModels", { ns: "settingsPages" })}
              emptyText={uiI18n.t("routesNoModelsAvailableForThisProvider", { ns: "settingsPages" })}
              allowCustomValue
              customValueLabel={(val) => uiI18n.t("quickSwitch.useCustomModel", { ns: "settingsPages", model: val })}
            />
            <p className="text-[11px] leading-4 text-muted-foreground">
              {uiI18n.t("quickSwitch.lightweightModelHint", { ns: "settingsPages" })}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-lg bg-muted/35 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-muted-foreground">
              {uiI18n.t("quickSwitch.scopeLabel", { ns: "settingsPages" })}
            </span>
            <Select value={scope} onValueChange={(value) => setScope(value as QuickSwitchScope)}>
              <SelectTrigger className="h-8 w-44" aria-label={uiI18n.t("quickSwitch.scopeLabel", { ns: "settingsPages" })}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {uiI18n.t("quickSwitch.scopeAll", { ns: "settingsPages", count: taskTypes.length })}
                </SelectItem>
                {usedProviders.length > 0 ? (
                  <SelectItem value="replace_provider">
                    {uiI18n.t("quickSwitch.scopeReplaceProvider", { ns: "settingsPages" })}
                  </SelectItem>
                ) : null}
                <SelectItem value="core">
                  {uiI18n.t("routeGroups.core.title", { ns: "settingsPages" })}
                </SelectItem>
                <SelectItem value="review">
                  {uiI18n.t("routeGroups.review.title", { ns: "settingsPages" })}
                </SelectItem>
                <SelectItem value="background">
                  {uiI18n.t("routeGroups.background.title", { ns: "settingsPages" })}
                </SelectItem>
                <SelectItem value="failed">
                  {uiI18n.t("quickSwitch.scopeFailed", { ns: "settingsPages", count: failedTaskTypes.length })}
                </SelectItem>
                <SelectItem value="empty">
                  {uiI18n.t("quickSwitch.scopeEmpty", { ns: "settingsPages", count: emptyRouteTaskTypes.length })}
                </SelectItem>
              </SelectContent>
            </Select>

            {scope === "replace_provider" && usedProviders.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <ArrowRightLeft className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <Select value={effectiveSourceProvider} onValueChange={setSourceProvider}>
                  <SelectTrigger className="h-8 w-44" aria-label={uiI18n.t("quickSwitch.sourceProviderLabel", { ns: "settingsPages" })}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {usedProviders.map((item) => (
                      <SelectItem key={item.provider} value={item.provider}>
                        {getProviderDisplayName(providerConfigs, item.provider)} ({item.count})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          <label className="flex items-center gap-2 text-muted-foreground">
            <Switch
              checked={preserveTuning}
              onCheckedChange={setPreserveTuning}
              aria-label={uiI18n.t("quickSwitch.preserveTuningLabel", { ns: "settingsPages" })}
            />
            <span>{uiI18n.t("quickSwitch.preserveTuningLabel", { ns: "settingsPages" })}</span>
          </label>

          <label className="flex items-center gap-2 text-muted-foreground">
            <Switch
              checked={syncStructuredFallback}
              disabled={!isStructuredFallbackReady}
              onCheckedChange={setSyncStructuredFallback}
              aria-label={uiI18n.t("quickSwitch.syncFallbackLabel", { ns: "settingsPages" })}
            />
            <span>{uiI18n.t("quickSwitch.syncFallbackLabel", { ns: "settingsPages" })}</span>
          </label>
        </div>

        {!preserveTuning ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("temperature", { ns: "settingsPages" })}</div>
              <Input
                value={routeBulkDraft.temperature}
                aria-label={uiI18n.t("temperature", { ns: "settingsPages" })}
                placeholder="0.7"
                aria-invalid={bulkErrors.temperature ? true : undefined}
                onChange={(event) => onPatchBulkDraft({ temperature: event.target.value })}
              />
              {bulkErrors.temperature ? <p role="alert" className="text-xs text-destructive">{temperatureErrorText}</p> : null}
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("maximumOutputLength", { ns: "settingsPages" })}</div>
              <Input
                value={routeBulkDraft.maxTokens}
                type="number"
                min={1}
                step={1}
                aria-label={uiI18n.t("maximumOutputTokensPerCall", { ns: "settingsPages" })}
                placeholder={uiI18n.t("routesLeaveBlankForTheSystemDefault", { ns: "settingsPages" })}
                aria-invalid={bulkErrors.maxTokens ? true : undefined}
                onChange={(event) => onPatchBulkDraft({ maxTokens: event.target.value })}
              />
              {bulkErrors.maxTokens ? <p role="alert" className="text-xs text-destructive">{maxTokensErrorText}</p> : null}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!canApply || isSavingRoutes}
              onClick={() => submit(true)}
            >
              {isSavingRoutes ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {uiI18n.t("quickSwitch.applyAndSaveButton", {
                ns: "settingsPages",
                count: targetTaskTypes.length,
              })}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!routeBulkDraft.provider.trim() || !routeBulkDraft.model.trim() || taskTypes.length === 0}
              onClick={() => submit(false, scope === "all" ? [...taskTypes] : targetTaskTypes)}
            >
              <CopyCheck className="h-4 w-4" />
              {scope === "all"
                ? uiI18n.t("applyToAllTasks", { ns: "settingsPages" })
                : uiI18n.t("quickSwitch.fillDraftsButton", { ns: "settingsPages", count: targetTaskTypes.length })}
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            variant={dirtyTaskTypes.length > 0 ? "default" : "outline"}
            onClick={onSaveAllDirty}
            disabled={isSavingRoutes || dirtyTaskTypes.length === 0}
          >
            <Save className="h-4 w-4" />
            {isSavingRoutes
              ? uiI18n.t("savingEllipsis", { ns: "settingsPages" })
              : uiI18n.t("saveAllChanges", {
                ns: "settingsPages",
                value1: uiTextValue(dirtyTaskTypes.length > 0 ? ` (${dirtyTaskTypes.length})` : "", "template"),
              })}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
