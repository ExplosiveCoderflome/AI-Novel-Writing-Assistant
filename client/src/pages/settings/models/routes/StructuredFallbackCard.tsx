import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { APIKeyStatus, SaveStructuredFallbackPayload, StructuredFallbackSettings } from "@/api/settings";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { i18n as uiI18n, useTranslation as useUiTranslation, type UiFeedback } from "@/i18n";
import ModelRouteFields from "../../ModelRouteFields";
import {
  parseStructuredRetryCount,
  routeDraftHasErrors,
  validateRouteDraft,
  type StructuredFallbackDraft,
} from "../../modelRoutes.utils";
import {
  buildHealthCooldownPayload,
  buildStructuredOverridesPatch,
  healthCooldownHasErrors,
  healthCooldownToDraft,
  structuredOverrideToDraft,
  validateStructuredOverrideDraft,
  type HealthCooldownDraft,
  type StructuredOverrideDraft,
} from "./fallbackConfig.utils";
import { StructuredFallbackAdvancedSection } from "./StructuredFallbackAdvancedSection";

interface StructuredFallbackCardProps {
  taskTypes: ModelRouteTaskType[];
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  defaultProvider: string;
  defaultModel: string;
  useProviderDefaultOutputLimit: boolean;
  structuredFallback: StructuredFallbackSettings | null | undefined;
  isReady: boolean;
  isLoadError: boolean;
  isLoading: boolean;
  isFetching: boolean;
  isSaving: boolean;
  draft: StructuredFallbackDraft | null;
  cooldownDraft: HealthCooldownDraft | null;
  overridesDraft: Record<string, StructuredOverrideDraft> | null;
  onPatchDraft: (patch: Partial<StructuredFallbackDraft>) => void;
  onSetCooldownDraft: (updater: (prev: HealthCooldownDraft | null) => HealthCooldownDraft) => void;
  onSetOverridesDraft: (
    updater: (prev: Record<string, StructuredOverrideDraft> | null) => Record<string, StructuredOverrideDraft>,
  ) => void;
  onRefetch: () => void;
  onSave: (payload: SaveStructuredFallbackPayload) => void;
  onValidationError: (feedback: UiFeedback) => void;
}

export function StructuredFallbackCard({
  taskTypes,
  providerConfigs,
  providerOptions,
  defaultProvider,
  defaultModel,
  useProviderDefaultOutputLimit,
  structuredFallback,
  isReady,
  isLoadError,
  isLoading,
  isFetching,
  isSaving,
  draft,
  cooldownDraft,
  overridesDraft,
  onPatchDraft,
  onSetCooldownDraft,
  onSetOverridesDraft,
  onRefetch,
  onSave,
  onValidationError,
}: StructuredFallbackCardProps) {
  useUiTranslation("settingsPages");

  const fallbackDraft: StructuredFallbackDraft = draft ?? {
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

  const activeCooldownDraft = cooldownDraft ?? healthCooldownToDraft(structuredFallback?.healthCooldown);
  const activeOverridesDraft = useMemo(() => {
    if (overridesDraft) return overridesDraft;
    const mapped: Record<string, StructuredOverrideDraft> = {};
    for (const [key, override] of Object.entries(structuredFallback?.overrides ?? {})) {
      if (!override || typeof override !== "object") continue;
      mapped[key] = structuredOverrideToDraft(override);
    }
    return mapped;
  }, [overridesDraft, structuredFallback?.overrides]);

  const hasAdvancedConfig = activeCooldownDraft.enabled || Object.keys(activeOverridesDraft).length > 0;
  const [showAdvanced, setShowAdvanced] = useState(hasAdvancedConfig);
  const fallbackErrors = validateRouteDraft(fallbackDraft);
  const temperatureErrorText = uiI18n.t("routesTemperatureMustBeBetweenZeroAndTwo", { ns: "settingsPages" });
  const maxTokensErrorText = uiI18n.t("routesMaxTokensMustBeAPositiveInteger", { ns: "settingsPages" });
  const isAdvancedExpanded = showAdvanced || hasAdvancedConfig || cooldownDraft !== null || overridesDraft !== null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span>{uiI18n.t("structuredRequestRecovery", { ns: "settingsPages" })}</span>
          {isReady ? (
            <Badge variant={fallbackDraft.enabled ? "secondary" : "outline"}>
              {uiI18n.t(fallbackDraft.enabled ? "enabled" : "routeFallbackStatusOff", { ns: "settingsPages" })}
            </Badge>
          ) : null}
        </CardTitle>
        <CardDescription>{uiI18n.t("whenTheServerIsBusyARequestTimesOut", { ns: "settingsPages" })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex flex-wrap items-center justify-between gap-3">
          <span className="space-y-1">
            <span className="block text-sm font-medium">{uiI18n.t("retriesForServerErrors", { ns: "settingsPages" })}</span>
            <span className="block text-xs text-muted-foreground">{uiI18n.t("useForNoRetriesEachRetryMakesAnotherModel", { ns: "settingsPages" })}</span>
          </span>
          <span className="flex items-center gap-2">
            <input
              type="number"
              min="0"
              max="3"
              step="1"
              disabled={!isReady}
              value={fallbackDraft.retryCount}
              onChange={(event) => onPatchDraft({ retryCount: event.target.value })}
              className="h-9 w-20 rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={uiI18n.t("retriesForServerErrors", { ns: "settingsPages" })}
            />
            <span className="text-sm text-muted-foreground">{uiI18n.t("times", { ns: "settingsPages" })}</span>
          </span>
        </label>

        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-medium">{uiI18n.t("enableFallbackModel", { ns: "settingsPages" })}</div>
            <div className="text-xs text-muted-foreground">{uiI18n.t("theFallbackModelIsUsedOnlyAfterTheCurrent", { ns: "settingsPages" })}</div>
          </div>
          <Switch
            checked={fallbackDraft.enabled}
            disabled={!isReady}
            onCheckedChange={(checked) => onPatchDraft({ enabled: checked })}
          />
        </div>

        <ModelRouteFields
          useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
          draft={fallbackDraft}
          disabled={!isReady}
          providerConfigs={providerConfigs}
          providerOptions={providerOptions}
          onPatch={onPatchDraft}
          temperaturePlaceholder="0.2"
          maxTokensPlaceholder={uiI18n.t("routesLeaveBlankForTheSystemDefault", { ns: "settingsPages" })}
          modelEmptyText={uiI18n.t("routesNoModelsAvailableForThisProvider", { ns: "settingsPages" })}
          manualModelPlaceholder={uiI18n.t("routesYouCanAlsoEnterAModelName", { ns: "settingsPages" })}
          temperatureError={fallbackErrors.temperature ? temperatureErrorText : undefined}
          maxTokensError={fallbackErrors.maxTokens ? maxTokensErrorText : undefined}
        />

        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="px-2 text-xs text-muted-foreground"
            aria-expanded={isAdvancedExpanded}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            {isAdvancedExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {uiI18n.t("resilience.toggleStructuredAdvanced", { ns: "settingsPages" })}
          </Button>
        </div>

        {isAdvancedExpanded ? (
          <StructuredFallbackAdvancedSection
            taskTypes={taskTypes}
            providerConfigs={providerConfigs}
            providerOptions={providerOptions}
            defaultProvider={defaultProvider}
            defaultModel={defaultModel}
            useProviderDefaultOutputLimit={useProviderDefaultOutputLimit}
            healthCooldown={activeCooldownDraft}
            overrides={activeOverridesDraft}
            disabled={!isReady}
            onPatchHealthCooldown={(patch) => {
              if (!isReady) return;
              onSetCooldownDraft((prev) => ({
                ...(prev ?? healthCooldownToDraft(structuredFallback?.healthCooldown)),
                ...patch,
              }));
            }}
            onAddOverride={(key, entry) => {
              if (!isReady) return;
              onSetOverridesDraft((prev) => ({
                ...(prev ?? activeOverridesDraft),
                [key]: entry,
              }));
            }}
            onPatchOverride={(key, patch) => {
              if (!isReady) return;
              onSetOverridesDraft((prev) => {
                const current = prev ?? activeOverridesDraft;
                if (!current[key]) return current;
                return { ...current, [key]: { ...current[key], ...patch } };
              });
            }}
            onRemoveOverride={(key) => {
              if (!isReady) return;
              onSetOverridesDraft((prev) => {
                const next = { ...(prev ?? activeOverridesDraft) };
                delete next[key];
                return next;
              });
            }}
          />
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
          {isLoadError ? (
            <p role="alert" className="text-xs text-destructive">
              {uiI18n.t("structuredFallbackLoadFailed", { ns: "settingsPages" })}
            </p>
          ) : isLoading ? (
            <p role="status" className="text-xs text-muted-foreground">
              {uiI18n.t("structuredFallbackLoading", { ns: "settingsPages" })}
            </p>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            {isLoadError ? (
              <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={onRefetch}>
                {uiI18n.t("reload", { ns: "settingsPages" })}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (!isReady) return;
                const hasBaseRouteErrors = routeDraftHasErrors(fallbackDraft);
                const overrideErrorsList = Object.values(activeOverridesDraft).map(validateStructuredOverrideDraft);
                const hasOverrideRouteFieldErrors = overrideErrorsList.some((err) => Boolean(err.temperature || err.maxTokens));
                const hasOverrideRetryErrors = overrideErrorsList.some((err) => Boolean(err.retryCount));
                const hasCooldownErrors = healthCooldownHasErrors(activeCooldownDraft);
                if (hasCooldownErrors || hasOverrideRetryErrors) {
                  onValidationError({
                    key: "settingsPages:routeFallbackValidationFailed",
                    fallback: "请先修正降级链或冷却参数中的无效内容再保存。",
                  });
                  return;
                }
                if (hasBaseRouteErrors || hasOverrideRouteFieldErrors) {
                  onValidationError({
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
                  ...(overridesDraft !== null
                    ? { overrides: buildStructuredOverridesPatch(structuredFallback?.overrides, activeOverridesDraft) }
                    : {}),
                  ...(cooldownDraft !== null
                    ? { healthCooldown: buildHealthCooldownPayload(activeCooldownDraft) }
                    : {}),
                };
                onSave(payload);
              }}
              disabled={!isReady || isSaving || !fallbackDraft.provider.trim() || !fallbackDraft.model.trim()}
            >
              {isSaving
                ? uiI18n.t("savingEllipsis", { ns: "settingsPages" })
                : uiI18n.t("saveRecoverySettings", { ns: "settingsPages" })}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
