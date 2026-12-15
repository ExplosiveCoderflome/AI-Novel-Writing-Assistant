import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, localizeMessage } from "@/i18n";
import {presentTaskField} from "../taskCenterUtils";
import type { DirectorDashboardView, DirectorRuntimeProjection } from "@ai-novel/shared/types/directorRuntime";
import type { NovelWorkflowMilestone } from "@ai-novel/shared/types/novelWorkflow";
import type { UnifiedTaskDetail, UnifiedTaskStep } from "@ai-novel/shared/types/task";
import { Link } from "react-router-dom";
import { getTaskHistorySourceHref } from "@/lib/novelRoutes";
import DirectorRuntimeProjectionCard from "@/components/autoDirector/DirectorRuntimeProjectionCard";
import {
  TaskQueueActionRow,
  TaskQueueImpactNotice,
  TaskQueueSection,
  TaskQueueStatusBadge,
  type TaskQueueSeverity,
} from "@/components/taskQueue";
import { Button } from "@/components/ui/button";
import { WorkspaceStateNotice } from "@/components/workspace";
import TaskCenterDetailSummary from "./TaskCenterDetailSummary";
import TaskCenterMilestoneHistory from "./TaskCenterMilestoneHistory";
import { formatNumber } from "@/i18n";


interface TaskCenterDetailPanelProps {
  task?: UnifiedTaskDetail | null;
  loading: boolean;
  errorMessage?: string | null;
  onRetryLoad: () => void;
  isAutoDirectorTask: boolean;
  currentModelLabel: string;
  dashboardView?: DirectorDashboardView | null;
  runtimeProjection?: DirectorRuntimeProjection | null;
  noticeSeverity: TaskQueueSeverity;
  noticeTitle: string;
  failureIsQualityReminder: boolean;
  steps: UnifiedTaskStep[];
  milestones: NovelWorkflowMilestone[];
}

export default function TaskCenterDetailPanel(props: TaskCenterDetailPanelProps) {
  useUiTranslation("tasks");
  const task = props.task;

  return (
    <TaskQueueSection
      title={uiI18n.t("taskDetails", {ns: "tasks"})}
      description={uiI18n.t("viewTheCurrentImpactRecoveryLocationAndSourcePage", {ns: "tasks"})}
      className="overflow-hidden rounded-2xl border-border/40 bg-card/60 shadow-[0_12px_36px_rgba(15,23,42,0.035)]"
    >
      <div className="space-y-4 text-sm">
        {props.loading ? (
          <WorkspaceStateNotice loading title={uiI18n.t("loadingTaskDetails", {ns: "tasks"})} description={uiI18n.t("syncingTaskStatusCheckpointsAndRecentSteps", {ns: "tasks"})} />
        ) : null}
        {props.errorMessage ? (
          <WorkspaceStateNotice
            tone="danger"
            title={uiI18n.t("couldNotLoadTaskDetails", {ns: "tasks"})}
            description={props.errorMessage}
            action={<Button size="sm" variant="outline" onClick={props.onRetryLoad}>{uiI18n.t("reload", {ns: "tasks"})}</Button>}
          />
        ) : null}
        {!props.loading && !props.errorMessage && !task ? (
          <WorkspaceStateNotice title={uiI18n.t("selectATask", {ns: "tasks"})} description={uiI18n.t("selectATaskToViewItsImpactRecoveryLocation", {ns: "tasks"})} />
        ) : null}

        {task ? (
          <>
            <TaskCenterDetailSummary
              task={task}
              isAutoDirectorTask={props.isAutoDirectorTask}
              currentModelLabel={props.currentModelLabel}
              dashboardView={props.dashboardView}
            />

            {task.noticeCode || task.noticeSummary ? (
              <TaskQueueImpactNotice
                severity={props.noticeSeverity}
                title={props.noticeTitle}
                description={presentTaskField(task,"noticeSummary") ?? uiI18n.t("thisTaskHasAResultReminderForYouTo", {ns: "tasks"})}
              />
            ) : null}

            {task.failureCode || task.failureSummary ? (
              <TaskQueueImpactNotice
                severity={props.failureIsQualityReminder ? "quality" : "blocking"}
                title={props.failureIsQualityReminder ? uiI18n.t("qualityAlerts", {ns: "tasks"}) : uiI18n.t("taskBlocked", {ns: "tasks"})}
                description={presentTaskField(task,"failureSummary") ?? uiI18n.t("aTaskFailureNeedsAttention", {ns: "tasks"})}
              />
            ) : null}

            {task.lastError && !props.failureIsQualityReminder && !task.failureCode && !task.failureSummary ? (
              <WorkspaceStateNotice tone="danger" title={uiI18n.t("latestExecutionFailed", {ns: "tasks"})} description={task.lastError} />
            ) : null}

            {task.kind === "novel_workflow" && task.checkpointSummary ? (
              <WorkspaceStateNotice compact title={uiI18n.t("latestCheckpoint", {ns: "tasks"})} description={presentTaskField(task,"checkpointSummary")??task.checkpointSummary} />
            ) : null}

            {props.isAutoDirectorTask ? <DirectorRuntimeProjectionCard projection={props.runtimeProjection} /> : null}

            {props.isAutoDirectorTask ? (
              <WorkspaceStateNotice
                compact
                tone="info"
                title={uiI18n.t("directorTaskSourcePage", {ns: "tasks"})}
                description={uiI18n.t("returnToTheNovelPageToContinueRecoverChange", {ns: "tasks"})}
              />
            ) : null}

            <TaskQueueActionRow
              title={uiI18n.t("openSourcePage", {ns: "tasks"})}
              consequence={uiI18n.t("presentation.opensTheTaskSSourcePageWithoutChangingIts", {ns: "tasks"})}
              action={<Button asChild size="sm" variant="outline"><Link to={getTaskHistorySourceHref(task)} state={{ from: "tasks" }}>{uiI18n.t("openSourcePage", {ns: "tasks"})}</Link></Button>}
            />

            <details className="group border-t border-border/35 pt-3">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium marker:hidden">
                <span>{props.steps.length > 0 ? <UiText namespace="tasks" messageKey="presentation.executionStepCount" count={props.steps.length} values={{quantity: formatNumber(props.steps.length)}} /> : uiI18n.t("presentation.executionStepsTitle", {ns: "tasks"})}</span>
                <span className="text-xs font-normal text-muted-foreground group-open:hidden">{uiI18n.t("expandTree", {ns: "tasks"})}</span>
                <span className="hidden text-xs font-normal text-muted-foreground group-open:inline">{uiI18n.t("collapse", {ns: "tasks"})}</span>
              </summary>
              <div className="mt-3 space-y-2">
                {props.steps.length === 0 ? (
                  <WorkspaceStateNotice compact title={uiI18n.t("noStepStatusYet", {ns: "tasks"})} description={uiI18n.t("thisTaskHasNoDetailedStepsToDisplayYet", {ns: "tasks"})} />
                ) : props.steps.map((step) => (
                  <div key={step.key} className="flex items-center justify-between rounded-xl bg-muted/25 px-3 py-2">
                    <div>{localizeMessage(step.labelUiMessage,step.label)}</div>
                    <TaskQueueStatusBadge
                      label={step.status === "succeeded" ? uiI18n.t("scanStatusCompleted", {ns: "tasks"}) : step.status === "failed" ? uiI18n.t("statusFailed", {ns: "tasks"}) : step.status === "running" ? uiI18n.t("inProgress", {ns: "tasks"}) : step.status === "cancelled" ? uiI18n.t("statusCancelled", {ns: "tasks"}) : uiI18n.t("notStarted", {ns: "tasks"})}
                      tone={step.status === "succeeded" ? "success" : step.status === "failed" ? "danger" : step.status === "running" ? "info" : "neutral"}
                      className="border-0 bg-background/70 font-normal"
                    />
                  </div>
                ))}
              </div>
            </details>

            {task.kind === "novel_workflow" ? <TaskCenterMilestoneHistory milestones={props.milestones} /> : null}
          </>
        ) : null}
      </div>
    </TaskQueueSection>
  );
}
