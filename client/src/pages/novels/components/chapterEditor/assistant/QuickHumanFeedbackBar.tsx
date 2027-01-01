import {humanStyleIssueLabel, humanStyleIssueHint} from "@/lib/prosePresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useState } from "react";
import { HUMAN_STYLE_ISSUE_TAGS, type HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";

export interface QuickHumanFeedbackPayload {
  issueTags: HumanStyleIssueTag[];
  feedbackNote?: string;
  mode: "rewrite" | "record";
  alsoAddAntiAiRule?: boolean;
  alsoSavePersonalMemory?: boolean;
}

export function QuickHumanFeedbackBar({
  disabled = false,
  onInstruction,
  onFeedback,
}: {
  disabled?: boolean;
  onInstruction?: (instruction: string) => void;
  onFeedback?: (input: QuickHumanFeedbackPayload) => void;
}) {
  useUiTranslation("chapterEditor");
  const [tags, setTags] = useState<HumanStyleIssueTag[]>([]);
  const [note, setNote] = useState("");
  const [alsoAddAntiAiRule, setAlsoAddAntiAiRule] = useState(false);
  const [alsoSavePersonalMemory, setAlsoSavePersonalMemory] = useState(false);
  const trimmedNote = note.trim();
  const hasSignal = tags.length > 0 || trimmedNote.length > 0;

  function buildPayload(mode: "rewrite" | "record"): QuickHumanFeedbackPayload {
    return {
      issueTags: tags,
      feedbackNote: trimmedNote || undefined,
      mode,
      ...(alsoAddAntiAiRule ? { alsoAddAntiAiRule: true } : {}),
      ...(alsoSavePersonalMemory ? { alsoSavePersonalMemory: true } : {}),
    };
  }

  function handleRewrite() {
    if (!hasSignal) return;
    if (tags.length === 0 && trimmedNote && !alsoAddAntiAiRule && !alsoSavePersonalMemory && onInstruction) {
      onInstruction(trimmedNote);
      return;
    }
    onFeedback?.(buildPayload("rewrite"));
  }

  return (
    <div className="space-y-2 border-t border-border/60 px-2 pb-1.5 pt-2">
      {onFeedback ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[11px] text-muted-foreground">{uiI18n.t("proseWritingIssues", {ns: "chapterEditor"})}</span>
          {HUMAN_STYLE_ISSUE_TAGS.map((tag) => {
            const active = tags.includes(tag.key);
            return (
              <button
                key={tag.key}
                type="button"
                disabled={disabled}
                title={humanStyleIssueHint(tag)}
                onClick={() => setTags((prev) => (prev.includes(tag.key) ? prev.filter((item) => item !== tag.key) : [...prev, tag.key]))}
                className={
                  active
                    ? "rounded-full border border-primary/60 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary"
                    : "rounded-full bg-muted/60 px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                }
              >
                {humanStyleIssueLabel(tag)}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          value={note}
          disabled={disabled}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && hasSignal && !disabled) {
              event.preventDefault();
              handleRewrite();
            }
          }}
          placeholder={uiI18n.t("proseWriteARevisionRequestOrChooseIssueTags", {ns: "chapterEditor"})}
          aria-label={uiI18n.t("proseRevisionRequestOrWritingIssueFeedback", {ns: "chapterEditor"})}
          maxLength={400}
          className="h-8 min-w-0 flex-1 rounded-full border border-input bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-ring/30"
        />
        {onFeedback ? (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || !hasSignal}
            onClick={() => onFeedback(buildPayload("record"))}
          >{uiI18n.t("proseSaveAsAnExampleToAvoid", {ns: "chapterEditor"})}</Button>
        ) : null}
        <Button size="sm" disabled={disabled || !hasSignal} onClick={handleRewrite}>{uiI18n.t("aiRevision", {ns: "chapterEditor"})}</Button>
      </div>
      {onFeedback && hasSignal ? (
        <div className="flex flex-wrap items-center gap-3 px-1 text-[11px] text-muted-foreground">
          <label className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground">
            <input
              type="checkbox"
              checked={alsoAddAntiAiRule}
              disabled={disabled}
              onChange={(event) => setAlsoAddAntiAiRule(event.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            <span>{uiI18n.t("alsoAddToAntiAiRules", { ns: "chapterEditor" })}</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground">
            <input
              type="checkbox"
              checked={alsoSavePersonalMemory}
              disabled={disabled}
              onChange={(event) => setAlsoSavePersonalMemory(event.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            <span>{uiI18n.t("alsoSaveToPersonalMemory", { ns: "chapterEditor" })}</span>
          </label>
        </div>
      ) : null}
    </div>
  );
}
