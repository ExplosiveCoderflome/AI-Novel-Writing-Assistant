import { ResolutionDetails } from "@/components/liveExecution/usage/ResolutionDetails";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatDateTime } from "@/i18n";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { getDirectorUsage } from "@/api/directorNext";
import { formatCacheTokens } from "@/components/liveExecution/usage/presentation";
import { Button } from "@/components/ui/button";
import { Activity } from "lucide-react";
import PanelDisclosure from "../panel/PanelDisclosure";
export function InvocationUsageList({ runId, active = false }: {
    runId: string;
    active?: boolean;
}) {
  useUiTranslation("directorNext");
    const [open, setOpen] = useState(false);
    const query = useInfiniteQuery({ queryKey: ["directorInvocationUsage", runId], initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam }) => getDirectorUsage(runId, { cursor: pageParam }), getNextPageParam: last => last.data?.nextCursor ?? undefined,
        enabled: open, retry: false, refetchInterval: open && active ? 5000 : false });
    const summary = query.data?.pages[0]?.data?.recordedSummary;
    const items = query.data?.pages.flatMap(p => p.data?.items ?? []) ?? [];
    return <PanelDisclosure title={uiI18n.t("navigationAiCallUsage", {ns: "directorNext"})} icon={Activity} onOpenChange={setOpen}>
 {open ? <div className="space-y-3 text-xs">
 {query.isPending ? <p className="text-muted-foreground">{uiI18n.t("loadingInvocationUsage", {ns: "directorNext"})}</p> : query.isError ? <p className="text-muted-foreground">{uiI18n.t("invocationUsageUnavailable", {ns: "directorNext"})}<button className="ml-2 underline" onClick={() => void query.refetch()}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</button></p> : <>
 {summary ? <><p><UiText namespace="directorNext" messageKey="cacheHitTokens" values={{value1: (formatCacheTokens(summary.inputCache.cacheHitTokens, "completed", summary.inputCache.cacheUsageStatus))}} /></p>
 <p><UiText namespace="directorNext" messageKey="cacheMissTokens" values={{value1: (formatCacheTokens(summary.inputCache.cacheMissTokens, "completed", summary.inputCache.cacheUsageStatus))}} /></p>
 <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="usageHistoryCompleteness" values={{recordedCallCount: (summary.recordedCallCount), value2: (summary.unknownCallCount + summary.invalidCallCount + summary.partialCallCount > 0 ? uiI18n.t("partialStatsSuffix", {ns: "directorNext"}) : "。")}} /></p></> : null}
 {!items.length ? <p className="text-muted-foreground">{uiI18n.t("noInvocationUsageRecords", {ns: "directorNext"})}</p> : <ul className="divide-y divide-border/50">{items.map(item => <li key={item.invocationId} className="space-y-1 py-3">
 <p>{formatDateTime(item.startedAt)} · {item.stage ?? uiI18n.t("creationStage", {ns: "directorNext"})}</p>
 <p className="break-words text-muted-foreground">{item.provider ?? uiI18n.t("providerNotRecorded", {ns: "directorNext"})} · {item.model ?? uiI18n.t("modelNotRecorded", {ns: "directorNext"})} · {item.status === "completed" ? uiI18n.t("invocationCompleted", {ns: "directorNext"}) : item.status === "partial" ? uiI18n.t("partialResponse", {ns: "directorNext"}) : uiI18n.t("invocationFailed", {ns: "directorNext"})}</p>
 {item.resolutionDiagnostics ? <ResolutionDetails value={item.resolutionDiagnostics} /> : null}
 {item.requestProtocol || item.budgetTrace ? <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="invocationProtocolAndBudget" values={{ protocol: item.resolutionDiagnostics?.protocol || item.requestProtocol || "-", limit: item.budgetTrace?.source === "provider" ? uiI18n.t("invocationBudgetProviderDefault", { ns: "directorNext" }) : (item.budgetTrace?.finalMaxTokens != null ? String(item.budgetTrace.finalMaxTokens) : "-") }} /></p> : null}
 <p><UiText namespace="directorNext" messageKey="cacheHitTokens" values={{value1: (formatCacheTokens(item.inputCache.cacheHitTokens, "completed", item.inputCache.cacheUsageStatus))}} /></p>
 <p><UiText namespace="directorNext" messageKey="cacheMissTokens" values={{value1: (formatCacheTokens(item.inputCache.cacheMissTokens, "completed", item.inputCache.cacheUsageStatus))}} /></p>
 </li>)}</ul>}
 {query.hasNextPage ? <Button variant="ghost" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{uiI18n.t("loadMoreInvocations", {ns: "directorNext"})}</Button> : null}
 </>}
 </div> : null}</PanelDisclosure>;
}
