import { useMemo, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Loader2,
  PlugZap,
  Plus,
  Search,
  ServerCog,
  Square,
  X,
} from "lucide-react";
import type { LLMProvider, ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import type { APIKeyStatus } from "@/api/settings";
import { useTranslation } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorDiagnosticsGuidance } from "@/components/diagnostics";
import { cn } from "@/lib/utils";
import { formatProviderProtocolLabel } from "../models/providerPresentation";
import type {
  ProviderBalancePresentation,
  ProviderHealthState,
} from "../models/providerHealthPresentation";
import type { ProviderCardViewModel } from "./ProviderStatusCard";

export interface EnrichedProviderRowModel extends ProviderCardViewModel {
  isInUse: boolean;
  routeUsageLabel: string;
  balanceDisplay: ProviderBalancePresentation;
  health: ProviderHealthState;
}

export interface BatchTestState {
  running: boolean;
  stopped: boolean;
  completed: number;
  total: number;
  passed: number;
  failed: number;
}

type ProviderListFilter = "all" | "in_use" | "issues";

interface ProviderListViewProps {
  embedded?: boolean;
  items: EnrichedProviderRowModel[];
  addableBuiltIns: APIKeyStatus[];
  batchTest: BatchTestState | null;
  onDismissBatchTest: () => void;
  onStartBatchTest: () => void;
  onStopBatchTest: () => void;
  onOpenConfig: (provider: LLMProvider) => void;
  onOpenAddDialog: () => void;
  onCreateCustomProvider: () => void;
  onTest: (provider: APIKeyStatus) => void;
  onApplyRecommendedProtocol?: (provider: LLMProvider, protocol: ProviderRequestProtocol) => void;
}

function StatusDot({ level }: { level: ProviderHealthState["level"] }) {
  if (level === "testing") {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />;
  }
  const colorClass = level === "error"
    ? "bg-destructive"
    : level === "warning"
      ? "bg-warning"
      : level === "healthy"
        ? "bg-success"
        : "bg-muted-foreground/45";
  return <span className={cn("h-2 w-2 shrink-0 rounded-full", colorClass)} aria-hidden="true" />;
}

export default function ProviderListView({
  embedded = false,
  items,
  addableBuiltIns,
  batchTest,
  onDismissBatchTest,
  onStartBatchTest,
  onStopBatchTest,
  onOpenConfig,
  onOpenAddDialog,
  onCreateCustomProvider,
  onTest,
  onApplyRecommendedProtocol,
}: ProviderListViewProps) {
  const { t } = useTranslation("settingsPages");
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<ProviderListFilter>("all");

  const inUseCount = useMemo(() => items.filter((item) => item.isInUse).length, [items]);
  const issueCount = useMemo(() => items.filter((item) => item.health.needsAttention).length, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase();
    return items.filter((item) => {
      if (filter === "in_use" && !item.isInUse) return false;
      if (filter === "issues" && !item.health.needsAttention) return false;
      if (!q) return true;
      const haystack = [
        item.provider.name,
        item.provider.provider,
        item.provider.currentModel,
        item.provider.currentBaseURL,
        ...(item.provider.models ?? []).slice(0, 12),
      ].join(" ").toLocaleLowerCase();
      return haystack.includes(q);
    });
  }, [filter, items, searchQuery]);

  const inUseItems = useMemo(
    () => filteredItems.filter((item) => item.isInUse),
    [filteredItems],
  );
  const standbyItems = useMemo(
    () => filteredItems
      .filter((item) => !item.isInUse)
      .sort((left, right) => {
        if (left.health.needsAttention !== right.health.needsAttention) {
          return left.health.needsAttention ? -1 : 1;
        }
        return 0;
      }),
    [filteredItems],
  );

  const renderRow = (item: EnrichedProviderRowModel) => {
    const { provider, balanceDisplay, health } = item;
    const isRowIssue = health.level === "error" || health.level === "warning";
    const metaParts: string[] = [];
    if (provider.currentModel) {
      metaParts.push(provider.currentModel);
    }
    if (provider.supportsImageGeneration && provider.currentImageModel) {
      metaParts.push(t("modelManagement.providerHub.imageModelMeta", { model: provider.currentImageModel }));
    }
    if (provider.models.length > 1) {
      metaParts.push(t("modelManagement.providerHub.modelCountMeta", { count: provider.models.length }));
    }

    const rightStatusText = item.isTesting
      ? t("testingEllipsis")
      : item.testFailed
        ? health.label
        : balanceDisplay.kind === "available"
          ? balanceDisplay.shortText
          : balanceDisplay.kind === "error"
            ? balanceDisplay.shortText
            : balanceDisplay.kind === "loading"
              ? balanceDisplay.shortText
              : item.testResult && !item.testFailed
                ? health.label
                : "";

    const rightStatusClass = item.isTesting
      ? "text-primary"
      : health.level === "error"
        ? "text-destructive font-medium"
        : health.level === "warning"
          ? "text-warning font-medium"
          : balanceDisplay.kind === "available"
            ? "text-foreground/80"
            : item.testResult && !item.testFailed
              ? "text-success font-medium"
              : "text-muted-foreground";

    const showInlineTestStrip = Boolean(item.testResult);

    return (
      <div
        key={provider.provider}
        data-provider-row={provider.provider}
        className="transition-colors hover:bg-muted/30"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:flex-nowrap">
          <button
            type="button"
            onClick={() => onOpenConfig(provider.provider)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring rounded-md"
          >
            <StatusDot level={health.level} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-medium text-foreground">{provider.name}</span>
                {item.isInUse && item.routeUsageLabel ? (
                  <Badge variant="secondary" className="bg-primary/12 text-primary text-[11px] font-medium">
                    {item.routeUsageLabel}
                  </Badge>
                ) : null}
                {provider.kind === "custom" ? (
                  <Badge variant="outline" className="text-[11px] font-normal">
                    {t("customOption")}
                  </Badge>
                ) : null}
                {provider.requestProtocol === "openai_responses" ? (
                  <Badge variant="outline" className="text-[11px] font-normal">
                    Responses
                  </Badge>
                ) : null}
                {provider.requestProtocol === "anthropic" && provider.provider !== "anthropic" ? (
                  <Badge variant="outline" className="text-[11px] font-normal">
                    Anthropic
                  </Badge>
                ) : null}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {metaParts.length > 0 ? metaParts.join(" · ") : t("modelManagement.providerHub.statusMissingModel")}
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {rightStatusText ? (
              <span
                title={isRowIssue ? balanceDisplay.detailText : undefined}
                className={cn(
                  "max-w-[140px] truncate text-right text-xs tabular-nums",
                  rightStatusClass,
                )}
              >
                {rightStatusText}
              </span>
            ) : null}

            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!provider.isConfigured || item.isTesting}
              onClick={() => onTest(provider)}
              className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {item.isTesting ? t("testingEllipsis") : t("testConnection")}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenConfig(provider.provider)}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              {provider.kind === "custom" ? t("manageConnection") : t("configureConnection")}
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {showInlineTestStrip ? (
          <div className="border-t border-border/40 bg-muted/20 px-4 py-2.5 pl-9 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={cn("break-words [overflow-wrap:anywhere]", item.testFailed ? "text-destructive" : "text-foreground/85")}>
                {item.testResult}
              </span>
              {item.recommendedProtocol && item.recommendedProtocol !== provider.requestProtocol && onApplyRecommendedProtocol ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={item.isSwitchingProtocol}
                  onClick={() => onApplyRecommendedProtocol(provider.provider, item.recommendedProtocol!)}
                  className="h-7 text-xs"
                >
                  {t("modelManagement.switchAndSaveProtocolAction", {
                    protocol: formatProviderProtocolLabel(item.recommendedProtocol),
                  })}
                </Button>
              ) : null}
            </div>
            {item.testFailed ? (
              <div className="mt-2">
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
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div id={embedded ? undefined : "settings-provider-section"} className="space-y-4">
      {!embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-foreground">{t("modelProviderLabel")}</h2>
              <Badge variant={items.length ? "secondary" : "outline"} className="tabular-nums">
                {t("availableConnections", { length: items.length })}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{t("addAWorkingTextModelToStartWritingConfigure")}</p>
          </div>
        </div>
      ) : null}

      {/* Compact Toolbar: Search + Filter Pills + Batch Test + Add */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {items.length > 0 ? (
            <div className="relative min-w-[180px] flex-1 max-w-[280px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                aria-label={t("modelManagement.providerHub.searchPlaceholder")}
                placeholder={t("modelManagement.providerHub.searchPlaceholder")}
                className="h-8 w-full rounded-lg border border-border/70 bg-background pl-8 pr-2.5 text-base text-foreground placeholder:text-muted-foreground/75 focus:border-primary/50 focus:outline-none sm:text-xs"
              />
            </div>
          ) : null}

          {items.length > 1 ? (
            <div className="inline-flex items-center rounded-lg bg-muted/50 p-0.5 text-xs" role="tablist">
              {(
                [
                  { id: "all" as const, label: t("modelManagement.providerHub.filterAll", { count: items.length }) },
                  { id: "in_use" as const, label: t("modelManagement.providerHub.filterInUse", { count: inUseCount }) },
                  { id: "issues" as const, label: t("modelManagement.providerHub.filterIssues", { count: issueCount }) },
                ]
              ).map((tab) => {
                const active = filter === tab.id;
                const highlightIssue = tab.id === "issues" && issueCount > 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(tab.id)}
                    className={cn(
                      "rounded-md px-2.5 py-1 transition-colors tabular-nums",
                      active
                        ? "bg-background font-medium text-foreground shadow-sm"
                        : highlightIssue
                          ? "text-warning hover:text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {items.length > 0 ? (
            batchTest?.running ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onStopBatchTest}
                className="h-8 gap-1.5 text-xs tabular-nums"
              >
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                {t("modelManagement.providerHub.batchTestingProgress", {
                  completed: batchTest.completed,
                  total: batchTest.total,
                })}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onStartBatchTest}
                className="h-8 gap-1.5 text-xs"
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                {t("modelManagement.providerHub.batchTestButton")}
              </Button>
            )
          ) : null}

          <Button
            type="button"
            size="sm"
            onClick={onOpenAddDialog}
            className="h-8 gap-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("addProvider")}
          </Button>
        </div>
      </div>

      {/* Batch Test Progress / Result Strip */}
      {batchTest ? (
        <div
          role="status"
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-xs",
            batchTest.running
              ? "bg-muted/45 text-foreground"
              : batchTest.failed > 0
                ? "bg-warning/12 text-foreground"
                : "bg-success/12 text-foreground",
          )}
        >
          <div className="flex items-center gap-2 tabular-nums">
            {batchTest.running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
            ) : null}
            <span>
              {batchTest.running
                ? t("modelManagement.providerHub.batchTestingProgress", {
                  completed: batchTest.completed,
                  total: batchTest.total,
                })
                : batchTest.stopped
                  ? t("modelManagement.providerHub.batchTestStopped", {
                    completed: batchTest.completed,
                    total: batchTest.total,
                    passed: batchTest.passed,
                    failed: batchTest.failed,
                  })
                  : batchTest.failed > 0
                    ? t("modelManagement.providerHub.batchTestDone", {
                      passed: batchTest.passed,
                      failed: batchTest.failed,
                    })
                    : t("modelManagement.providerHub.batchTestAllPassed", {
                      passed: batchTest.passed,
                    })}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!batchTest.running && batchTest.failed > 0 && filter !== "issues" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-xs"
                onClick={() => setFilter("issues")}
              >
                {t("modelManagement.providerHub.viewIssuesOnly", { count: batchTest.failed })}
              </Button>
            ) : null}
            {!batchTest.running ? (
              <button
                type="button"
                onClick={onDismissBatchTest}
                aria-label={t("routePresets.cancelButton")}
                className="rounded p-0.5 text-muted-foreground hover:bg-background/60 hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main List Body */}
      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/80 bg-muted/15 p-8 text-center text-sm text-muted-foreground">
          <PlugZap className="mx-auto mb-2.5 h-6 w-6 text-primary" aria-hidden="true" />
          <div className="font-medium text-foreground">{t("noModelConnectionsAvailable")}</div>
          <div className="mt-1 text-xs">{t("addABuiltInProviderOrCustomServiceTo")}</div>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/70 py-8 text-center text-xs text-muted-foreground">
          <span>{t("modelManagement.providerHub.noFilterMatch")}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setSearchQuery("");
              setFilter("all");
            }}
          >
            {t("modelManagement.providerHub.clearFilter")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {inUseItems.length > 0 ? (
            <section className="space-y-1.5">
              <h3 className="px-1 text-xs font-medium text-muted-foreground tabular-nums">
                {t("modelManagement.providerHub.sectionInUse", { count: inUseItems.length })}
              </h3>
              <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/70 bg-background">
                {inUseItems.map(renderRow)}
              </div>
            </section>
          ) : null}

          {standbyItems.length > 0 ? (
            <section className="space-y-1.5">
              <h3 className="px-1 text-xs font-medium text-muted-foreground tabular-nums">
                {inUseItems.length > 0
                  ? t("modelManagement.providerHub.sectionStandby", { count: standbyItems.length })
                  : t("modelManagement.providerHub.sectionConfigured", { count: standbyItems.length })}
              </h3>
              <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/70 bg-background">
                {standbyItems.map(renderRow)}
              </div>
            </section>
          ) : null}
        </div>
      )}

      {/* Collapsible Quick-Add Built-in Templates */}
      {addableBuiltIns.length > 0 ? (
        <details className="group rounded-xl border border-border/60 bg-muted/15">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
            <span>{t("modelManagement.providerHub.quickAddBuiltinSummary", { count: addableBuiltIns.length })}</span>
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="grid gap-2 border-t border-border/50 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {addableBuiltIns.map((provider) => (
              <button
                key={provider.provider}
                type="button"
                onClick={() => onOpenConfig(provider.provider)}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-3 py-2 text-left text-xs transition-colors hover:border-primary/50 hover:bg-primary/5"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{provider.name}</div>
                  {provider.defaultModel ? (
                    <div className="truncate text-[11px] text-muted-foreground">{provider.defaultModel}</div>
                  ) : null}
                </div>
                <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              onClick={onCreateCustomProvider}
              className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border/70 bg-background px-3 py-2 text-left text-xs transition-colors hover:border-primary/50 hover:bg-primary/5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <ServerCog className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  {t("customProvider")}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">OpenAI / Anthropic / Responses</div>
              </div>
              <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </div>
        </details>
      ) : null}
    </div>
  );
}
