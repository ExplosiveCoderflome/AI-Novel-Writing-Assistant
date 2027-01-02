import {humanStyleIssueLabel, humanStyleIssueHint} from "@/lib/prosePresentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { BookmarkPlus, Check, Sparkles, X } from "lucide-react";
import type { ChapterEditorCandidate } from "@ai-novel/shared/types/novel";
import {
  HUMAN_STYLE_ISSUE_TAGS,
  type HumanStyleIssueTag,
} from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";
import type { SelectedProseRange } from "../selectionRange";

export function SelectionFeedbackPanel({
  selectedRange,
  issueTags,
  feedbackNote,
  canApplyRewrite,
  isLocked,
  rewriting,
  recordingFeedback,
  applyingCandidate,
  candidates,
  activeCandidateId,
  macroAlignmentNote,
  error,
  onToggleTag,
  onFeedbackNoteChange,
  onClearSelection,
  onRequestRewrite,
  onRecordOnly,
  onSelectCandidate,
  onApplyCandidate,
  onDismissCandidates,
}: {
  selectedRange: SelectedProseRange;
  issueTags: HumanStyleIssueTag[];
  feedbackNote: string;
  canApplyRewrite: boolean;
  isLocked: boolean;
  rewriting: boolean;
  recordingFeedback: boolean;
  applyingCandidate: boolean;
  candidates: ChapterEditorCandidate[];
  activeCandidateId: string | null;
  macroAlignmentNote: string | null;
  error: string | null;
  onToggleTag: (tag: HumanStyleIssueTag) => void;
  onFeedbackNoteChange: (note: string) => void;
  onClearSelection: () => void;
  onRequestRewrite: () => void;
  onRecordOnly: (options?: { alsoAddAntiAiRule?: boolean; alsoSavePersonalMemory?: boolean }) => void;
  onSelectCandidate: (candidateId: string) => void;
  onApplyCandidate: (candidate: ChapterEditorCandidate, saveContrastPair: boolean) => void;
  onDismissCandidates: () => void;
}) {
  useUiTranslation("directorNext");
  const [saveContrastOnApply, setSaveContrastOnApply] = useState(true);
  const [alsoAddAntiAiRule, setAlsoAddAntiAiRule] = useState(false);
  const [alsoSavePersonalMemory, setAlsoSavePersonalMemory] = useState(false);
  const hasFeedbackSignal = issueTags.length > 0 || feedbackNote.trim().length > 0;
  const activeCandidate = candidates.find((item) => item.id === activeCandidateId) ?? candidates[0] ?? null;
  const busy = rewriting || recordingFeedback || applyingCandidate;
  const canRequestRewrite = !busy && hasFeedbackSignal && canApplyRewrite && !isLocked;

  return (
    <section
      aria-label={uiI18n.t("prosePassageFeedbackAndAiRewriting", {ns: "directorNext"})}
      className="space-y-2 rounded-xl border border-border/80 bg-popover/95 px-3 py-2.5 text-sm shadow-lg backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          <UiText namespace="directorNext" messageKey="proseSelectedPassageCharacters" values={{length: (selectedRange.text.trim().length)}} />
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
          disabled={busy}
          onClick={onClearSelection}
          aria-label={uiI18n.t("proseClearSelection", {ns: "directorNext"})}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      {candidates.length === 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {HUMAN_STYLE_ISSUE_TAGS.map((tag) => {
              const selected = issueTags.includes(tag.key);
              return (
                <button
                  key={tag.key}
                  type="button"
                  disabled={busy}
                  title={humanStyleIssueHint(tag)}
                  aria-pressed={selected}
                  onClick={() => onToggleTag(tag.key)}
                  className={
                    selected
                      ? "rounded-md border border-primary/50 bg-primary/10 px-2 py-1 text-xs font-medium text-primary transition-colors"
                      : "rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  }
                >
                  {humanStyleIssueLabel(tag)}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor="reader-selection-feedback-note" className="sr-only">{uiI18n.t("proseRevisionFeedbackForAi", {ns: "directorNext"})}</label>
            <input
              id="reader-selection-feedback-note"
              type="text"
              value={feedbackNote}
              disabled={busy}
              onChange={(event) => onFeedbackNoteChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && canRequestRewrite) {
                  event.preventDefault();
                  onRequestRewrite();
                }
              }}
              placeholder={uiI18n.t("proseOptionalFeedbackForExampleShowTheEmotionThrough", {ns: "directorNext"})}
              className="h-8 min-w-[200px] flex-1 rounded-lg border border-border/70 bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="sm"
                className="h-8 px-2.5 text-xs"
                disabled={!canRequestRewrite}
                title={
                  isLocked
                    ? uiI18n.t("proseUnlockThisFinalizedChapterToRewriteItOr", {ns: "directorNext"})
                    : !hasFeedbackSignal
                      ? uiI18n.t("proseChooseAnIssueTagOrWriteSomeFeedback", {ns: "directorNext"})
                      : uiI18n.t("proseGeneratePassageRewritesBasedOnYourFeedback", {ns: "directorNext"})
                }
                onClick={onRequestRewrite}
              >
                <Sparkles aria-hidden="true" className="mr-1 size-3.5" />
                {rewriting ? uiI18n.t("proseRewritingWithYourFeedback", {ns: "directorNext"}) : uiI18n.t("proseRewriteThisPassageWithAi", {ns: "directorNext"})}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                disabled={busy || !hasFeedbackSignal}
                title={uiI18n.t("proseSaveThisPassageAsAnExampleToAvoid", {ns: "directorNext"})}
                onClick={() => onRecordOnly(
                  alsoAddAntiAiRule || alsoSavePersonalMemory
                    ? { alsoAddAntiAiRule, alsoSavePersonalMemory }
                    : undefined,
                )}
              >
                <BookmarkPlus aria-hidden="true" className="mr-1 size-3.5" />
                {recordingFeedback ? uiI18n.t("proseSavingPreference", {ns: "directorNext"}) : uiI18n.t("proseRecordAsAnExampleToAvoid", {ns: "directorNext"})}
              </Button>
            </div>
          </div>

          {hasFeedbackSignal ? (
            <div className="flex flex-wrap items-center gap-3 px-0.5 text-[11px] text-muted-foreground">
              <label className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground">
                <input
                  type="checkbox"
                  checked={alsoAddAntiAiRule}
                  disabled={busy}
                  onChange={(event) => setAlsoAddAntiAiRule(event.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>{uiI18n.t("alsoAddToAntiAiRules", { ns: "chapterEditor" })}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground">
                <input
                  type="checkbox"
                  checked={alsoSavePersonalMemory}
                  disabled={busy}
                  onChange={(event) => setAlsoSavePersonalMemory(event.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>{uiI18n.t("alsoSaveToPersonalMemory", { ns: "chapterEditor" })}</span>
              </label>
            </div>
          ) : null}

          {error ? <p role="alert" className="rounded-md bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive">{error}</p> : null}

          {isLocked ? (
            <p className="text-xs text-muted-foreground">{uiI18n.t("proseThisChapterIsFinalizedAndLockedYouCan", {ns: "directorNext"})}</p>
          ) : null}
        </>
      ) : (
        <div className="space-y-3 border-t border-border/50 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {candidates.map((candidate) => {
                const selected = candidate.id === activeCandidate?.id;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    disabled={applyingCandidate}
                    onClick={() => onSelectCandidate(candidate.id)}
                    className={
                      selected
                        ? "rounded-md border border-primary/60 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                        : "rounded-md bg-background/70 px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
                    }
                  >
                    {candidate.label}
                  </button>
                );
              })}
            </div>
            <Button size="sm" variant="ghost" disabled={applyingCandidate} onClick={onDismissCandidates}>{uiI18n.t("proseKeepTheOriginal", {ns: "directorNext"})}</Button>
          </div>

          {activeCandidate ? (
            <div className="space-y-2.5">
              {activeCandidate.rationale ? (
                <p className="text-xs text-muted-foreground">{activeCandidate.rationale}</p>
              ) : null}
              {macroAlignmentNote ? (
                <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="proseContinuityNote" values={{macroAlignmentNote: (macroAlignmentNote)}} /></p>
              ) : null}
              <div className="space-y-2 bg-background/70 px-3 py-2.5 text-sm leading-7">
                <p className="text-xs line-through text-muted-foreground/80">{selectedRange.text}</p>
                <p className="whitespace-pre-wrap break-words text-foreground">{activeCandidate.content}</p>
              </div>
              {activeCandidate.riskNotes && activeCandidate.riskNotes.length > 0 ? (
                <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="proseNotes" values={{value1: (activeCandidate.riskNotes.join(uiI18n.t("proseSentenceSeparator", {ns:"directorNext"})))}} /></p>
              ) : null}
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={saveContrastOnApply}
                  disabled={applyingCandidate}
                  onChange={(event) => setSaveContrastOnApply(event.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>{uiI18n.t("proseSaveThisComparisonWithAcceptanceSoLaterWriting", {ns: "directorNext"})}</span>
              </label>
              {error ? <p role="alert" className="bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={applyingCandidate}
                  onClick={() => onApplyCandidate(activeCandidate, saveContrastOnApply)}
                >
                  <Check aria-hidden="true" className="mr-1.5 size-3.5" />
                  {applyingCandidate ? uiI18n.t("proseApplyingChanges", {ns: "directorNext"}) : uiI18n.t("proseUseThisVersion", {ns: "directorNext"})}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
