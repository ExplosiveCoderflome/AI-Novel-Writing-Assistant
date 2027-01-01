import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpenCheck, Bot, Database, MonitorCog, Route, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { getPersonalAuthorMemory } from "@/api/authorMemory";
import {
  getAPIKeySettings,
  getModelRoutes,
  getRagSettings,
  getStyleEngineRuntimeSettings,
  getModelRouteConnectivity,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import SettingsReadinessCard, { buildSettingsReadinessItems } from "../components/SettingsReadinessCard";
import { SettingsShell } from "../components/SettingsShell";
import { APP_RUNTIME } from "@/lib/constants";
import { resolvePreferredLLMSelection } from "@/lib/llmSelection";
import { useLLMStore } from "@/store/llmStore";

export default function SettingsOverviewPage() {
  const { t } = useUiTranslation("settingsPages");
  const providersQuery = useQuery({ queryKey: queryKeys.settings.apiKeys, queryFn: getAPIKeySettings });
  const routesQuery = useQuery({ queryKey: queryKeys.settings.modelRoutes, queryFn: getModelRoutes });
  const connectivityQuery = useQuery({
    queryKey: queryKeys.settings.modelRouteConnectivity,
    queryFn: getModelRouteConnectivity,
    enabled: routesQuery.isSuccess,
    refetchOnWindowFocus: false,
  });
  const ragQuery = useQuery({ queryKey: queryKeys.settings.rag, queryFn: getRagSettings });
  const styleQuery = useQuery({ queryKey: queryKeys.settings.styleEngineRuntime, queryFn: getStyleEngineRuntimeSettings });
  const authorMemoryQuery = useQuery({ queryKey: queryKeys.settings.authorMemory, queryFn: getPersonalAuthorMemory });
  const provider = useLLMStore((state) => state.provider);
  const model = useLLMStore((state) => state.model);
  const providers = providersQuery.data?.data ?? [];
  const selection = resolvePreferredLLMSelection({ provider, model }, providers);
  const configuredProvider = providers.find((item) => item.provider === selection?.provider);
  const providerName = configuredProvider?.displayName ?? configuredProvider?.name;
  const items = useMemo(() => buildSettingsReadinessItems({
    providerName,
    modelRoutes: routesQuery.data?.data,
    modelRouteConnectivity: connectivityQuery.data?.data,
    ragSettings: ragQuery.data?.data,
    styleSettings: styleQuery.data?.data,
    isModelRoutesChecking: routesQuery.isLoading || connectivityQuery.isLoading,
    routeReadFailed: routesQuery.isError || connectivityQuery.isError,
    isStyleSettingsLoaded: styleQuery.isSuccess,
  }), [connectivityQuery.data?.data, connectivityQuery.isLoading, connectivityQuery.isError, routesQuery.isError, routesQuery.isLoading, providerName, ragQuery.data?.data, routesQuery.data?.data, styleQuery.data?.data, styleQuery.isSuccess, uiI18n.resolvedLanguage]);
  const routeCount = routesQuery.data?.data?.routes.filter((route) => route.provider && route.model).length ?? 0;
  const rag = ragQuery.data?.data;
  const authorMemory = authorMemoryQuery.data?.data;
  const activePersonalRuleCount = authorMemory?.rules.filter((rule) => rule.active).length ?? 0;
  const entries = [
    {
      to: "/settings/models", icon: Bot, title: t("modelsAndProviders"), description: t("completion.modelsDescription"),
      summary: selection ? `${providerName} · ${selection.model}` : t("completion.providerMissing"),
    },
    {
      to: "/settings/model-routes", icon: Route, title: t("modelRouting2"), description: t("completion.routesDescription"),
      summary: t("completion.taskRoutes", { count: routeCount, quantity: formatNumber(routeCount) }),
    },
    {
      to: "/settings/director", icon: BookOpenCheck, title: t("aiDirector"), description: t("completion.directorDescription"),
      summary: t("completion.directorSummary"),
    },
    {
      to: "/settings/author-memory", icon: Sparkles, title: t("authorMemory.overviewTitle"), description: t("authorMemory.overviewDescription"),
      summary: t(
        authorMemory?.defaultInheritForNovels ? "authorMemory.overviewSummaryOn" : "authorMemory.overviewSummaryOff",
        { count: activePersonalRuleCount, quantity: formatNumber(activePersonalRuleCount) },
      ),
    },
    {
      to: "/settings/knowledge", icon: Database, title: t("knowledgeAndStyles"), description: t("completion.knowledgeDescription"),
      summary: rag?.enabled ? t("completion.retrievalOn", { model: rag.embeddingModel || t("completion.noEmbeddingModel") }) : t("completion.retrievalOptional"),
    },
    {
      to: "/settings/maintenance", icon: MonitorCog, title: t("desktopAndMaintenance"), description: t("completion.maintenanceDescription"),
      summary: t(APP_RUNTIME === "desktop" ? "completion.desktopMaintenance" : "completion.webMaintenance"),
    },
  ];

  return (
    <SettingsShell title={uiI18n.t("systemSettings", {ns: "settingsPages"})} description={uiI18n.t("checkYourWritingEnvironmentAndOpenTheSettingsYou", {ns: "settingsPages"})}>
      <SettingsReadinessCard items={items} />
      <div className="grid gap-4 md:grid-cols-2">
        {entries.map(({ to, title, description, summary, icon: Icon }) => {
          return (
            <Card key={to} className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Icon className="h-4 w-4" />{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent className="flex items-end justify-between gap-3">
                <p className="text-sm text-muted-foreground">{summary}</p>
                <Button asChild variant="outline" size="sm" className="shrink-0"><Link to={to}>{uiI18n.t("open", {ns: "settingsPages"})}<ArrowRight className="h-4 w-4" /></Link></Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </SettingsShell>
  );
}
