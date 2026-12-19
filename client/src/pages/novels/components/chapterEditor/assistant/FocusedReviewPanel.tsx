import { useEffect, useState } from "react";
import type { QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Button } from "@/components/ui/button";
import type { FocusedReviewEvidenceLocation } from "./focusedReviewEvidence";

export interface FocusedReviewResult {
  score: QualityScore;
  issues: ReviewIssue[];
  contentSnapshot: string;
  locations: FocusedReviewEvidenceLocation[];
}

interface Props {
  instruction: string;
  onInstructionChange: (value: string) => void;
  onRun: () => void;
  isPending: boolean;
  result: FocusedReviewResult | null;
  error?: string | null;
  disabled?: boolean;
  stale?: boolean;
  onUseSuggestion: (issue: ReviewIssue) => void;
  onLocateIssue: (index: number) => void;
}

const scoreKeys: Array<keyof QualityScore> = ["overall", "coherence", "repetition", "pacing", "voice", "engagement"];
const scoreLabels = {
  overall: "focusedReviewScoreOverall",
  coherence: "focusedReviewScoreCoherence",
  repetition: "focusedReviewScoreRepetition",
  pacing: "focusedReviewScorePacing",
  voice: "focusedReviewScoreVoice",
  engagement: "focusedReviewScoreEngagement",
} as const;
const severityLabels = {
  low: "focusedReviewSeverityLow",
  medium: "focusedReviewSeverityMedium",
  high: "focusedReviewSeverityHigh",
  critical: "focusedReviewSeverityCritical",
} as const;
const categoryLabels = {
  coherence: "focusedReviewCategoryCoherence",
  repetition: "focusedReviewCategoryRepetition",
  pacing: "focusedReviewCategoryPacing",
  voice: "focusedReviewCategoryVoice",
  engagement: "focusedReviewCategoryEngagement",
  logic: "focusedReviewCategoryLogic",
} as const;

function issueTone(severity: ReviewIssue["severity"]): string {
  if (severity === "critical" || severity === "high") return "text-rose-700";
  if (severity === "medium") return "text-amber-700";
  return "text-muted-foreground";
}

export default function FocusedReviewPanel({
  instruction,
  onInstructionChange,
  onRun,
  isPending,
  result,
  error,
  disabled = false,
  stale = false,
  onUseSuggestion,
  onLocateIssue,
}: Props) {
  useUiTranslation("chapterEditor");
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const canRun = instruction.trim().length > 0 && !disabled && !isPending;

  useEffect(() => {
    if (result) setOpen(true);
  }, [result]);

  return (
    <section className="space-y-3 border-t border-border/50 pt-4" aria-label={uiI18n.t("focusedReviewTitle", { ns: "chapterEditor" })}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-foreground">{uiI18n.t("focusedReviewTitle", { ns: "chapterEditor" })}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("focusedReviewHint", { ns: "chapterEditor" })}</p>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={() => setOpen((value) => !value)}>
          {open ? uiI18n.t("focusedReviewClose", { ns: "chapterEditor" }) : uiI18n.t("focusedReviewOpen", { ns: "chapterEditor" })}
        </Button>
      </div>
      {open ? <>
        <textarea
          value={instruction}
          disabled={disabled || isPending}
          maxLength={800}
          rows={3}
          onChange={(event) => onInstructionChange(event.target.value)}
          placeholder={uiI18n.t("focusedReviewPlaceholder", { ns: "chapterEditor" })}
          aria-label={uiI18n.t("focusedReviewTitle", { ns: "chapterEditor" })}
          className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-xs leading-5 outline-none focus:border-primary/60 focus:ring-2 focus:ring-ring/25"
        />
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] leading-4 text-muted-foreground">{uiI18n.t("focusedReviewAuthorDecides", { ns: "chapterEditor" })}</p>
          <Button type="button" size="sm" disabled={!canRun} onClick={onRun}>
            {isPending ? uiI18n.t("focusedReviewRunning", { ns: "chapterEditor" }) : uiI18n.t("focusedReviewRun", { ns: "chapterEditor" })}
          </Button>
        </div>
        {error ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-800">{error}</p> : null}
        {stale ? <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">{uiI18n.t("focusedReviewStale", { ns: "chapterEditor" })}</p> : null}
      </> : null}
      {open && result && expanded ? (
        <div className="space-y-3 rounded-xl bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-foreground">{uiI18n.t("focusedReviewResultTitle", { ns: "chapterEditor" })}</span>
            {scoreKeys.map((key) => (
              <span key={key} className="rounded bg-background px-2 py-1 text-muted-foreground">
                {uiI18n.t(scoreLabels[key], { ns: "chapterEditor" })} {uiTextValue((result.score[key]), "template")}
              </span>
            ))}
          </div>
          {result.issues.length === 0 ? (
            <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("focusedReviewNoIssue", { ns: "chapterEditor" })}</p>
          ) : (
            <div className="space-y-2">
              {result.issues.map((issue, index) => {
                const location = result.locations[index];
                const candidateLabels = location?.candidateParagraphIndices.map((paragraphIndex) => `P${paragraphIndex + 1}`).join("、");
                return (
                  <article key={`${issue.category}:${index}`} className="space-y-2 rounded-lg bg-background/80 px-3 py-2.5 text-xs leading-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`font-medium ${issueTone(issue.severity)}`}>{uiI18n.t(severityLabels[issue.severity], { ns: "chapterEditor" })}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{uiI18n.t(categoryLabels[issue.category], { ns: "chapterEditor" })}</span>
                    </div>
                    <div><span className="text-muted-foreground">{uiI18n.t("focusedReviewEvidence", { ns: "chapterEditor" })}</span> {issue.evidence}</div>
                    <div><span className="text-muted-foreground">{uiI18n.t("focusedReviewSuggestion", { ns: "chapterEditor" })}</span> {issue.fixSuggestion}</div>
                    {location?.status === "ambiguous" ? <p className="text-[11px] text-amber-700">{uiI18n.t("focusedReviewEvidenceAmbiguous", { ns: "chapterEditor", candidates: candidateLabels ?? "" })}</p> : null}
                    {location?.status === "missing" ? <p className="text-[11px] text-amber-700">{uiI18n.t("focusedReviewEvidenceMissing", { ns: "chapterEditor" })}</p> : null}
                    {location?.status === "unavailable" ? <p className="text-[11px] text-muted-foreground">{uiI18n.t("focusedReviewEvidenceUnavailable", { ns: "chapterEditor" })}</p> : null}
                    <div className="flex flex-wrap gap-2">
                      {location && location.status !== "missing" && location.status !== "unavailable" ? (
                        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={disabled || stale} onClick={() => onLocateIssue(index)}>
                          {location.status === "ambiguous" ? uiI18n.t("focusedReviewLocateNext", { ns: "chapterEditor" }) : uiI18n.t("focusedReviewLocate", { ns: "chapterEditor" })}
                        </Button>
                      ) : null}
                      <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => onUseSuggestion(issue)}>
                        {uiI18n.t("focusedReviewUseSuggestion", { ns: "chapterEditor" })}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
      {open && result ? (
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setExpanded((value) => !value)}>
          {expanded ? uiI18n.t("focusedReviewCollapse", { ns: "chapterEditor" }) : uiI18n.t("focusedReviewExpand", { ns: "chapterEditor" })}
        </Button>
      ) : null}
    </section>
  );
}
