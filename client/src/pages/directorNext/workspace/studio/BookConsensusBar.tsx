import { useState } from "react";
import { ChevronDown, ChevronUp, Compass, SlidersHorizontal, X } from "lucide-react";
import type {
  BookGoalChangeImpactPreview,
  ConfirmedBookUnderstanding,
} from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { localizeMessage, useTranslation } from "@/i18n";
import type { WorkspaceChapter } from "../model";

interface ParsedSegment {
  label: string | null;
  text: string;
}

interface ParsedRedLine {
  scopeLabel: string;
  isStageScoped: boolean;
  text: string;
}

function parseConsensusSegments(raw: string): ParsedSegment[] {
  return raw
    .split(/[；;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = part.match(/^([^：:]{2,12})[：:]\s*(.+)$/);
      if (match) {
        return { label: match[1].trim(), text: match[2].trim() };
      }
      return { label: null, text: part };
    });
}

function parseRedLine(
  raw: string,
  formatStage: (stageNumber: string) => string,
  wholeBookLabel: string,
): ParsedRedLine {
  const trimmed = raw.trim();
  const stageMatch = trimmed.match(/^\[stage:(?:stage-)?([^\]]+)\]\s*(.+)$/i);
  if (stageMatch) {
    const rawStage = stageMatch[1].trim();
    const numeric = rawStage.match(/\d+/)?.[0] ?? rawStage;
    return {
      scopeLabel: formatStage(numeric),
      isStageScoped: true,
      text: stageMatch[2].trim(),
    };
  }
  return {
    scopeLabel: wholeBookLabel,
    isStageScoped: false,
    text: trimmed,
  };
}

interface GoalTouchedState {
  ending: boolean;
  conflict: boolean;
  style: boolean;
  forbidden: boolean;
}

interface BookConsensusBarProps {
  preview?: boolean;
  understanding: ConfirmedBookUnderstanding | null | undefined;
  readableChapters: readonly WorkspaceChapter[];
  asOfChapter: number | "latest";
  onAsOfChapterChange: (value: number | "latest") => void;
  goalEnding: string;
  goalConflict: string;
  goalStyle: string;
  goalForbidden: string;
  onGoalEndingChange: (value: string) => void;
  onGoalConflictChange: (value: string) => void;
  onGoalStyleChange: (value: string) => void;
  onGoalForbiddenChange: (value: string) => void;
  onMarkGoalTouched: (field: keyof GoalTouchedState) => void;
  goalPreview: BookGoalChangeImpactPreview | null;
  goalPreviewPending: boolean;
  onRunGoalPreview: () => void;
}

const DEFAULT_VISIBLE_RED_LINES = 6;

/**
 * Unified editorial masthead matching ProductionFlowView:
 * - Zero grey box wedged between the title and the primary tab bar.
 * - Live story metrics sit inline beside the title; "View alignment" & "Preview goal change"
 *   open clean, bordered editorial panels on demand.
 */
export function BookConsensusBar({
  preview = false,
  understanding,
  readableChapters,
  asOfChapter,
  onAsOfChapterChange,
  goalEnding,
  goalConflict,
  goalStyle,
  goalForbidden,
  onGoalEndingChange,
  onGoalConflictChange,
  onGoalStyleChange,
  onGoalForbiddenChange,
  onMarkGoalTouched,
  goalPreview,
  goalPreviewPending,
  onRunGoalPreview,
}: BookConsensusBarProps) {
  const { t } = useTranslation("directorNext");
  const [openPanel, setOpenPanel] = useState<"none" | "consensus" | "goal_preview">("none");
  const [showAllRedLines, setShowAllRedLines] = useState(false);

  const consensusExpanded = openPanel === "consensus";
  const goalPreviewExpanded = openPanel === "goal_preview";

  const missingItems = understanding?.missingReasonUiMessages?.length
    ? understanding.missingReasonUiMessages.map((msg) => localizeMessage(msg))
    : (understanding?.missingReasons ?? []);

  const expressSegments = understanding?.whatAuthorWantsToExpress
    ? parseConsensusSegments(understanding.whatAuthorWantsToExpress)
    : [];
  const experienceSegments = understanding?.desiredReaderExperience
    ? parseConsensusSegments(understanding.desiredReaderExperience)
    : [];
  const parsedRedLines = (understanding?.absoluteForbiddenRedLines ?? []).map((rule) => (
    parseRedLine(
      rule,
      (stageNumber) => t("readerStudio.consensus.stageScopeBadge", { stage: stageNumber }),
      t("readerStudio.consensus.wholeBookScopeBadge"),
    )
  ));
  const visibleRedLines = showAllRedLines
    ? parsedRedLines
    : parsedRedLines.slice(0, DEFAULT_VISIBLE_RED_LINES);

  const hasIncompleteDomain = Boolean(
    understanding?.adoptedDomains?.some((d) => d.completeness !== "complete") || missingItems.length > 0,
  );

  const goalFieldLabel = (field: BookGoalChangeImpactPreview["changedFields"][number]["field"]) => {
    if (field === "endingDirection") return t("readerStudio.goalPreviewFieldEnding");
    if (field === "coreConflict") return t("readerStudio.goalPreviewFieldConflict");
    if (field === "forbiddenDirections") return t("readerStudio.goalPreviewFieldForbidden");
    return t("readerStudio.goalPreviewFieldStyle");
  };

  const domainDotClass = (completeness: "complete" | "partial" | "missing") => {
    if (completeness === "complete") return "bg-emerald-500";
    if (completeness === "partial") return "bg-amber-500";
    return "bg-muted-foreground/45";
  };

  return (
    <section aria-label={t("readerStudio.understandingHeading")} className="space-y-3">
      {/* Clean borderless editorial masthead matching ProductionFlowView */}
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5 pb-1">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {t("readerStudio.title")}
            </h2>
            {!preview && understanding ? (
              <span className="text-xs font-medium tabular-nums text-muted-foreground">
                {t("readerStudio.understandingPositionLine", {
                  latest: understanding.currentStoryPosition.latestWrittenChapterOrder,
                  conflicts: understanding.currentStoryPosition.openConflictCount,
                  payoffs: understanding.currentStoryPosition.pendingPayoffCount,
                })}
              </span>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("readerStudio.subtitle")}
          </p>
          {preview ? (
            <p className="pt-0.5 text-xs text-amber-700 dark:text-amber-300">
              {t("readerStudio.previewDisabled")}
            </p>
          ) : null}
        </div>

        {!preview ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={consensusExpanded ? "secondary" : "outline"}
              className="h-8 gap-1.5 px-3 text-xs font-medium"
              aria-expanded={consensusExpanded}
              onClick={() => setOpenPanel((prev) => (prev === "consensus" ? "none" : "consensus"))}
            >
              <Compass className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>
                {consensusExpanded
                  ? t("readerStudio.consensus.collapseDetails")
                  : t("readerStudio.consensus.expandDetails")}
              </span>
              {understanding ? (
                <span
                  className={`size-1.5 rounded-full ${hasIncompleteDomain ? "bg-amber-500" : "bg-emerald-500"}`}
                  aria-hidden="true"
                />
              ) : null}
              {consensusExpanded ? (
                <ChevronUp className="size-3.5 text-muted-foreground" aria-hidden="true" />
              ) : (
                <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
            </Button>

            <Button
              type="button"
              size="sm"
              variant={goalPreviewExpanded ? "secondary" : "ghost"}
              className="h-8 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              aria-expanded={goalPreviewExpanded}
              onClick={() => setOpenPanel((prev) => (prev === "goal_preview" ? "none" : "goal_preview"))}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>{t("readerStudio.consensus.goalPreviewTrigger")}</span>
            </Button>
          </div>
        ) : null}
      </header>

      {/* Quiet adopted-source & missing-detail line: subtle inline metadata, zero bulky grey bar */}
      {!preview && understanding && ((understanding.adoptedDomains?.length ?? 0) > 0 || missingItems.length > 0) ? (
        <div className="space-y-1.5">
          {understanding.adoptedDomains && understanding.adoptedDomains.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <span className="font-medium text-muted-foreground/85">
                {t("readerStudio.understandingAdoptedSources")}{t("readerStudio.punctuation.colon")}
              </span>
              {understanding.adoptedDomains.map((domain) => {
                const domainLabel = domain.domain === "creative_intent"
                  ? t("readerStudio.understandingDomainCreativeIntent")
                  : domain.domain === "world_facts"
                    ? t("readerStudio.understandingDomainWorldFacts")
                    : t("readerStudio.understandingDomainNarrativeState");
                const statusLabel = domain.completeness === "complete"
                  ? t("readerStudio.understandingStatusComplete")
                  : domain.completeness === "partial"
                    ? t("readerStudio.understandingStatusPartial")
                    : t("readerStudio.understandingStatusMissing");
                return (
                  <span
                    key={domain.domain}
                    data-domain={domain.domain}
                    data-completeness={domain.completeness}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span className={`size-1.5 rounded-full ${domainDotClass(domain.completeness)}`} aria-hidden="true" />
                    <span>{domainLabel} ({statusLabel})</span>
                  </span>
                );
              })}
            </div>
          ) : null}
          {missingItems.length > 0 ? (
            <p className="rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs leading-5 text-amber-800 dark:text-amber-200">
              <span className="font-medium">
                {t("readerStudio.understandingMissingHeading")}{t("readerStudio.punctuation.colon")}
              </span>
              {missingItems.join(t("readerStudio.punctuation.semicolon"))}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* On-Demand Editorial Book Consensus Drawer Panel */}
      {!preview && consensusExpanded ? (
        <div className="space-y-4 rounded-xl border border-border/70 bg-background p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-foreground">
                {t("readerStudio.understandingHeading")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t("readerStudio.consensus.expandedHint")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.understandingAsOfLabel")}</span>
                <Select
                  size="sm"
                  aria-label={t("readerStudio.understandingAsOfLabel")}
                  value={asOfChapter === "latest" ? "latest" : String(asOfChapter)}
                  onValueChange={(next) => {
                    onAsOfChapterChange(next === "latest" ? "latest" : Number(next));
                  }}
                  className="w-44"
                  options={[
                    { value: "latest", label: t("readerStudio.understandingAsOfLatest") },
                    ...readableChapters.map((chapter) => ({
                      value: String(chapter.order),
                      label: t("readerStudio.understandingAsOfChapter", { order: chapter.order }),
                    })),
                  ]}
                />
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7 text-muted-foreground"
                aria-label={t("readerStudio.consensus.collapseDetails")}
                onClick={() => setOpenPanel("none")}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {understanding ? (
            expressSegments.length > 0 || experienceSegments.length > 0 || parsedRedLines.length > 0 ? (
              <div className="space-y-4">
                {(expressSegments.length > 0 || experienceSegments.length > 0) ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {expressSegments.length > 0 ? (
                      <div className="space-y-2 rounded-lg bg-muted/20 p-3.5">
                        <h4 className="text-xs font-semibold text-foreground">
                          {t("readerStudio.understandingExpress")}
                        </h4>
                        <ul className="space-y-1.5 text-xs leading-5 text-foreground/85">
                          {expressSegments.map((seg, idx) => (
                            <li key={idx} className="flex gap-2">
                              <span className="mt-2 size-1 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                              <span>
                                {seg.label ? (
                                  <span className="font-medium text-foreground">
                                    {seg.label}{t("readerStudio.punctuation.colon")}
                                  </span>
                                ) : null}
                                {seg.text}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {experienceSegments.length > 0 ? (
                      <div className="space-y-2 rounded-lg bg-muted/20 p-3.5">
                        <h4 className="text-xs font-semibold text-foreground">
                          {t("readerStudio.understandingExperience")}
                        </h4>
                        <ul className="space-y-1.5 text-xs leading-5 text-foreground/85">
                          {experienceSegments.map((seg, idx) => (
                            <li key={idx} className="flex gap-2">
                              <span className="mt-2 size-1 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                              <span>
                                {seg.label ? (
                                  <span className="font-medium text-foreground">
                                    {seg.label}{t("readerStudio.punctuation.colon")}
                                  </span>
                                ) : null}
                                {seg.text}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {parsedRedLines.length > 0 ? (
                  <div className="space-y-2.5 border-t border-border/50 pt-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-foreground">
                        {t("readerStudio.understandingRedLines")}
                        <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                          ({parsedRedLines.length})
                        </span>
                      </h4>
                      {parsedRedLines.length > DEFAULT_VISIBLE_RED_LINES ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => setShowAllRedLines((prev) => !prev)}
                        >
                          {showAllRedLines
                            ? t("readerStudio.consensus.showFewerRedLines")
                            : t("readerStudio.consensus.showAllRedLines", { count: parsedRedLines.length })}
                        </Button>
                      ) : null}
                    </div>
                    <ul className="grid gap-2 sm:grid-cols-2">
                      {visibleRedLines.map((item, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 rounded-lg bg-muted/20 px-3 py-2 text-xs leading-5 text-foreground/85"
                        >
                          <span
                            className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              item.isStageScoped
                                ? "bg-amber-500/12 text-amber-800 dark:text-amber-200"
                                : "bg-background text-muted-foreground"
                            }`}
                          >
                            {item.scopeLabel}
                          </span>
                          <span className="min-w-0 break-words">{item.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t("readerStudio.understandingEmpty")}</p>
            )
          ) : null}
        </div>
      ) : null}

      {/* On-Demand Goal Change Impact Preview Panel */}
      {!preview && goalPreviewExpanded ? (
        <div className="space-y-3.5 rounded-xl border border-border/70 bg-background p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3 border-b border-border/50 pb-3">
            <div className="space-y-0.5">
              <h4 className="text-sm font-semibold text-foreground">{t("readerStudio.goalPreviewHeading")}</h4>
              <p className="text-xs leading-5 text-muted-foreground">{t("readerStudio.goalPreviewIntro")}</p>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7 shrink-0 text-muted-foreground"
              aria-label={t("readerStudio.studioModes.cancelAction")}
              onClick={() => setOpenPanel("none")}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.goalPreviewEndingLabel")}</span>
              <input
                value={goalEnding}
                onChange={(event) => {
                  onGoalEndingChange(event.target.value);
                  onMarkGoalTouched("ending");
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.goalPreviewConflictLabel")}</span>
              <input
                value={goalConflict}
                onChange={(event) => {
                  onGoalConflictChange(event.target.value);
                  onMarkGoalTouched("conflict");
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">
              <span>{t("readerStudio.goalPreviewStyleLabel")}</span>
              <input
                value={goalStyle}
                onChange={(event) => {
                  onGoalStyleChange(event.target.value);
                  onMarkGoalTouched("style");
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">
              <span>{t("readerStudio.goalPreviewForbiddenLabel")}</span>
              <textarea
                value={goalForbidden}
                onChange={(event) => {
                  onGoalForbiddenChange(event.target.value);
                  onMarkGoalTouched("forbidden");
                }}
                rows={2}
                className="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setOpenPanel("none")}
            >
              {t("readerStudio.studioModes.cancelAction")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={goalPreviewPending}
              onClick={onRunGoalPreview}
            >
              {goalPreviewPending ? t("readerStudio.goalPreviewRunning") : t("readerStudio.goalPreviewAction")}
            </Button>
          </div>

          {goalPreview ? (
            <div className="space-y-2.5 rounded-lg bg-muted/25 p-3.5 text-xs leading-5 text-foreground/90">
              <p className="font-medium text-foreground">{localizeMessage(goalPreview.impactSummaryUiMessage)}</p>
              {goalPreview.changedFields.length > 0 ? (
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground">{t("readerStudio.goalPreviewChangedHeading")}</p>
                  {goalPreview.changedFields.map((field) => (
                    <p key={field.field}>
                      {goalFieldLabel(field.field)}{t("readerStudio.punctuation.colon")}
                      {field.before || t("readerStudio.goalPreviewEmptyValue")}
                      {" → "}
                      {field.after || t("readerStudio.goalPreviewEmptyValue")}
                    </p>
                  ))}
                </div>
              ) : null}
              {goalPreview.affectedWrittenChapters.length > 0 ? (
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground">{t("readerStudio.goalPreviewAffectedHeading")}</p>
                  {goalPreview.affectedWrittenChapters.map((chapter) => (
                    <p key={chapter.chapterId}>
                      {t("readerStudio.goalPreviewChapterLine", { order: chapter.chapterOrder, title: chapter.chapterTitle })}
                      {t("readerStudio.punctuation.colon")}
                      {localizeMessage(chapter.reasonUiMessage)}
                    </p>
                  ))}
                </div>
              ) : null}
              {goalPreview.affectedPayoffs.length > 0 ? (
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground">{t("readerStudio.goalPreviewPayoffHeading")}</p>
                  {goalPreview.affectedPayoffs.map((payoff) => (
                    <p key={payoff.id}>{localizeMessage(payoff.reasonUiMessage)}</p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
