import {presentDirectorField} from "@/lib/directorPresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { DirectorDashboardView } from "@ai-novel/shared/types/directorRuntime";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import { TaskQueueStatusBadge } from "@/components/taskQueue";
import {
  formatCheckpoint,
  formatDate,
  formatKind,
  formatResumeTarget,
  formatStatus,
  formatTokenCount,
  getTaskQueueLevelLabel,
  getTaskQueueTone,
} from "../taskCenterUtils";
import { formatNumber } from "@/i18n";
import {presentTaskField} from "../taskCenterUtils";


interface TaskCenterDetailSummaryProps {
  task: UnifiedTaskDetail;
  isAutoDirectorTask: boolean;
  currentModelLabel: string;
  dashboardView?: DirectorDashboardView | null;
}

export default function TaskCenterDetailSummary({
  task,
  isAutoDirectorTask,
  currentModelLabel,
  dashboardView,
}: TaskCenterDetailSummaryProps) {
  useUiTranslation("tasks");
  const progressPercent = typeof dashboardView?.progressPercent === "number"
    ? dashboardView.progressPercent
    : Math.round(task.progress * 100);
  const currentStage = presentDirectorField(dashboardView,"stageLabel") ?? presentTaskField(task,"currentStage") ?? uiI18n.t("presentation.notAvailable", {ns: "tasks"});
  const currentItem = presentDirectorField(dashboardView,"currentAction") ?? presentTaskField(task,"currentItemLabel") ?? uiI18n.t("presentation.notAvailable", {ns: "tasks"});
  const tone = getTaskQueueTone(task);
  const technicalRows = [
    [uiI18n.t("presentation.latestHeartbeat", {ns: "tasks"}), formatDate(task.heartbeatAt)],
    [uiI18n.t("presentation.started", {ns: "tasks"}), formatDate(task.startedAt)],
    [uiI18n.t("presentation.finished", {ns: "tasks"}), formatDate(task.finishedAt)],
    [uiI18n.t("presentation.retryCount", {ns: "tasks"}), presentTaskField(task,"retryCountLabel")],
    ...(task.recoveryHint?[[uiI18n.t("presentation.sourcePageGuidance",{ns:"tasks"}),presentTaskField(task,"recoveryHint")]]:[]),
    ...((task.provider || task.model) ? [[uiI18n.t("presentation.taskModel", {ns: "tasks"}), `${task.provider ?? uiI18n.t("presentation.notAvailable", {ns: "tasks"})} / ${task.model ?? uiI18n.t("presentation.notAvailable", {ns: "tasks"})}`]] : []),
    ...(isAutoDirectorTask ? [[uiI18n.t("presentation.selectedUiModel", {ns: "tasks"}), currentModelLabel]] : []),
    ...((task.tokenUsage || task.provider || task.model) ? [
      [uiI18n.t("presentation.totalCalls", {ns: "tasks"}), formatTokenCount(task.tokenUsage?.llmCallCount ?? 0)],
      [uiI18n.t("presentation.inputTokens", {ns: "tasks"}), formatTokenCount(task.tokenUsage?.promptTokens ?? 0)],
      [uiI18n.t("presentation.outputTokens", {ns: "tasks"}), formatTokenCount(task.tokenUsage?.completionTokens ?? 0)],
      [uiI18n.t("presentation.totalTokens", {ns: "tasks"}), formatTokenCount(task.tokenUsage?.totalTokens ?? 0)],
      [uiI18n.t("presentation.latestRecord", {ns: "tasks"}), formatDate(task.tokenUsage?.lastRecordedAt)],
    ] : []),
  ];

  return (
    <section className="space-y-4">
      <div>
        <div className="text-lg font-semibold tracking-tight">{presentTaskField(task,"title")}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {formatKind(task.kind)} · {presentTaskField(task,"ownerLabel")}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <TaskQueueStatusBadge label={getTaskQueueLevelLabel(task)} tone={tone} />
        <TaskQueueStatusBadge label={formatStatus(task.status)} tone="neutral" className="border-0 bg-muted/60 font-normal" />
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>{presentDirectorField(dashboardView,"statusLabel") ?? presentTaskField(task,"displayStatus") ?? formatStatus(task.status)}</span>
          <span className="tabular-nums">{formatNumber(progressPercent)}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary/70" style={{ width: `${progressPercent}%` }} />
        </div>
      </div>
      <div className="grid gap-3 rounded-xl bg-muted/25 p-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        <div>
          <div className="text-[11px] text-muted-foreground">{uiI18n.t("currentStage", {ns: "tasks"})}</div>
          <div className="mt-1 leading-5 text-foreground/90">{currentStage}</div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">{uiI18n.t("currentlyProcessing", {ns: "tasks"})}</div>
          <div className="mt-1 leading-5 text-foreground/90">{currentItem}</div>
        </div>
        {task.kind === "novel_workflow" ? (
          <>
            <div>
              <div className="text-[11px] text-muted-foreground">{uiI18n.t("suggestedNextStep", {ns: "tasks"})}</div>
              <div className="mt-1 leading-5 text-foreground/90">{presentTaskField(task,"resumeAction") ?? presentTaskField(task,"nextActionLabel") ?? uiI18n.t("continueTheNovelWorkflow", {ns: "tasks"})}</div>
            </div>
            <div>
              <div className="text-[11px] text-muted-foreground">{uiI18n.t("latestCheckpoint", {ns: "tasks"})}</div>
              <div className="mt-1 leading-5 text-foreground/90">{formatCheckpoint(task.checkpointType, presentTaskField(task,"executionScopeLabel"))}</div>
            </div>
          </>
        ) : null}
      </div>
      {task.blockingReason ? (
        <div className="rounded-xl bg-destructive/[0.055] px-4 py-3 text-sm leading-6 text-destructive">
          {presentTaskField(task,"blockingReason")}
        </div>
      ) : null}
      <details className="group border-t border-border/35 pt-3">
        <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-muted-foreground marker:hidden">
          {uiI18n.t("runtimeInformation", {ns: "tasks"})}<span className="group-open:hidden">{uiI18n.t("expandTree", {ns: "tasks"})}</span>
          <span className="hidden group-open:inline">{uiI18n.t("collapse", {ns: "tasks"})}</span>
        </summary>
        <dl className="mt-3 grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
          {task.kind === "novel_workflow" ? (
            <>
              <div><dt className="text-muted-foreground">{uiI18n.t("recoveryPage", {ns: "tasks"})}</dt><dd className="mt-0.5 text-foreground/85">{formatResumeTarget(task.resumeTarget)}</dd></div>
              <div><dt className="text-muted-foreground">{uiI18n.t("lastHealthyStage", {ns: "tasks"})}</dt><dd className="mt-0.5 text-foreground/85">{presentTaskField(task,"lastHealthyStage") ?? uiI18n.t("none", {ns: "tasks"})}</dd></div>
            </>
          ) : null}
          {technicalRows.map(([label, value]) => (
            <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-foreground/85">{value}</dd></div>
          ))}
        </dl>
      </details>
    </section>
  );
}
