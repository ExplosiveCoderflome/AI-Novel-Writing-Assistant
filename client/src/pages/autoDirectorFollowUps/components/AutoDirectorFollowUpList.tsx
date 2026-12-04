import UiText from "@/components/i18n/LocalizedText";
import { formatDateTime, localizeMessage, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {
  AutoDirectorFollowUpAvailableFilters,
  AutoDirectorFollowUpItem,
  AutoDirectorFollowUpPagination,
} from "@ai-novel/shared/types/autoDirectorFollowUp";
import type { AutoDirectorFollowUpSection } from "@ai-novel/shared/types/autoDirectorValidation";
import type { TaskStatus } from "@ai-novel/shared/types/task";
import { Button } from "@/components/ui/button";
import { TaskRecordActions } from "@/components/taskQueue/TaskRecordActions";
import {
  TaskQueueEmptyState,
  TaskQueueItem,
  TaskQueueSection,
  TaskQueueSeverityBadge,
  TaskQueueStatusBadge,
} from "@/components/taskQueue";
import { WorkspaceStateNotice } from "@/components/workspace";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import {
  followUpText,
  getFollowUpLevelLabel,
  getFollowUpPriorityLabel,
  getFollowUpSeverity,
  getFollowUpTone,
} from "../followUpPresentation";

interface AutoDirectorFollowUpListPanelProps {
  items: AutoDirectorFollowUpItem[];
  pagination: AutoDirectorFollowUpPagination | null;
  filters: AutoDirectorFollowUpAvailableFilters | null;
  activeReason: string;
  activeSection: AutoDirectorFollowUpSection | "";
  activeStatus: string;
  activeSupportsBatch: string;
  selectedTaskId: string;
  selectedTaskIds: string[];
  loading: boolean;
  errorMessage?: string | null;
  actionLoading: boolean;
  onSelectTask: (taskId: string) => void;
  onFilterChange: (key: "reason" | "status" | "supportsBatch" | "channelType", value: string) => void;
  onToggleSelected: (taskId: string, checked: boolean) => void;
  onPageChange: (page: number) => void;
  onRetry: () => void;
}

function formatStatus(status: TaskStatus): string {
  if (status === "waiting_approval") return followUpText("waitApproval");
  if (status === "failed") return followUpText("failed");
  if (status === "cancelled") return followUpText("cancelled");
  if (status === "running") return followUpText("run");
  if (status === "queued") return followUpText("queued");
  return followUpText("completed");
}

function formatReason(reason: AutoDirectorFollowUpItem["reason"]): string {
  return followUpText(`reason.${reason}`);
}

function formatSection(section: AutoDirectorFollowUpSection): string {
  if (section === "needs_validation") return followUpText("validation");
  if (section === "exception") return followUpText("exceptions");
  if (section === "pending") return followUpText("pending");
  if (section === "auto_progress") return followUpText("automatic");
  return followUpText("replaced");
}

function formatActiveSection(section: AutoDirectorFollowUpSection | ""): string {
  return section ? formatSection(section) : followUpText("allSections");
}

function buildChannelBadges(item: AutoDirectorFollowUpItem): string[] {
  const labels: string[] = [];
  if (item.channelCapabilities.dingtalk) {
    labels.push(followUpText("dingAccess"));
  }
  if (item.channelCapabilities.wecom) {
    labels.push(followUpText("wecomAccess"));
  }
  if (item.channelCapabilities.feishu) {
    labels.push(followUpText("feishuAccess"));
  }
  return labels;
}

function formatItemType(item: AutoDirectorFollowUpItem): string {
  return item.itemType === "auto_approval_record" ? followUpText("recentApproval") : followUpText("advancing");
}

export function AutoDirectorFollowUpListPanel(props: AutoDirectorFollowUpListPanelProps) {
  useUiTranslation("autoDirectorFollowUps");
  const totalPages = props.pagination ? Math.max(1, Math.ceil(props.pagination.total / props.pagination.pageSize)) : 1;

  return (
    <TaskQueueSection
      title={formatActiveSection(props.activeSection)}
      description={uiI18n.t("followUpListDescription", {ns: "autoDirectorFollowUps"})}
      className="min-w-0 overflow-hidden"
    >
      <div className="space-y-4">
        <div className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpFilterGrid}>
          <Select value={props.activeReason || "__all__"} onValueChange={(value) => props.onFilterChange("reason", value === "__all__" ? "" : value)}>
            <SelectTrigger aria-label={uiI18n.t("filterByFollowUpReason", {ns: "autoDirectorFollowUps"})} className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpFilterTrigger}>
              <SelectValue placeholder={uiI18n.t("allReasons", {ns: "autoDirectorFollowUps"})} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{uiI18n.t("allReasons", {ns: "autoDirectorFollowUps"})}</SelectItem>
              {(props.filters?.reasons ?? []).map((reason) => (
                <SelectItem key={reason} value={reason}>{formatReason(reason)}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={props.activeStatus || "__all__"} onValueChange={(value) => props.onFilterChange("status", value === "__all__" ? "" : value)}>
            <SelectTrigger aria-label={uiI18n.t("filterByTaskStatus", {ns: "autoDirectorFollowUps"})} className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpFilterTrigger}>
              <SelectValue placeholder={uiI18n.t("allStatuses", {ns: "autoDirectorFollowUps"})} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{uiI18n.t("allStatuses", {ns: "autoDirectorFollowUps"})}</SelectItem>
              {(props.filters?.statuses ?? []).map((status) => (
                <SelectItem key={status} value={status}>{formatStatus(status)}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={props.activeSupportsBatch || "__all__"} onValueChange={(value) => props.onFilterChange("supportsBatch", value === "__all__" ? "" : value)}>
            <SelectTrigger aria-label={uiI18n.t("filterByBatchCapability", {ns: "autoDirectorFollowUps"})} className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpFilterTrigger}>
              <SelectValue placeholder={uiI18n.t("batchCapability", {ns: "autoDirectorFollowUps"})} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{uiI18n.t("allOption", {ns: "autoDirectorFollowUps"})}</SelectItem>
              <SelectItem value="true">{uiI18n.t("batchableOnly", {ns: "autoDirectorFollowUps"})}</SelectItem>
              <SelectItem value="false">{uiI18n.t("nonBatchableOnly", {ns: "autoDirectorFollowUps"})}</SelectItem>
            </SelectContent>
          </Select>

        </div>

        <div className="space-y-3">
          {props.loading ? (
            <WorkspaceStateNotice compact loading title={uiI18n.t("loadingFollowUps", {ns: "autoDirectorFollowUps"})} description={uiI18n.t("syncingDirectorTasks", {ns: "autoDirectorFollowUps"})} />
          ) : null}

          {props.errorMessage ? (
            <WorkspaceStateNotice
              compact
              tone="danger"
              title={uiI18n.t("followUpListLoadFailed", {ns: "autoDirectorFollowUps"})}
              description={props.errorMessage}
              action={<Button size="sm" variant="outline" onClick={props.onRetry}>{uiI18n.t("reload", {ns: "autoDirectorFollowUps"})}</Button>}
            />
          ) : null}

          {!props.loading && !props.errorMessage && props.items.length === 0 ? (
            <TaskQueueEmptyState
              title={uiI18n.t("noMatchingFollowUps", {ns: "autoDirectorFollowUps"})}
              description={props.activeSection === "auto_progress"
                ? uiI18n.t("noActiveTasksOrRecords", {ns: "autoDirectorFollowUps"})
                : props.activeSection === "replaced"
                  ? uiI18n.t("noReplacedTasks", {ns: "autoDirectorFollowUps"})
                  : uiI18n.t("switchSectionOrClearFilters", {ns: "autoDirectorFollowUps"})}
            />
          ) : null}

          {props.items.map((item) => {
            const itemKey = item.autoApprovalRecordId ?? item.directorTaskId;
            const checked = props.selectedTaskIds.includes(item.directorTaskId);
            const selected = props.selectedTaskId === item.directorTaskId;
            const tone = getFollowUpTone(item);
            return (
              <div key={itemKey} className="relative">
                <TaskQueueItem
                  selected={selected}
                  tone={tone}
                  className={item.supportsBatch ? "p-4 pr-12" : "p-4"}
                  onClick={() => props.onSelectTask(item.directorTaskId)}
                >
                <div className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpListHeader}>
                  <div className="min-w-0 space-y-1">
                    <div className={`${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText} font-medium`}>{item.novelTitle}</div>
                    <div className={`${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText} text-sm text-muted-foreground`}>{item.followUpSummary}</div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <TaskQueueSeverityBadge severity={getFollowUpSeverity(item)} label={getFollowUpLevelLabel(item)} />
                  </div>
                </div>

                <div className="mt-3 flex min-w-0 flex-wrap gap-2 text-xs text-muted-foreground">
                  {item.section === "auto_progress" ? <TaskQueueStatusBadge label={formatItemType(item)} tone={tone} /> : null}
                  <TaskQueueStatusBadge label={formatStatus(item.status)} tone="neutral" />
                  <TaskQueueStatusBadge label={localizeMessage(item.reasonLabelUiMessage, item.reasonLabel)} tone="neutral" />
                  <TaskQueueStatusBadge label={getFollowUpPriorityLabel(item.priority, item.reason)} tone={tone} />
                  {item.executionScope ? <TaskQueueStatusBadge label={item.executionScope} tone="neutral" className={`max-w-full whitespace-normal text-left ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`} /> : null}
                  {item.supportsBatch ? <TaskQueueStatusBadge label={uiI18n.t("batchable", {ns: "autoDirectorFollowUps"})} tone="info" /> : null}
                  {buildChannelBadges(item).map((label) => (
                    <TaskQueueStatusBadge key={`${item.directorTaskId}:${label}`} label={label} tone="info" />
                  ))}
                </div>

                <div className={`mt-2 text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="autoDirectorFollowUps" messageKey="followUpStageModelTime" values={{value1: (item.currentStage ?? uiI18n.t("none", {ns: "autoDirectorFollowUps"})), value2: (item.currentModel ?? uiI18n.t("none", {ns: "autoDirectorFollowUps"})), value3: (formatDateTime(item.updatedAt))}} /></div>
                </TaskQueueItem>
                <TaskRecordActions kind="novel_workflow" id={item.directorTaskId} status={item.status} title={item.novelTitle} allowStop />
                {item.supportsBatch ? (
                  <label className="absolute right-4 top-4 flex h-6 w-6 items-center justify-center">
                    <span className="sr-only"><UiText namespace="autoDirectorFollowUps" messageKey="selectNovelForBatch" values={{novelTitle: (item.novelTitle)}} /></span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => props.onToggleSelected(item.directorTaskId, event.target.checked)}
                      disabled={props.actionLoading}
                    />
                  </label>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-muted-foreground">{followUpText("pagination", { page: props.pagination?.page ?? 1, pages: totalPages, count: props.pagination?.total ?? 0 })}</div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button
              variant="outline"
              size="sm"
              className={AUTO_DIRECTOR_MOBILE_CLASSES.fullWidthAction}
              disabled={(props.pagination?.page ?? 1) <= 1}
              onClick={() => props.onPageChange((props.pagination?.page ?? 1) - 1)}
            >{uiI18n.t("previousPage", {ns: "autoDirectorFollowUps"})}</Button>
            <Button
              variant="outline"
              size="sm"
              className={AUTO_DIRECTOR_MOBILE_CLASSES.fullWidthAction}
              disabled={(props.pagination?.page ?? 1) >= totalPages}
              onClick={() => props.onPageChange((props.pagination?.page ?? 1) + 1)}
            >{uiI18n.t("nextPage", {ns: "autoDirectorFollowUps"})}</Button>
          </div>
        </div>
      </div>
    </TaskQueueSection>
  );
}
