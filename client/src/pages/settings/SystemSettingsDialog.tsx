import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpenCheck,
  KeyRound,
  MonitorCog,
  Palette,
  Route,
  Search,
  type LucideIcon,
} from "lucide-react";
import { getAPIKeySettings, getModelRouteConnectivity, getModelRoutes } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { DemoAiUnavailableNotice } from "@/components/layout/demo/DemoAiUnavailableNotice";
import { DemoModelForm } from "@/components/layout/demo/DemoModelForm";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useDemoModel } from "@/components/layout/demo/useDemoModelConnection";
import {
  AppDialogContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { isRunnableProviderConfig } from "@/lib/llmSelection";
import { cn } from "@/lib/utils";
import { summarizeActiveModelRouting } from "./models/routes/routeGroups";
import {
  InsideSettingsModalContext,
  useSettingsModal,
  type SettingsTabId,
} from "./settingsModalState";

const ModelRoutesSettingsPage = lazy(() => import("./views/ModelRoutesSettingsPage"));
const ModelsSettingsPage = lazy(() => import("./views/ModelsSettingsPage"));
const DirectorSettingsPage = lazy(() => import("./views/DirectorSettingsPage"));
const AppearanceSettingsPage = lazy(() => import("./views/AppearanceSettingsPage"));
const MaintenanceSettingsPage = lazy(() => import("./views/MaintenanceSettingsPage"));

interface SettingsTabItem {
  id: SettingsTabId;
  icon: LucideIcon;
  keywords: string[];
}

const SETTINGS_TABS: readonly SettingsTabItem[] = [
  {
    id: "routing",
    icon: Route,
    keywords: [
      "模型", "路由", "分配", "分工", "策划", "规划", "写作", "审校", "修文", "摘要", "对话",
      "单模型", "双模型", "预设", "容灾", "兜底", "温度", "token", "结构化",
      "model", "route", "routing", "assignment", "planning", "writing", "review", "repair", "summary", "chat", "fallback", "preset",
    ],
  },
  {
    id: "providers",
    icon: KeyRound,
    keywords: [
      "服务商", "厂商", "密钥", "api", "key", "deepseek", "openai", "claude", "anthropic", "gemini", "ollama", "kimi", "qwen",
      "自定义", "余额", "代理", "proxy", "超时", "调用记录", "日志",
      "provider", "secret", "endpoint", "balance", "timeout", "history", "log",
    ],
  },
  {
    id: "director",
    icon: BookOpenCheck,
    keywords: [
      "导演", "自动导演", "异常处理", "质量债", "重试", "额度", "预算", "暂停", "通知", "确认",
      "知识库", "检索", "rag", "写法引擎", "风格",
      "director", "budget", "retry", "notification", "pause", "approval", "knowledge", "rag", "style",
    ],
  },
  {
    id: "appearance",
    icon: Palette,
    keywords: [
      "外观", "主题", "浅色", "深色", "护眼", "配色", "密度", "字号", "字体", "语言", "英文", "中文",
      "appearance", "theme", "dark", "light", "palette", "density", "font", "size", "language", "locale",
    ],
  },
  {
    id: "maintenance",
    icon: MonitorCog,
    keywords: [
      "系统", "维护", "桌面", "更新", "版本", "备份", "导入", "导出", "诊断", "缓存", "数据",
      "maintenance", "desktop", "update", "version", "backup", "export", "import", "diagnostic",
    ],
  },
] as const;

function getShortcutLabel(): string {
  if (typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)) {
    return "⌘ ,";
  }
  return "Ctrl + ,";
}

export function SystemSettingsDialog() {
  const { t } = useTranslation(["settings", "demo", "settingsPages"]);
  const { open, activeTab, closeSettings, setActiveTab } = useSettingsModal();
  const demoSession = useDemoSession();
  const demoModel = useDemoModel();
  const [searchQuery, setSearchQuery] = useState("");
  const [autoRoutedOnce, setAutoRoutedOnce] = useState(false);

  const apiKeyQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
    enabled: open && !demoSession,
    staleTime: 60_000,
  });

  const modelRoutesQuery = useQuery({
    queryKey: queryKeys.settings.modelRoutes,
    queryFn: getModelRoutes,
    enabled: open && !demoSession,
    staleTime: 60_000,
  });

  const connectivityQuery = useQuery({
    queryKey: queryKeys.settings.modelRouteConnectivity,
    queryFn: getModelRouteConnectivity,
    enabled: open && !demoSession && modelRoutesQuery.isSuccess,
    refetchOnWindowFocus: false,
  });

  const runnableProviders = useMemo(
    () => (Array.isArray(apiKeyQuery.data?.data) ? apiKeyQuery.data.data : []).filter(isRunnableProviderConfig),
    [apiKeyQuery.data?.data],
  );
  const hasRunnableProvider = runnableProviders.length > 0;

  // If the user has not configured any provider yet and opens the default routing tab, guide them straight to Providers.
  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setAutoRoutedOnce(false);
      return;
    }
    if (!autoRoutedOnce && apiKeyQuery.isSuccess && !hasRunnableProvider && activeTab === "routing") {
      setActiveTab("providers");
      setAutoRoutedOnce(true);
    }
  }, [activeTab, apiKeyQuery.isSuccess, autoRoutedOnce, hasRunnableProvider, open, setActiveTab]);

  const routingSummary = useMemo(
    () => summarizeActiveModelRouting(
      Array.isArray(modelRoutesQuery.data?.data?.effectiveRoutes) ? modelRoutesQuery.data.data.effectiveRoutes : [],
      hasRunnableProvider,
    ),
    [hasRunnableProvider, modelRoutesQuery.data?.data?.effectiveRoutes],
  );

  const hasConnectivityFailure = Boolean(
    connectivityQuery.data?.data?.statuses?.some(
      (item) => (item.plain && !item.plain.ok) || (item.structured && !item.structured.ok),
    ),
  );

  const filteredTabs = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase();
    if (!q) return SETTINGS_TABS;
    return SETTINGS_TABS.filter((tab) => {
      const label = t(`settings:modal.tabs.${tab.id}`).toLocaleLowerCase();
      const desc = t(`settings:modal.tabs.${tab.id}Description`).toLocaleLowerCase();
      return label.includes(q) || desc.includes(q) || tab.keywords.some((kw) => kw.includes(q));
    });
  }, [searchQuery, t]);

  useEffect(() => {
    if (searchQuery.trim() && filteredTabs.length > 0 && !filteredTabs.some((tab) => tab.id === activeTab)) {
      setActiveTab(filteredTabs[0].id);
    }
  }, [activeTab, filteredTabs, searchQuery, setActiveTab]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      closeSettings();
    }
  };

  if (demoSession && !demoModel) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <AppDialogContent
          title={t("demo:showcaseTopBarBadge")}
          description={t("demo:showcaseAiDisabledNotice")}
          className="max-w-lg"
        >
          <DemoAiUnavailableNotice />
        </AppDialogContent>
      </Dialog>
    );
  }

  if (demoModel) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <AppDialogContent
          title={t("demo:dialogTitle")}
          description={t("demo:dialogDescription")}
          className="max-w-lg"
        >
          {open ? <DemoModelForm onSaved={closeSettings} /> : null}
        </AppDialogContent>
      </Dialog>
    );
  }

  const summaryBadgeText = routingSummary.mode === "unconfigured"
    ? t("settings:modal.statusSummaryUnconfigured")
    : routingSummary.mode === "single"
      ? t("settings:modal.statusSummarySingle", { model: routingSummary.primaryModel })
      : routingSummary.mode === "dual"
        ? t("settings:modal.statusSummaryDual", {
          primary: routingSummary.primaryModel,
          lightweight: routingSummary.lightweightModel,
        })
        : t("settings:modal.statusSummaryMulti", { count: routingSummary.distinctCount });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="flex h-[min(88dvh,800px)] w-[min(96vw,1160px)] max-w-none flex-col gap-0 overflow-hidden p-0"
        data-testid="system-settings-dialog"
      >
        {/* Top bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/70 py-3 pl-5 pr-14 sm:pl-6 sm:pr-14">
          <div className="flex min-w-0 items-center gap-3">
            <DialogTitle className="text-base font-semibold tracking-tight text-foreground">
              {t("settings:modal.title")}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t("settings:modal.description")}
            </DialogDescription>
            {apiKeyQuery.isSuccess ? (
              <span
                className={cn(
                  "hidden items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs sm:inline-flex",
                  routingSummary.mode === "unconfigured"
                    ? "bg-warning/15 text-warning"
                    : hasConnectivityFailure
                      ? "bg-destructive/10 text-destructive"
                      : "bg-muted/70 text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    routingSummary.mode === "unconfigured"
                      ? "bg-warning"
                      : hasConnectivityFailure
                        ? "bg-destructive"
                        : "bg-success",
                  )}
                  aria-hidden="true"
                />
                <span className="max-w-[260px] truncate">{summaryBadgeText}</span>
              </span>
            ) : null}
          </div>

          <div className="relative w-full sm:w-72 md:w-80">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              aria-label={t("settings:modal.searchPlaceholder")}
              placeholder={t("settings:modal.searchPlaceholder")}
              className="h-8 w-full rounded-lg border border-border/70 bg-muted/35 pl-8 pr-3 text-base text-foreground placeholder:text-muted-foreground/75 focus:border-primary/50 focus:bg-background focus:outline-none sm:text-xs"
            />
          </div>
        </header>

        {/* Body: Left Rail + Right Content Viewport */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <aside className="flex shrink-0 flex-col justify-between border-b border-border/60 bg-muted/20 p-2 md:w-[212px] md:border-b-0 md:border-r md:p-3">
            <nav
              aria-label={t("settings:modal.title")}
              className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
            >
              {filteredTabs.length === 0 ? (
                <p className="px-2.5 py-2 text-xs text-muted-foreground">
                  {t("settings:modal.searchNoResults")}
                </p>
              ) : (
                filteredTabs.map((tab) => {
                  const Icon = tab.icon;
                  const selected = activeTab === tab.id;
                  const showWarningDot = tab.id === "providers" && apiKeyQuery.isSuccess && !hasRunnableProvider;
                  const showErrorDot = tab.id === "routing" && hasConnectivityFailure;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-settings-tab={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={cn(
                        "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
                        selected
                          ? "bg-background font-medium text-foreground shadow-sm ring-1 ring-border/70"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <Icon
                        className={cn("h-4 w-4 shrink-0", selected ? "text-primary" : "text-muted-foreground")}
                        aria-hidden="true"
                      />
                      <span className="truncate">{t(`settings:modal.tabs.${tab.id}`)}</span>
                      {showWarningDot ? (
                        <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                      ) : showErrorDot ? (
                        <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })
              )}
            </nav>

            <p className="hidden px-2.5 pt-3 text-[11px] text-muted-foreground/80 md:block">
              {t("settings:modal.shortcutHint", { shortcut: getShortcutLabel() })}
            </p>
          </aside>

          <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] px-5 py-5 sm:px-7 sm:py-6">
            <InsideSettingsModalContext.Provider value={true}>
              <Suspense
                fallback={
                  <div role="status" className="py-10 text-sm text-muted-foreground">
                    {t("settingsPages:loadingModelConfiguration")}
                  </div>
                }
              >
                {open ? (
                  <>
                    {activeTab === "routing" ? <ModelRoutesSettingsPage /> : null}
                    {activeTab === "providers" ? <ModelsSettingsPage /> : null}
                    {activeTab === "director" ? <DirectorSettingsPage /> : null}
                    {activeTab === "appearance" ? <AppearanceSettingsPage /> : null}
                    {activeTab === "maintenance" ? <MaintenanceSettingsPage /> : null}
                  </>
                ) : null}
              </Suspense>
            </InsideSettingsModalContext.Provider>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
