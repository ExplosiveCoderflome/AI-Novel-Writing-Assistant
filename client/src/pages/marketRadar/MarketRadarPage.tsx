import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  MarketCreativeBrief,
  MarketInfluenceMode,
  MarketRadarPlatform,
  MarketRadarSignal,
  MarketTrendReport,
} from "@ai-novel/shared/types/marketRadar";
import {
  MARKET_INFLUENCE_MODES,
  resolveMarketRadarAnalysisAvailability,
  resolveMarketRadarPollingRunId,
  shouldResetMarketRadarSignalSelection,
} from "@ai-novel/shared/types/marketRadar";
import { ArrowRight, Check, ExternalLink, Loader2, Radar, RefreshCw, Sparkles, X } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  createMarketCreativeBrief,
  getLatestMarketRadarScan,
  getMarketCreativeBrief,
  getSavedMarketTopics,
  saveMarketTopic,
  deleteSavedMarketTopic,
  getMarketRadarScan,
  getMarketRadarSources,
  startMarketRadarAnalysis,
  startMarketRadarScan,
} from "@/api/marketRadar";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

const PLATFORM_LABELS: Record<MarketRadarPlatform, string> = {
  fanqie: "番茄小说",
  qidian: "起点中文网",
  jinjiang: "晋江文学城",
};

const KIND_LABELS: Record<MarketRadarSignal["kind"], string> = {
  genre: "热门题材",
  protagonist: "主角身份",
  advantage: "金手指",
  opening: "开局爆点",
  relationship: "关系卖点",
  title_pattern: "标题句式",
  opportunity: "差异化机会",
  crowding: "拥挤套路",
};

const MODE_LABELS: Record<MarketInfluenceMode, string> = {
  follow_hot: "跟随热门",
  differentiate: "热门中求差异",
  light: "弱化市场",
};

function recommendedSignalIds(report: MarketTrendReport): string[] {
  const recommended = report.signals.filter((signal) => signal.recommended);
  const opportunity = recommended.find((signal) => signal.kind === "opportunity");
  return [opportunity, ...recommended.filter((signal) => signal.id !== opportunity?.id)]
    .filter(Boolean).slice(0, 4).map((signal) => signal!.id);
}

function marketSourceKey(value: { platform: string; listKey: string }): string {
  return `${value.platform}:${value.listKey}`;
}

export function resolveMarketBriefSignalSelection(
  report: MarketTrendReport | null | undefined,
  brief: MarketCreativeBrief | null | undefined,
  requestedBriefId: string,
): string[] {
  if (!report || !brief || !requestedBriefId) return [];
  if (brief.id !== requestedBriefId || brief.reportId !== report.id) return [];
  const reportSignalIds = new Set(report.signals.map((signal) => signal.id));
  return Array.from(new Set(
    (brief.selectedSignals ?? [])
      .map((signal) => signal.id)
      .filter((id) => reportSignalIds.has(id)),
  ));
}

export default function MarketRadarPage() {
  useUiTranslation("marketRadar");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const marketBriefId = searchParams.get("marketBriefId")?.trim() ?? "";
  const queryClient = useQueryClient();
  const [platforms, setPlatforms] = useState<MarketRadarPlatform[]>(["fanqie", "qidian", "jinjiang"]);
  const [activeRunId, setActiveRunId] = useState("");
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [selectedAnalysisItemIds, setSelectedAnalysisItemIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewTab, setViewTab] = useState<"rankings" | "analysis" | "saved">("rankings");
  const savedTopicsQuery = useQuery({ queryKey: queryKeys.marketRadar.savedTopics, queryFn: getSavedMarketTopics });
  const marketBriefQuery = useQuery({
    queryKey: queryKeys.marketRadar.brief(marketBriefId || "none"),
    queryFn: () => getMarketCreativeBrief(marketBriefId),
    enabled: Boolean(marketBriefId),
    retry: false,
  });
  const [influenceMode, setInfluenceMode] = useState<MarketInfluenceMode>("differentiate");
  const [reusedScanAt, setReusedScanAt] = useState<string | null>(null);
  const initialScanStarted = useRef(false);
  const analysisResultRef = useRef<HTMLDivElement | null>(null);
  const selectedSignalReportIdRef = useRef("");
  const appliedMarketBriefIdRef = useRef("");

  const sourcesQuery = useQuery({ queryKey: queryKeys.marketRadar.sources, queryFn: getMarketRadarSources });
  const latestScanQuery = useQuery({
    queryKey: queryKeys.marketRadar.latest,
    queryFn: getLatestMarketRadarScan,
  });
  const scanQuery = useQuery({
    queryKey: queryKeys.marketRadar.scan(activeRunId || "none"),
    queryFn: () => getMarketRadarScan(activeRunId),
    enabled: Boolean(activeRunId),
    refetchInterval: (query) => {
      const status = query.state.data?.data?.status;
      return status === "queued" || status === "running" || status === "analyzing" ? 1500 : false;
    },
  });
  const latestRun = latestScanQuery.data?.data ?? null;
  const currentRun = scanQuery.data?.data ?? null;
  const activeRun = currentRun && (currentRun.rankingItems.length > 0 || !latestRun)
    ? currentRun
    : latestRun;
  const availableReport = activeRun?.report ?? latestRun?.report ?? null;
  const report = showAnalysis ? availableReport : null;
  const marketBrief = marketBriefId && marketBriefQuery.data?.data?.id === marketBriefId
    ? marketBriefQuery.data.data
    : null;

  useEffect(() => {
    if (!availableReport || !shouldResetMarketRadarSignalSelection(selectedSignalReportIdRef.current, availableReport.id)) return;
    selectedSignalReportIdRef.current = availableReport.id;
    setSelectedIds(recommendedSignalIds(availableReport));
  }, [availableReport?.id]);

  useEffect(() => {
    if (!marketBriefId) {
      appliedMarketBriefIdRef.current = "";
      return;
    }
    if (!availableReport || !marketBrief) return;
    if (appliedMarketBriefIdRef.current === marketBrief.id) return;
    const signalIds = resolveMarketBriefSignalSelection(availableReport, marketBrief, marketBriefId);
    if (signalIds.length === 0) return;
    appliedMarketBriefIdRef.current = marketBrief.id;
    selectedSignalReportIdRef.current = availableReport.id;
    setSelectedIds(signalIds);
    if (MARKET_INFLUENCE_MODES.includes(marketBrief.influenceMode)) {
      setInfluenceMode(marketBrief.influenceMode);
    }
    setShowAnalysis(true);
    setViewTab("analysis");
  }, [availableReport?.id, marketBrief?.id, marketBriefId]);

  useEffect(() => {
    if (report) analysisResultRef.current?.scrollIntoView({ block: "start" });
  }, [report?.id]);

  const scanMutation = useMutation({
    mutationFn: (options?: { force?: boolean }) => startMarketRadarScan(platforms, options),
    onSuccess: (response) => {
      const run = response.data;
      if (!run) return;
      setActiveRunId(run.id);
      setReusedScanAt(run.reused ? (run.finishedAt ?? run.createdAt) : null);
      queryClient.setQueryData(queryKeys.marketRadar.scan(run.id), response);
      setShowAnalysis(false);
      setSelectedAnalysisItemIds([]);
      selectedSignalReportIdRef.current = run.report?.id ?? "";
      setSelectedIds(run.report ? recommendedSignalIds(run.report) : []);
      void queryClient.invalidateQueries({ queryKey: queryKeys.marketRadar.latest });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("scanError", { ns: "interaction" })),
  });
  const saveTopicMutation = useMutation({
    mutationFn: (signalId: string) => saveMarketTopic(report!.id, signalId),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: queryKeys.marketRadar.savedTopics }); toast.success(uiI18n.t("topicSaved", { ns: "interaction" })); },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("topicSaveError", { ns: "interaction" })),
  });
  const deleteTopicMutation = useMutation({
    mutationFn: deleteSavedMarketTopic,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: queryKeys.marketRadar.savedTopics }); toast.success(uiI18n.t("topicRemoved", { ns: "interaction" })); },
    onError: () => toast.error(uiI18n.t("topicRemoveError", { ns: "interaction" })),
  });
  const analysisMutation = useMutation({
    mutationFn: () => startMarketRadarAnalysis(activeRun!.id, {
      selectedItemIds: selectedAnalysisItemIds,
    }),
    onSuccess: (response) => {
      const run = response.data;
      if (!run) return;
      queryClient.setQueryData(queryKeys.marketRadar.scan(run.id), response);
      if (run.status !== "analyzing" && run.report) {
        selectedSignalReportIdRef.current = run.report.id;
        setSelectedIds(recommendedSignalIds(run.report));
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("analysisError", { ns: "interaction" })),
  });
  const briefMutation = useMutation({
    mutationFn: () => createMarketCreativeBrief({ reportId: report!.id, signalIds: selectedIds, influenceMode }),
    onSuccess: (response) => {
      if (response.data) {
        if (response.data.foundationStatus === "failed") {
          toast.info(uiI18n.t("briefSavedWithoutFoundationNotice", { ns: "marketRadar" }));
        }
        navigate(`/novels/auto-director?marketBriefId=${encodeURIComponent(response.data.id)}`);
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("marketBriefError", { ns: "interaction" })),
  });
  const savedTopicBriefMutation = useMutation({
    mutationFn: (topic: { reportId: string; signalId: string }) => createMarketCreativeBrief({
      reportId: topic.reportId,
      signalIds: [topic.signalId],
      influenceMode: "differentiate",
    }),
    onSuccess: (response) => {
      if (response.data) {
        if (response.data.foundationStatus === "failed") {
          toast.info(uiI18n.t("briefSavedWithoutFoundationNotice", { ns: "marketRadar" }));
        }
        navigate(`/novels/auto-director?marketBriefId=${encodeURIComponent(response.data.id)}`);
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("directionError", { ns: "interaction" })),
  });
  useEffect(() => {
    if (initialScanStarted.current || latestScanQuery.isPending) return;
    initialScanStarted.current = true;
    if (!latestRun) scanMutation.mutate({});
  }, [latestScanQuery.isPending, latestRun?.id]);

  const switchingToNewRun = Boolean(activeRunId && activeRunId !== latestRun?.id);
  const scanning = scanMutation.isPending
    || currentRun?.status === "queued"
    || currentRun?.status === "running"
    || (switchingToNewRun && !currentRun);
  const scanningProgress = Math.min(99, Math.round((currentRun?.progress ?? 0) * 100));
  const analyzing = analysisMutation.isPending || currentRun?.status === "analyzing";
  const analysisAvailability = resolveMarketRadarAnalysisAvailability({
    hasReport: Boolean(availableReport),
    scanning,
    analyzing,
    selectedItemCount: selectedAnalysisItemIds.length,
  });
  const pollingRunId = resolveMarketRadarPollingRunId(activeRunId, latestRun);

  useEffect(() => {
    if (pollingRunId && pollingRunId !== activeRunId) setActiveRunId(pollingRunId);
  }, [activeRunId, pollingRunId]);
  const displayingPreviousRun = Boolean(
    latestRun
    && activeRun?.id === latestRun.id
    && scanning,
  );
  const refreshFailure = latestRun && currentRun?.id !== latestRun.id && currentRun?.status === "failed"
    ? currentRun.lastError || "没有取得新的公开榜单数据。"
    : null;
  const rankingGroups = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof activeRun>["rankingItems"]>();
    for (const item of activeRun?.rankingItems ?? []) {
      const key = `${item.platform}:${item.listKey}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    const isPrimaryList = (key: string) => key.endsWith(":new_book") || key.endsWith(":new_author");
    return [...groups.entries()]
      .sort(([left], [right]) => Number(isPrimaryList(right)) - Number(isPrimaryList(left)))
      .map(([key, items]) => ({
        key,
        platform: items[0].platform,
        listKey: items[0].listKey,
        items: items.sort((left, right) => left.rank - right.rank),
      }));
  }, [activeRun?.rankingItems]);
  const sourceLabels = useMemo(() => new Map((sourcesQuery.data?.data ?? []).map((source) => [`${source.platform}:${source.listKey}`, source.listLabel])), [sourcesQuery.data]);
  const rankingGroupSignature = rankingGroups.map((group) => group.key).join("|");

  useEffect(() => {
    if (scanning || rankingGroups.length === 0) return;
    const availableIds = new Set(rankingGroups.flatMap((group) => group.items.map((item) => item.id)));
    const reportItemIds = activeRun?.report?.analyzedItemIds?.filter((id) => availableIds.has(id)) ?? [];
    const reportListKeys = new Set(activeRun?.report?.analyzedLists?.map(marketSourceKey) ?? []);
    const primaryPlatforms = new Set(rankingGroups
      .filter((group) => group.listKey === "new_book" || group.listKey === "new_author")
      .map((group) => group.platform));
    const recommendedItemIds = rankingGroups
      .filter((group) => !primaryPlatforms.has(group.platform) || group.listKey === "new_book" || group.listKey === "new_author")
      .flatMap((group) => group.items.map((item) => item.id));
    const legacyReportItemIds = rankingGroups
      .filter((group) => reportListKeys.has(group.key))
      .flatMap((group) => group.items.map((item) => item.id));
    setSelectedAnalysisItemIds((current) => {
      const availableCurrent = current.filter((id) => availableIds.has(id));
      if (availableCurrent.length > 0) return availableCurrent;
      if (reportItemIds.length > 0) return reportItemIds;
      if (legacyReportItemIds.length > 0) return legacyReportItemIds;
      return recommendedItemIds;
    });
  }, [activeRun?.id, activeRun?.report?.id, rankingGroupSignature, scanning]);

  const togglePlatform = (platform: MarketRadarPlatform) => {
    setPlatforms((current) => current.includes(platform)
      ? current.length === 1 ? current : current.filter((item) => item !== platform)
      : [...current, platform]);
  };
  const toggleSignal = (id: string) => {
    setSelectedIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 5) { toast.error(uiI18n.t("signalLimit", { ns: "interaction" })); return current; }
      return [...current, id];
    });
  };
  const toggleAnalysisList = (itemIds: string[]) => {
    setSelectedAnalysisItemIds((current) => {
      const currentSet = new Set(current);
      const allSelected = itemIds.every((id) => currentSet.has(id));
      if (allSelected) return current.filter((id) => !itemIds.includes(id));
      return [...new Set([...current, ...itemIds])];
    });
  };
  const toggleAnalysisItem = (id: string) => {
    setSelectedAnalysisItemIds((current) => current.includes(id)
      ? current.filter((item) => item !== id)
      : [...current, id]);
  };
  const startNewAnalysis = () => {
    if (!activeRun) return;
    setActiveRunId(activeRun.id);
    setShowAnalysis(true);
    setViewTab("analysis");
    analysisMutation.mutate();
  };

  return (
    <div className="w-full min-w-0 space-y-6 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/35 pb-4">
        <h1 className="text-lg font-semibold tracking-tight">{uiI18n.t("hotTopicsRadarTitle", {ns: "marketRadar"})}</h1>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {Object.entries(PLATFORM_LABELS).map(([key, label]) => (
            <button key={key} type="button" onClick={() => togglePlatform(key as MarketRadarPlatform)} className={cn("rounded-full border px-3 py-1.5 text-sm transition", platforms.includes(key as MarketRadarPlatform) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>{label}</button>
          ))}
          <Button onClick={() => scanMutation.mutate({})} disabled={scanMutation.isPending || scanning || sourcesQuery.isPending} variant="outline">
            {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {scanning ? uiI18n.t("fetchingRankingsProgress", {ns: "marketRadar", scanningProgress: uiTextValue((scanningProgress), "template")}) : uiI18n.t("rescanRankings", {ns: "marketRadar"})}
          </Button>
        </div>
      </div>

      <Tabs value={viewTab} onValueChange={(value) => { const next = value as typeof viewTab; setViewTab(next); setShowAnalysis(next === "analysis"); }}>
        <TabsList className="grid h-auto w-full grid-cols-3 rounded-lg bg-muted/45 p-1">
          <TabsTrigger value="rankings">{uiI18n.t("currentRankingsTab", {ns: "marketRadar"})}</TabsTrigger>
          <TabsTrigger value="analysis" disabled={!analysisAvailability.canViewReport && !analyzing}>{uiI18n.t("aiAnalysisResultsTab", {ns: "marketRadar"})}</TabsTrigger>
          <TabsTrigger value="saved"><UiText namespace="marketRadar" messageKey="hotTopicsListWithCount" values={{value1: (savedTopicsQuery.data?.data?.length ? ` · ${savedTopicsQuery.data.data.length}` : "")}} /></TabsTrigger>
        </TabsList>
      </Tabs>

      {reusedScanAt && !scanning ? (
        <div className="flex flex-col gap-3 rounded-lg bg-muted/40 px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>
            <UiText
              namespace="marketRadar"
              messageKey="reusedRecentScanNotice"
              values={{ value1: new Date(reusedScanAt).toLocaleString(uiI18n.resolvedLanguage) }}
            />
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={scanMutation.isPending || scanning || analyzing}
            onClick={() => scanMutation.mutate({ force: true })}
            className="shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {uiI18n.t("forceRescanRankings", { ns: "marketRadar" })}
          </Button>
        </div>
      ) : null}

      {displayingPreviousRun ? (
        <Card className="border-primary/25 bg-primary/[0.035]">
          <CardContent className="p-4 text-sm text-muted-foreground">{uiI18n.t("updatingRankingsShowingPrevious", {ns: "marketRadar"})}</CardContent>
        </Card>
      ) : null}

      {refreshFailure ? (
        <Card className="border-amber-300 bg-amber-50/60 dark:bg-amber-950/15">
          <CardContent className="p-4 text-sm text-amber-800 dark:text-amber-200"><UiText namespace="marketRadar" messageKey="refreshFailedKeepingPrevious" values={{refreshFailure: (refreshFailure)}} /></CardContent>
        </Card>
      ) : null}

      {activeRun?.platformStatuses.some((item) => item.status !== "succeeded") ? (
        <Card className="border-amber-300 bg-amber-50/60 dark:bg-amber-950/15"><CardContent className="p-4 text-sm text-amber-800 dark:text-amber-200"><UiText namespace="marketRadar" messageKey="partialRankingsAvailableNotice" values={{value1: (activeRun.platformStatuses.filter((item) => item.status !== "succeeded").map((item) => `${PLATFORM_LABELS[item.platform]}：${item.error || "读取失败"}`).join("；"))}} /></CardContent></Card>
      ) : null}
      {activeRun?.status === "failed" ? (
        <Card className="border-destructive/40"><CardContent className="p-4 text-sm text-destructive"><UiText namespace="marketRadar" messageKey="scanIncompleteReason" values={{value1: (activeRun.lastError || uiI18n.t("noAnalyzableRankingData", {ns: "marketRadar"}))}} /></CardContent></Card>
      ) : null}
      {activeRun?.lastError && activeRun.status !== "failed" ? (
        <Card className="border-amber-300 bg-amber-50/60 dark:bg-amber-950/15"><CardContent className="p-4 text-sm text-amber-800 dark:text-amber-200">{activeRun.lastError}</CardContent></Card>
      ) : null}

      {viewTab === "rankings" && (rankingGroups.length === 0 ? (
        <Card className="border-dashed"><CardContent className="flex min-h-72 flex-col items-center justify-center gap-3 text-center">{scanning ? <Loader2 className="h-10 w-10 animate-spin text-primary" /> : <Radar className="h-10 w-10 text-muted-foreground" />}<div className="font-medium">{scanning ? uiI18n.t("fetchingPublicRankings", {ns: "marketRadar"}) : uiI18n.t("noRankingDataToShow", {ns: "marketRadar"})}</div><p className="max-w-lg text-sm text-muted-foreground">{uiI18n.t("autoScanOnEntryHint", {ns: "marketRadar"})}</p></CardContent></Card>
      ) : <>
        <section className="flex flex-col gap-4 border-b border-border/50 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <p className="text-sm text-muted-foreground">{availableReport
            ? uiI18n.t("selectedWorksAdjustableWithReport", {ns: "marketRadar", length: uiTextValue((selectedAnalysisItemIds.length), "template")})
            : uiI18n.t("selectedWorksAdjustableHint", {ns: "marketRadar", length: uiTextValue((selectedAnalysisItemIds.length), "template")})}</p>
          <div className="flex justify-end">
            <Button onClick={startNewAnalysis} disabled={analysisAvailability.startDisabled} className="shrink-0">
              {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {analyzing ? uiI18n.t("aiAnalyzingProgress", {ns: "marketRadar", value1: uiTextValue((Math.round((activeRun?.progress ?? 0) * 100)), "template")}) : scanning ? uiI18n.t("waitingForRankings", {ns: "marketRadar"}) : uiI18n.t("actionWithWorkCount", {ns: "marketRadar", value1: uiTextValue((availableReport ? uiI18n.t("generateFreshAnalysis", {ns: "marketRadar"}) : uiI18n.t("startAnalysisAction", {ns: "marketRadar"})), "template"), length: uiTextValue((selectedAnalysisItemIds.length), "template")})}
            </Button>
          </div>
        </section>
        <div className="grid items-start gap-x-6 gap-y-8 md:grid-cols-2 2xl:grid-cols-3">
          {rankingGroups.map(({ key, items }) => {
            const itemIds = items.map((item) => item.id);
            const selectedCount = itemIds.filter((id) => selectedAnalysisItemIds.includes(id)).length;
            const allSelected = selectedCount === itemIds.length;
            return <Card key={key} className="flex h-[34rem] flex-col">
            <CardHeader className="flex-row items-start justify-between gap-3 border-b border-border/40 px-4 pb-4 pt-4">
              <div><CardTitle className="text-base">{PLATFORM_LABELS[items[0].platform]} · {sourceLabels.get(key) ?? items[0].listKey}</CardTitle><CardDescription className="mt-1"><UiText namespace="marketRadar" messageKey="recognizedPublicRankingRecords" values={{length: (items.length)}} /></CardDescription></div>
              <Button type="button" variant="ghost" size="sm" aria-pressed={allSelected} disabled={analysisAvailability.selectionDisabled} onClick={() => toggleAnalysisList(itemIds)} className="shrink-0">
                {allSelected ? uiI18n.t("deselectAll", {ns: "marketRadar"}) : uiI18n.t("selectAll", {ns: "marketRadar"})}{selectedCount > 0 && !allSelected ? ` ${selectedCount}/${items.length}` : ""}
              </Button>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2"><div className="divide-y divide-border/35">{items.map((item) => {
              const selected = selectedAnalysisItemIds.includes(item.id);
              return <div key={item.id} className="grid grid-cols-[1.5rem_2.5rem_minmax(0,1fr)_1.75rem] items-center gap-2 px-2 py-2.5 text-sm transition-colors hover:bg-muted/45">
                <button type="button" aria-pressed={selected} aria-label={`${selected ? uiI18n.t("deselectRankingAction", {ns: "marketRadar"}) : uiI18n.t("selectRankingAction", {ns: "marketRadar"})}${item.title}`} disabled={analysisAvailability.selectionDisabled} onClick={() => toggleAnalysisItem(item.id)} className={cn("flex h-4 w-4 items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-70", selected ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
                  {selected ? <Check className="h-3 w-3" /> : null}
                </button>
                <span className="font-mono text-muted-foreground">#{item.rank}</span>
                <button type="button" disabled={analysisAvailability.selectionDisabled} onClick={() => toggleAnalysisItem(item.id)} className="min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed">
                  <span className="block truncate font-medium">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.author || uiI18n.t("authorNotDisclosed", {ns: "marketRadar"})}{item.category ? ` · ${item.category}` : ""}</span>
                </button>
                <a href={item.sourceUrl} target="_blank" rel="noreferrer" aria-label={uiI18n.t("viewPublicSourceForTitle", {ns: "marketRadar", title: uiTextValue((item.title), "template")})} className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"><ExternalLink className="h-3.5 w-3.5" /></a>
              </div>;
            })}</div></CardContent>
          </Card>})}
        </div>
      </>)}

      {viewTab === "analysis" && analyzing ? (
        <section className="flex min-h-56 flex-col items-center justify-center gap-3 bg-muted/25 px-6 py-10 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <div className="font-medium"><UiText namespace="marketRadar" messageKey="analyzingSelectedWorksProgress" values={{value1: (Math.round((activeRun?.progress ?? 0) * 100))}} /></div>
          <p className="text-sm text-muted-foreground">{uiI18n.t("newMarketJudgmentHere", {ns: "marketRadar"})}</p>
        </section>
      ) : null}

      {viewTab === "analysis" && !analyzing && report ? (
        <div ref={analysisResultRef} className="space-y-6 scroll-mt-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">{uiI18n.t("currentPeriodJudgment", {ns: "marketRadar"})}</CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span><UiText namespace="marketRadar" messageKey="collectedAtEvidenceNote" values={{value1: (new Date(report.createdAt).toLocaleString(uiI18n.resolvedLanguage))}} /></span>
                {activeRun?.model ? (
                  <span>
                    <UiText
                      namespace="marketRadar"
                      messageKey="analysisModelInfo"
                      values={{
                        model: activeRun.provider ? `${activeRun.provider} / ${activeRun.model}` : activeRun.model,
                      }}
                    />
                  </span>
                ) : null}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="leading-7">{report.summary}</p>
              <div className="mt-4 flex flex-wrap gap-2">{report.platformStatuses.map((status) => <Badge key={status.platform} variant={status.status === "failed" ? "destructive" : "outline"}><UiText namespace="marketRadar" messageKey="platformItemStatusSummary" values={{value1: (PLATFORM_LABELS[status.platform]), itemCount: (status.itemCount), value3: (status.status === "stale" ? (" " + uiI18n.t("suggestRefresh", {ns: "marketRadar"})) : "")}} /></Badge>)}</div>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {report.signals.map((signal) => {
              const selected = selectedIds.includes(signal.id);
              const saved = (savedTopicsQuery.data?.data ?? []).some((topic) => topic.reportId === report.id && topic.signalId === signal.id);
              return <article key={signal.id} className={cn("rounded-xl border p-5 text-left transition hover:border-primary/50 hover:shadow-sm", selected ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border bg-card")}>
                <div role="button" tabIndex={0} aria-pressed={selected} onClick={() => toggleSignal(signal.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") toggleSignal(signal.id); }} className="w-full text-left">
                <div className="flex items-start justify-between gap-3"><Badge variant={signal.kind === "opportunity" ? "default" : signal.kind === "crowding" ? "destructive" : "secondary"}>{KIND_LABELS[signal.kind]}</Badge><span className="flex items-center gap-2 text-xs font-medium text-primary">{selected ? uiI18n.t("selectedLabel", {ns: "marketRadar"}) : null}<button type="button" aria-label={`${saved ? uiI18n.t("removeBookmarkAction", {ns: "marketRadar"}) : uiI18n.t("bookmarkRankingAction", {ns: "marketRadar"})}${signal.label}`} onClick={(event) => { event.stopPropagation(); if (saved) { const item = savedTopicsQuery.data?.data?.find((topic) => topic.signalId === signal.id); if (item) deleteTopicMutation.mutate(item.id); } else saveTopicMutation.mutate(signal.id); }}><span className={saved ? "text-amber-600" : "text-muted-foreground"}>{saved ? "★" : "☆"}</span></button></span></div>
                <div className="mt-4 text-lg font-semibold">{signal.label}</div><p className="mt-2 text-sm leading-6 text-muted-foreground">{signal.summary}</p>
                <div className="mt-4 flex gap-3 text-xs text-muted-foreground"><span><UiText namespace="marketRadar" messageKey="heatLabel" values={{heat: (signal.heat)}} /></span><span><UiText namespace="marketRadar" messageKey="crowdingLabel" values={{crowding: (signal.crowding)}} /></span><span>{signal.direction === "current" ? uiI18n.t("currentlyHighFrequency", {ns: "marketRadar"}) : signal.direction === "rising" ? uiI18n.t("heatingUp", {ns: "marketRadar"}) : signal.direction === "falling" ? uiI18n.t("coolingDown", {ns: "marketRadar"}) : uiI18n.t("relativelyStable", {ns: "marketRadar"})}</span></div>
                </div>
              </article>;
            })}
          </div>

          <Card className="sticky bottom-4 border-primary/30 bg-background/95 shadow-xl backdrop-blur">
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div><div className="font-medium"><UiText namespace="marketRadar" messageKey="selectedMarketSignalsCount" values={{length: (selectedIds.length)}} /></div><p className="mt-1 text-xs text-muted-foreground">{uiI18n.t("aiRecommendationsPreselectedHint", {ns: "marketRadar"})}</p></div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Select value={influenceMode} onValueChange={(value) => setInfluenceMode(value as MarketInfluenceMode)}><SelectTrigger className="w-full sm:w-44"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(MODE_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>
                <Button onClick={() => briefMutation.mutate()} disabled={selectedIds.length === 0 || briefMutation.isPending}>{briefMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{uiI18n.t("createWithTheseSignals", {ns: "marketRadar"})}<ArrowRight className="h-4 w-4" /></Button>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}
      {viewTab === "saved" ? <section className="space-y-3">
        <div className="flex items-center justify-between"><div><h2 className="text-base font-semibold">{uiI18n.t("hotTopicsListTitle", {ns: "marketRadar"})}</h2><p className="text-sm text-muted-foreground">{uiI18n.t("saveApprovedTopicsHint", {ns: "marketRadar"})}</p></div><Badge variant="secondary"><UiText namespace="marketRadar" messageKey="countWithUnit" values={{value1: (savedTopicsQuery.data?.data?.length ?? 0)}} /></Badge></div>
        {(savedTopicsQuery.data?.data ?? []).length > 0 ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{savedTopicsQuery.data!.data!.map((topic) => <Card key={topic.id}><CardContent className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="font-medium">{topic.label}</div><p className="mt-1 text-sm leading-6 text-muted-foreground">{topic.summary}</p><div className="mt-2 text-xs text-muted-foreground"><UiText namespace="marketRadar" messageKey="heatAndCrowding" values={{heat: (topic.heat), crowding: (topic.crowding)}} /></div></div><Button type="button" variant="ghost" size="sm" aria-label={uiI18n.t("removeFromSavedLabel", {ns: "marketRadar", label: uiTextValue((topic.label), "template")})} onClick={() => deleteTopicMutation.mutate(topic.id)}><X className="h-3.5 w-3.5" /></Button></div><div className="mt-4 flex items-center justify-between gap-3"><span className="text-xs text-muted-foreground"><UiText namespace="marketRadar" messageKey="savedAt" values={{value1: (new Date(topic.createdAt).toLocaleString(uiI18n.resolvedLanguage))}} /></span><Button type="button" size="sm" disabled={!topic.signalId || savedTopicBriefMutation.isPending} onClick={() => savedTopicBriefMutation.mutate(topic)}>{savedTopicBriefMutation.isPending && savedTopicBriefMutation.variables?.signalId === topic.signalId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}{uiI18n.t("startBookWithThisTopic", {ns: "marketRadar"})}</Button></div></CardContent></Card>)}</div> : <div className="rounded-lg bg-muted/30 px-4 py-5 text-sm text-muted-foreground">{uiI18n.t("savedTopicsEmptyHint", {ns: "marketRadar"})}</div>}
      </section> : null}
    </div>
  );
}
