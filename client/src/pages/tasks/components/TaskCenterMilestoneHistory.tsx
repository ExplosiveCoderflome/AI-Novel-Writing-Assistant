import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { NovelWorkflowMilestone } from "@ai-novel/shared/types/novelWorkflow";
import { formatCheckpoint, formatDate } from "../taskCenterUtils";

interface TaskCenterMilestoneHistoryProps {
  milestones: NovelWorkflowMilestone[];
}

export default function TaskCenterMilestoneHistory({
  milestones,
}: TaskCenterMilestoneHistoryProps) {
  useUiTranslation("tasks");
  if (milestones.length === 0) {
    return null;
  }
  return (
    <div className="space-y-2">
      <div className="font-medium">{uiI18n.t("milestoneHistory", {ns: "tasks"})}</div>
      {milestones.map((item) => (
        <div key={`${item.checkpointType}:${item.createdAt}`} className="rounded-md border p-2 text-muted-foreground">
          <div className="font-medium text-foreground">{formatCheckpoint(item.checkpointType)}</div>
          <div className="mt-1">{item.summary}</div>
          <div className="mt-1 text-xs"><UiText namespace="tasks" messageKey="recorded" values={{value1: (formatDate(item.createdAt))}} /></div>
        </div>
      ))}
    </div>
  );
}
