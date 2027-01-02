import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import { getAPIKeySettings, getModelRouteConnectivity, getModelRoutes } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { isRunnableProviderConfig } from "@/lib/llmSelection";
import { cn } from "@/lib/utils";
import { useSettingsModal } from "../settingsModalState";
import { summarizeActiveModelRouting } from "./routes/routeGroups";

function getShortcutText(): string {
  if (typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)) {
    return "⌘,";
  }
  return "Ctrl+,";
}

export function NavbarModelSettingsTrigger({ className }: { className?: string }) {
  const { t } = useTranslation(["navigation", "settings"]);
  const { open, openSettings } = useSettingsModal();

  const apiKeyQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
    staleTime: 5 * 60 * 1000,
  });

  const routesQuery = useQuery({
    queryKey: queryKeys.settings.modelRoutes,
    queryFn: getModelRoutes,
    staleTime: 5 * 60 * 1000,
  });

  const connectivityQuery = useQuery({
    queryKey: queryKeys.settings.modelRouteConnectivity,
    queryFn: getModelRouteConnectivity,
    enabled: routesQuery.isSuccess,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const hasRunnableProvider = useMemo(
    () => (Array.isArray(apiKeyQuery.data?.data) ? apiKeyQuery.data.data : []).some(isRunnableProviderConfig),
    [apiKeyQuery.data?.data],
  );

  const summary = useMemo(
    () => summarizeActiveModelRouting(
      Array.isArray(routesQuery.data?.data?.effectiveRoutes) ? routesQuery.data.data.effectiveRoutes : [],
      hasRunnableProvider,
    ),
    [hasRunnableProvider, routesQuery.data?.data?.effectiveRoutes],
  );

  const hasConnectivityFailure = Boolean(
    connectivityQuery.data?.data?.statuses?.some(
      (item) => (item.plain && !item.plain.ok) || (item.structured && !item.structured.ok),
    ),
  );

  const label = !apiKeyQuery.isSuccess && !routesQuery.isSuccess
    ? t("navigation:modelSettings")
    : summary.mode === "unconfigured"
      ? t("settings:modal.navbarSetupModel")
      : summary.mode === "single"
        ? summary.primaryModel
        : summary.mode === "dual"
          ? t("settings:modal.navbarDualBadge", { model: summary.primaryModel })
          : t("settings:modal.navbarMultiBadge", { model: summary.primaryModel });

  const summaryText = summary.mode === "unconfigured"
    ? t("settings:modal.statusSummaryUnconfigured")
    : summary.mode === "single"
      ? t("settings:modal.statusSummarySingle", { model: summary.primaryModel })
      : summary.mode === "dual"
        ? t("settings:modal.statusSummaryDual", {
          primary: summary.primaryModel,
          lightweight: summary.lightweightModel,
        })
        : t("settings:modal.statusSummaryMulti", { count: summary.distinctCount });

  const tooltip = t("settings:modal.navbarTooltip", {
    shortcut: getShortcutText(),
    summary: summaryText,
  });

  const statusTone = summary.mode === "unconfigured"
    ? "bg-warning"
    : hasConnectivityFailure
      ? "bg-destructive"
      : "bg-success";

  return (
    <Button
      type="button"
      size="sm"
      variant={open ? "secondary" : "outline"}
      title={tooltip}
      aria-label={tooltip}
      data-testid="navbar-settings-trigger"
      className={cn("h-9 max-w-[230px] gap-2 px-3", className)}
      onClick={() => openSettings({ tab: summary.mode === "unconfigured" ? "providers" : "routing" })}
    >
      <span className={cn("h-2 w-2 shrink-0 rounded-full", statusTone)} aria-hidden="true" />
      <span className="hidden min-w-0 truncate text-xs font-medium sm:inline">{label}</span>
      <Settings2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Button>
  );
}
