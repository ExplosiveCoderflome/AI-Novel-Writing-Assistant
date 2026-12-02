import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ChapterEditorCursorOperation, ChapterEditorDiagnosticCard, ChapterEditorOperation, ChapterEditorRevisionScope } from "@ai-novel/shared/types/novel";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";
import CursorAIToolbar from "../CursorAIToolbar";
import SelectionAIToolbar from "../SelectionAIToolbar";

export type ChapterEditorActionContext = "diagnostic" | "selection" | "cursor" | "chapter";

export interface ChapterEditorActionsProps {
  actionContext: ChapterEditorActionContext;
  selectedDiagnosticCard: ChapterEditorDiagnosticCard | null;
  cursorTargetDescription: string;
  selectionTargetDescription: string;
  selectionPreview?: string;
  selectedIssueTags?: HumanStyleIssueTag[];
  recordingHumanFeedback?: boolean;
  revisionScope: ChapterEditorRevisionScope;
  revisionInstruction: string;
  canRunSelectionRevision: boolean;
  isGenerating: boolean;
  onInstructionChange: (next: string) => void;
  onScopeChange: (scope: ChapterEditorRevisionScope) => void;
  onRunSelectedDiagnostic: () => void;
  onRunFreeform: () => void;
  onRunCursorOperation: (operation: ChapterEditorCursorOperation) => void;
  onRunSelectionOperation: (operation: ChapterEditorOperation) => void;
  onToggleIssueTag?: (tag: HumanStyleIssueTag) => void;
  onRecordHumanFeedback?: () => void;
}

export default function ChapterEditorActions(props: ChapterEditorActionsProps) {
  useUiTranslation("chapterEditor");
  const { actionContext: context, selectedDiagnosticCard: card, isGenerating } = props;
  const title = context === "diagnostic" ? uiI18n.t("presentation.addressThisIssue", {ns: "chapterEditor"}) : context === "cursor" ? uiI18n.t("presentation.continueAtCursor", {ns: "chapterEditor"})
    : context === "selection" ? uiI18n.t("presentation.reviseSelectedPassage", {ns: "chapterEditor"}) : uiI18n.t("presentation.manuscriptRevision", {ns: "chapterEditor"});
  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-medium">{title}</h3>
        <Button size="sm" variant="ghost" disabled={isGenerating} onClick={() => props.onScopeChange(props.revisionScope === "chapter" ? "selection" : "chapter")}>
          {props.revisionScope === "chapter" ? uiI18n.t("backToFragment", {ns: "chapterEditor"}) : uiI18n.t("reviseWholeChapter", {ns: "chapterEditor"})}
        </Button>
      </div>
      {context === "diagnostic" && card ? (
        <div className="space-y-3 text-sm leading-6">
          <div className="font-medium">{card.title} <span className="ml-2 text-xs font-normal text-muted-foreground">{card.paragraphLabel || uiI18n.t("wholeChapter", {ns: "chapterEditor"})}</span></div>
          <div><div className="text-xs text-muted-foreground">{uiI18n.t("whereIsProblem", {ns: "chapterEditor"})}</div><p>{card.problemSummary}</p></div>
          <div><div className="text-xs text-muted-foreground">{uiI18n.t("readingImpact", {ns: "chapterEditor"})}</div><p>{card.whyItMatters}</p></div>
          <div><div className="text-xs text-muted-foreground">{uiI18n.t("plannedFix", {ns: "chapterEditor"})}</div><p>{card.repairApproach || card.repairGoal || uiI18n.t("defaultRepairApproach", {ns: "chapterEditor"})}</p></div>
          {card.repairGoal ? <p className="text-muted-foreground"><UiText namespace="chapterEditor" messageKey="goalLabel" values={{repairGoal: (card.repairGoal)}} /></p> : null}
          {card.mustPreserve?.length ? <div className="rounded-lg bg-muted/30 p-3"><div className="text-xs text-muted-foreground">{uiI18n.t("preserveTheseItems", {ns: "chapterEditor"})}</div><ul className="mt-1 list-inside list-disc">{card.mustPreserve.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
        </div>
      ) : context === "cursor" ? (
        <CursorAIToolbar visible targetLabel={props.cursorTargetDescription} disabled={isGenerating} onRunOperation={props.onRunCursorOperation} />
      ) : context === "selection" ? (
        <SelectionAIToolbar
          visible
          targetLabel={props.selectionTargetDescription}
          selectionPreview={props.selectionPreview}
          selectedIssueTags={props.selectedIssueTags}
          disabled={isGenerating}
          recordingFeedback={props.recordingHumanFeedback}
          onRunOperation={props.onRunSelectionOperation}
          onToggleIssueTag={props.onToggleIssueTag}
          onRecordHumanFeedback={props.onRecordHumanFeedback}
        />
      ) : (
        <p className="text-sm leading-6 text-muted-foreground">{props.revisionScope === "chapter" ? uiI18n.t("wholeChapterScopeHint", {ns: "chapterEditor"}) : uiI18n.t("cursorOrSelectionHint", {ns: "chapterEditor"})}</p>
      )}
      <div className="space-y-3 border-t border-border/50 pt-4">
        <label htmlFor="chapter-editor-instruction" className="text-sm font-medium"><UiText namespace="chapterEditor" messageKey="additionalInstructions" values={{value1: (context === "diagnostic" || context === "cursor" || (context === "selection" && (props.selectedIssueTags?.length ?? 0) > 0) ? uiI18n.t("optionalSuffix", {ns: "chapterEditor"}) : "")}} /></label>
        <textarea id="chapter-editor-instruction" aria-label={uiI18n.t("additionalRequirements", {ns: "chapterEditor"})} maxLength={800} className="min-h-[100px] w-full resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/30"
          placeholder={uiI18n.t("additionalRequirementsPlaceholder", {ns: "chapterEditor"})} value={props.revisionInstruction} onChange={(event) => props.onInstructionChange(event.target.value)} />
        <div className="flex justify-end">
          {context === "diagnostic" ? <Button size="sm" disabled={isGenerating || !card} onClick={props.onRunSelectedDiagnostic}>{uiI18n.t("generateRevisionPlan", {ns: "chapterEditor"})}</Button>
            : context === "cursor" ? <Button size="sm" disabled={isGenerating || !props.revisionInstruction.trim()} onClick={() => props.onRunCursorOperation("continue")}>{uiI18n.t("continueAsRequested", {ns: "chapterEditor"})}</Button>
              : <Button size="sm" disabled={isGenerating || (!props.revisionInstruction.trim() && !(context === "selection" && (props.selectedIssueTags?.length ?? 0) > 0)) || (props.revisionScope === "selection" && !props.canRunSelectionRevision)} onClick={props.onRunFreeform}>{uiI18n.t("reviseAsRequested", {ns: "chapterEditor"})}</Button>}
        </div>
      </div>
    </div>
  );
}
