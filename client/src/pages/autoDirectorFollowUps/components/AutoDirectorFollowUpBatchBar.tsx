import { followUpText } from "../followUpPresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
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
    return followUpText("batchContinue");
  }
  if (actionCode === "retry_with_task_model") {
    return followUpText("batchRetry");
  }
  return followUpText("noSharedAction");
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
    ? followUpText("continueEach")
    : batchActionCode === "retry_with_task_model"
      ? followUpText("retryEach")
      : followUpText("selectMatching");

  return (
    <div className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpBatchBar}>
      <TaskQueueActionRow
        title={followUpText("selected", { count: selectedItems.length, action: selectedSection === "pending" || selectedSection === "exception"
          ? formatBatchActionLabel(batchActionCode) : uiI18n.t("batchUnavailableForSection", { ns: "autoDirectorFollowUps" }) })}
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
