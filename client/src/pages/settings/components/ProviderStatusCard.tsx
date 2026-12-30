import type { UiMessage } from "@ai-novel/shared/types/api";
import { formatProviderProtocolLabel, modelMessage } from "../models/providerPresentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, localizeMessage, toUiText as uiTextValue } from "@/i18n";
import ModelCompatibilitySection from "./ModelCompatibilitySection";
import { useState } from "react";
import { Bot, ChevronDown, Image, RefreshCw, RotateCcw, Trash2, WalletCards, X } from "lucide-react";
import type { LLMProvider, ProviderRequestProtocol, ReasoningEffort } from "@ai-novel/shared/types/llm";
import type { APIKeyStatus, ProviderBalanceStatus } from "@/api/settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import { ProviderRequestLimitSummary } from "./ProviderRequestLimitFields";
import { formatBalanceAmount, formatBalanceTime } from "../settingsFormatters";
import { ErrorDiagnosticsGuidance } from "@/components/diagnostics";

export interface ProviderCardViewModel {
  provider: APIKeyStatus;
  balance?: ProviderBalanceStatus;
  isBalanceLoading: boolean;
  isBalanceRefreshing: boolean;
  canRefreshBalance: boolean;
  isReasoningUpdating: boolean;
  isTesting: boolean;
  testResult?: string;
  testFailed?: boolean;
  testAttempt?: number;
  recommendedProtocol?: ProviderRequestProtocol | null;
  isSwitchingProtocol?: boolean;
}

function getBalanceSummary(input: {
  provider: APIKeyStatus;
  balance?: ProviderBalanceStatus;
  isBalanceLoading: boolean;
}) {
  const t = uiI18n.getFixedT(null, "settingsPages");
  const { provider, balance, isBalanceLoading } = input;
  if (provider.kind === "custom") {
    return t("balanceQueriesAreUnavailableForCustomOpenaiCompatibleProviders");
  }
  if (isBalanceLoading) {
    return t("modelManagement.balanceLoading");
  }
  if (balance?.status === "available") {
    return t("modelManagement.balanceAmount", { amount: formatBalanceAmount(balance.availableBalance, balance.currency) });
  }
  return balance?.error
    ? localizeMessage(balance.errorUiMessage, balance.error)
    : balance ? localizeMessage(balance.uiMessage, balance.message)
      : t(provider.isConfigured ? "balanceInformationIsUnavailable" : "configureAnApiKeyFirst");
}

export default function ProviderStatusCard(props: {
  item: ProviderCardViewModel;
  onOpenConfig: (provider: LLMProvider) => void;
  onTest: (provider: APIKeyStatus) => void;
  onRefreshModels: (provider: LLMProvider) => void;
  onRefreshBalance: (provider: LLMProvider) => void;
  onSetReasoning: (provider: LLMProvider, reasoningEnabled: boolean, reasoningEffort?: ReasoningEffort | null) => void;
  onSetHiddenModels: (provider: LLMProvider, hiddenModels: string[], message: UiMessage) => void;
  onApplyRecommendedProtocol?: (provider: LLMProvider, protocol: ProviderRequestProtocol) => void;
  onRemove: () => void;
  isRemoving: boolean;
  isRefreshingModels: boolean;
}) {
  const { t } = useUiTranslation("settingsPages");
  const {
    item,
    onOpenConfig,
    onTest,
    onRefreshModels,
    onRefreshBalance,
    onSetReasoning,
    onSetHiddenModels,
    onApplyRecommendedProtocol,
    onRemove,
    isRemoving,
    isRefreshingModels,
  } = props;
  const { provider, balance } = item;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const imageModelLabel = provider.supportsImageGeneration
    ? provider.currentImageModel || provider.defaultImageModel || t("modelManagement.imageNotSet")
    : t("modelManagement.imageUnsupported");
  const visibleModels = modelsOpen ? provider.models : provider.models.slice(0, 8);
  const canUseProvider = provider.isConfigured && provider.isActive && Boolean(provider.currentModel);
  const testDisabledReason = provider.isConfigured ? "" : t("modelManagement.testNeedsKey");
  const refreshDisabledReason = provider.isConfigured ? "" : t("modelManagement.modelListNeedsKey");

  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border bg-card p-4 shadow-sm transition-all hover:shadow-md",
        canUseProvider ? "border-primary/25 hover:border-primary/45" : "border-border",
      )}
    >
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className={`font-semibold ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{provider.name}</div>
            {provider.kind === "custom" ? <Badge variant="outline">{uiI18n.t("customOption", {ns: "settingsPages"})}</Badge> : null}
            {provider.requestProtocol === "openai_responses" ? <Badge variant="outline">Responses</Badge> : null}
            {provider.requestProtocol === "anthropic" && provider.provider !== "anthropic" ? <Badge variant="outline">Anthropic</Badge> : null}
          </div>
          <div className={`text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            {canUseProvider ? uiI18n.t("readyForWritingTasks", {ns: "settingsPages"}) : uiI18n.t("completeSetupToUseThisProviderForWritingTasks", {ns: "settingsPages"})}
          </div>
        </div>
        <Badge
          variant={canUseProvider ? "default" : "outline"}
          className={canUseProvider ? "bg-emerald-600 text-white hover:bg-emerald-600" : ""}
        >
          {canUseProvider ? uiI18n.t("available", {ns: "settingsPages"}) : provider.isConfigured ? uiI18n.t("configured", {ns: "settingsPages"}) : uiI18n.t("notConfigured", {ns: "settingsPages"})}
        </Badge>
      </div>

      <div className="mb-3 grid min-w-0 gap-2 text-sm md:grid-cols-2">
        <div className="min-w-0 rounded-lg border bg-muted/25 p-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><Bot className="h-3.5 w-3.5" /> {(" " + uiI18n.t("textModel", {ns: "settingsPages"}))}</div>
          <div className={`mt-1 font-medium ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            {provider.currentModel || "-"}
          </div>
        </div>
        <div className="min-w-0 rounded-lg border bg-muted/25 p-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><Image className="h-3.5 w-3.5" /> {(" " + uiI18n.t("imageModel", {ns: "settingsPages"}))}</div>
          <div className={`mt-1 font-medium ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            {imageModelLabel}
          </div>
        </div>
      </div>

      <div className={`mb-3 flex items-center gap-2 rounded-lg bg-muted/35 px-3 py-2.5 text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
        <WalletCards className="h-4 w-4 shrink-0 text-primary" />
        {getBalanceSummary({
          provider,
          balance,
          isBalanceLoading: item.isBalanceLoading,
        })}
      </div>

      {item.testResult ? (
        <div className={`mb-3 space-y-2 rounded-md border bg-background/70 p-3 text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
          <div>{item.testResult}</div>
          {item.recommendedProtocol && item.recommendedProtocol !== provider.requestProtocol && onApplyRecommendedProtocol ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={item.isSwitchingProtocol}
                onClick={() => onApplyRecommendedProtocol(provider.provider, item.recommendedProtocol!)}
              >
                {t("modelManagement.switchAndSaveProtocolAction", {
                  protocol: formatProviderProtocolLabel(item.recommendedProtocol),
                })}
              </Button>
            </div>
          ) : null}
          {item.testFailed ? (
            <ErrorDiagnosticsGuidance
              compact
              source="provider_test"
              resetKey={`${item.testAttempt ?? 0}:${item.testResult ?? ""}`}
              context={{
                provider: provider.provider,
                model: provider.currentModel || null,
                requestProtocol: provider.requestProtocol,
                operation: "llm.test",
              }}
            />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => onOpenConfig(provider.provider)}>
          {provider.kind === "custom" ? uiI18n.t("manageConnection", {ns: "settingsPages"}) : uiI18n.t("configureConnection", {ns: "settingsPages"})}
        </Button>
        <Button
          size="sm"
          variant="outline"
          title={testDisabledReason}
          onClick={() => onTest(provider)}
          disabled={!provider.isConfigured || item.isTesting}
        >
          {item.isTesting ? uiI18n.t("testingEllipsis", {ns: "settingsPages"}) : uiI18n.t("testConnection", {ns: "settingsPages"})}
        </Button>
      </div>

      <ModelCompatibilitySection key={`${provider.provider}:${provider.currentModel}:${provider.currentBaseURL}:${provider.requestProtocol}`} provider={provider} />

      <div className="mt-3 border-t pt-3">
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-primary"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((prev) => !prev)}
        >
          <span>{uiI18n.t("advancedDetailsAndMaintenance", {ns: "settingsPages"})}</span>
          <ChevronDown className={cn("h-4 w-4 transition-transform duration-200", advancedOpen ? "rotate-180" : "")} />
        </button>
      </div>

      {advancedOpen ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2 border-b pb-3">
            <Button
              size="sm"
              variant="outline"
              title={refreshDisabledReason}
              onClick={() => onRefreshModels(provider.provider)}
              disabled={!provider.isConfigured || isRefreshingModels}
            >
              <RefreshCw className="h-3.5 w-3.5" /> {isRefreshingModels ? uiI18n.t("refreshing", {ns: "settingsPages"}) : uiI18n.t("refreshModels", {ns: "settingsPages"})}
            </Button>
            {provider.kind === "builtin" ? (
              <Button
                size="sm"
                variant="outline"
                title={item.canRefreshBalance ? "" : uiI18n.t("balanceRefreshIsUnavailableForThisProvider", {ns: "settingsPages"})}
                onClick={() => onRefreshBalance(provider.provider)}
                disabled={!item.canRefreshBalance || item.isBalanceRefreshing}
              >
                <WalletCards className="h-3.5 w-3.5" /> {item.isBalanceRefreshing ? uiI18n.t("refreshingBalance", {ns: "settingsPages"}) : uiI18n.t("refreshBalance", {ns: "settingsPages"})}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={onRemove}
              disabled={isRemoving}
            >
              <Trash2 className="h-3.5 w-3.5" /> {isRemoving ? uiI18n.t("removing", {ns: "settingsPages"}) : provider.kind === "builtin" ? uiI18n.t("removeFromList", {ns: "settingsPages"}) : uiI18n.t("delete", {ns: "settingsPages"})}
            </Button>
          </div>
          <div className={`text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="settingsPages" messageKey="apiUrl2" values={{value1: (provider.currentBaseURL || "-")}} /></div>
          <div className={`text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            <UiText
              namespace="settingsPages"
              messageKey="requestProtocolLabelValue"
              values={{
                value1: provider.requestProtocol === "openai_responses"
                  ? t("requestProtocolOpenaiResponsesOption")
                  : provider.requestProtocol === "anthropic"
                    ? t("requestProtocolAnthropicOption")
                    : t("requestProtocolOpenaiCompatibleOption"),
              }}
            />
          </div>
          <ProviderRequestLimitSummary
            concurrencyLimit={provider.concurrencyLimit}
            requestIntervalMs={provider.requestIntervalMs}
          />
          <div className="flex flex-col gap-3 bg-background/60 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("reasoning", {ns: "settingsPages"})}</div>
              <div className={`text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                {provider.reasoningEnabled
                  ? uiI18n.t("writingRequestsEnableModelReasoningReasoningReturnedByThe", {ns: "settingsPages"})
                  : uiI18n.t("writingRequestsAskTheModelToDisableReasoningAny", {ns: "settingsPages"})}
              </div>
            </div>
            {provider.supportsReasoningEffort ? (
              <select
                className="h-9 shrink-0 rounded-md border border-input bg-background px-3 text-sm"
                aria-label={uiI18n.t("reasoningEffort", {ns: "settingsPages"})}
                disabled={item.isReasoningUpdating}
                value={provider.reasoningEnabled ? (provider.reasoningEffort ?? (provider.provider === "deepseek" ? "high" : "default")) : "off"}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "off") {
                    onSetReasoning(provider.provider, false);
                    return;
                  }
                  if (value === "default") {
                    onSetReasoning(provider.provider, true, null);
                    return;
                  }
                  onSetReasoning(provider.provider, true, value as ReasoningEffort);
                }}
              >
                {provider.provider !== "deepseek" ? (
                  <option value="default">{t("reasoningEffortDefault")}</option>
                ) : null}
                <option value="off">{t("modelManagement.off")}</option>
                <option value="low">{uiI18n.t("low", {ns: "settingsPages"})}</option>
                {provider.provider !== "deepseek" ? (
                  <option value="medium">{uiI18n.t("medium", {ns: "settingsPages"})}</option>
                ) : null}
                <option value="high">{uiI18n.t("high", {ns: "settingsPages"})}</option>
                <option value="max">{uiI18n.t("maximum", {ns: "settingsPages"})}</option>
              </select>
            ) : (
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-muted-foreground">{provider.reasoningEnabled ? uiI18n.t("enabled2", {ns: "settingsPages"}) : uiI18n.t("disabled", {ns: "settingsPages"})}</span>
              <Switch
                checked={provider.reasoningEnabled}
                disabled={item.isReasoningUpdating}
                  onCheckedChange={(checked) => onSetReasoning(provider.provider, checked)}
              />
              </div>
            )}
          </div>

          <div className="rounded-md border border-dashed bg-background/60 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("balanceDetails", {ns: "settingsPages"})}</div>
              {balance?.status === "available" ? (
                <Badge variant="outline"><UiText namespace="settingsPages" messageKey="lastRefreshed" values={{value1: (formatBalanceTime(balance.fetchedAt))}} /></Badge>
              ) : null}
            </div>
            {provider.kind === "custom" ? (
              <div className={`text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("balanceQueriesAreUnavailableForCustomOpenaiCompatibleProviders", {ns: "settingsPages"})}</div>
            ) : balance?.status === "available" ? (
              <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                {balance.cashBalance !== null ? <div><UiText namespace="settingsPages" messageKey="cashBalance" values={{value1: (formatBalanceAmount(balance.cashBalance, balance.currency))}} /></div> : null}
                {balance.voucherBalance !== null ? <div><UiText namespace="settingsPages" messageKey="voucherBalance" values={{value1: (formatBalanceAmount(balance.voucherBalance, balance.currency))}} /></div> : null}
                {balance.chargeBalance !== null ? <div><UiText namespace="settingsPages" messageKey="topUpBalance" values={{value1: (formatBalanceAmount(balance.chargeBalance, balance.currency))}} /></div> : null}
                {balance.toppedUpBalance !== null ? <div><UiText namespace="settingsPages" messageKey="totalTopUps" values={{value1: (formatBalanceAmount(balance.toppedUpBalance, balance.currency))}} /></div> : null}
                {balance.grantedBalance !== null ? <div><UiText namespace="settingsPages" messageKey="promotionalCredit" values={{value1: (formatBalanceAmount(balance.grantedBalance, balance.currency))}} /></div> : null}
              </div>
            ) : (
              <div className={`text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                {getBalanceSummary({ provider, balance, isBalanceLoading: item.isBalanceLoading })}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex min-w-0 flex-wrap gap-1">
              {visibleModels.map((model) => (
                <Badge
                  key={model}
                  variant={model === provider.currentModel ? "default" : "outline"}
                  className={model === provider.currentModel
                    ? "max-w-full whitespace-normal break-words bg-primary text-left [overflow-wrap:anywhere]"
                    : "max-w-full whitespace-normal break-words text-left [overflow-wrap:anywhere]"}
                >
                  <span>{model}</span>
                  <button
                    type="button"
                    className="ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-background/30 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label={uiI18n.t("hideModel", {ns: "settingsPages", model: uiTextValue((model), "template")})}
                    title={model === provider.currentModel ? uiI18n.t("thisModelIsInUseSwitchToAnotherModel", {ns: "settingsPages"}) : uiI18n.t("hide", {ns: "settingsPages", model: uiTextValue((model), "template")})}
                    disabled={model === provider.currentModel || item.isReasoningUpdating}
                    onClick={() => onSetHiddenModels(
                      provider.provider,
                      [...provider.hiddenModels, model],
                      modelMessage("modelHidden", { model }),
                    )}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
            {provider.models.length > 8 ? (
              <button
                type="button"
                className="text-xs font-medium text-primary transition-opacity hover:opacity-80"
                onClick={() => setModelsOpen((prev) => !prev)}
              >
                {modelsOpen ? uiI18n.t("collapseModelList", {ns: "settingsPages"}) : uiI18n.t("showAllModels", {ns: "settingsPages", length: uiTextValue((provider.models.length), "template")})}
              </button>
            ) : null}
          </div>
          {provider.hiddenModels.length ? (
            <div className="space-y-2 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("hiddenModels", {ns: "settingsPages"})}</div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={item.isReasoningUpdating}
                  onClick={() => onSetHiddenModels(provider.provider, [], modelMessage("allModelsRestored"))}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> {(" " + uiI18n.t("restoreAll", {ns: "settingsPages"}))}</Button>
              </div>
              <div className="flex min-w-0 flex-wrap gap-1">
                {provider.hiddenModels.map((model) => (
                  <button
                    key={model}
                    type="button"
                    className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                    disabled={item.isReasoningUpdating}
                    onClick={() => onSetHiddenModels(
                      provider.provider,
                      provider.hiddenModels.filter((itemModel) => itemModel !== model),
                      modelMessage("modelRestored", { model }),
                    )}
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" />
                    <span className="break-all">{model}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
