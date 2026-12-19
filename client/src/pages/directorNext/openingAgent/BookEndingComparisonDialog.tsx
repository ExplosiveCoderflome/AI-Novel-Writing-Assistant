import { Check } from "lucide-react";
import type { BookEndingOption } from "@ai-novel/shared/types/director/bookGoal";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

export interface BookEndingComparisonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: BookEndingOption[];
  selectedOptionId: string | null;
  note?: string | null;
  disabled?: boolean;
  onSelectOption: (option: BookEndingOption) => void;
}

export function BookEndingComparisonDialog({
  open,
  onOpenChange,
  options,
  selectedOptionId,
  note,
  disabled = false,
  onSelectOption,
}: BookEndingComparisonDialogProps) {
  useUiTranslation("directorNext");

  const gridColsClass = options.length <= 2
    ? "md:grid-cols-2"
    : options.length === 3
      ? "lg:grid-cols-3 md:grid-cols-2"
      : "xl:grid-cols-4 md:grid-cols-2";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        className="max-w-5xl"
        title={uiI18n.t("bookOpeningEndingCompareTitle", { ns: "directorNext" })}
        description={note || uiI18n.t("bookOpeningEndingCompareDesc", { ns: "directorNext" })}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {uiI18n.t("bookOpeningEndingCompareFooterHint", { ns: "directorNext" })}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
              {uiI18n.t("bookOpeningEndingCompareClose", { ns: "directorNext" })}
            </Button>
          </div>
        }
      >
        <div className={`grid grid-cols-1 gap-4 ${gridColsClass}`}>
          {options.map((option) => {
            const selected = selectedOptionId === option.id;
            const stages = option.stageRoadmapPreview ?? [];
            return (
              <section
                key={option.id}
                className={`flex flex-col justify-between gap-4 rounded-xl p-4 transition ${
                  selected
                    ? "bg-primary/[0.07] ring-1 ring-primary/40"
                    : "bg-muted/25"
                }`}
              >
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="rounded-full bg-background/85 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {option.scaleLabel}
                      </span>
                      {selected ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                          <Check className="h-3 w-3" aria-hidden="true" />
                          {uiI18n.t("bookOpeningEndingOptionSelected", { ns: "directorNext" })}
                        </span>
                      ) : null}
                    </div>
                    <h4 className="text-sm font-semibold leading-5 text-foreground">
                      {option.title}
                    </h4>
                    <p className="text-xs leading-5 text-foreground/90">
                      {option.summary}
                    </p>
                  </div>

                  {option.routeDifferenceHighlight ? (
                    <div className="space-y-1 border-t border-border/50 pt-3">
                      <div className="text-[11px] font-medium text-primary">
                        {uiI18n.t("bookOpeningEndingCompareDiffLabel", { ns: "directorNext" })}
                      </div>
                      <p className="text-xs leading-5 text-foreground">
                        {option.routeDifferenceHighlight}
                      </p>
                    </div>
                  ) : null}

                  <div className="space-y-1 border-t border-border/50 pt-3">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {uiI18n.t("bookOpeningEndingCompareEndStateLabel", { ns: "directorNext" })}
                    </div>
                    <p className="text-xs leading-5 text-foreground">
                      {option.protagonistEndState}
                    </p>
                  </div>

                  <div className="space-y-2 border-t border-border/50 pt-3">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {uiI18n.t("bookOpeningEndingCompareStagesLabel", { ns: "directorNext" })}
                    </div>
                    {stages.length > 0 ? (
                      <ol className="space-y-2.5">
                        {stages.map((stage, idx) => (
                          <li key={`${option.id}-stage-${idx}`} className="space-y-0.5 text-xs leading-5">
                            <div className="flex flex-wrap items-baseline gap-1.5">
                              <span className="rounded bg-background/90 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {uiI18n.t("bookOpeningEndingCompareStageBadge", {
                                  ns: "directorNext",
                                  index: idx + 1,
                                })}
                              </span>
                              <span className="font-medium text-foreground">{stage.stageName}</span>
                              {stage.stageScope && stage.stageScope !== stage.stageName ? (
                                <span className="text-[11px] text-muted-foreground">· {stage.stageScope}</span>
                              ) : null}
                            </div>
                            <p className="text-[11.5px] leading-5 text-muted-foreground">
                              {stage.keyTurn}
                            </p>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-[11px] leading-5 text-muted-foreground">
                        {uiI18n.t("bookOpeningEndingCompareStagesEmpty", { ns: "directorNext" })}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1 border-t border-border/50 pt-3">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {uiI18n.t("bookOpeningEndingCompareWhyFitsLabel", { ns: "directorNext" })}
                    </div>
                    <p className="text-[11.5px] leading-5 text-muted-foreground">
                      {option.whyItFits}
                    </p>
                    {option.pacingFitNote ? (
                      <p className="text-[11px] leading-4 text-amber-700 dark:text-amber-300">
                        {option.pacingFitNote}
                      </p>
                    ) : null}
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant={selected ? "secondary" : "default"}
                  disabled={disabled}
                  className="w-full"
                  onClick={() => {
                    onSelectOption(option);
                    onOpenChange(false);
                  }}
                >
                  {selected ? <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> : null}
                  {selected
                    ? uiI18n.t("bookOpeningEndingCompareSelectedCta", { ns: "directorNext" })
                    : uiI18n.t("bookOpeningEndingCompareSelectCta", { ns: "directorNext" })}
                </Button>
              </section>
            );
          })}
        </div>
      </AppDialogContent>
    </Dialog>
  );
}
