import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import type { APIKeyStatus } from "@/api/settings";
import { DEFAULT_MODEL_OUTPUT_TOKENS, type ReasoningEffort } from "@ai-novel/shared/types/llm";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  getModelOptions,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
  getStructuredResponseFormatOptions,
  resolveEffectiveRouteProtocol,
  type RouteDraft,
} from "./modelRoutes.utils";
import type {
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
} from "@ai-novel/shared/types/novel";

interface ModelRouteFieldsProps {
  draft: RouteDraft;
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  onPatch: (patch: Partial<RouteDraft>) => void;
  temperaturePlaceholder: string;
  maxTokensPlaceholder: string;
  maxTokensHelpText?: string;
  useProviderDefaultOutputLimit?: boolean;
  modelEmptyText: string;
  manualModelPlaceholder: string;
  showProtocolFields?: boolean;
  temperatureError?: string;
  maxTokensError?: string;
  disabled?: boolean;
}

export default function ModelRouteFields({
  draft,
  providerConfigs,
  providerOptions,
  onPatch,
  temperaturePlaceholder,
  maxTokensPlaceholder,
  maxTokensHelpText,
  useProviderDefaultOutputLimit,
  modelEmptyText,
  manualModelPlaceholder,
  showProtocolFields = true,
  temperatureError,
  maxTokensError,
  disabled = false,
}: ModelRouteFieldsProps) {
  useUiTranslation("settingsPages");
  const modelOptions = getModelOptions(providerConfigs, draft.provider, draft.model);
  const providerConfig = getProviderConfig(providerConfigs, draft.provider);
  const effectiveProtocol = resolveEffectiveRouteProtocol(draft.requestProtocol, providerConfig, draft.provider);
  const structuredFormatOptions = getStructuredResponseFormatOptions(effectiveProtocol);
  const displayedStructuredResponseFormat = structuredFormatOptions.includes(draft.structuredResponseFormat)
    ? draft.structuredResponseFormat
    : structuredFormatOptions[0];
  const agent = isLocalAgent(draft.provider);
  const offered = providerConfig?.agentEfforts?.[draft.model];
  const levels = Array.isArray(offered) ? offered : [];
  const supportsRouteReasoningEffort = agent ? levels.some(value => ["low", "medium", "high", "max"].includes(value))
    : effectiveProtocol !== "anthropic"
    && draft.provider !== "anthropic"
    && draft.provider !== "ollama";

  return (
    <div className={`grid gap-3 ${showProtocolFields && !agent ? "md:grid-cols-4 xl:grid-cols-7" : showProtocolFields ? "md:grid-cols-5" : "md:grid-cols-4"}`}>
      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{uiI18n.t("provider", {ns: "settingsPages"})}</div>
        <Select
          value={draft.provider}
          disabled={disabled}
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
              ...(isLocalAgent(value) ? {
                requestProtocol: "auto" as const, structuredResponseFormat: "prompt_json" as const, reasoningEffort: "",
                maxTokens: "", temperature: "",
              } : agent ? {
                requestProtocol: "auto" as const, structuredResponseFormat: "auto" as const, reasoningEffort: "",
              } : nextEffectiveProtocol === "anthropic"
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
          <SelectTrigger aria-label={uiI18n.t("provider", {ns: "settingsPages"})}>
            <SelectValue placeholder={uiI18n.t("selectProvider", {ns: "settingsPages"})} />
          </SelectTrigger>
          <SelectContent>
            {providerOptions.map((provider) => (
              <SelectItem key={provider} value={provider}>
                {getProviderDisplayName(providerConfigs, provider)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{uiI18n.t("modelBadge", {ns: "settingsPages"})}</div>
        <SearchableSelect
          value={draft.model || undefined}
          disabled={disabled}
          onValueChange={(value) => onPatch({ model: value, ...(agent ? { reasoningEffort: "" } : {}) })}
          options={modelOptions.map((model) => ({ value: model }))}
          placeholder={uiI18n.t("selectModel", {ns: "settingsPages"})}
          searchPlaceholder={uiI18n.t("routesSearchModels",{ns:"settingsPages"})}
          emptyText={modelEmptyText}
        />
        {!agent && <Input
          value={draft.model}
          disabled={disabled}
          aria-label={uiI18n.t("routesEnterAModelNameManually", {ns: "settingsPages"})}
          placeholder={manualModelPlaceholder}
          onChange={(event) => onPatch({ model: event.target.value })}
        />}
      </div>

      {agent ? <p className="self-center text-xs leading-5 text-muted-foreground md:col-span-2">
        {uiI18n.t("localAgents.routeNote", { ns: "settingsPages" })}
      </p> : <>
      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{uiI18n.t("temperature", {ns: "settingsPages"})}</div>
        <Input
          value={draft.temperature}
          disabled={disabled}
          aria-label={uiI18n.t("temperature", {ns: "settingsPages"})}
          placeholder={temperaturePlaceholder}
          onChange={(event) => onPatch({ temperature: event.target.value })}
          aria-invalid={temperatureError ? true : undefined}
        />
        {temperatureError ? <p role="alert" className="text-xs text-destructive">{temperatureError}</p> : null}
      </div>

      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{uiI18n.t("maximumOutputLength", {ns: "settingsPages"})}</div>
        <Input
          value={draft.maxTokens}
          type="number"
          min={1}
          step={1}
          disabled={disabled}
          aria-label={uiI18n.t("maximumOutputTokensPerCall", {ns: "settingsPages"})}
          placeholder={maxTokensPlaceholder}
          onChange={(event) => onPatch({ maxTokens: event.target.value })}
          aria-invalid={maxTokensError ? true : undefined}
        />
        {maxTokensError ? <p role="alert" className="text-xs text-destructive">{maxTokensError}</p> : null}
        <p className="text-xs text-muted-foreground">
          {maxTokensHelpText
            ? maxTokensHelpText
            : useProviderDefaultOutputLimit && effectiveProtocol !== "anthropic"
              ? uiI18n.t("routesProviderDefaultOutputFieldHelp", { ns: "settingsPages" })
              : <UiText namespace="settingsPages" messageKey="routesLeaveBlankForAutomaticAllocationUsuallyStartingAt" values={{ value1: formatNumber(DEFAULT_MODEL_OUTPUT_TOKENS) }} />}
        </p>
      </div>

      {showProtocolFields ? (
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">{uiI18n.t("requestProtocol", {ns: "settingsPages"})}</div>
          <Select
            value={draft.requestProtocol}
            disabled={disabled}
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
            <SelectTrigger aria-label={uiI18n.t("requestProtocol", {ns: "settingsPages"})}>
              <SelectValue placeholder={uiI18n.t("automatic", {ns: "settingsPages"})} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{uiI18n.t("automatic", {ns: "settingsPages"})}</SelectItem>
              <SelectItem value="openai_compatible">{uiI18n.t("openaiCompatible", {ns: "settingsPages"})}</SelectItem>
              <SelectItem value="openai_responses">{uiI18n.t("openaiResponses", {ns: "settingsPages"})}</SelectItem>
              <SelectItem value="anthropic">Anthropic</SelectItem>
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {showProtocolFields ? (
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">{uiI18n.t("structuredFormat", {ns: "settingsPages"})}</div>
          <Select
            value={displayedStructuredResponseFormat}
            disabled={disabled}
            onValueChange={(value) => onPatch({
              structuredResponseFormat: value as ModelRouteStructuredResponseFormat,
            })}
          >
            <SelectTrigger aria-label={uiI18n.t("structuredFormat", {ns: "settingsPages"})}>
              <SelectValue placeholder={uiI18n.t("automatic", {ns: "settingsPages"})} />
            </SelectTrigger>
            <SelectContent>
              {structuredFormatOptions.map((format) => (
                <SelectItem key={format} value={format}>
                  {format === "auto" ? uiI18n.t("automatic", {ns: "settingsPages"}) : format === "tool_calling" ? uiI18n.t("toolCalling", {ns: "settingsPages"}) : format}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      </>}

      {showProtocolFields ? (
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">{uiI18n.t("reasoningEffort", {ns: "settingsPages"})}</div>
          <Select
            value={supportsRouteReasoningEffort ? (draft.reasoningEffort || "follow_provider") : "follow_provider"}
            disabled={disabled || !supportsRouteReasoningEffort}
            onValueChange={(value) => onPatch({
              reasoningEffort: value === "follow_provider" ? "" : (value as ReasoningEffort),
            })}
          >
            <SelectTrigger aria-label={uiI18n.t("reasoningEffort", {ns: "settingsPages"})}>
              <SelectValue placeholder={uiI18n.t("followProviderDefault", {ns: "settingsPages"})} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="follow_provider">{uiI18n.t("followProviderDefault", {ns: "settingsPages"})}</SelectItem>
              {agent ? (["low", "medium", "high", "max"] as const).filter(value => levels.includes(value)).map(value =>
                <SelectItem key={value} value={value}>{uiI18n.t(`localAgents.${value}`, { ns: "settingsPages" })}</SelectItem>,
              ) : <>
              <SelectItem value="low">{uiI18n.t("low", {ns: "settingsPages"})}</SelectItem>
              {draft.provider !== "deepseek" ? (
                <SelectItem value="medium">{uiI18n.t("medium", {ns: "settingsPages"})}</SelectItem>
              ) : null}
              <SelectItem value="high">{uiI18n.t("high", {ns: "settingsPages"})}</SelectItem>
              <SelectItem value="max">{uiI18n.t("maximum", {ns: "settingsPages"})}</SelectItem>
              </>}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}
