import { ArrowRight, CheckCircle2, HelpCircle } from "lucide-react";
import { useTranslation } from "@/i18n";
import type { ReaderBeforeAfterComparison } from "./readerBeforeAfterComparison";

function signedDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

export function ReaderBeforeAfterComparisonCard({
  comparison,
}: {
  comparison: ReaderBeforeAfterComparison;
}) {
  const { t } = useTranslation("directorNext");

  const avgInterestDelta = Math.round((comparison.averageInterestAfter - comparison.averageInterestBefore) * 10) / 10;
  const avgFatigueDelta = Math.round((comparison.averageFatigueAfter - comparison.averageFatigueBefore) * 10) / 10;

  return (
    <section
      aria-label={t("readerStudio.comparison.heading")}
      className="space-y-3 rounded-xl bg-muted/25 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-foreground">
            {t("readerStudio.comparison.heading")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t("readerStudio.comparison.subtitle", { count: comparison.changedChapters.length })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
          <span className="inline-flex items-center gap-1 rounded-md bg-background/80 px-2.5 py-1">
            <span className="text-muted-foreground">{t("readerStudio.reader.interestSeries")}</span>
            <span>{comparison.averageInterestBefore}</span>
            <ArrowRight className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="font-semibold text-foreground">{comparison.averageInterestAfter}</span>
            <span className={avgInterestDelta >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}>
              ({signedDelta(avgInterestDelta)})
            </span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-background/80 px-2.5 py-1">
            <span className="text-muted-foreground">{t("readerStudio.reader.fatigueSeries")}</span>
            <span>{comparison.averageFatigueBefore}</span>
            <ArrowRight className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="font-semibold text-foreground">{comparison.averageFatigueAfter}</span>
            <span className={avgFatigueDelta <= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>
              ({signedDelta(avgFatigueDelta)})
            </span>
          </span>
        </div>
      </div>

      <div className="divide-y divide-border/50 border-t border-border/50">
        {comparison.changedChapters.map((item) => (
          <div key={item.chapterId} className="space-y-2 py-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                {t("readerStudio.reader.chapterTitleLine", { order: item.chapterOrder, title: item.chapterTitle })}
              </span>
              <div className="flex flex-wrap items-center gap-3 tabular-nums text-muted-foreground">
                <span>
                  {t("readerStudio.reader.interestSeries")} {item.interestBefore} → <strong className="text-foreground">{item.interestAfter}</strong> ({signedDelta(item.interestDelta)})
                </span>
                <span>
                  {t("readerStudio.reader.fatigueSeries")} {item.fatigueBefore} → <strong className="text-foreground">{item.fatigueAfter}</strong> ({signedDelta(item.fatigueDelta)})
                </span>
                <span>
                  {t("readerStudio.comparison.questionCountLine", {
                    before: item.questionsBeforeCount,
                    after: item.questionsAfterCount,
                  })}
                </span>
              </div>
            </div>

            {item.questionsRemovedExact.length > 0 ? (
              <div className="flex items-start gap-1.5 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 leading-5">
                  <strong className="font-medium">{t("readerStudio.comparison.removedQuestionsLabel")}</strong>
                  {item.questionsRemovedExact.join(t("readerStudio.punctuation.semicolon"))}
                </span>
              </div>
            ) : null}

            {item.questionsAddedExact.length > 0 ? (
              <div className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
                <HelpCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 leading-5">
                  <strong className="font-medium">{t("readerStudio.comparison.addedQuestionsLabel")}</strong>
                  {item.questionsAddedExact.join(t("readerStudio.punctuation.semicolon"))}
                </span>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("readerStudio.comparison.deterministicFootnote")}
      </p>
    </section>
  );
}
