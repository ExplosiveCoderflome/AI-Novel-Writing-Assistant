import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { UnifiedTaskSummary } from "@ai-novel/shared/types/task";
import { Button } from "@/components/ui/button";
import {
  TaskQueueEmptyState,
  TaskQueueItem,
  TaskQueueSection,
  TaskQueueSeverityBadge,
  TaskQueueStatusBadge,
} from "@/components/taskQueue";
import { WorkspaceStateNotice } from "@/components/workspace";
import {presentTaskField} from "../taskCenterUtils";
import {
  formatDate,
  formatKind,
  formatStatus,
  getTaskQueueLevelLabel,
  getTaskQueueSeverity,
  getTaskQueueTone,
} from "../taskCenterUtils";
import { formatNumber } from "@/i18n";


interface TaskCenterListPanelProps {
  tasks: UnifiedTaskSummary[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  selectedKind: string | null;
  selectedId: string | null;
  loading: boolean;
  errorMessage?: string | null;
  onRetry: () => void;
  onSelectTask: (task: UnifiedTaskSummary) => void;
}

export default function TaskCenterListPanel({
  tasks,
  hasMore,
  loadingMore,
  onLoadMore,
  selectedKind,
  selectedId,
  loading,
  errorMessage,
  onRetry,
  onSelectTask,
}: TaskCenterListPanelProps) {
  useUiTranslation("tasks");
  return (
    <TaskQueueSection
      title={uiI18n.t("taskRecords", {ns: "tasks"})}
      description={uiI18n.t(hasMore ? "presentation.recordPageWithMore" : "presentation.recordPage", {ns: "tasks", length: formatNumber(tasks.length), count: tasks.length})}
      className="overflow-hidden rounded-2xl border-transparent bg-card/60 shadow-none"
    >
      <div className="space-y-3">
        {loading ? (
          <WorkspaceStateNotice compact loading title={uiI18n.t("loadingTasks", {ns: "tasks"})} description={uiI18n.t("collectingTaskStatusAndRecentProgress", {ns: "tasks"})} />
        ) : null}
        {errorMessage ? (
          <WorkspaceStateNotice
            compact
            tone="danger"
            title={uiI18n.t("couldNotLoadTheTaskList", {ns: "tasks"})}
            description={errorMessage}
            action={<Button size="sm" variant="outline" onClick={onRetry}>{uiI18n.t("reload", {ns: "tasks"})}</Button>}
          />
        ) : null}
        {tasks.map((task) => {
          const isSelected = task.kind === selectedKind && task.id === selectedId;
          const tone = getTaskQueueTone(task);
          const severity = getTaskQueueSeverity(task);
          const progressPercent = Math.round(task.progress * 100);
          return (
            <TaskQueueItem
              key={`${task.kind}:${task.id}`}
              selected={isSelected}
              tone={tone}
              onClick={() => onSelectTask(task)}
              className={isSelected
                ? "rounded-xl border-primary/35 bg-primary/[0.045] p-4 shadow-[inset_3px_0_0_hsl(var(--primary))]"
                : "rounded-xl border-border/30 bg-background/65 p-4 hover:border-border/60 hover:bg-muted/25"}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">{presentTaskField(task,"title")}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{formatKind(task.kind)} · {presentTaskField(task,"ownerLabel")}</div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {severity !== "normal" ? (
                    <TaskQueueSeverityBadge severity={severity} label={getTaskQueueLevelLabel(task)} />
                  ) : null}
                  <TaskQueueStatusBadge label={formatStatus(task.status)} tone="neutral" className="border-0 bg-muted/60 font-normal" />
                </div>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary/70 transition-[width]" style={{ width: `${progressPercent}%` }} />
                </div>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatNumber(progressPercent)}%</span>
              </div>
              <div className="mt-3 text-sm leading-5 text-foreground/85">
                {presentTaskField(task,"currentItemLabel") ?? presentTaskField(task,"displayStatus") ?? presentTaskField(task,"currentStage") ?? uiI18n.t("waitingForTaskUpdates", {ns: "tasks"})}
              </div>
              {task.blockingReason ? (
                <div className="mt-2 line-clamp-2 rounded-lg bg-destructive/[0.055] px-3 py-2 text-xs leading-5 text-destructive">
                  {presentTaskField(task,"blockingReason")}
                </div>
              ) : null}
              <div className="mt-3 text-[11px] text-muted-foreground"><UiText namespace="tasks" messageKey="updated" values={{value1: (formatDate(task.updatedAt))}} /></div>
            </TaskQueueItem>
          );
        })}
        {!loading && !errorMessage && tasks.length === 0 ? (
          <TaskQueueEmptyState
            title={uiI18n.t("noMatchingTasks", {ns: "tasks"})}
            description={uiI18n.t("clearTheFiltersOrOpenASourcePageTo", {ns: "tasks"})}
          />
        ) : null}
      </div>
      {hasMore ? (
        <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={onLoadMore}>
          {uiI18n.t(loadingMore ? "completion.loadingMore" : "completion.loadMore", { ns: "tasks" })}
        </Button>
      ) : null}
    </TaskQueueSection>
  );
}
