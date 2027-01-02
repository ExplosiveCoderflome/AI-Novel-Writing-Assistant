import { useEffect, useState } from "react";
import type { ChapterEditorTargetRange, QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Button } from "@/components/ui/button";
import type { FocusedReviewEvidenceLocation, FocusedReviewFocusState } from "./focusedReviewEvidence";
import { reviewTarget } from "./focusedReviewRevision";
import type { ReviewReport } from "./useChapterReview";
import type { NotebookRecord, NotebookSnapshot } from "./reviewNotebook";
import { categoryLabels, ReviewDisposition, ReviewFilters, ReviewStorageNotice } from "./ReviewProgress";

export interface FocusedReviewPanelProps {
  notebook: NotebookSnapshot;
  onProgress: (index: number, patch?: Partial<NotebookRecord["progress"][number]>) => void;
  focus: FocusedReviewFocusState;
  selection: ChapterEditorTargetRange | null;
  locked: boolean;
  instruction: string;
  onInstructionChange: (value: string) => void;
  onRun: () => void;
  isPending: boolean;
  result: (ReviewReport & { locations: FocusedReviewEvidenceLocation[] }) | null;
  error?: string | null;
  disabled?: boolean;
  stale?: boolean;
  onUseSuggestion: (index: number, instruction: string, manual: boolean) => void;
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
  focus, selection, locked, notebook, onProgress,
  onUseSuggestion,
  onLocateIssue,
}: FocusedReviewPanelProps) {
  const { t } = useUiTranslation("chapterEditor");
  const [editing, setEditing] = useState<{
    report: ReviewReport;
    index: number;
    manual: boolean;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState("open");
  const [category, setCategory] = useState("all");
  const [resumeIndex, setResumeIndex] = useState(notebook.record.current);
  const [open, setOpen] = useState(Boolean(instruction || result));
  const [expanded, setExpanded] = useState(true);
  const canRun = instruction.trim().length > 0 && !disabled && !isPending;

  useEffect(() => {
    if (result) {
      setOpen(true);
      setExpanded(true);
    }
    setEditing(null);
    setResumeIndex(notebook.record.current);
    setStatusFilter("open");
    setCategory("all");
  }, [result]);

  const visible = (result?.issues ?? []).map((issue, index) => ({ issue, index })).filter(({ issue, index }) => {
    const status = notebook.record.progress[index]?.status;
    return (category === "all" || issue.category === category)
      && (statusFilter === "all" || statusFilter === status
        || (statusFilter === "open" && (status === "pending" || status === "deferred")));
  });
  const last = visible.findIndex((item) => item.index === resumeIndex);
  if (last > 0) visible.unshift(...visible.splice(last, 1));
  const resetEditing = () => setEditing(null);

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
        <ReviewStorageNotice notebook={notebook} />
        {error ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-800">{error}</p> : null}
        {stale ? <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">{uiI18n.t("focusedReviewStale", { ns: "chapterEditor" })}</p> : null}
      </> : null}
      {open && result && expanded ? (
        <div className="space-y-3">
          <p className="break-words text-xs leading-5 text-muted-foreground">{t("focusedReviewQuestion", { request: result.request })}</p>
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
            <>
            <ReviewFilters issues={result.issues} status={statusFilter} category={category}
              onStatus={(next) => { setStatusFilter(next); resetEditing(); }}
              onCategory={(next) => { setCategory(next); resetEditing(); }} />
            {!visible.length ? <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {t("focusedReviewNoMatches")}
              <Button size="sm" variant="ghost" onClick={() => { setStatusFilter("all"); setCategory("all"); }}>
                {t("focusedReviewAll")}
              </Button>
            </div> : null}
            <div className="divide-y divide-border/60">
              {visible.map(({ issue, index }) => {
                const entry = notebook.record.progress[index];
                const editable = !stale && entry.status !== "kept" && entry.status !== "accepted";
                const location = result.locations[index];
                const target = !stale && reviewTarget(result.contentSnapshot, location, index, focus);
                const manual = !stale && selection && reviewTarget(result.contentSnapshot, location, index, focus, selection);
                const active = editing?.report === result && editing.index === index ? editing : null;
                const preview = active?.manual ? manual : target;
                const begin = (useManual: boolean) => {
                  onProgress(index);
                  setEditing({ report: result, index, manual: useManual });
                };
                const note = entry.note ?? issue.fixSuggestion;
                return (
                  <article key={`${issue.category}:${index}`} className="min-w-0 space-y-2 break-words py-3 text-xs leading-5">
                    <div className="flex flex-wrap items-center gap-2">
                      {resumeIndex === index && visible.length > 1 ? <span className="text-primary">{t("focusedReviewLast")}</span> : null}
                      <span className={`font-medium ${issueTone(issue.severity)}`}>{uiI18n.t(severityLabels[issue.severity], { ns: "chapterEditor" })}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{uiI18n.t(categoryLabels[issue.category], { ns: "chapterEditor" })}</span>
                    </div>
                    <div><span className="text-muted-foreground">{uiI18n.t("focusedReviewEvidence", { ns: "chapterEditor" })}</span> {issue.evidence}</div>
                    <div><span className="text-muted-foreground">{uiI18n.t("focusedReviewSuggestion", { ns: "chapterEditor" })}</span> {issue.fixSuggestion}</div>
                    {editable && location.status === "ambiguous" ? (
                      <p role="status" className="text-muted-foreground">
                        {target ? t("focusedReviewOccurrence", { current: focus.candidateCursor + 1, total: location.candidateRanges.length })
                          : t("focusedReviewEvidenceAmbiguous", { total: location.candidateRanges.length })}
                      </p>
                    ) : null}
                    {editable && !target && !manual && location.status !== "ambiguous" ? (
                      <p className="text-muted-foreground">{t("focusedReviewSelectText")}</p>
                    ) : null}
                    {editable ? <div className="flex flex-wrap gap-2">
                      {location.candidateRanges.length > 0 ? (
                        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => { onProgress(index); onLocateIssue(index); }}>
                          {location.status === "ambiguous" && target ? t("focusedReviewLocateNext") : t("focusedReviewLocate")}
                        </Button>
                      ) : null}
                      {!locked && target && !active ? (
                        <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => begin(false)}>
                          {t("focusedReviewUseSuggestion")}
                        </Button>
                      ) : null}
                      {!locked && manual && !active?.manual ? (
                        <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => begin(true)}>
                          {t("focusedReviewUseSelection")}
                        </Button>
                      ) : null}
                    </div> : null}
                    {active && editable && !locked ? (
                      <div className="space-y-2">
                        <p className="font-medium">{t("focusedReviewRange")}</p>
                        <blockquote aria-live="polite" className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2 py-1.5">
                          {preview ? preview.text : t("focusedReviewReselect")}
                        </blockquote>
                        <textarea
                          maxLength={800}
                          aria-label={t("focusedReviewEditInstruction")}
                          className="w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 focus-visible:ring-2 focus-visible:ring-ring"
                          value={note}
                          disabled={disabled}
                          rows={3}
                          onChange={(event) => onProgress(index, { note: event.target.value })}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <Button type="button" size="sm" disabled={disabled || !preview || !note.trim() || note.trim().length > 800}
                            onClick={() => onUseSuggestion(index, note, active.manual)}>
                            {t("focusedReviewPreview")}
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>{t("focusedReviewCancel")}</Button>
                        </div>
                      </div>
                    ) : null}
                    <ReviewDisposition status={entry.status} disabled={disabled} stale={stale}
                      onMark={(status) => { setEditing(null); onProgress(index, { status }); }} />
                  </article>
                );
              })}
            </div>
            </>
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
