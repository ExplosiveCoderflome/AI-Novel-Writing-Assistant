import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  WalletCards,
  X,
} from "lucide-react";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type { LLMProvider, ProviderRequestProtocol, ReasoningEffort } from "@ai-novel/shared/types/llm";
import type { APIKeyStatus, ProviderBalanceStatus } from "@/api/settings";
import { useTranslation } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { formatBalanceAmount, formatBalanceTime } from "../settingsFormatters";
import { modelMessage } from "../models/providerPresentation";
import type {
  ProviderBalancePresentation,
  ProviderHealthState,
} from "../models/providerHealthPresentation";
import ModelCompatibilitySection from "./ModelCompatibilitySection";
import { ProviderConnectionForm, type ProviderConnectionFormProps } from "./ProviderConfigDialog";
import ProviderRequestLimitFields from "./ProviderRequestLimitFields";

type DetailTabId = "connection" | "models" | "capabilities";

interface ProviderDetailWorkspaceProps extends Omit<ProviderConnectionFormProps, "includeRequestLimits"> {
  configuredProviders: APIKeyStatus[];
  balance?: ProviderBalanceStatus;
  balanceDisplay?: ProviderBalancePresentation;
  health?: ProviderHealthState;
  routeUsageLabel?: string;
  canRefreshBalance?: boolean;
  isBalanceRefreshing?: boolean;
  isRefreshingModels?: boolean;
  isReasoningUpdating?: boolean;
  isRemoving?: boolean;
  isSwitchingModel?: boolean;
  onBack: () => void;
  onQuickSwitchProvider: (provider: LLMProvider) => void;
  onSubmit: () => void;
  submitDisabled: boolean;
  submitLabel: string;
  onTest: () => void;
  testDisabled: boolean;
  isTesting: boolean;
  onRefreshModels: (provider: LLMProvider) => void;
  onRefreshBalance: (provider: LLMProvider) => void;
  onSetReasoning: (provider: LLMProvider, reasoningEnabled: boolean, reasoningEffort?: ReasoningEffort | null) => void;
  onSetHiddenModels: (provider: LLMProvider, hiddenModels: string[], message: UiMessage) => void;
  onSetDefaultModel: (provider: LLMProvider, model: string) => void;
  onDeleteOrRemove: () => void;
}

export default function ProviderDetailWorkspace({
  isCreatingCustomProvider,
  isCustomDialog,
  editingConfig,
  configuredProviders,
  balance,
  balanceDisplay,
  health,
  routeUsageLabel,
  canRefreshBalance = false,
  isBalanceRefreshing = false,
  isRefreshingModels = false,
  isReasoningUpdating = false,
  isRemoving = false,
  isSwitchingModel = false,
  onBack,
  onQuickSwitchProvider,
  onSubmit,
  submitDisabled,
  submitLabel,
  onTest,
  testDisabled,
  isTesting,
  onRefreshModels,
  onRefreshBalance,
  onSetReasoning,
  onSetHiddenModels,
  onSetDefaultModel,
  onDeleteOrRemove,
  form,
  setForm,
  ...connectionProps
}: ProviderDetailWorkspaceProps) {
  const { t } = useTranslation("settingsPages");
  const [activeTab, setActiveTab] = useState<DetailTabId>("connection");
  const [modelSearch, setModelSearch] = useState("");

  useEffect(() => {
    setActiveTab("connection");
    setModelSearch("");
  }, [editingConfig?.provider, isCreatingCustomProvider]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]')) {
        return;
      }
      event.stopPropagation();
      onBack();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onBack]);

  const isExistingConfigured = Boolean(editingConfig && !isCreatingCustomProvider && editingConfig.isConfigured && editingConfig.isActive);
  const models = editingConfig?.models ?? [];
  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLocaleLowerCase();
    if (!q) return models;
    return models.filter((model) => model.toLocaleLowerCase().includes(q));
  }, [modelSearch, models]);

  const switcherOptions = useMemo(
    () => configuredProviders.map((item) => ({
      value: item.provider,
      label: item.name,
    })),
    [configuredProviders],
  );

  const reasoningOptions = useMemo(() => {
    if (!editingConfig) return [];
    const opts: Array<{ value: string; label: string }> = [];
    if (editingConfig.provider !== "deepseek") {
      opts.push({ value: "default", label: t("reasoningEffortDefault") });
    }
    opts.push({ value: "off", label: t("modelManagement.off") });
    opts.push({ value: "low", label: t("low") });
    if (editingConfig.provider !== "deepseek") {
      opts.push({ value: "medium", label: t("medium") });
    }
    opts.push({ value: "high", label: t("high") });
    opts.push({ value: "max", label: t("maximum") });
    return opts;
  }, [editingConfig, t]);

  const statusDotClass = health?.level === "error"
    ? "bg-destructive"
    : health?.level === "warning"
      ? "bg-warning"
      : health?.level === "healthy"
        ? "bg-success"
        : "bg-muted-foreground/45";

  return (
    <section
      data-testid="provider-detail-workspace"
      className="space-y-4"
    >
      {/* Top Breadcrumb + Quick Switcher + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onBack}
            className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {t("modelManagement.providerHub.backToList", { count: configuredProviders.length })}
          </Button>
          <span className="text-muted-foreground/50" aria-hidden="true">/</span>
          {isExistingConfigured && editingConfig && switcherOptions.length > 1 ? (
            <div className="min-w-[160px] max-w-[240px]">
              <Select
                size="sm"
                value={editingConfig.provider}
                onValueChange={(next) => onQuickSwitchProvider(next as LLMProvider)}
                options={switcherOptions}
                aria-label={t("modelManagement.providerHub.switchProviderLabel")}
              />
            </div>
          ) : (
            <h2 className="truncate text-sm font-semibold text-foreground">
              {isCreatingCustomProvider
                ? t("addCustomProvider")
                : editingConfig?.name ?? t("configureModelProvider")}
            </h2>
          )}
        </div>

        {isExistingConfigured && editingConfig ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isRefreshingModels}
              onClick={() => onRefreshModels(editingConfig.provider)}
              className="h-8 gap-1.5 text-xs"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isRefreshingModels && "animate-spin")} aria-hidden="true" />
              {isRefreshingModels ? t("refreshing") : t("refreshModels")}
            </Button>
            {editingConfig.kind === "builtin" && canRefreshBalance ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBalanceRefreshing}
                onClick={() => onRefreshBalance(editingConfig.provider)}
                className="h-8 gap-1.5 text-xs"
              >
                <WalletCards className="h-3.5 w-3.5" aria-hidden="true" />
                {isBalanceRefreshing ? t("refreshingBalance") : t("refreshBalance")}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isRemoving}
              onClick={onDeleteOrRemove}
              className="h-8 gap-1.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {isRemoving
                ? t("removing")
                : editingConfig.kind === "builtin"
                  ? t("removeFromList")
                  : t("delete")}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Status + Balance Summary Strip (Existing Configured Providers) */}
      {isExistingConfigured && editingConfig && health && balanceDisplay ? (
        <div className="space-y-2 rounded-xl bg-muted/25 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("h-2 w-2 rounded-full", statusDotClass)} aria-hidden="true" />
              <span className="font-medium text-foreground">{health.label}</span>
              {routeUsageLabel ? (
                <Badge variant="secondary" className="bg-primary/12 text-primary text-[11px]">
                  {routeUsageLabel}
                </Badge>
              ) : null}
              {editingConfig.kind === "custom" ? (
                <Badge variant="outline" className="text-[11px]">{t("customOption")}</Badge>
              ) : null}
            </div>
            {editingConfig.kind === "builtin" ? (
              <div className={cn(
                "flex items-center gap-1.5 tabular-nums",
                balanceDisplay.isAuthError ? "text-destructive" : balanceDisplay.isIssue ? "text-warning" : "text-muted-foreground",
              )}>
                <WalletCards className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{balanceDisplay.detailText}</span>
                {balance?.status === "available" ? (
                  <span className="text-[11px] text-muted-foreground/80">
                    ({formatBalanceTime(balance.fetchedAt)})
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {balanceDisplay.rawDetail ? (
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                {t("modelManagement.providerHub.rawErrorDetails")}
              </summary>
              <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-background/80 p-2 font-mono text-[11px]">
                {balanceDisplay.rawDetail}
              </pre>
            </details>
          ) : null}

          {balance?.status === "available" && (
            balance.cashBalance !== null
            || balance.voucherBalance !== null
            || balance.chargeBalance !== null
            || balance.grantedBalance !== null
          ) ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border/40 pt-1.5 text-[11px] text-muted-foreground tabular-nums">
              {balance.cashBalance !== null ? <span>{t("cashBalance", { value1: formatBalanceAmount(balance.cashBalance, balance.currency) })}</span> : null}
              {balance.voucherBalance !== null ? <span>{t("voucherBalance", { value1: formatBalanceAmount(balance.voucherBalance, balance.currency) })}</span> : null}
              {balance.chargeBalance !== null ? <span>{t("topUpBalance", { value1: formatBalanceAmount(balance.chargeBalance, balance.currency) })}</span> : null}
              {balance.grantedBalance !== null ? <span>{t("promotionalCredit", { value1: formatBalanceAmount(balance.grantedBalance, balance.currency) })}</span> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Sub-tabs (Existing Configured Providers) */}
      {isExistingConfigured && editingConfig ? (
        <div className="flex flex-wrap items-center gap-1 border-b border-border/60" role="tablist">
          {(
            [
              { id: "connection" as const, label: t("modelManagement.providerHub.tabConnection") },
              { id: "models" as const, label: t("modelManagement.providerHub.tabModels", { count: models.length }) },
              { id: "capabilities" as const, label: t("modelManagement.providerHub.tabCapabilities") },
            ]
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-provider-detail-tab={tab.id}
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "relative -mb-px border-b-2 px-3.5 py-2 text-xs font-medium transition-colors",
                  selected
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Tab 1: Connection & Default Model (Also used for Creating New / Unconfigured Providers) */}
      {(!isExistingConfigured || activeTab === "connection") ? (
        <div className="space-y-5">
          <ProviderConnectionForm
            isCreatingCustomProvider={isCreatingCustomProvider}
            isCustomDialog={isCustomDialog}
            editingConfig={editingConfig}
            form={form}
            setForm={setForm}
            includeRequestLimits={!isExistingConfigured}
            {...connectionProps}
          />

          {/* Provider-level Reasoning Default (Existing Configured Providers) */}
          {isExistingConfigured && editingConfig ? (
            <div className="flex flex-col gap-3 rounded-xl bg-muted/25 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-medium text-foreground">{t("reasoning")}</div>
                <div className="text-xs text-muted-foreground">
                  {editingConfig.reasoningEnabled
                    ? t("writingRequestsEnableModelReasoningReasoningReturnedByThe")
                    : t("writingRequestsAskTheModelToDisableReasoningAny")}
                </div>
              </div>
              {editingConfig.supportsReasoningEffort ? (
                <div className="w-40 shrink-0">
                  <Select
                    size="sm"
                    aria-label={t("reasoningEffort")}
                    disabled={isReasoningUpdating}
                    value={editingConfig.reasoningEnabled
                      ? (editingConfig.reasoningEffort ?? (editingConfig.provider === "deepseek" ? "high" : "default"))
                      : "off"}
                    options={reasoningOptions}
                    onValueChange={(value) => {
                      if (value === "off") {
                        onSetReasoning(editingConfig.provider, false);
                        return;
                      }
                      if (value === "default") {
                        onSetReasoning(editingConfig.provider, true, null);
                        return;
                      }
                      onSetReasoning(editingConfig.provider, true, value as ReasoningEffort);
                    }}
                  />
                </div>
              ) : (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {editingConfig.reasoningEnabled ? t("enabled2") : t("disabled")}
                  </span>
                  <Switch
                    checked={editingConfig.reasoningEnabled}
                    disabled={isReasoningUpdating}
                    onCheckedChange={(checked) => onSetReasoning(editingConfig.provider, checked)}
                  />
                </div>
              )}
            </div>
          ) : null}

          {/* Action Footer */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
            <Button type="button" onClick={onSubmit} disabled={submitDisabled}>
              {submitLabel}
            </Button>
            <Button type="button" variant="outline" onClick={onTest} disabled={testDisabled}>
              {isTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {isTesting ? t("testingEllipsis") : t("testConnection")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Tab 2: Model Catalog */}
      {isExistingConfigured && editingConfig && activeTab === "models" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-[200px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={modelSearch}
                onChange={(event) => setModelSearch(event.target.value)}
                aria-label={t("modelManagement.providerHub.catalogSearchPlaceholder")}
                placeholder={t("modelManagement.providerHub.catalogSearchPlaceholder")}
                className="h-8 w-full rounded-lg border border-border/70 bg-background pl-8 pr-2.5 text-base text-foreground placeholder:text-muted-foreground/75 focus:border-primary/50 focus:outline-none sm:text-xs"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isRefreshingModels}
              onClick={() => onRefreshModels(editingConfig.provider)}
              className="h-8 gap-1.5 text-xs"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isRefreshingModels && "animate-spin")} aria-hidden="true" />
              {isRefreshingModels ? t("refreshing") : t("refreshModels")}
            </Button>
          </div>

          {models.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 py-8 text-center text-xs text-muted-foreground">
              {t("modelManagement.providerHub.catalogEmpty")}
            </div>
          ) : filteredModels.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 py-6 text-center text-xs text-muted-foreground">
              {t("modelManagement.providerHub.catalogNoMatch")}
            </div>
          ) : (
            <div className="max-h-[360px] divide-y divide-border/50 overflow-y-auto rounded-xl border border-border/70 bg-background">
              {filteredModels.map((model) => {
                const isDefault = model === editingConfig.currentModel;
                return (
                  <div
                    key={model}
                    className={cn(
                      "flex items-center justify-between gap-3 px-3.5 py-2 text-xs",
                      isDefault && "bg-primary/[0.04]",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-mono text-xs text-foreground">{model}</span>
                      {isDefault ? (
                        <Badge variant="secondary" className="bg-primary/12 text-primary text-[11px]">
                          <Check className="mr-0.5 h-3 w-3" aria-hidden="true" />
                          {t("modelManagement.providerHub.currentDefaultBadge")}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isDefault ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isSwitchingModel}
                          onClick={() => onSetDefaultModel(editingConfig.provider, model)}
                          className="h-7 px-2 text-xs"
                        >
                          {t("modelManagement.providerHub.setAsDefault")}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={t("hideModel", { model })}
                        title={isDefault ? t("thisModelIsInUseSwitchToAnotherModel") : t("hide", { model })}
                        disabled={isDefault || isReasoningUpdating}
                        onClick={() => onSetHiddenModels(
                          editingConfig.provider,
                          [...editingConfig.hiddenModels, model],
                          modelMessage("modelHidden", { model }),
                        )}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {editingConfig.hiddenModels.length > 0 ? (
            <div className="space-y-2 rounded-xl bg-muted/20 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-muted-foreground">{t("hiddenModels")}</div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isReasoningUpdating}
                  onClick={() => onSetHiddenModels(editingConfig.provider, [], modelMessage("allModelsRestored"))}
                  className="h-7 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("restoreAll")}
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {editingConfig.hiddenModels.map((model) => (
                  <button
                    key={model}
                    type="button"
                    disabled={isReasoningUpdating}
                    onClick={() => onSetHiddenModels(
                      editingConfig.provider,
                      editingConfig.hiddenModels.filter((item) => item !== model),
                      modelMessage("modelRestored", { model }),
                    )}
                    className="inline-flex max-w-full items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-border/60 hover:text-foreground disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="break-all">{model}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Tab 3: Capabilities & Rate Limits (Lazy-mounted ONLY when selected!) */}
      {isExistingConfigured && editingConfig && activeTab === "capabilities" ? (
        <div className="space-y-5">
          <ModelCompatibilitySection
            key={`${editingConfig.provider}:${editingConfig.currentModel}:${editingConfig.currentBaseURL}:${editingConfig.requestProtocol}`}
            provider={editingConfig}
          />

          <div className="space-y-3 border-t border-border/60 pt-4">
            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden="true" />
              {t("modelManagement.providerHub.requestLimitsSectionTitle")}
            </div>
            <ProviderRequestLimitFields
              concurrencyLimit={form.concurrencyLimit}
              requestIntervalMs={form.requestIntervalMs}
              onChange={(value) => setForm((prev) => ({ ...prev, ...value }))}
            />
            <div>
              <Button type="button" size="sm" variant="outline" onClick={onSubmit} disabled={submitDisabled}>
                {t("modelManagement.providerHub.saveLimitsButton")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
