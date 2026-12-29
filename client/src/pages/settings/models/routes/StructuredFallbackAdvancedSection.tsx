import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { APIKeyStatus } from "@/api/settings";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import ModelRouteFields from "../../ModelRouteFields";
import { MODEL_ROUTE_LABELS } from "../../modelRouteLabels";
import {
  MAX_COOLDOWN_SECONDS,
  MAX_FAILURE_THRESHOLD,
  MIN_COOLDOWN_SECONDS,
  MIN_FAILURE_THRESHOLD,
  validateHealthCooldownDraft,
  validateStructuredOverrideDraft,
  type HealthCooldownDraft,
  type StructuredOverrideDraft,
} from "./fallbackConfig.utils";

interface StructuredFallbackAdvancedSectionProps {
  taskTypes: ModelRouteTaskType[];
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  defaultProvider: string;
  defaultModel: string;
  useProviderDefaultOutputLimit: boolean;
  healthCooldown: HealthCooldownDraft;
  overrides: Record<string, StructuredOverrideDraft>;
  disabled?: boolean;
  onPatchHealthCooldown: (patch: Partial<HealthCooldownDraft>) => void;
  onAddOverride: (key: string, draft: StructuredOverrideDraft) => void;
  onPatchOverride: (key: string, patch: Partial<StructuredOverrideDraft>) => void;
  onRemoveOverride: (key: string) => void;
}

export function StructuredFallbackAdvancedSection({
  taskTypes,
  providerConfigs,
  providerOptions,
  defaultProvider,
  defaultModel,
  useProviderDefaultOutputLimit,
  healthCooldown,
  overrides,
  disabled = false,
  onPatchHealthCooldown,
  onAddOverride,
  onPatchOverride,
  onRemoveOverride,
}: StructuredFallbackAdvancedSectionProps) {
  useUiTranslation("settingsPages");
  const [selectedTask, setSelectedTask] = useState<string>("");
  const configuredKeys = Object.keys(overrides);
  const availableTaskTypes = taskTypes.filter((taskType) => !Object.prototype.hasOwnProperty.call(overrides, taskType));
  const addKey = availableTaskTypes.includes(selectedTask as ModelRouteTaskType)
    ? selectedTask
    : (availableTaskTypes[0] ?? "");
  const cooldownErrors = validateHealthCooldownDraft(healthCooldown);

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

  const resolveTaskTitle = (key: string): string => (
    key in MODEL_ROUTE_LABELS
      ? MODEL_ROUTE_LABELS[key as ModelRouteTaskType].title
      : key
  );

  const handleAdd = () => {
    if (disabled || !addKey) return;
    onAddOverride(addKey, {
      enabled: true,
      provider: defaultProvider,
      model: defaultModel,
      temperature: "",
      maxTokens: "",
      maxTokensMode: "inherit",
      retryCount: "",
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: "",
      overrideProtocol: false,
      overrideFormat: false,
      overrideEffort: false,
    });
    setSelectedTask("");
  };

  return (
    <div className="space-y-4 border-t border-border/50 pt-4">
      <div className="space-y-3 rounded-lg bg-muted/35 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-medium">{uiI18n.t("structuredCooldownEnableLabel", { ns: "settingsPages" })}</div>
            <div className="text-xs text-muted-foreground">{uiI18n.t("structuredCooldownEnableHint", { ns: "settingsPages" })}</div>
          </div>
          <Switch
            checked={healthCooldown.enabled}
            disabled={disabled}
            aria-label={uiI18n.t("structuredCooldownEnableLabel", { ns: "settingsPages" })}
            onCheckedChange={(checked) => onPatchHealthCooldown({ enabled: checked })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="structured-fallback-threshold" className="text-xs text-muted-foreground">
              {uiI18n.t("healthCooldownThresholdLabel", { ns: "settingsPages" })}
            </label>
            <Input
              id="structured-fallback-threshold"
              type="number"
              min={MIN_FAILURE_THRESHOLD}
              max={MAX_FAILURE_THRESHOLD}
              step={1}
              disabled={disabled}
              value={healthCooldown.failureThreshold}
              aria-invalid={cooldownErrors.failureThreshold ? true : undefined}
              onChange={(event) => onPatchHealthCooldown({ failureThreshold: event.target.value })}
            />
            {cooldownErrors.failureThreshold ? <p role="alert" className="text-xs text-destructive">{thresholdErrorText}</p> : null}
          </div>
          <div className="space-y-1">
            <label htmlFor="structured-fallback-cooldown" className="text-xs text-muted-foreground">
              {uiI18n.t("healthCooldownDurationLabel", { ns: "settingsPages" })}
            </label>
            <Input
              id="structured-fallback-cooldown"
              type="number"
              min={MIN_COOLDOWN_SECONDS}
              max={MAX_COOLDOWN_SECONDS}
              step={1}
              disabled={disabled}
              value={healthCooldown.cooldownSeconds}
              aria-invalid={cooldownErrors.cooldownSeconds ? true : undefined}
              onChange={(event) => onPatchHealthCooldown({ cooldownSeconds: event.target.value })}
            />
            {cooldownErrors.cooldownSeconds ? <p role="alert" className="text-xs text-destructive">{cooldownErrorText}</p> : null}
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-medium">{uiI18n.t("structuredOverridesHeading", { ns: "settingsPages" })}</div>
            <div className="text-xs text-muted-foreground">{uiI18n.t("structuredOverridesHint", { ns: "settingsPages" })}</div>
          </div>
          {availableTaskTypes.length > 0 ? (
            <div className="flex items-center gap-2">
              <Select value={addKey} disabled={disabled} onValueChange={setSelectedTask}>
                <SelectTrigger className="w-44" aria-label={uiI18n.t("structuredOverridesSelectTask", { ns: "settingsPages" })}>
                  <SelectValue placeholder={uiI18n.t("structuredOverridesSelectTask", { ns: "settingsPages" })} />
                </SelectTrigger>
                <SelectContent>
                  {availableTaskTypes.map((taskType) => (
                    <SelectItem key={taskType} value={taskType}>
                      {MODEL_ROUTE_LABELS[taskType].title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" size="sm" variant="outline" disabled={disabled || !addKey} onClick={handleAdd}>
                <Plus className="h-4 w-4" />
                {uiI18n.t("structuredOverridesAdd", { ns: "settingsPages" })}
              </Button>
            </div>
          ) : null}
        </div>

        {configuredKeys.length === 0 ? (
          <p className="rounded-lg bg-muted/25 px-3.5 py-3 text-xs text-muted-foreground">
            {uiI18n.t("structuredOverridesEmpty", { ns: "settingsPages" })}
          </p>
        ) : (
          <div className="space-y-2.5">
            {configuredKeys.map((key) => {
              const item = overrides[key];
              const itemErrors = validateStructuredOverrideDraft(item);
              const isSystemDefaultMaxTokens = !item.maxTokens.trim() && item.maxTokensMode === "system_default";
              const effectiveMaxTokensMode = item.maxTokens.trim()
                ? "custom"
                : (item.maxTokensMode ?? "inherit");
              return (
                <div key={key} className="space-y-3 rounded-lg bg-muted/25 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{resolveTaskTitle(key)}</span>
                      <span className="text-xs text-muted-foreground">{key}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{uiI18n.t("structuredOverridesEnabledLabel", { ns: "settingsPages" })}</span>
                        <Switch
                          checked={item.enabled}
                          disabled={disabled}
                          aria-label={uiI18n.t("structuredOverridesToggleAria", {
                            ns: "settingsPages",
                            task: resolveTaskTitle(key),
                          })}
                          onCheckedChange={(checked) => onPatchOverride(key, { enabled: checked })}
                        />
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={uiI18n.t("structuredOverridesRemove", { ns: "settingsPages" })}
                        onClick={() => onRemoveOverride(key)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {uiI18n.t("structuredOverridesRemove", { ns: "settingsPages" })}
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <ModelRouteFields
                      useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
                      draft={item}
                      disabled={disabled}
                      providerConfigs={providerConfigs}
                      providerOptions={providerOptions}
                      onPatch={(patch) => onPatchOverride(key, {
                        ...patch,
                        ...(patch.requestProtocol !== undefined ? { overrideProtocol: true } : {}),
                        ...(patch.structuredResponseFormat !== undefined ? { overrideFormat: true } : {}),
                        ...(patch.reasoningEffort !== undefined ? { overrideEffort: true } : {}),
                      })}
                      temperaturePlaceholder={uiI18n.t("routeFallbackInheritPlaceholder", { ns: "settingsPages" })}
                      maxTokensPlaceholder={uiI18n.t(
                        isSystemDefaultMaxTokens ? "routesLeaveBlankForTheSystemDefault" : "routeFallbackInheritPlaceholder",
                        { ns: "settingsPages" },
                      )}
                      maxTokensHelpText={isSystemDefaultMaxTokens
                        ? undefined
                        : uiI18n.t("structuredOverridesMaxTokensInheritHelp", { ns: "settingsPages" })}
                      modelEmptyText={uiI18n.t("routesNoModelsAvailableForThisProvider", { ns: "settingsPages" })}
                      manualModelPlaceholder={uiI18n.t("routesYouCanAlsoEnterAModelName", { ns: "settingsPages" })}
                      temperatureError={itemErrors.temperature ? temperatureErrorText : undefined}
                      maxTokensError={itemErrors.maxTokens ? maxTokensErrorText : undefined}
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{uiI18n.t("structuredOverridesMaxTokensModeLabel", { ns: "settingsPages" })}</span>
                        <Select
                          value={effectiveMaxTokensMode}
                          disabled={disabled}
                          onValueChange={(value) => {
                            if (value === "inherit" || value === "system_default") {
                              onPatchOverride(key, { maxTokens: "", maxTokensMode: value });
                            }
                          }}
                        >
                          <SelectTrigger
                            className="h-8 w-48"
                            aria-label={uiI18n.t("structuredOverridesMaxTokensModeAria", {
                              ns: "settingsPages",
                              task: resolveTaskTitle(key),
                            })}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="inherit">
                              {uiI18n.t("structuredOverridesMaxTokensModeInherit", { ns: "settingsPages" })}
                            </SelectItem>
                            <SelectItem value="system_default">
                              {uiI18n.t("structuredOverridesMaxTokensModeSystemDefault", { ns: "settingsPages" })}
                            </SelectItem>
                            {item.maxTokens.trim() ? (
                              <SelectItem value="custom">
                                {uiI18n.t("structuredOverridesMaxTokensModeCustom", { ns: "settingsPages" })}
                              </SelectItem>
                            ) : null}
                          </SelectContent>
                        </Select>
                      </label>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{uiI18n.t("structuredOverridesRetryLabel", { ns: "settingsPages" })}</span>
                        <Input
                          type="number"
                          min={0}
                          max={3}
                          step={1}
                          disabled={disabled}
                          className="h-8 w-20"
                          value={item.retryCount}
                          placeholder={uiI18n.t("routeFallbackInheritPlaceholder", { ns: "settingsPages" })}
                          aria-label={uiI18n.t("structuredOverridesRetryAria", {
                            ns: "settingsPages",
                            task: resolveTaskTitle(key),
                          })}
                          aria-invalid={itemErrors.retryCount ? true : undefined}
                          onChange={(event) => onPatchOverride(key, { retryCount: event.target.value })}
                        />
                      </label>
                      {itemErrors.retryCount ? (
                        <p role="alert" className="text-xs text-destructive">
                          {uiI18n.t("structuredOverridesRetryError", { ns: "settingsPages" })}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
