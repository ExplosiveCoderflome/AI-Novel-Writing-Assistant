import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import type { BookAnalysisDetail } from "@ai-novel/shared/types/bookAnalysis";
import {
  BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
} from "@ai-novel/shared/types/bookAnalysis";
import { estimateBookAnalysisResumeBudget } from "@ai-novel/shared/utils/bookAnalysisBudget";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { shouldResumeBookAnalysisSection } from "../bookAnalysisWorkspaceViewModel";

type BudgetDialogMode = "adjust" | "resume";

const MIN_BUDGET_TOKENS = BOOK_ANALYSIS_MIN_BUDGET_TOKENS;
const MAX_BUDGET_TOKENS = BOOK_ANALYSIS_MAX_BUDGET_TOKENS;

function formatTokenCount(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "0";
  }
  return new Intl.NumberFormat(uiI18n.resolvedLanguage).format(Math.max(0, Math.round(value)));
}

function normalizeBudgetInput(value: string, allowUnlimited: boolean): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return allowUnlimited ? null : Number.NaN;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return Number.NaN;
  }
  return Math.floor(parsed);
}

function buildRecommendedResumeBudget(analysis: BookAnalysisDetail): number {
  const usedTokens = analysis.usedTokens ?? 0;
  const remainingCount = analysis.sections.filter(shouldResumeBookAnalysisSection).length;
  const completedCount = analysis.sections.filter((section) => !section.frozen).length - remainingCount;
  const startOffset = analysis.sourceRange?.startOffset;
  const endOffset = analysis.sourceRange?.endOffset;
  const effectiveChars = typeof analysis.sourceCharCount === "number" && analysis.sourceCharCount > 0
    ? analysis.sourceCharCount
    : (
      typeof startOffset === "number"
      && typeof endOffset === "number"
      && endOffset > startOffset
    )
      ? endOffset - startOffset
      : null;
  return estimateBookAnalysisResumeBudget({
    usedTokens,
    remainingSectionCount: remainingCount,
    completedSectionCount: completedCount,
    sourceCharCount: effectiveChars,
    currentStage: analysis.currentStage,
    progress: analysis.progress,
  });
}

interface BookAnalysisBudgetAdjustDialogProps {
  open: boolean;
  mode: BudgetDialogMode;
  analysis: BookAnalysisDetail;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (budgetTokens: number | null) => Promise<void>;
}

export default function BookAnalysisBudgetAdjustDialog(props: BookAnalysisBudgetAdjustDialogProps) {
  useUiTranslation("bookAnalysis");
  const {
    open,
    mode,
    analysis,
    pending,
    onOpenChange,
    onSubmit,
  } = props;
  const [budgetInput, setBudgetInput] = useState("");
  const usedTokens = analysis.usedTokens ?? 0;
  const currentBudget = analysis.budgetTokens ?? null;
  const allowUnlimited = mode === "adjust";
  const parsedBudget = normalizeBudgetInput(budgetInput, allowUnlimited);
  const recommendedResumeBudget = useMemo(() => buildRecommendedResumeBudget(analysis), [analysis]);
  const retrySectionCount = analysis.sections.filter(shouldResumeBookAnalysisSection).length;
  const frozenSectionCount = analysis.sections.filter((section) => section.frozen).length;
  const succeededSectionCount = analysis.sections.length - frozenSectionCount - retrySectionCount;
  const remainingTokens = typeof parsedBudget === "number" && Number.isFinite(parsedBudget)
    ? parsedBudget - usedTokens
    : null;
  const budgetIsFinite = typeof parsedBudget === "number" && Number.isFinite(parsedBudget);
  const hasValidBudget = parsedBudget === null || (
    budgetIsFinite &&
    parsedBudget >= MIN_BUDGET_TOKENS &&
    parsedBudget <= MAX_BUDGET_TOKENS
  );
  const canSubmit = hasValidBudget && (mode === "adjust" || budgetIsFinite) && !pending;

  useEffect(() => {
    if (!open) {
      return;
    }
    if (mode === "resume") {
      setBudgetInput(String(recommendedResumeBudget));
      return;
    }
    setBudgetInput(currentBudget ? String(currentBudget) : "");
  }, [currentBudget, mode, open, recommendedResumeBudget]);

  const handleSubmit = async () => {
    if (!canSubmit) {
      return;
    }
    await onSubmit(parsedBudget);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        title={mode === "resume" ? uiI18n.t("expandBudgetAndResume", {ns: "bookAnalysis"}) : uiI18n.t("adjustAnalysisBudget", {ns: "bookAnalysis"})}
        description={mode === "resume"
          ? uiI18n.t("resumeBudgetDescription", {ns: "bookAnalysis"})
          : uiI18n.t("adjustBudgetDescription", {ns: "bookAnalysis"})}
        className="max-w-xl"
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>{uiI18n.t("cancel", {ns: "bookAnalysis"})}</Button>
            <Button type="button" onClick={handleSubmit} disabled={!canSubmit}>
              {pending ? uiI18n.t("submitting", {ns: "bookAnalysis"}) : mode === "resume" ? uiI18n.t("expandAndResume", {ns: "bookAnalysis"}) : uiI18n.t("saveChanges", {ns: "bookAnalysis"})}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {mode === "resume" ? (
            <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-sm leading-6 text-foreground"><UiText namespace="bookAnalysis" messageKey="retrySectionScopeSummary" values={{retrySectionCount: (retrySectionCount), succeededSectionCount: (succeededSectionCount), value3: (frozenSectionCount > 0 ? uiI18n.t("frozenSectionsExcluded", {ns: "bookAnalysis", frozenSectionCount: uiTextValue((frozenSectionCount), "template")}) : "")}} /></div>
          ) : null}

          <div className="grid gap-2 rounded-md border bg-muted/20 p-3 text-sm sm:grid-cols-3">
            <div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("cumulativeUsage", {ns: "bookAnalysis"})}</div>
              <div className="mt-1 font-mono tabular-nums">{formatTokenCount(usedTokens)}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("budgetLimit", {ns: "bookAnalysis"})}</div>
              <div className="mt-1 font-mono tabular-nums">
                {currentBudget ? formatTokenCount(currentBudget) : uiI18n.t("unlimited", {ns: "bookAnalysis"})}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("remainingAfterAdjustment", {ns: "bookAnalysis"})}</div>
              <div className="mt-1 font-mono tabular-nums">
                {parsedBudget === null
                  ? uiI18n.t("unlimited", {ns: "bookAnalysis"})
                  : remainingTokens === null
                    ? "-"
                    : formatTokenCount(remainingTokens)}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="book-analysis-budget-input" className="text-sm font-medium">{uiI18n.t("newBudgetLimit", {ns: "bookAnalysis"})}</label>
              {mode === "resume" ? (
                <button
                  type="button"
                  className="text-xs text-primary underline-offset-4 hover:underline"
                  onClick={() => setBudgetInput(String(recommendedResumeBudget))}
                ><UiText namespace="bookAnalysis" messageKey="useSuggestedValue" values={{value1: (formatTokenCount(recommendedResumeBudget))}} /></button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Input
                id="book-analysis-budget-input"
                type="number"
                min={MIN_BUDGET_TOKENS}
                max={MAX_BUDGET_TOKENS}
                step={1_000}
                value={budgetInput}
                onChange={(event) => setBudgetInput(event.target.value)}
                placeholder={allowUnlimited ? uiI18n.t("leaveBlankForUnlimited", {ns: "bookAnalysis"}) : String(recommendedResumeBudget)}
                className="text-right font-mono tabular-nums"
              />
              <span className="shrink-0 text-xs text-muted-foreground">tokens</span>
            </div>
            {!hasValidBudget ? (
              <div className="text-xs text-destructive"><UiText namespace="bookAnalysis" messageKey="integerRangeError" values={{value1: (formatTokenCount(MIN_BUDGET_TOKENS)), value2: (formatTokenCount(MAX_BUDGET_TOKENS))}} /></div>
            ) : null}
            {mode === "adjust" && analysis.status === "running" ? (
              <div className="text-xs leading-5 text-muted-foreground">{uiI18n.t("lowerBudgetNotice", {ns: "bookAnalysis"})}</div>
            ) : null}
            {budgetIsFinite && remainingTokens !== null && remainingTokens < 0 ? (
              <div className="text-xs leading-5 text-warning">{uiI18n.t("budgetBelowUsageWarning", {ns: "bookAnalysis"})}</div>
            ) : null}
          </div>
        </div>
      </AppDialogContent>
    </Dialog>
  );
}
