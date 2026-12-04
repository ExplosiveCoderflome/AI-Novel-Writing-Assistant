import { formatNumber, presentErrorMessage } from "@/i18n";
import { usageChapterLabel } from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { getNovelInvocation } from "@/api/novel/usage";
import { UsageTiming } from "./components/UsageTiming";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { getNovelUsage } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { UsageOverview } from "./components/UsageOverview";
import { UsageLogTable } from "./components/UsageLogTable";
import { formatUsageTokens, usageFiltersFromParams, usageStageLabel, usageStatusLabel } from "./presentation";

export default function NovelUsagePage() {
  useUiTranslation("novelUsage");
  const { id: novelId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const filters = usageFiltersFromParams(params);
  const queryClient = useQueryClient();
  const queryKey = ["novelInvocationUsage", novelId, filters];
  const query = useInfiniteQuery({
    queryKey, initialPageParam: undefined as string | undefined,
    queryFn: ({pageParam}) => getNovelUsage(novelId, {...filters, cursor: pageParam, limit: 30}),
    getNextPageParam: last => last.data?.nextCursor ?? undefined, enabled: Boolean(novelId), retry: false,
    refetchInterval: q => autoRefresh && (q.state.data?.pages.length ?? 0) <= 1 ? 15000 : false,
  });
  const focusedId = params.get("invocation") ?? undefined;
  const focused = useQuery({ queryKey: ["novel-invocation", novelId, focusedId], queryFn: () => getNovelInvocation(novelId, focusedId!), enabled: Boolean(focusedId) });
  const data = query.data?.pages[0]?.data;
  const items = query.data?.pages.flatMap(page => page.data?.items ?? []) ?? [];
  const focusedItem = focused.data?.data?.item;
  if (focusedItem && !items.some(item => item.invocationId === focusedItem.invocationId)) items.unshift({ ...focusedItem, chapter: data?.facets.chapters.find(ch => ch.id === focusedItem.chapterId) ?? null });
  useEffect(() => { if (focusedId) document.getElementById(`usage-${focusedId}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [focusedId, focusedItem]);
  const jump = (id: string) => { const next = new URLSearchParams(params); next.set("invocation", id); setParams(next, { replace: true }); };
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, {replace: true});
  };
  return <div className="mx-auto max-w-7xl space-y-6 pb-10">
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border/60 pb-5">
      <div><h1 className="text-2xl font-semibold">{uiI18n.t("aiUsageAndCallHistory", {ns: "novelUsage"})}</h1><p className="mt-2 text-sm text-muted-foreground"><UiText namespace="novelUsage" messageKey="viewInputOutputAndCacheUsageForEachCreative" values={{value1: (data?.novel.title ?? uiI18n.t("thisBook", {ns: "novelUsage"}))}} /></p></div>
      <div className="flex flex-wrap gap-2"><Button asChild variant="ghost"><Link to={`/lab/director/${encodeURIComponent(novelId)}`}>{uiI18n.t("backToNovelDirector", {ns: "novelUsage"})}</Link></Button><Button asChild variant="ghost"><Link to="/novels">{uiI18n.t("backToBookshelf", {ns: "novelUsage"})}</Link></Button></div>
    </header>
    {query.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><p>{query.error instanceof Error ? presentErrorMessage(query.error) : uiI18n.t("unableToLoadThisBookSAiUsage", {ns: "novelUsage"})}</p><Button size="sm" variant="outline" onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "novelUsage"})}</Button>{Object.keys(filters).length ? <Button size="sm" variant="ghost" onClick={() => setParams({}, {replace: true})}>{uiI18n.t("clearFilters", {ns: "novelUsage"})}</Button> : null}</div> : null}
    {query.isPending ? <p className="py-10 text-sm text-muted-foreground">{uiI18n.t("loadingThisBookSAiUsage", {ns: "novelUsage"})}</p> : data ? <>
      <UsageOverview data={data} />
      <UsageTiming data={data} onJump={jump} />
      {focused.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("unableToLoadTheSelectedCallSelectItAgain", {ns: "novelUsage"})}</p> : null}
      {focusedItem ? <p className="text-xs text-muted-foreground">{uiI18n.t("theSelectedCallIsShownInTheLogAnd", {ns: "novelUsage"})}<button className="ml-2 text-primary" onClick={() => { const next = new URLSearchParams(params); next.delete("invocation"); setParams(next, { replace: true }); }}>{uiI18n.t("clearLocation", {ns: "novelUsage"})}</button></p> : null}
      <section aria-label={uiI18n.t("callHistory", {ns: "novelUsage"})} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{uiI18n.t("callHistory", {ns: "novelUsage"})}</h2><div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <label className="flex items-center gap-2"><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />{uiI18n.t("autoRefresh", {ns: "novelUsage"})}</label>
          <Button size="sm" variant="ghost" disabled={query.isFetching} onClick={() => void queryClient.resetQueries({queryKey, exact: true})}>{uiI18n.t("refreshHistory", {ns: "novelUsage"})}</Button>
        </div></div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Filter allLabel={uiI18n.t("presentation.allChapters", {ns:"novelUsage"})} label={uiI18n.t("chapter", {ns: "novelUsage"})} value={filters.chapterId} onChange={value => setFilter("chapterId", value)} options={data.facets.chapters.map(ch => ({value: ch.id, label: usageChapterLabel(ch)}))} />
          <Filter allLabel={uiI18n.t("presentation.allSteps", {ns:"novelUsage"})} label={uiI18n.t("creativeStep", {ns: "novelUsage"})} value={filters.stage} onChange={value => setFilter("stage", value)} options={data.facets.stages.map(stage => ({value: stage, label: usageStageLabel(stage)}))} />
          <Filter allLabel={uiI18n.t("presentation.allProviders", {ns:"novelUsage"})} label={uiI18n.t("providerLabel", {ns: "novelUsage"})} value={filters.provider} onChange={value => setFilter("provider", value)} options={data.facets.providers.map(provider => ({value: provider, label: provider}))} />
          <Filter allLabel={uiI18n.t("presentation.allModels", {ns:"novelUsage"})} label={uiI18n.t("modelBadge", {ns: "novelUsage"})} value={filters.model} onChange={value => setFilter("model", value)} options={data.facets.models.map(model => ({value: model, label: model}))} />
          <Filter allLabel={uiI18n.t("presentation.allStatuses", {ns:"novelUsage"})} label={uiI18n.t("callStatus", {ns: "novelUsage"})} value={filters.status} onChange={value => setFilter("status", value)} options={["completed", "partial", "failed"].map(status => ({value: status, label: usageStatusLabel(status)}))} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"><p><UiText namespace="novelUsage" messageKey="presentation.filteredCalls" count={data.filteredSummary.recordedCallCount} values={{quantity:formatNumber(data.filteredSummary.recordedCallCount),tokens:formatUsageTokens(data.filteredSummary.totalTokens)}} /></p>{Object.keys(filters).length ? <Button size="sm" variant="ghost" onClick={() => setParams({}, {replace: true})}>{uiI18n.t("clearFilters", {ns: "novelUsage"})}</Button> : null}</div>
        <UsageLogTable items={items} novelId={novelId} focusedId={focusedId} onJump={jump} />
        {query.hasNextPage ? <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? uiI18n.t("loading", {ns: "novelUsage"}) : uiI18n.t("loadMoreInvocations", {ns: "novelUsage"})}</Button> : null}
        {autoRefresh ? <p className="text-xs text-muted-foreground">{uiI18n.t("theLatestRecordsRefreshEverySecondsAfterViewingOlder", {ns: "novelUsage"})}</p> : null}
      </section>
    </> : null}
  </div>;
}

function Filter({label, allLabel, value, options, onChange}: {label: string; allLabel: string; value?: string; options: {value: string; label: string}[]; onChange: (value: string) => void}) {
  useUiTranslation("novelUsage");
  return <label className="min-w-0 space-y-1 text-xs text-muted-foreground"><span>{label}</span><select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground" value={value ?? ""} onChange={event => onChange(event.target.value)}><option value=""><>{allLabel}</></option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}
