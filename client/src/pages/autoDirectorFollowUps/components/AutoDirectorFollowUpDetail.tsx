import { presentDirectorLabel } from "@/lib/directorPresentation";
import UiText from "@/components/i18n/LocalizedText";
import { formatDateTime, localizeMessage, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {
  AutoDirectorAction,
  AutoDirectorFollowUpDetail,
  AutoDirectorFollowUpItem,
} from "@ai-novel/shared/types/autoDirectorFollowUp";
import { Button } from "@/components/ui/button";
import { OpeningRetryPanel } from "@/components/autoDirector/OpeningRetryPanel";
import {
  TaskQueueActionRow,
  TaskQueueImpactNotice,
  TaskQueueSection,
  TaskQueueStatusBadge,
} from "@/components/taskQueue";
import { WorkspaceStateNotice } from "@/components/workspace";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import {
  getFollowUpActionConsequence,
  getFollowUpActionRiskDescription,
  getFollowUpActionTone,
  followUpText,
  getFollowUpLevelLabel,
  getFollowUpPriorityLabel,
  getFollowUpSeverity,
  getFollowUpTone,
} from "../followUpPresentation";

interface AutoDirectorFollowUpDetailPanelProps {
  detail: AutoDirectorFollowUpDetail | null;
  selectedItem: AutoDirectorFollowUpItem | null;
  loading: boolean;
  errorMessage?: string | null;
  actionLoading: boolean;
  onExecuteAction: (item: AutoDirectorFollowUpItem, action: AutoDirectorAction) => void | Promise<void>;
  onRefreshValidation: () => void | Promise<void>;
  onSafeFix: () => void | Promise<void>;
  onRetry: () => void | Promise<void>;
}

export function AutoDirectorFollowUpDetailPanel({
  detail,
  selectedItem,
  loading,
  errorMessage,
  actionLoading,
  onExecuteAction,
  onRefreshValidation,
  onSafeFix,
  onRetry,
}: AutoDirectorFollowUpDetailPanelProps) {
  useUiTranslation("autoDirectorFollowUps");
  const deliveryStatusLabels = {
    delivered: followUpText("delivered"),
    pending: followUpText("delivering"),
    failed: followUpText("deliveryFailed"),
  } as const;
  const eventTypeLabels = {
    "auto_director.approval_required": followUpText("needsAction"),
    "auto_director.auto_approved": followUpText("aiApproved"),
    "auto_director.exception": followUpText("taskIssue"),
    "auto_director.recovered": followUpText("recovered"),
    "auto_director.completed": followUpText("completed"),
    "auto_director.progress_changed": followUpText("progressChanged"),
  } as const;
  const tone = selectedItem ? getFollowUpTone(selectedItem) : "neutral";

  return (
    <TaskQueueSection
      title={uiI18n.t("followUpDetails", {ns: "autoDirectorFollowUps"})}
      description={uiI18n.t("followUpDetailsDescription", {ns: "autoDirectorFollowUps"})}
      className="min-w-0 overflow-hidden"
    >
      <div className="space-y-4">
        {loading ? (
          <WorkspaceStateNotice loading title={uiI18n.t("loadingFollowUpDetails", {ns: "autoDirectorFollowUps"})} description={uiI18n.t("syncingFollowUpDetails", {ns: "autoDirectorFollowUps"})} />
        ) : null}

        {errorMessage ? (
          <WorkspaceStateNotice
            tone="danger"
            title={uiI18n.t("followUpDetailsLoadFailed", {ns: "autoDirectorFollowUps"})}
            description={errorMessage}
            action={<Button size="sm" variant="outline" onClick={() => void onRetry()}>{uiI18n.t("reload", {ns: "autoDirectorFollowUps"})}</Button>}
          />
        ) : null}

        {!loading && !errorMessage && (!detail || !selectedItem) ? (
          <WorkspaceStateNotice title={uiI18n.t("selectFollowUpItem", {ns: "autoDirectorFollowUps"})} description={uiI18n.t("selectFollowUpHint", {ns: "autoDirectorFollowUps"})} />
        ) : null}

        {detail && selectedItem ? (
          <>
            <div className="space-y-1">
              <div className={`${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText} font-medium`}>{selectedItem.novelTitle}</div>
              <div className={`${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText} text-sm text-muted-foreground`}>{localizeMessage(selectedItem.reasonLabelUiMessage, selectedItem.reasonLabel)}</div>
              <div className="flex flex-wrap gap-2 pt-2">
                <TaskQueueStatusBadge label={getFollowUpLevelLabel(selectedItem)} tone={tone} />
                <TaskQueueStatusBadge label={getFollowUpPriorityLabel(selectedItem.priority, selectedItem.reason)} tone={tone} />
              </div>
            </div>

            <TaskQueueImpactNotice
              severity={getFollowUpSeverity(selectedItem)}
              title={getFollowUpLevelLabel(selectedItem)}
              description={detail.blockingReason ?? detail.followUpSummary}
            />

            {detail.riskNote ? (
              <WorkspaceStateNotice
                compact
                tone={tone === "danger" ? "danger" : tone === "warning" ? "warning" : "info"}
                title={uiI18n.t("riskDescription", {ns: "autoDirectorFollowUps"})}
                description={detail.riskNote}
              />
            ) : null}

            <div className={`grid gap-2 text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
              <div><UiText namespace="autoDirectorFollowUps" messageKey="suggestedNextStepSummary" values={{value1: detail.openingRetry
                ? uiI18n.t("retryOpeningTitle", { ns: "novelSetup" })
                : (detail.nextStepSuggestion ?? uiI18n.t("viewTaskDetailsHint", {ns: "autoDirectorFollowUps"}))}} /></div>
              <div><UiText namespace="autoDirectorFollowUps" messageKey="checkpointSummaryLabel" values={{value1: (detail.checkpointSummary ?? uiI18n.t("none", {ns: "autoDirectorFollowUps"}))}} /></div>
              <div><UiText namespace="autoDirectorFollowUps" messageKey="currentModelSummary" values={{value1: (detail.currentModel ?? uiI18n.t("none", {ns: "autoDirectorFollowUps"}))}} /></div>
            </div>

            {!detail.openingRetry && selectedItem.section === "needs_validation" ? (
              <div className={`space-y-3 rounded-md border border-warning/25 bg-warning/5 p-3 text-sm text-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="font-medium">{uiI18n.t("validateTaskAssetsFirst", {ns: "autoDirectorFollowUps"})}</div>
                    <div className="mt-1 text-xs">{uiI18n.t("safeRepairScopeHint", {ns: "autoDirectorFollowUps"})}</div>
                  </div>
                </div>
                {(detail.validationSummary?.blockingReasons.length ?? 0) > 0 ? (
                  <div className="space-y-1 text-xs">
                    {detail.validationSummary?.blockingReasons.map((reason) => (
                      <div key={reason}><UiText namespace="autoDirectorFollowUps" messageKey="blockedReason" values={{reason: (reason)}} /></div>
                    ))}
                  </div>
                ) : null}
                {(detail.validationSummary?.warnings.length ?? 0) > 0 ? (
                  <div className="space-y-1 text-xs">
                    {detail.validationSummary?.warnings.map((warning) => (
                      <div key={warning}><UiText namespace="autoDirectorFollowUps" messageKey="warningMessage" values={{warning: (warning)}} /></div>
                    ))}
                  </div>
                ) : null}
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Button
                    variant="outline"
                    size="sm"
                    className={AUTO_DIRECTOR_MOBILE_CLASSES.fullWidthAction}
                    disabled={actionLoading}
                    onClick={() => void onRefreshValidation()}
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    {uiI18n.t("revalidateNow", {ns: "autoDirectorFollowUps"})}</Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={actionLoading}
                    className={`${AUTO_DIRECTOR_MOBILE_CLASSES.fullWidthAction} border-warning/40 bg-warning/10 text-warning hover:bg-warning/15 hover:text-warning`}
                    title={uiI18n.t("safeRepairTooltip", {ns: "autoDirectorFollowUps"})}
                    onClick={() => void onSafeFix()}
                  >
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    {uiI18n.t("safeRepairNow", {ns: "autoDirectorFollowUps"})}</Button>
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("availableActions", {ns: "autoDirectorFollowUps"})}</div>
              {detail.openingRetry && detail.directorTaskId === selectedItem.directorTaskId ? (
                <OpeningRetryPanel key={detail.directorTaskId + detail.task.updatedAt} taskId={detail.directorTaskId} />
              ) : null}
              {detail.availableActions.map((action) => (
                <TaskQueueActionRow
                  key={action.code}
                  title={presentDirectorLabel(action)}
                  consequence={followUpText("riskAndEffect", { consequence: getFollowUpActionConsequence(action), risk: getFollowUpActionRiskDescription(action) })}
                  tone={getFollowUpActionTone(action)}
                  action={(
                    <Button
                      variant={action.kind === "mutation" && action.riskLevel === "low" ? "default" : "outline"}
                      size="sm"
                      className={AUTO_DIRECTOR_MOBILE_CLASSES.fullWidthAction}
                      disabled={actionLoading}
                      onClick={() => void onExecuteAction(selectedItem, action)}
                    >
                      {presentDirectorLabel(action)}
                    </Button>
                  )}
                />
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("recentMilestones", {ns: "autoDirectorFollowUps"})}</div>
              <div className="space-y-2">
                {detail.milestones.length === 0 ? (
                  <div className="text-sm text-muted-foreground">{uiI18n.t("noMilestones", {ns: "autoDirectorFollowUps"})}</div>
                ) : detail.milestones.map((milestone) => (
                  <div key={`${milestone.at}:${milestone.label}`} className={`rounded-md border p-3 text-sm ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                    <div className="font-medium">{milestone.label}</div>
                    <div className="text-xs text-muted-foreground">{formatDateTime(milestone.at)}</div>
                    {milestone.summary ? (
                      <div className="mt-1 text-xs text-muted-foreground">{milestone.summary}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("channelDeliveries", {ns: "autoDirectorFollowUps"})}</div>
              <div className="space-y-2">
                {(detail.channelDeliveries?.length ?? 0) === 0 ? (
                  <div className="text-sm text-muted-foreground">{uiI18n.t("noChannelDeliveries", {ns: "autoDirectorFollowUps"})}</div>
                ) : detail.channelDeliveries?.map((delivery) => (
                  <div key={`${delivery.channelType}:${delivery.eventType}`} className={`rounded-md border p-3 text-sm ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <TaskQueueStatusBadge label={delivery.channelType === "dingtalk" ? uiI18n.t("dingtalk", {ns: "autoDirectorFollowUps"}) : delivery.channelType === "feishu" ? uiI18n.t("feishu", {ns: "autoDirectorFollowUps"}) : uiI18n.t("wecom", {ns: "autoDirectorFollowUps"})} tone="neutral" />
                      <TaskQueueStatusBadge
                        label={deliveryStatusLabels[delivery.status]}
                        tone={delivery.status === "delivered" ? "success" : delivery.status === "failed" ? "danger" : "info"}
                      />
                      <span className="text-xs text-muted-foreground">{eventTypeLabels[delivery.eventType]}</span>
                    </div>
                    <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="autoDirectorFollowUps" messageKey="deliveryResultSummary" values={{value1: (delivery.target ?? uiI18n.t("notRecorded", {ns: "autoDirectorFollowUps"})), value2: (delivery.responseStatus ?? uiI18n.t("notRecorded", {ns: "autoDirectorFollowUps"})), value3: (delivery.deliveredAt ? formatDateTime(delivery.deliveredAt) : uiI18n.t("notDelivered", {ns: "autoDirectorFollowUps"}))}} /></div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </TaskQueueSection>
  );
}
