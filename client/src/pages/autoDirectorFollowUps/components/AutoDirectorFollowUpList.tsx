import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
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
  if (status === "waiting_approval") return "等待审批";
  if (status === "failed") return "失败";
  if (status === "cancelled") return "已取消";
  if (status === "running") return "运行中";
  if (status === "queued") return "排队中";
  return "已完成";
}

function formatReason(reason: AutoDirectorFollowUpItem["reason"]): string {
  const labels: Record<AutoDirectorFollowUpItem["reason"], string> = {
    manual_recovery_required: "人工恢复待处理",
    runtime_failed: "失败待重试",
    candidate_selection_required: "待确认书级方向",
    replan_required: "待处理重规划",
    runtime_cancelled: "已取消待恢复",
    chapter_batch_execution_pending: "自动执行待继续",
    quality_repair_pending: "质量修复待继续",
    auto_progress_running: "自动推进中",
    auto_approval_completed: "最近自动通过",
    runtime_replaced: "任务已替代",
    validation_required: "需要重新校验",
  };
  return labels[reason];
}

function formatSection(section: AutoDirectorFollowUpSection): string {
  if (section === "needs_validation") return "需校验";
  if (section === "exception") return "异常";
  if (section === "pending") return "待处理";
  if (section === "auto_progress") return "自动推进";
  return "已替代";
}

function formatActiveSection(section: AutoDirectorFollowUpSection | ""): string {
  return section ? formatSection(section) : "全部分区";
}

function buildChannelBadges(item: AutoDirectorFollowUpItem): string[] {
  const labels: string[] = [];
  if (item.channelCapabilities.dingtalk) {
    labels.push("钉钉可直达");
  }
  if (item.channelCapabilities.wecom) {
    labels.push("企微可直达");
  }
  if (item.channelCapabilities.feishu) {
    labels.push("飞书可直达");
  }
  return labels;
}

function formatItemType(item: AutoDirectorFollowUpItem): string {
  return item.itemType === "auto_approval_record" ? "最近自动通过" : "正在推进";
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
                  <TaskQueueStatusBadge label={item.reasonLabel} tone="neutral" />
                  <TaskQueueStatusBadge label={getFollowUpPriorityLabel(item.priority, item.reason)} tone={tone} />
                  {item.executionScope ? <TaskQueueStatusBadge label={item.executionScope} tone="neutral" className={`max-w-full whitespace-normal text-left ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`} /> : null}
                  {item.supportsBatch ? <TaskQueueStatusBadge label={uiI18n.t("batchable", {ns: "autoDirectorFollowUps"})} tone="info" /> : null}
                  {buildChannelBadges(item).map((label) => (
                    <TaskQueueStatusBadge key={`${item.directorTaskId}:${label}`} label={label} tone="info" />
                  ))}
                </div>

                <div className={`mt-2 text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="autoDirectorFollowUps" messageKey="followUpStageModelTime" values={{value1: (item.currentStage ?? uiI18n.t("none", {ns: "autoDirectorFollowUps"})), value2: (item.currentModel ?? uiI18n.t("none", {ns: "autoDirectorFollowUps"})), value3: (new Date(item.updatedAt).toLocaleString())}} /></div>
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
          <div className="text-xs text-muted-foreground"><UiText namespace="autoDirectorFollowUps" messageKey="pageOfTotal" values={{value1: (props.pagination?.page ?? 1), totalPages: (totalPages), value3: (props.pagination?.total ?? 0)}} /></div>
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
