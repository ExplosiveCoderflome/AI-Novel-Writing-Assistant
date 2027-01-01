import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Save, SlidersHorizontal } from "lucide-react";
import type { APIKeyStatus, ModelRouteConnectivityStatus } from "@/api/settings";
import type { ReasoningEffort } from "@ai-novel/shared/types/llm";
import { DEFAULT_MODEL_OUTPUT_TOKENS } from "@ai-novel/shared/types/llm";
import type {
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
  ModelRouteTaskType,
} from "@ai-novel/shared/types/novel";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, toUiText as uiTextValue, useTranslation as useUiTranslation } from "@/i18n";
import {
  getModelOptions,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
  getStructuredResponseFormatOptions,
  resolveEffectiveRouteProtocol,
  validateRouteDraft,
  type ConnectivityState,
  type RouteDraft,
} from "../../modelRoutes.utils";
import { formatConnectivityStatus } from "./presentation";

interface ModelRouteRowProps {
  taskType: ModelRouteTaskType;
  title: string;
  description: string;
  draft: RouteDraft;
  defaultTemperature: number;
  useProviderDefaultOutputLimit: boolean;
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  providerName: string;
  isUsingDefaultRoute: boolean;
  isDirty: boolean;
  isSaving: boolean;
  connectivity?: ModelRouteConnectivityStatus;
  connectivityState: ConnectivityState;
  matchesTest: boolean;
  justCheckedDefault: boolean;
  renderPreflight: (leadingSlot: ReactNode) => ReactNode;
  onPatch: (patch: Partial<RouteDraft>) => void;
  onSave: () => void;
}

function StatusDot({ state }: { state: ConnectivityState }) {
  const colorClass = state === "healthy"
    ? "bg-success"
    : state === "failed"
      ? "bg-destructive"
      : state === "checking"
        ? "bg-warning"
        : "bg-muted-foreground/35";
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${colorClass}`} aria-hidden="true" />;
}

export function ModelRouteRow({
  taskType,
  title,
  description,
  draft,
  defaultTemperature,
  useProviderDefaultOutputLimit,
  providerConfigs,
  providerOptions,
  providerName,
  isUsingDefaultRoute,
  isDirty,
  isSaving,
  connectivity,
  connectivityState,
  matchesTest,
  justCheckedDefault,
  renderPreflight,
  onPatch,
  onSave,
}: ModelRouteRowProps) {
  useUiTranslation("settingsPages");
  const draftErrors = validateRouteDraft(draft);
  const hasErrors = Boolean(draftErrors.temperature || draftErrors.maxTokens);
  const [expanded, setExpanded] = useState(false);
  const isExpanded = expanded || hasErrors;

  const modelOptions = getModelOptions(providerConfigs, draft.provider, draft.model);
  const providerConfig = getProviderConfig(providerConfigs, draft.provider);
  const effectiveProtocol = resolveEffectiveRouteProtocol(draft.requestProtocol, providerConfig, draft.provider);
  const structuredFormatOptions = getStructuredResponseFormatOptions(effectiveProtocol);
  const displayedStructuredResponseFormat = structuredFormatOptions.includes(draft.structuredResponseFormat)
    ? draft.structuredResponseFormat
    : structuredFormatOptions[0];
  const supportsRouteReasoningEffort = effectiveProtocol !== "anthropic"
    && draft.provider !== "anthropic"
    && draft.provider !== "ollama";
  const recommendation = connectivity?.recommendation;
  const canUseRecommendation = Boolean(recommendation && (matchesTest || justCheckedDefault));

  const temperatureErrorText = uiI18n.t("routesTemperatureMustBeBetweenZeroAndTwo", { ns: "settingsPages" });
  const maxTokensErrorText = uiI18n.t("routesMaxTokensMustBeAPositiveInteger", { ns: "settingsPages" });

  const advancedChips: string[] = [];
  if (draft.temperature.trim() && Number(draft.temperature) !== defaultTemperature) {
    advancedChips.push(`T ${draft.temperature.trim()}`);
  }
  if (draft.maxTokens.trim()) {
    advancedChips.push(`${draft.maxTokens.trim()} tok`);
  }
  if (draft.requestProtocol !== "auto") {
    advancedChips.push(draft.requestProtocol === "anthropic" ? "Anthropic" : draft.requestProtocol);
  }
  if (draft.structuredResponseFormat !== "auto") {
    advancedChips.push(draft.structuredResponseFormat);
  }
  if (draft.reasoningEffort) {
    advancedChips.push(draft.reasoningEffort);
  }

  const chipsNode = !isExpanded && advancedChips.length > 0 ? (
    <>
      {advancedChips.map((chip) => (
        <span key={chip} className="rounded bg-muted/60 px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {chip}
        </span>
      ))}
    </>
  ) : null;

  return (
    <div className="bg-card space-y-2.5 px-4 py-3.5 transition-colors">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0 space-y-0.5 xl:w-64 xl:shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusDot state={connectivityState} />
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            {isUsingDefaultRoute ? (
              <Badge variant="outline" className="text-[11px] font-normal">
                {uiI18n.t("modelManagement.routePreflight.usingDefaultBadge", { ns: "settingsPages" })}
              </Badge>
            ) : null}
            {isDirty ? (
              <Badge variant="secondary" className="text-[11px]">
                {uiI18n.t("unsaved", { ns: "settingsPages" })}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {description}
          </p>
        </div>

        <div className="grid min-w-0 flex-1 gap-2.5 sm:grid-cols-[minmax(150px,0.9fr)_minmax(220px,1.4fr)]">
          <Select
            value={draft.provider}
            disabled={isSaving}
            onValueChange={(value) => {
              const nextProviderConfig = getProviderConfig(providerConfigs, value);
              const nextModel = getPreferredModel(nextProviderConfig);
              const nextEffectiveProtocol = resolveEffectiveRouteProtocol(
                draft.requestProtocol,
                nextProviderConfig,
                value,
              );
              onPatch({
                provider: value,
                model: nextModel || draft.model,
                ...(nextEffectiveProtocol === "anthropic"
                  ? {
                    structuredResponseFormat: "prompt_json" as ModelRouteStructuredResponseFormat,
                    reasoningEffort: "",
                  }
                  : value === "deepseek" && draft.reasoningEffort === "medium"
                    ? { reasoningEffort: "high" }
                    : {}),
              });
            }}
          >
            <SelectTrigger aria-label={uiI18n.t("provider", { ns: "settingsPages" })}>
              <SelectValue placeholder={uiI18n.t("selectProvider", { ns: "settingsPages" })} />
            </SelectTrigger>
            <SelectContent>
              {providerOptions.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  {getProviderDisplayName(providerConfigs, provider)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <SearchableSelect
            value={draft.model || undefined}
            disabled={isSaving}
            onValueChange={(value) => onPatch({ model: value })}
            options={modelOptions.map((model) => ({ value: model }))}
            placeholder={uiI18n.t("selectModel", { ns: "settingsPages" })}
            searchPlaceholder={uiI18n.t("routesSearchModels", { ns: "settingsPages" })}
            emptyText={uiI18n.t("routesNoModelsAvailableForThisProvider", { ns: "settingsPages" })}
            allowCustomValue
            customValueLabel={(val) => uiI18n.t("quickSwitch.useCustomModel", { ns: "settingsPages", model: val })}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <Button
            type="button"
            size="sm"
            variant={isExpanded ? "secondary" : "ghost"}
            aria-expanded={isExpanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{uiI18n.t("quickSwitch.advancedParamsButton", { ns: "settingsPages" })}</span>
            {advancedChips.length > 0 ? (
              <span className="ml-0.5 rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                {advancedChips.length}
              </span>
            ) : null}
            {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isDirty ? "default" : "outline"}
            onClick={onSave}
            disabled={isSaving || !draft.provider.trim() || !draft.model.trim()}
          >
            <Save className="h-3.5 w-3.5" />
            {uiI18n.t("saveRoute", { ns: "settingsPages" })}
          </Button>
        </div>
      </div>

      {connectivityState === "failed" || canUseRecommendation ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            <StatusDot state={connectivityState} />
            <span>{formatConnectivityStatus(connectivity)}</span>
          </div>
          {canUseRecommendation && recommendation ? (
            <div className="flex flex-wrap items-center gap-2">
              <span>
                <UiText
                  namespace="settingsPages"
                  messageKey="routesRecommendedProtocolOutputFormat"
                  values={{
                    requestProtocol: recommendation.requestProtocol,
                    structuredResponseFormat: recommendation.structuredResponseFormat,
                  }}
                />
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onPatch({
                  provider: connectivity!.provider,
                  model: connectivity!.model,
                  ...recommendation,
                })}
              >
                {uiI18n.t("routesUseRecommendation", { ns: "settingsPages" })}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {isExpanded ? (
        <div className="space-y-3 rounded-lg bg-muted/30 p-3.5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">
                {uiI18n.t("routesEnterAModelNameManually", { ns: "settingsPages" })}
              </div>
              <Input
                value={draft.model}
                disabled={isSaving}
                aria-label={uiI18n.t("routesEnterAModelNameManually", { ns: "settingsPages" })}
                placeholder={uiI18n.t("routesYouCanAlsoEnterAModelName", { ns: "settingsPages" })}
                onChange={(event) => onPatch({ model: event.target.value })}
              />
            </div>

            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("temperature", { ns: "settingsPages" })}</div>
              <Input
                value={draft.temperature}
                disabled={isSaving}
                aria-label={uiI18n.t("temperature", { ns: "settingsPages" })}
                placeholder={String(defaultTemperature)}
                aria-invalid={draftErrors.temperature ? true : undefined}
                onChange={(event) => onPatch({ temperature: event.target.value })}
              />
              {draftErrors.temperature ? <p role="alert" className="text-xs text-destructive">{temperatureErrorText}</p> : null}
            </div>

            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("maximumOutputLength", { ns: "settingsPages" })}</div>
              <Input
                value={draft.maxTokens}
                type="number"
                min={1}
                step={1}
                disabled={isSaving}
                aria-label={uiI18n.t("maximumOutputTokensPerCall", { ns: "settingsPages" })}
                placeholder={uiI18n.t("routesLeaveBlankForTheSystemDefault", { ns: "settingsPages" })}
                aria-invalid={draftErrors.maxTokens ? true : undefined}
                onChange={(event) => onPatch({ maxTokens: event.target.value })}
              />
              {draftErrors.maxTokens ? <p role="alert" className="text-xs text-destructive">{maxTokensErrorText}</p> : null}
              <p className="text-[11px] leading-4 text-muted-foreground">
                {useProviderDefaultOutputLimit && effectiveProtocol !== "anthropic"
                  ? uiI18n.t("routesProviderDefaultOutputFieldHelp", { ns: "settingsPages" })
                  : (
                    <UiText
                      namespace="settingsPages"
                      messageKey="routesLeaveBlankForAutomaticAllocationUsuallyStartingAt"
                      values={{ value1: formatNumber(DEFAULT_MODEL_OUTPUT_TOKENS) }}
                    />
                  )}
              </p>
            </div>

            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("requestProtocol", { ns: "settingsPages" })}</div>
              <Select
                value={draft.requestProtocol}
                disabled={isSaving}
                onValueChange={(value) => {
                  const nextProtocol = value as ModelRouteRequestProtocol;
                  const nextEffectiveProtocol = resolveEffectiveRouteProtocol(
                    nextProtocol,
                    providerConfig,
                    draft.provider,
                  );
                  onPatch({
                    requestProtocol: nextProtocol,
                    ...(nextEffectiveProtocol === "anthropic"
                      ? {
                        structuredResponseFormat: "prompt_json" as ModelRouteStructuredResponseFormat,
                        reasoningEffort: "",
                      }
                      : {}),
                  });
                }}
              >
                <SelectTrigger aria-label={uiI18n.t("requestProtocol", { ns: "settingsPages" })}>
                  <SelectValue placeholder={uiI18n.t("automatic", { ns: "settingsPages" })} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{uiI18n.t("automatic", { ns: "settingsPages" })}</SelectItem>
                  <SelectItem value="openai_compatible">{uiI18n.t("openaiCompatible", { ns: "settingsPages" })}</SelectItem>
                  <SelectItem value="openai_responses">{uiI18n.t("openaiResponses", { ns: "settingsPages" })}</SelectItem>
                  <SelectItem value="anthropic">Anthropic</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("structuredFormat", { ns: "settingsPages" })}</div>
              <Select
                value={displayedStructuredResponseFormat}
                disabled={isSaving}
                onValueChange={(value) => onPatch({
                  structuredResponseFormat: value as ModelRouteStructuredResponseFormat,
                })}
              >
                <SelectTrigger aria-label={uiI18n.t("structuredFormat", { ns: "settingsPages" })}>
                  <SelectValue placeholder={uiI18n.t("automatic", { ns: "settingsPages" })} />
                </SelectTrigger>
                <SelectContent>
                  {structuredFormatOptions.map((format) => (
                    <SelectItem key={format} value={format}>
                      {format === "auto"
                        ? uiI18n.t("automatic", { ns: "settingsPages" })
                        : format === "tool_calling"
                          ? uiI18n.t("toolCalling", { ns: "settingsPages" })
                          : format}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">{uiI18n.t("reasoningEffort", { ns: "settingsPages" })}</div>
              <Select
                value={supportsRouteReasoningEffort ? (draft.reasoningEffort || "follow_provider") : "follow_provider"}
                disabled={isSaving || !supportsRouteReasoningEffort}
                onValueChange={(value) => onPatch({
                  reasoningEffort: value === "follow_provider" ? "" : (value as ReasoningEffort),
                })}
              >
                <SelectTrigger aria-label={uiI18n.t("reasoningEffort", { ns: "settingsPages" })}>
                  <SelectValue placeholder={uiI18n.t("followProviderDefault", { ns: "settingsPages" })} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="follow_provider">{uiI18n.t("followProviderDefault", { ns: "settingsPages" })}</SelectItem>
                  <SelectItem value="low">{uiI18n.t("low", { ns: "settingsPages" })}</SelectItem>
                  {draft.provider !== "deepseek" ? (
                    <SelectItem value="medium">{uiI18n.t("medium", { ns: "settingsPages" })}</SelectItem>
                  ) : null}
                  <SelectItem value="high">{uiI18n.t("high", { ns: "settingsPages" })}</SelectItem>
                  <SelectItem value="max">{uiI18n.t("maximum", { ns: "settingsPages" })}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1 border-t border-border/50 pt-2.5 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {isDirty
                  ? uiI18n.t("formChangesTakeEffectAfterSaving", { ns: "settingsPages" })
                  : isUsingDefaultRoute && draft.provider.trim() && draft.model.trim()
                    ? uiI18n.t("modelManagement.routePreflight.usingDefaultHint", {
                      ns: "settingsPages",
                      provider: uiTextValue(providerName, "template"),
                      model: uiTextValue(draft.model.trim(), "template"),
                    })
                    : uiI18n.t("taskProvider", { ns: "settingsPages", providerName: uiTextValue(providerName, "template") })}
              </span>
              <span className="font-mono text-[11px] opacity-70">{taskType}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusDot state={connectivityState} />
              <span>{formatConnectivityStatus(connectivity)}</span>
            </div>
            {connectivity?.structured ? (
              <div>
                <UiText
                  namespace="settingsPages"
                  messageKey="protocolStructuredStrategy"
                  values={{
                    value1: connectivity.structured.requestProtocol ?? connectivity.requestProtocol ?? uiI18n.t("none", { ns: "settingsPages" }),
                    value2: connectivity.structured.strategy ?? uiI18n.t("none", { ns: "settingsPages" }),
                    value3: connectivity.structured.reasoningForcedOff
                      ? uiI18n.t("disableThinking", { ns: "settingsPages" })
                      : uiI18n.t("keepThinking", { ns: "settingsPages" }),
                    value4: connectivity.structured.fallbackAvailable
                      ? uiI18n.t("fallbackModelAvailable", { ns: "settingsPages" })
                      : uiI18n.t("fallbackModelDisabled", { ns: "settingsPages" }),
                  }}
                />
              </div>
            ) : null}
            {connectivity && !matchesTest && !justCheckedDefault ? (
              <div>{uiI18n.t("routesTheLastCheckUsedTheConfigurationSavedAt", { ns: "settingsPages" })}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div>{renderPreflight(chipsNode)}</div>
    </div>
  );
}
