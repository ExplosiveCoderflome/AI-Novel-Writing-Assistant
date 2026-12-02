import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { CreativeHubTurnSummary } from "@ai-novel/shared/types/creativeHub";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface CreativeHubTurnSummaryCardProps {
  summary: CreativeHubTurnSummary;
  onQuickAction?: (prompt: string) => void;
}

function toStatusLabel(status: CreativeHubTurnSummary["status"]): string {
  switch (status) {
    case "succeeded":
      return "已完成";
    case "interrupted":
      return "待确认";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
    case "running":
      return "进行中";
    default:
      return status;
  }
}

function toVariant(status: CreativeHubTurnSummary["status"]): "secondary" | "destructive" | "outline" {
  if (status === "failed" || status === "cancelled") {
    return "destructive";
  }
  if (status === "interrupted") {
    return "secondary";
  }
  return "outline";
}

export default function CreativeHubTurnSummaryCard({
  summary,
  onQuickAction,
}: CreativeHubTurnSummaryCardProps) {
  useUiTranslation("creativeHub");
  return (
    <div className="mt-3 rounded-md border border-border bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium text-foreground">{uiI18n.t("creationProgressSummary", {ns: "creativeHub"})}</div>
          <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="currentStageLabel" values={{currentStage: (summary.currentStage)}} /></div>
        </div>
        <Badge variant={toVariant(summary.status)}>{toStatusLabel(summary.status)}</Badge>
      </div>

      <div className="mt-4 divide-y divide-border rounded-md border border-border bg-background px-3">
        <div className="py-3">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("turnAssessment", {ns: "creativeHub"})}</div>
          <div className="mt-2 text-sm leading-6 text-foreground">{summary.intentSummary}</div>
        </div>
        <div className="py-3">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("turnProgress", {ns: "creativeHub"})}</div>
          <div className="mt-2 text-sm leading-6 text-foreground">{summary.actionSummary}</div>
        </div>
        <div className="py-3">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("confirmedChanges", {ns: "creativeHub"})}</div>
          <div className="mt-2 text-sm leading-6 text-foreground">{summary.impactSummary}</div>
        </div>
        <div className="py-3">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("suggestedNextTurn", {ns: "creativeHub"})}</div>
          <div className="mt-2 text-sm leading-6 text-foreground">{summary.nextSuggestion}</div>
          {onQuickAction && summary.nextSuggestion.trim() ? (
            <div className="mt-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onQuickAction(summary.nextSuggestion)}
              >{uiI18n.t("viewSuggestion", {ns: "creativeHub"})}</Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
