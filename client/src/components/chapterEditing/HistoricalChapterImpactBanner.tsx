import { AlertTriangle, GitBranch, Sparkles, X } from "lucide-react";
import type { ThreeLayerChapterChangeImpactReport } from "@ai-novel/shared/types/novel/storyReadScope";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import {
  buildHistoricalImpactBookEditPrompt,
  buildHistoricalImpactBranchingPrefill,
  filterEvidenceAnchoredImpact,
} from "@/lib/chapterChangeImpact/changeImpactHandoff";

export interface HistoricalChapterImpactBannerProps {
  report: ThreeLayerChapterChangeImpactReport | null;
  chapterTitle: string;
  onDismiss: () => void;
  onHandoffToBookEdit?: (prompt: string) => void;
  onHandoffToStoryBranching?: (request: { forkAfterChapterOrder: number; authorQuestion: string }) => void;
}

export function HistoricalChapterImpactBanner({
  report,
  chapterTitle,
  onDismiss,
  onHandoffToBookEdit,
  onHandoffToStoryBranching,
}: HistoricalChapterImpactBannerProps) {
  const { t, i18n } = useTranslation("chapterEditor");
  if (!report) return null;

  const filtered = filterEvidenceAnchoredImpact(report);
  const locale: "zh-CN" | "en" = i18n.resolvedLanguage === "en" ? "en" : "zh-CN";
  const hasInvalidation = filtered.invalidationOrders.length > 0;
  const hasConflicts = filtered.factualConflicts.length > 0;
  const hasMotivations = filtered.motivationReviews.length > 0;

  if (!hasInvalidation && !hasConflicts && !hasMotivations) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="historical-chapter-impact-banner"
      className="shrink-0 space-y-2.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-950 dark:text-amber-100"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
            <span>
              {t("historicalImpact.heading", { order: report.sourceChapterOrder })}
            </span>
          </div>
          <p className="leading-5 text-amber-900/85 dark:text-amber-100/85">
            {t("historicalImpact.safetyNote")}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0 text-amber-900/70 hover:text-amber-950 dark:text-amber-200"
          aria-label={t("historicalImpact.ignoreAction")}
          onClick={onDismiss}
        >
          <X aria-hidden="true" className="size-3.5" />
        </Button>
      </div>

      {hasInvalidation && filtered.invalidationMinOrder !== null && filtered.invalidationMaxOrder !== null ? (
        <p className="leading-5 text-amber-900/90 dark:text-amber-100/90">
          <span className="font-medium">{t("historicalImpact.invalidationLabel")}</span>
          {t("historicalImpact.invalidationRange", {
            from: filtered.invalidationMinOrder,
            to: filtered.invalidationMaxOrder,
            count: filtered.invalidationOrders.length,
          })}
        </p>
      ) : null}

      {hasConflicts ? (
        <div className="space-y-1.5">
          <p className="font-medium">
            {t("historicalImpact.conflictsHeading", { count: filtered.factualConflicts.length })}
          </p>
          <ul className="space-y-1.5 pl-4 list-disc">
            {filtered.factualConflicts.slice(0, 4).map((item, idx) => (
              <li key={`${item.chapterId}-${item.matchedTerm}-${idx}`} className="leading-5">
                <span className="font-medium">
                  {t("historicalImpact.conflictChapter", {
                    order: item.chapterOrder,
                    title: item.chapterTitle,
                    term: item.matchedTerm,
                  })}
                </span>
                <span className="ml-1 text-amber-900/75 dark:text-amber-200/80">
                  {t("historicalImpact.conflictOffset", {
                    start: item.startOffset,
                    end: item.endOffset,
                  })}
                </span>
                <span className="block text-amber-900/85 dark:text-amber-100/85">
                  {t("historicalImpact.conflictQuote", { quote: item.sourceQuote })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {hasMotivations ? (
        <div className="space-y-1.5">
          <p className="font-medium">
            {t("historicalImpact.motivationsHeading", { count: filtered.motivationReviews.length })}
          </p>
          <ul className="space-y-1 pl-4 list-disc">
            {filtered.motivationReviews.slice(0, 4).map((item, idx) => (
              <li key={`${item.chapterId}-${idx}`} className="leading-5">
                <span className="font-medium">
                  {t("historicalImpact.motivationChapter", {
                    order: item.chapterOrder,
                    title: item.chapterTitle,
                  })}
                </span>
                <span className="ml-1.5 rounded bg-amber-600/15 px-1.5 py-0.5 text-[11px] font-medium">
                  {t("historicalImpact.needsReviewBadge")}
                </span>
                <span className="ml-1.5 text-amber-900/85 dark:text-amber-100/85">
                  {item.reason}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {onHandoffToBookEdit ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 border-amber-500/40 bg-background/80 px-2.5 text-xs"
            onClick={() => onHandoffToBookEdit(buildHistoricalImpactBookEditPrompt(report, chapterTitle, locale))}
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            <span>{t("historicalImpact.handoffBookEditAction")}</span>
          </Button>
        ) : null}
        {onHandoffToStoryBranching ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 border-amber-500/40 bg-background/80 px-2.5 text-xs"
            onClick={() => onHandoffToStoryBranching(buildHistoricalImpactBranchingPrefill(report, chapterTitle, locale))}
          >
            <GitBranch aria-hidden="true" className="size-3.5" />
            <span>{t("historicalImpact.handoffBranchingAction")}</span>
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-amber-900/80 dark:text-amber-200"
          onClick={onDismiss}
        >
          {t("historicalImpact.ignoreAction")}
        </Button>
      </div>
    </div>
  );
}
