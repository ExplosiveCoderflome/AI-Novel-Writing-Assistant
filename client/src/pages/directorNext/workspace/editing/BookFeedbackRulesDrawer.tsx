import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Trash2 } from "lucide-react";
import type { NovelHumanStyleFeedbackSummary } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";

export function BookFeedbackRulesDrawer({
  summary,
  removingPattern,
  onRemove,
}: {
  summary: NovelHumanStyleFeedbackSummary;
  removingPattern: string | null;
  onRemove: (aiPattern: string) => void;
}) {
  useUiTranslation("directorNext");
  if (summary.contrastPairs.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={uiI18n.t("proseWritingExamplesToAvoidInThisBook", {ns: "directorNext"})}
      className="space-y-2.5 bg-muted/30 px-4 py-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground"><UiText namespace="directorNext" messageKey="proseSavedExpressionComparisons" values={{value1: (summary.profileName ? `${summary.profileName} · ` : ""), length: (summary.contrastPairs.length)}} /></span>
        <span className="text-muted-foreground">{uiI18n.t("proseFutureWritingAndFocusedRevisionsWillUseThese", {ns: "directorNext"})}</span>
      </div>
      <div className="divide-y divide-border/50">
        {summary.contrastPairs.map((pair) => (
          <div key={pair.aiPattern} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0 space-y-0.5 leading-5">
              <p className="text-muted-foreground">
                <span className="font-medium text-foreground/80">{uiI18n.t("proseAvoid", {ns: "directorNext"})}</span>
                {pair.aiPattern}
              </p>
              <p className="text-foreground">
                <span className="font-medium text-primary/90">{uiI18n.t("prosePrefer", {ns: "directorNext"})}</span>
                {pair.preferred}
              </p>
              {pair.note ? <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="proseReason" values={{note: (pair.note)}} /></p> : null}
            </div>
            {summary.isBookOwned ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={removingPattern === pair.aiPattern}
                aria-label={uiI18n.t("proseRemoveExample", {ns: "directorNext", aiPattern: uiTextValue((pair.aiPattern), "template")})}
                onClick={() => onRemove(pair.aiPattern)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
