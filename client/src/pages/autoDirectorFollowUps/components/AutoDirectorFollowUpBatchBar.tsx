import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { AutoDirectorFollowUpItem, AutoDirectorMutationActionCode } from "@ai-novel/shared/types/autoDirectorFollowUp";
import type { AutoDirectorFollowUpSection } from "@ai-novel/shared/types/autoDirectorValidation";
import { Button } from "@/components/ui/button";
import { TaskQueueActionRow } from "@/components/taskQueue";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

interface AutoDirectorFollowUpBatchBarProps {
  selectedItems: AutoDirectorFollowUpItem[];
  batchActionCode: AutoDirectorMutationActionCode | null;
  loading: boolean;
  onClear: () => void;
  onExecute: () => void | Promise<void>;
}

function formatBatchActionLabel(actionCode: AutoDirectorMutationActionCode | null): string {
  if (actionCode === "continue_auto_execution") {
    return "批量低风险继续";
  }
  if (actionCode === "retry_with_task_model") {
    return "批量重试异常任务";
  }
  return "当前所选项没有共同批量动作";
}

function getSelectedSection(items: AutoDirectorFollowUpItem[]): AutoDirectorFollowUpSection | null {
  const sections = Array.from(new Set(items.map((item) => item.section)));
  return sections.length === 1 ? sections[0] : null;
}

export function AutoDirectorFollowUpBatchBar({
  selectedItems,
  batchActionCode,
  loading,
  onClear,
  onExecute,
}: AutoDirectorFollowUpBatchBarProps) {
  useUiTranslation("autoDirectorFollowUps");
  if (selectedItems.length === 0) {
    return null;
  }
  const selectedSection = getSelectedSection(selectedItems);
  const consequence = batchActionCode === "continue_auto_execution"
    ? "只向所选导演任务分别提交继续命令，不会跨任务合并状态。"
    : batchActionCode === "retry_with_task_model"
      ? "每个任务都会使用各自保存的模型重试，并保持对应的导演任务身份。"
      : "不会执行批量操作；请重新选择同一分区且具有共同动作的任务。";

  return (
    <div className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpBatchBar}>
      <TaskQueueActionRow
        title={uiI18n.t("selectedItemsSummary", {ns: "autoDirectorFollowUps", length: uiTextValue((selectedItems.length), "template"), value2: uiTextValue((selectedSection === "pending" || selectedSection === "exception" ? formatBatchActionLabel(batchActionCode) : uiI18n.t("batchUnavailableForSection", {ns: "autoDirectorFollowUps"})), "template")})}
        consequence={consequence}
        tone={selectedSection === "exception" ? "danger" : "info"}
        action={(
          <div className="grid grid-cols-2 gap-2 md:flex">
          <Button variant="outline" size="sm" className="w-full md:w-auto" onClick={onClear} disabled={loading}>{uiI18n.t("clear", {ns: "autoDirectorFollowUps"})}</Button>
          <Button size="sm" className="w-full md:w-auto" onClick={() => void onExecute()} disabled={!batchActionCode || loading}>{uiI18n.t("executeBatchAction", {ns: "autoDirectorFollowUps"})}</Button>
          </div>
        )}
      />
    </div>
  );
}
