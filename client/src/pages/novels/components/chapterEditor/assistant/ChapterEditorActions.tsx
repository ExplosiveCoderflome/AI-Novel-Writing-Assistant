import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useEffect, useRef } from "react";
import type { ChapterEditorCursorOperation, ChapterEditorDiagnosticCard, ChapterEditorOperation, ChapterEditorRevisionScope } from "@ai-novel/shared/types/novel";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";
import CursorAIToolbar from "../CursorAIToolbar";
import SelectionAIToolbar from "../SelectionAIToolbar";
import { DemoAiUnavailableNotice } from "@/components/layout/demo/DemoAiUnavailableNotice";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";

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

const MIN_INSTRUCTION_HEIGHT = 128;
const MAX_INSTRUCTION_HEIGHT = 260;

export default function ChapterEditorActions(props: ChapterEditorActionsProps) {
  useUiTranslation("chapterEditor");
  const demo = useDemoSession();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const { actionContext: context, selectedDiagnosticCard: card, isGenerating } = props;

  if (demo) {
    return <DemoAiUnavailableNotice />;
  }

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    const nextHeight = Math.min(
      MAX_INSTRUCTION_HEIGHT,
      Math.max(MIN_INSTRUCTION_HEIGHT, element.scrollHeight),
    );
    element.style.height = `${nextHeight}px`;
  }, [props.revisionInstruction]);

  const title = context === "diagnostic"
    ? uiI18n.t("presentation.addressThisIssue", { ns: "chapterEditor" })
    : context === "cursor"
      ? uiI18n.t("presentation.continueAtCursor", { ns: "chapterEditor" })
      : context === "selection"
        ? uiI18n.t("presentation.reviseSelectedPassage", { ns: "chapterEditor" })
        : uiI18n.t("presentation.manuscriptRevision", { ns: "chapterEditor" });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          disabled={isGenerating}
          onClick={() => props.onScopeChange(props.revisionScope === "chapter" ? "selection" : "chapter")}
        >
          {props.revisionScope === "chapter"
            ? uiI18n.t("backToFragment", { ns: "chapterEditor" })
            : uiI18n.t("reviseWholeChapter", { ns: "chapterEditor" })}
        </Button>
      </div>
      {context === "diagnostic" && card ? (
        <div className="space-y-2.5 text-xs leading-5">
          <div className="font-medium text-foreground">
            {card.title}
            <span className="ml-2 font-normal text-muted-foreground">
              {card.paragraphLabel || uiI18n.t("wholeChapter", { ns: "chapterEditor" })}
            </span>
          </div>
          <div>
            <div className="text-muted-foreground">{uiI18n.t("whereIsProblem", { ns: "chapterEditor" })}</div>
            <p className="text-foreground/90">{card.problemSummary}</p>
          </div>
          <div>
            <div className="text-muted-foreground">{uiI18n.t("readingImpact", { ns: "chapterEditor" })}</div>
            <p className="text-foreground/90">{card.whyItMatters}</p>
          </div>
          <div>
            <div className="text-muted-foreground">{uiI18n.t("plannedFix", { ns: "chapterEditor" })}</div>
            <p className="text-foreground/90">{card.repairApproach || card.repairGoal || uiI18n.t("defaultRepairApproach", { ns: "chapterEditor" })}</p>
          </div>
          {card.repairGoal ? <p className="text-muted-foreground"><UiText namespace="chapterEditor" messageKey="goalLabel" values={{ repairGoal: card.repairGoal }} /></p> : null}
          {card.mustPreserve?.length ? (
            <div className="rounded-lg bg-muted/30 p-2.5">
              <div className="text-muted-foreground">{uiI18n.t("preserveTheseItems", { ns: "chapterEditor" })}</div>
              <ul className="mt-1 list-inside list-disc text-foreground/90">
                {card.mustPreserve.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </div>
          ) : null}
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
        <p className="text-xs leading-5 text-muted-foreground">
          {props.revisionScope === "chapter"
            ? uiI18n.t("wholeChapterScopeHint", { ns: "chapterEditor" })
            : uiI18n.t("cursorOrSelectionHint", { ns: "chapterEditor" })}
        </p>
      )}
      <div className="space-y-2.5 border-t border-border/50 pt-3.5">
        <label htmlFor="chapter-editor-instruction" className="block text-xs font-medium text-foreground">
          <UiText
            namespace="chapterEditor"
            messageKey="additionalInstructions"
            values={{
              value1: context === "diagnostic" || context === "cursor" || (context === "selection" && (props.selectedIssueTags?.length ?? 0) > 0)
                ? uiI18n.t("optionalSuffix", { ns: "chapterEditor" })
                : "",
            }}
          />
        </label>
        <textarea
          ref={textareaRef}
          id="chapter-editor-instruction"
          aria-label={uiI18n.t("additionalRequirements", { ns: "chapterEditor" })}
          maxLength={800}
          className="min-h-[128px] max-h-[260px] w-full resize-y overflow-y-auto rounded-lg border border-input bg-background px-3 py-2 text-xs leading-5 outline-none focus:border-primary/60 focus:ring-2 focus:ring-ring/25"
          placeholder={uiI18n.t("additionalRequirementsPlaceholder", { ns: "chapterEditor" })}
          value={props.revisionInstruction}
          onChange={(event) => props.onInstructionChange(event.target.value)}
        />
        <div className="flex justify-end">
          {context === "diagnostic" ? (
            <Button size="sm" disabled={isGenerating || !card} onClick={props.onRunSelectedDiagnostic}>
              {uiI18n.t("generateRevisionPlan", { ns: "chapterEditor" })}
            </Button>
          ) : context === "cursor" ? (
            <Button size="sm" disabled={isGenerating || !props.revisionInstruction.trim()} onClick={() => props.onRunCursorOperation("continue")}>
              {uiI18n.t("continueAsRequested", { ns: "chapterEditor" })}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={
                isGenerating
                || (!props.revisionInstruction.trim() && !(context === "selection" && (props.selectedIssueTags?.length ?? 0) > 0))
                || (props.revisionScope === "selection" && !props.canRunSelectionRevision)
              }
              onClick={props.onRunFreeform}
            >
              {uiI18n.t("reviseAsRequested", { ns: "chapterEditor" })}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
