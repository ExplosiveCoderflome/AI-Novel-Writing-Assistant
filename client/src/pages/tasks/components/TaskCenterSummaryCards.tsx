import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { formatNumber } from "@/i18n";

interface TaskCenterSummaryCardsProps {
  activeCount: number;
  waitingActionCount: number;
  mustHandleCount: number;
  qualityReminderCount: number;
}

export default function TaskCenterSummaryCards({
  activeCount,
  waitingActionCount,
  mustHandleCount,
  qualityReminderCount,
}: TaskCenterSummaryCardsProps) {
  useUiTranslation("tasks");
  const items = [
    { key: "active", label: uiI18n.t("presentation.inProgress", {ns: "tasks"}), value: activeCount, dot: "bg-info" },
    { key: "waiting", label: uiI18n.t("presentation.waitingForYourInput", {ns: "tasks"}), value: waitingActionCount, dot: "bg-primary" },
    { key: "must-handle", label: uiI18n.t("presentation.needsAttention", {ns: "tasks"}), value: mustHandleCount, dot: "bg-destructive" },
    { key: "quality", label: uiI18n.t("presentation.qualityReminder", {ns: "tasks"}), value: qualityReminderCount, dot: "bg-warning" },
  ];

  return (
    <section aria-label={uiI18n.t("taskStatusSummary", {ns: "tasks"})} className="task-status-summary-grid flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl bg-muted/25 px-5 py-3">
      {items.map((item) => (
        <div key={item.key} className="flex items-center gap-2 text-sm">
          <span className={`h-2 w-2 rounded-full ${item.dot}`} aria-hidden="true" />
          <span className="text-muted-foreground">{item.label}</span>
          <span className="font-semibold tabular-nums text-foreground">{formatNumber(item.value)}</span>
        </div>
      ))}
    </section>
  );
}
