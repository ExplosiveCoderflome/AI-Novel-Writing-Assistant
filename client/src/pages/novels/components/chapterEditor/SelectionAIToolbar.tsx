import { humanStyleIssueLabel, humanStyleIssueHint } from "@/lib/prosePresentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { ChapterEditorOperation } from "@ai-novel/shared/types/novel";
import { HUMAN_STYLE_ISSUE_TAGS, type HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";
import { CHAPTER_EDITOR_OPERATION_LABELS } from "./document";

interface Props {
  visible: boolean;
  targetLabel: string;
  selectionPreview?: string;
  selectedIssueTags?: HumanStyleIssueTag[];
  disabled?: boolean;
  recordingFeedback?: boolean;
  onRunOperation: (operation: ChapterEditorOperation, instruction?: string) => void;
  onToggleIssueTag?: (tag: HumanStyleIssueTag) => void;
  onRecordHumanFeedback?: () => void;
}
const OPERATIONS: ChapterEditorOperation[] = ["polish", "expand", "compress", "emotion", "conflict"];

export default function SelectionAIToolbar({
  visible,
  targetLabel,
  selectionPreview,
  selectedIssueTags = [],
  disabled,
  recordingFeedback = false,
  onRunOperation,
  onToggleIssueTag,
  onRecordHumanFeedback,
}: Props) {
  useUiTranslation("chapterEditor");
  if (!visible) return null;
  const compactQuote = selectionPreview?.trim().replace(/\s+/g, " ");
  return (
    <div
      role="toolbar"
      aria-label={uiI18n.t("aiRevisionForSelection", { ns: "chapterEditor" })}
      className="space-y-3"
      onMouseDown={(event) => { if ((event.target as HTMLElement).closest("button")) event.preventDefault(); }}
    >
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">
          <UiText namespace="chapterEditor" messageKey="confirmACandidateBeforeApplyingItToTheManuscript" values={{ targetLabel }} />
        </p>
        {compactQuote ? (
          <p className="line-clamp-2 border-l-2 border-border pl-2.5 text-xs leading-5 text-foreground/80">
            “{compactQuote}”
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {OPERATIONS.map((operation) => (
          <Button
            key={operation}
            size="sm"
            variant="outline"
            className={
              operation === "polish"
                ? "h-7 border-primary/40 bg-primary/8 px-2.5 text-xs font-medium text-primary hover:bg-primary/15 hover:text-primary"
                : "h-7 px-2.5 text-xs"
            }
            disabled={disabled}
            onClick={() => onRunOperation(operation)}
          >
            {operation === "polish"
              ? uiI18n.t("improveThisPassageWithAi", { ns: "chapterEditor" })
              : CHAPTER_EDITOR_OPERATION_LABELS[operation]}
          </Button>
        ))}
      </div>
      {onToggleIssueTag ? (
        <details open={selectedIssueTags.length > 0} className="border-t border-border/50 pt-2.5">
          <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
            {uiI18n.t("proseWhatFeelsFormulaicOrNeedsWork", { ns: "chapterEditor" })}
            {selectedIssueTags.length > 0 ? ` (${selectedIssueTags.length})` : ""}
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {HUMAN_STYLE_ISSUE_TAGS.map((tag) => {
                const active = selectedIssueTags.includes(tag.key);
                return (
                  <button
                    key={tag.key}
                    type="button"
                    disabled={disabled}
                    title={humanStyleIssueHint(tag)}
                    aria-pressed={active}
                    onClick={() => onToggleIssueTag(tag.key)}
                    className={
                      active
                        ? "rounded-md border border-primary/60 bg-primary/10 px-2 py-1 text-xs font-medium text-primary"
                        : "rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    }
                  >
                    {humanStyleIssueLabel(tag)}
                  </button>
                );
              })}
            </div>
            {onRecordHumanFeedback ? (
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled || recordingFeedback}
                  onClick={onRecordHumanFeedback}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  {recordingFeedback
                    ? uiI18n.t("proseRecording", { ns: "chapterEditor" })
                    : uiI18n.t("proseSaveAsABookExampleToAvoid", { ns: "chapterEditor" })}
                </Button>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}
