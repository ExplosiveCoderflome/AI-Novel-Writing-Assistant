import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { getAPIKeySettings, getModelRoutes } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { useTranslation } from "@/i18n";
import { isRunnableProviderConfig } from "@/lib/llmSelection";
import { cn } from "@/lib/utils";
import { getProviderDisplayName } from "../modelRoutes.utils";
import { useSettingsModal } from "../settingsModalState";
import { resolveFunctionalGroupForTaskType } from "./routes/routeGroups";

interface ActiveRouteModelPillProps {
  taskType?: ModelRouteTaskType;
  compact?: boolean;
  className?: string;
}

/**
 * Lightweight read-only model status bar for creation pages, replacing redundant inline
 * global model dropdowns. Clicking opens the System Settings modal directly on Model Assignment.
 */
export function ActiveRouteModelPill({
  taskType = "planner",
  compact = false,
  className,
}: ActiveRouteModelPillProps) {
  const { t } = useTranslation(["settingsPages", "settings"]);
  const { openSettings } = useSettingsModal();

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

  const providers = useMemo(
    () => (Array.isArray(apiKeyQuery.data?.data) ? apiKeyQuery.data.data : []),
    [apiKeyQuery.data?.data],
  );
  const hasRunnableProvider = useMemo(() => providers.some(isRunnableProviderConfig), [providers]);

  const effectiveRoute = useMemo(() => {
    const routes = Array.isArray(routesQuery.data?.data?.effectiveRoutes)
      ? routesQuery.data.data.effectiveRoutes
      : [];
    return routes.find((item) => item.taskType === taskType)
      ?? routes.find((item) => item.taskType === "planner")
      ?? routes[0]
      ?? null;
  }, [routesQuery.data?.data?.effectiveRoutes, taskType]);

  const groupId = resolveFunctionalGroupForTaskType(taskType);
  const groupLabel = t(`settingsPages:functionalRouteGroups.${groupId}.title`);
  const providerName = effectiveRoute?.provider
    ? getProviderDisplayName(providers, effectiveRoute.provider)
    : "";
  const modelText = hasRunnableProvider && effectiveRoute?.model
    ? `${providerName ? `${providerName} · ` : ""}${effectiveRoute.model}`
    : t("settings:modal.statusSummaryUnconfigured");

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 text-xs",
        compact ? "px-2.5 py-1.5" : "px-3 py-2",
        className,
      )}
      data-testid="active-route-model-pill"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            hasRunnableProvider && effectiveRoute?.available !== false ? "bg-success" : "bg-warning",
          )}
          aria-hidden="true"
        />
        <span className="shrink-0 text-muted-foreground">{groupLabel}</span>
        <span className="min-w-0 truncate font-medium text-foreground">{modelText}</span>
      </div>

      <button
        type="button"
        onClick={() => openSettings({
          tab: hasRunnableProvider ? "routing" : "providers",
          taskType: hasRunnableProvider ? taskType : null,
        })}
        className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Settings2 className="h-3 w-3" aria-hidden="true" />
        <span>{t("settingsPages:modelManagement.adjustInSettings")}</span>
      </button>
    </div>
  );
}
