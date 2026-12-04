import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { getTaskDetail, listTasks } from "@/api/tasks";
import { listAutoDirectorFollowUps } from "@/api/autoDirectorFollowUps";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import type { TaskKind, UnifiedTaskSummary } from "@ai-novel/shared/types/task";
import { getNovelEditHref } from "@/lib/novelRoutes";
import { formatStatus, getTaskQueueLevelLabel, getTaskQueueTone, presentTaskField } from "@/pages/tasks/taskCenterUtils";

function formatMobileTaskStatus(task: UnifiedTaskSummary): string {
  const queueLabel = getTaskQueueLevelLabel(task);
  return getTaskQueueTone(task) === "neutral" ? formatStatus(task.status) : queueLabel;
}

function MobileRecord({ task }: { task: UnifiedTaskSummary }) {
  useUiTranslation("mobile");
  const percent = Math.round(task.progress <= 1 ? task.progress * 100 : task.progress);
  return (
    <article className="space-y-2 py-4">
      <h2 className="font-medium">{presentTaskField(task, "title")}</h2>
      <p className="text-sm">{formatMobileTaskStatus(task)} · {formatNumber(percent)}%</p>
      <p className="text-sm text-muted-foreground">{presentTaskField(task, "currentItemLabel") ?? presentTaskField(task, "currentStage")}</p>
      {task.lastError ? <p className="text-sm text-destructive">{task.lastError}</p> : null}
      <Button asChild variant="outline" size="sm"><Link to={task.sourceRoute}>{uiI18n.t("openSourcePage", {ns: "mobile"})}</Link></Button>
    </article>
  );
}

function LinkedRecord({ kind, id }: { kind: TaskKind; id: string }) {
  useUiTranslation("mobile");
  const detail = useQuery({
    queryKey: queryKeys.tasks.detail(kind, id),
    queryFn: () => getTaskDetail(kind, id),
    retry: false,
    refetchInterval: query => {
      const status = query.state.data?.data?.status;
      return status === "running" || status === "queued" ? 5000 : false;
    },
  });
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">{uiI18n.t("completion.recordDetails", { ns: "mobile" })}</h1>
      {detail.isLoading ? <p role="status">{uiI18n.t("completion.readingRecord", { ns: "mobile" })}</p> : null}
      {detail.isError ? <p role="alert">{uiI18n.t("recordsLoadFailed", {ns: "mobile"})}<Button variant="ghost" onClick={() => void detail.refetch()}>{uiI18n.t("reload", {ns: "mobile"})}</Button></p> : null}
      {detail.isSuccess && !detail.data.data ? <p role="status">{uiI18n.t("completion.recordNotFound", { ns: "mobile" })}</p> : null}
      {detail.data?.data ? <MobileRecord task={detail.data.data} /> : null}
      <Button asChild variant="outline"><Link to="/tasks">{uiI18n.t("completion.allRecords", { ns: "mobile" })}</Link></Button>
    </section>
  );
}

export function MobileRecords() {
  useUiTranslation("mobile");
  const [params] = useSearchParams();
  const kind = params.get("kind") as TaskKind | null;
  const id = params.get("id");
  return kind && id ? <LinkedRecord kind={kind} id={id} /> : <MobileRecordList />;
}

function MobileRecordList() {
  useUiTranslation("mobile");
  const [cursor, setCursor] = useState<string>();
  const query = useQuery({ queryKey: ["mobileRecords", cursor], queryFn: () => listTasks({ limit: 30, cursor }), refetchInterval: 5000 });
  const data = query.data?.data;
  return <section className="space-y-4"><h1 className="text-xl font-semibold">{uiI18n.t("runHistory", {ns: "mobile"})}</h1>
    <p className="text-sm text-muted-foreground">{uiI18n.t("runHistoryDescription", {ns: "mobile"})}</p>
    {query.isError ? <p role="alert">{uiI18n.t("recordsLoadFailed", {ns: "mobile"})}<Button variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "mobile"})}</Button></p> : null}
    <div className="divide-y">{data?.items.map(task => <MobileRecord key={`${task.kind}:${task.id}`} task={task} />)}</div>
    {data && !data.items.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noRunRecords", {ns: "mobile"})}</p> : null}
    {data?.nextCursor ? <Button variant="outline" onClick={() => setCursor(data.nextCursor!)}>{uiI18n.t("nextPage", {ns: "mobile"})}</Button> : null}
    {cursor ? <Button variant="ghost" onClick={() => setCursor(undefined)}>{uiI18n.t("backToLatestRecords", {ns: "mobile"})}</Button> : null}
  </section>;
}

export function MobileNotifications() {
  useUiTranslation("mobile");
  const query = useQuery({ queryKey: ["mobileNotifications"], queryFn: () => listAutoDirectorFollowUps({ page: 1, pageSize: 50 }), refetchInterval: 10000 });
  return <section className="space-y-4"><h1 className="text-xl font-semibold">{uiI18n.t("notificationsAndFollowUps", {ns: "mobile"})}</h1>
    {query.isError ? <p role="alert">{uiI18n.t("notificationsLoadFailed", {ns: "mobile"})}<Button variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "mobile"})}</Button></p> : null}
    <div className="divide-y">{query.data?.data?.items.map(item => <article className="space-y-2 py-4" key={`${item.itemType}:${item.directorTaskId}:${item.autoApprovalRecordId ?? ""}`}>
      <h2 className="font-medium">{item.novelTitle || item.taskTitle}</h2><p className="text-sm">{item.reasonLabel}</p><p className="text-sm text-muted-foreground">{item.followUpSummary}</p>
      {item.novelId ? <Button asChild size="sm" variant="outline"><Link to={getNovelEditHref(item.novelId)}>{uiI18n.t("openNovel", {ns: "mobile"})}</Link></Button> : <p className="text-sm text-muted-foreground">{uiI18n.t("viewBookResultOnDesktop", {ns: "mobile"})}</p>}
    </article>)}</div>
    {query.data?.data?.items.length === 0 ? <p className="text-sm text-muted-foreground">{uiI18n.t("noFollowUpNotifications", {ns: "mobile"})}</p> : null}
  </section>;
}
