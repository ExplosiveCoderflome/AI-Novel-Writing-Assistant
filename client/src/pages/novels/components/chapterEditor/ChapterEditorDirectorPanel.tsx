import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, presentUiFeedback } from "@/i18n";
import { useState } from "react";
import type { ChapterEditorCandidate, ChapterEditorWorkspaceResponse } from "@ai-novel/shared/types/novel";
import type { ChapterEditorDiffChange } from "@ai-novel/shared/types/chapterEditor/document";
import type { NovelHumanStyleFeedbackSummary } from "@ai-novel/shared/types/styleEngine";
import { BookMarked, Loader2, PanelRightClose } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BookFeedbackRulesDrawer } from "@/pages/directorNext/workspace/editing/BookFeedbackRulesDrawer";
import type { ChapterEditorSessionState } from "./chapterEditorTypes";
import { ChapterEditorActions, type ChapterEditorActionsProps } from "./assistant";
import FocusedReviewPanel, { type FocusedReviewResult } from "./assistant/FocusedReviewPanel";
import { CandidateLoadingState } from "./CandidateLoadingState";

interface ChapterEditorDirectorPanelProps extends ChapterEditorActionsProps {
  novelId?: string;
  workspace: ChapterEditorWorkspaceResponse | null;
  workspaceStatus: "loading" | "ready" | "error";
  session: ChapterEditorSessionState;
  activeCandidate: ChapterEditorCandidate | null;
  diffChanges: ChapterEditorDiffChange[];
  selectedDiffChangeIds: ReadonlySet<string>;
  reviewError?: string | null;
  hasSelectedChanges: boolean;
  isApplying: boolean;
  humanFeedbackSummary?: NovelHumanStyleFeedbackSummary | null;
  removingFeedbackPattern?: string | null;
  saveContrastOnAccept?: boolean;
  onSaveContrastOnAcceptChange?: (checked: boolean) => void;
  onRemoveFeedbackPair?: (aiPattern: string) => void;
  focusedReviewInstruction: string;
  onFocusedReviewInstructionChange: (value: string) => void;
  onRunFocusedReview: () => void;
  focusedReviewResult: FocusedReviewResult | null;
  focusedReviewError?: string | null;
  focusedReviewStale?: boolean;
  isFocusedReviewing: boolean;
  onUseFocusedReviewSuggestion: (issue: import("@ai-novel/shared/types/novel").ReviewIssue) => void;
  onLocateFocusedReviewIssue: (index: number) => void;
  onSelectCandidate: (candidateId: string) => void;
  onToggleDiffChange: (changeId: string) => void;
  onSelectAllChanges: (selected: boolean) => void;
  onChangeViewMode: (mode: "inline" | "block") => void;
  onAccept: () => void;
  onReject: () => void;
  onRegenerate: () => void;
  onCollapse?: () => void;
  safeRewriteNode?: import("react").ReactNode;
}

export default function ChapterEditorDirectorPanel(props: ChapterEditorDirectorPanelProps) {
  const { t } = useUiTranslation(["chapterEditor", "directorNext"]);
  const { session, activeCandidate, diffChanges, selectedDiffChangeIds, reviewError, hasSelectedChanges, isApplying,
    humanFeedbackSummary, removingFeedbackPattern = null, saveContrastOnAccept = false, onSaveContrastOnAcceptChange, onRemoveFeedbackPair,
    onSelectCandidate, onToggleDiffChange, onSelectAllChanges, onChangeViewMode, onAccept, onReject, onRegenerate, isGenerating, safeRewriteNode } = props;
  const [showBookFeedback, setShowBookFeedback] = useState(false);
  const [panelTab, setPanelTab] = useState<"polish" | "safe_rewrite">("polish");
  const isIdle = session.status === "idle";
  const effectivePanelTab = isIdle && safeRewriteNode ? panelTab : "polish";
  const selectedDiffCount = diffChanges.filter(change => selectedDiffChangeIds.has(change.id)).length;
  return (
    <div className="flex min-h-0 flex-col overflow-hidden bg-muted/10 xl:h-full">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border/50 px-3.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <span>{uiI18n.t("aiRevisionAndContinuation", {ns: "chapterEditor"})}</span>
          {session.status === "loading" ? (
            <Loader2 className="size-3.5 text-primary motion-safe:animate-spin" aria-hidden="true" />
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {!isIdle ? <>
            <Button size="sm" variant={session.viewMode === "block" ? "secondary" : "ghost"} className="h-7 px-2 text-xs" disabled={session.status === "loading"} onClick={() => onChangeViewMode("block")}>{uiI18n.t("paragraphComparison", {ns: "chapterEditor"})}</Button>
            <Button size="sm" variant={session.viewMode === "inline" ? "secondary" : "ghost"} className="h-7 px-2 text-xs" disabled={session.status === "loading"} onClick={() => onChangeViewMode("inline")}>{uiI18n.t("detailMarkers", {ns: "chapterEditor"})}</Button>
          </> : null}
          {props.onCollapse ? (
            <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-foreground" title={uiI18n.t("collapseRightPanel", {ns: "chapterEditor"})} onClick={props.onCollapse}>
              <PanelRightClose className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {isIdle && safeRewriteNode ? (
          <div
            role="tablist"
            aria-label={t("panelModeTabsLabel", { ns: "chapterEditor" })}
            className="grid grid-cols-2 rounded-md bg-muted/60 p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectivePanelTab === "polish"}
              onClick={() => setPanelTab("polish")}
              className={`h-7 rounded px-2 font-medium transition-colors duration-150 ${
                effectivePanelTab === "polish"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("panelTabPolish", { ns: "chapterEditor" })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectivePanelTab === "safe_rewrite"}
              onClick={() => setPanelTab("safe_rewrite")}
              className={`h-7 rounded px-2 font-medium transition-colors duration-150 ${
                effectivePanelTab === "safe_rewrite"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("panelTabSafeRewrite", { ns: "chapterEditor" })}
            </button>
          </div>
        ) : null}
        {isIdle && safeRewriteNode ? (
          <div
            hidden={effectivePanelTab !== "safe_rewrite"}
            className={effectivePanelTab === "safe_rewrite" ? undefined : "hidden"}
          >
            {safeRewriteNode}
          </div>
        ) : null}
        {isIdle && effectivePanelTab === "polish" ? <>
          {props.workspaceStatus === "loading" ? <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("analyzingChapterIssues", {ns: "chapterEditor"})}</p> : null}
          <ChapterEditorActions {...props} />
          <FocusedReviewPanel
            instruction={props.focusedReviewInstruction}
            onInstructionChange={props.onFocusedReviewInstructionChange}
            onRun={props.onRunFocusedReview}
            isPending={props.isFocusedReviewing}
            result={props.focusedReviewResult}
            error={props.focusedReviewError}
            stale={props.focusedReviewStale}
            disabled={isGenerating || !isIdle}
            onUseSuggestion={props.onUseFocusedReviewSuggestion}
            onLocateIssue={props.onLocateFocusedReviewIssue}
          />
          {humanFeedbackSummary && humanFeedbackSummary.contrastPairs.length > 0 ? (
            <div className="space-y-2 border-t border-border/50 pt-3">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={() => setShowBookFeedback((open) => !open)}
              >
                <BookMarked aria-hidden="true" className="mr-1.5 size-3.5" />
                {t("proseWritingPreferences386777", { ns: "directorNext", count: humanFeedbackSummary.contrastPairs.length })}
              </Button>
              {showBookFeedback && onRemoveFeedbackPair ? (
                <BookFeedbackRulesDrawer
                  novelId={props.novelId}
                  summary={humanFeedbackSummary}
                  removingPattern={removingFeedbackPattern}
                  onRemove={onRemoveFeedbackPair}
                />
              ) : null}
            </div>
          ) : null}
        </> : null}
        {session.status === "loading" ? (
          <CandidateLoadingState description={uiI18n.t("generatingCandidatesWithContext", {ns: "chapterEditor"})} />
        ) : null}

        {session.status === "error" ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
            {session.errorMessage ? presentUiFeedback(session.errorMessage) : uiI18n.t("candidateGenerationFailed", {ns: "chapterEditor"})}
          </div>
        ) : null}

        {session.status === "ready" && activeCandidate ? (
          <>
            <div className="rounded-xl bg-muted/10 p-4">
              <div className="text-sm font-medium text-foreground">
                {session.mode === "continuation" ? uiI18n.t("aiContinuationDirection", {ns: "chapterEditor"}) : uiI18n.t("aiUnderstoodRevisionGoal", {ns: "chapterEditor"})}
              </div>
              {session.mode === "continuation" ? (
                <div className="mt-3 text-sm leading-6 text-muted-foreground"><UiText namespace="chapterEditor" messageKey="aPassageOfWillBeInsertedAtTheCursor" values={{value1: (session.continuationOperation === "continue" ? uiI18n.t("naturalContinuation", {ns: "chapterEditor"}) : session.continuationOperation ? uiI18n.t(`presentation.cursorOperations.${session.continuationOperation}`, {ns:"chapterEditor"}) : uiI18n.t("continuation", {ns: "chapterEditor"}))}} /></div>
              ) : (
                <div className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                  <div><UiText namespace="chapterEditor" messageKey="editGoalLabel" values={{editGoal: (session.resolvedIntent?.editGoal)}} /></div>
                  <div><UiText namespace="chapterEditor" messageKey="toneShiftLabel" values={{toneShift: (session.resolvedIntent?.toneShift)}} /></div>
                  <div><UiText namespace="chapterEditor" messageKey="paceAdjustmentLabel" values={{paceAdjustment: (session.resolvedIntent?.paceAdjustment)}} /></div>
                  <div><UiText namespace="chapterEditor" messageKey="conflictAdjustmentLabel" values={{conflictAdjustment: (session.resolvedIntent?.conflictAdjustment)}} /></div>
                  <div><UiText namespace="chapterEditor" messageKey="emotionAdjustmentLabel" values={{emotionAdjustment: (session.resolvedIntent?.emotionAdjustment)}} /></div>
                  <div><UiText namespace="chapterEditor" messageKey="reasoningSummaryLabel" values={{reasoningSummary: (session.resolvedIntent?.reasoningSummary)}} /></div>
                </div>
              )}
              {session.macroAlignmentNote ? (
                <div className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50/90 p-3 text-sm leading-6 text-emerald-900"><UiText namespace="chapterEditor" messageKey="macroAlignmentNote" values={{macroAlignmentNote: (session.macroAlignmentNote)}} /></div>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
              {session.candidates?.map((candidate) => (
                <Button
                  key={candidate.id}
                  size="sm"
                  variant={candidate.id === session.activeCandidateId ? "default" : "outline"}
                  onClick={() => onSelectCandidate(candidate.id)}
                >
                  {candidate.label}
                </Button>
              ))}
            </div>

            <div className="space-y-2 rounded-xl bg-muted/10 p-4">
              <div className="text-sm font-medium text-foreground">{activeCandidate.label}</div>
              {activeCandidate.summary ? (
                <div className="text-sm leading-6 text-muted-foreground">{activeCandidate.summary}</div>
              ) : null}
              {activeCandidate.rationale ? (
                <div className="text-sm leading-6 text-foreground/80"><UiText namespace="chapterEditor" messageKey="changeRationale" values={{rationale: (activeCandidate.rationale)}} /></div>
              ) : null}
              {activeCandidate.riskNotes && activeCandidate.riskNotes.length > 0 ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3 text-sm leading-6 text-amber-900"><UiText namespace="chapterEditor" messageKey="riskNotes" values={{value1: (activeCandidate.riskNotes.join(t("riskNoteSeparator")))}} /></div>
              ) : null}
            </div>
            {reviewError ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-900">
                {reviewError}
              </div>
            ) : null}
            <div className="space-y-3 rounded-xl bg-muted/10 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("selectChangesToApply", {ns: "chapterEditor"})}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {diffChanges.length > 0
                      ? uiI18n.t("selectedDiffCount", {ns: "chapterEditor", selectedDiffCount: uiTextValue((selectedDiffCount), "template"), length: uiTextValue((diffChanges.length), "template")})
                      : uiI18n.t("noApplicableDiffs", {ns: "chapterEditor"})}
                  </div>
                </div>
                {diffChanges.length > 0 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onSelectAllChanges(selectedDiffCount !== diffChanges.length)}
                  >
                    {selectedDiffCount === diffChanges.length ? uiI18n.t("deselectAll", {ns: "chapterEditor"}) : uiI18n.t("selectAll", {ns: "chapterEditor"})}
                  </Button>
                ) : null}
              </div>
              {diffChanges.length > 0 ? (
                <div className="space-y-2">
                  {diffChanges.map((change, index) => {
                    const checked = selectedDiffChangeIds.has(change.id);
                    const before = change.originalText.trim() || uiI18n.t("presentation.newContent", {ns: "chapterEditor"});
                    const after = change.candidateText.trim() || uiI18n.t("presentation.deletedContent", {ns: "chapterEditor"});
                    return (
                      <label
                        key={change.id}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 transition-colors ${checked ? "bg-emerald-50/80" : "bg-background/60 opacity-70"}`}
                      >
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-emerald-600"
                          checked={checked}
                          onChange={() => onToggleDiffChange(change.id)}
                        />
                        <span className="min-w-0 flex-1 text-xs leading-5">
                          <span className="font-medium text-foreground"><UiText namespace="chapterEditor" messageKey="changes" values={{value1: (index + 1), value2: (change.kind === "replace" ? uiI18n.t("replaceKind", {ns: "chapterEditor"}) : change.kind === "insert" ? uiI18n.t("insertKind", {ns: "chapterEditor"}) : uiI18n.t("delete", {ns: "chapterEditor"}))}} /></span>
                          <span className="mt-1 block break-words text-rose-800 line-through">{before}</span>
                          <span className="mt-1 block break-words text-emerald-800">{after}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
      {!isIdle ? (
      <div className="shrink-0 space-y-2.5 border-t border-border/70 px-4 py-3.5">
        {session.status === "ready" && session.mode === "revision" && session.targetRange?.text?.trim() && onSaveContrastOnAcceptChange ? (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={saveContrastOnAccept}
              disabled={isApplying}
              onChange={(event) => onSaveContrastOnAcceptChange(event.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            <span>{t("saveRevisionExample")}</span>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" variant="outline" onClick={onReject} disabled={isIdle || session.status === "loading" || isApplying}>{uiI18n.t("rejectAll", {ns: "chapterEditor"})}</Button>
          <Button size="sm" variant="outline" onClick={onRegenerate} disabled={isIdle || session.status === "loading" || isApplying}>{uiI18n.t("regenerate", {ns: "chapterEditor"})}</Button>
          <Button size="sm" onClick={onAccept} disabled={session.status !== "ready" || !activeCandidate || isApplying || selectedDiffCount === 0 || !hasSelectedChanges}>
            {isApplying ? uiI18n.t("savingEllipsis", {ns: "chapterEditor"}) : session.mode === "continuation" ? (selectedDiffCount === diffChanges.length ? uiI18n.t("insertIntoManuscript", {ns: "chapterEditor"}) : uiI18n.t("insertSelected", {ns: "chapterEditor"})) : selectedDiffCount === diffChanges.length ? uiI18n.t("acceptAll", {ns: "chapterEditor"}) : uiI18n.t("acceptSelected", {ns: "chapterEditor"})}
          </Button>
        </div>
      </div>
      ) : null}
    </div>
  );
}
