import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { SSEFrame } from "@ai-novel/shared/types/api";
import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { AuditReport, Chapter, StoryStateSnapshot } from "@ai-novel/shared/types/novel";
import { Link } from "react-router-dom";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import ChapterExecutionStatusFlow from "./StatusFlow";
import {chapterHasPreparationAssets,resolveDisplayedChapterStatus} from "../domain/chapterState";
import {chapterStatusLabel,chapterSuggestedActionLabel} from "../presentation/labels";
import {PrimaryActionButton} from "../components/Primitives";
import {type PrimaryAction,type ChapterExecutionBackgroundActivity} from "../domain/types";
import {resolveChapterExecutionFlow} from "../application/flow";
import SelectControl from "@/components/common/SelectControl";

interface ChapterExecutionActionPanelProps {
  novelId: string;
  selectedChapter: Chapter | undefined;
  hasCharacters: boolean;
  strategy: {
    runMode: "fast" | "polish";
    wordSize: "short" | "medium" | "long";
    conflictLevel: number;
    pace: "slow" | "balanced" | "fast";
    aiFreedom: "low" | "medium" | "high";
  };
  onStrategyChange: (
    field: "runMode" | "wordSize" | "conflictLevel" | "pace" | "aiFreedom",
    value: string | number,
  ) => void;
  onApplyStrategy: () => void;
  isApplyingStrategy: boolean;
  onGenerateSelectedChapter: () => void;
  onRewriteChapter: () => void;
  onExpandChapter: () => void;
  onCompressChapter: () => void;
  onSummarizeChapter: () => void;
  onGenerateTaskSheet: () => void;
  onGenerateSceneCards: () => void;
  onGenerateChapterPlan: () => void;
  onReplanChapter: () => void;
  onRunFullAudit: () => void;
  onCheckContinuity: () => void;
  onCheckCharacterConsistency: () => void;
  onCheckPacing: () => void;
  onAutoRepair: () => void;
  onStrengthenConflict: () => void;
  onEnhanceEmotion: () => void;
  onUnifyStyle: () => void;
  onAddDialogue: () => void;
  onAddDescription: () => void;
  isGeneratingTaskSheet: boolean;
  isGeneratingSceneCards: boolean;
  isSummarizingChapter: boolean;
  reviewActionKind?: "full_audit" | "continuity" | "character_consistency" | "pacing" | null;
  repairActionKind?: "autoRepair" | "expand" | "compress" | "strengthenConflict" | "enhanceEmotion" | "unifyStyle" | "addDialogue" | "addDescription" | null;
  generationActionKind?: "rewrite" | null;
  isReviewingChapter: boolean;
  isRepairingChapter: boolean;
  isGeneratingChapterPlan: boolean;
  isReplanningChapter: boolean;
  isRunningFullAudit: boolean;
  isStreaming: boolean;
  streamingChapterId?: string | null;
  repairStreamingChapterId?: string | null;
  chapterAuditReports: AuditReport[];
  chapterRuntimePackage?: ChapterRuntimePackage | null;
  latestStateSnapshot?: StoryStateSnapshot | null;
  chapterStateSnapshot?: StoryStateSnapshot | null;
  backgroundSyncActivities?: ChapterExecutionBackgroundActivity[];
  chapterRunStatus?: Extract<SSEFrame, { type: "run_status" }> | null;
  repairRunStatus?: Extract<SSEFrame, { type: "run_status" }> | null;
  manualDirectorHandoff?: {
    enabled: boolean;
    isAccepting: boolean;
    onAccept: () => void;
  };
}

function resolvePrimaryAction(params: {
  novelId: string;
  selectedChapter?: Chapter;
  hasCharacters: boolean;
  isGeneratingChapterPlan: boolean;
  isRunningFullAudit: boolean;
  isSelectedChapterStreaming: boolean;
  isSelectedChapterRepairing: boolean;
  onGenerateChapterPlan: () => void;
  onRunFullAudit: () => void;
  onAutoRepair: () => void;
  onGenerateSelectedChapter: () => void;
}): PrimaryAction {
  const {
    novelId,
    selectedChapter,
    hasCharacters,
    isGeneratingChapterPlan,
    isRunningFullAudit,
    isSelectedChapterStreaming,
    isSelectedChapterRepairing,
    onGenerateChapterPlan,
    onRunFullAudit,
    onAutoRepair,
    onGenerateSelectedChapter,
  } = params;

  if (!selectedChapter) {
    return {
      kind: "select_chapter",
      label: uiI18n.t("presentation.selectAChapterFirst", {ns: "novelChapterExecution"}),
      reason: uiI18n.t("presentation.selectAChapterToSeeItsRecommendedNextAction", {ns: "novelChapterExecution"}),
      variant: "default",
      disabled: true,
    };
  }

  if (selectedChapter.chapterStatus === "needs_repair") {
    return {
      kind: "open_editor",
      label: uiI18n.t("presentation.openChapterEditor", {ns: "novelChapterExecution"}),
      reason: uiI18n.t("presentation.thisChapterHasTextOpenTheEditorToContinue", {ns: "novelChapterExecution"}),
      variant: "default",
      href: `/novels/${novelId}/chapters/${selectedChapter.id}`,
    };
  }

  if (
    (selectedChapter.chapterStatus === "pending_review"
      && selectedChapter.generationState !== "reviewed"
      && selectedChapter.generationState !== "approved")
    || selectedChapter.generationState === "drafted"
  ) {
    return {
      label: isRunningFullAudit ? uiI18n.t("presentation.runningAFullReview", {ns: "novelChapterExecution"}) : uiI18n.t("presentation.runFullReview", {ns: "novelChapterExecution"}),
      kind: "audit",
      reason: uiI18n.t("presentation.runAFullReviewOfTheDraftThenChoose", {ns: "novelChapterExecution"}),
      variant: "default",
      ai: true,
      onClick: onRunFullAudit,
      disabled: isRunningFullAudit,
    };
  }

  if (selectedChapter.chapterStatus === "unplanned" || !chapterHasPreparationAssets(selectedChapter)) {
    return {
      label: isGeneratingChapterPlan ? uiI18n.t("presentation.generatingAnExecutionPlan", {ns: "novelChapterExecution"}) : uiI18n.t("presentation.generateExecutionPlanFirst", {ns: "novelChapterExecution"}),
      kind: "prepare",
      reason: uiI18n.t("presentation.prepareAClearChapterGoalAndTaskSheetBefore", {ns: "novelChapterExecution"}),
      variant: "default",
      ai: true,
      onClick: onGenerateChapterPlan,
      disabled: isGeneratingChapterPlan,
    };
  }

  if (!selectedChapter.content?.trim() || selectedChapter.chapterStatus === "pending_generation") {
    return {
      label: isSelectedChapterStreaming ? uiI18n.t("presentation.writingThisChapter", {ns: "novelChapterExecution"}) : uiI18n.t("presentation.writeChapter", {ns: "novelChapterExecution"}),
      kind: "write",
      reason: uiI18n.t("presentation.thePreparationIsReadyGenerateThisChapterSText", {ns: "novelChapterExecution"}),
      variant: "default",
      ai: true,
      onClick: onGenerateSelectedChapter,
      disabled: !hasCharacters || isSelectedChapterStreaming,
    };
  }

  return {
    label: uiI18n.t("presentation.openChapterEditor", {ns: "novelChapterExecution"}),
    kind: "open_editor",
    reason: uiI18n.t("presentation.openTheEditorToRefineOrRecoverThisChapter", {ns: "novelChapterExecution"}),
    variant: "default",
    href: `/novels/${novelId}/chapters/${selectedChapter.id}`,
  };
}

export default function ChapterExecutionActionPanel(props: ChapterExecutionActionPanelProps) {
  useUiTranslation("novelChapterExecution");
  const {
    novelId,
    selectedChapter,
    hasCharacters,
    strategy,
    onStrategyChange,
    onApplyStrategy,
    isApplyingStrategy,
    onGenerateSelectedChapter,
    onRewriteChapter,
    onExpandChapter,
    onCompressChapter,
    onSummarizeChapter,
    onGenerateTaskSheet,
    onGenerateSceneCards,
    onGenerateChapterPlan,
    onReplanChapter,
    onRunFullAudit,
    onCheckContinuity,
    onCheckCharacterConsistency,
    onCheckPacing,
    onAutoRepair,
    onStrengthenConflict,
    onEnhanceEmotion,
    onUnifyStyle,
    onAddDialogue,
    onAddDescription,
    isGeneratingTaskSheet,
    isGeneratingSceneCards,
    isSummarizingChapter,
    reviewActionKind,
    repairActionKind,
    generationActionKind,
    isReviewingChapter,
    isRepairingChapter,
    isGeneratingChapterPlan,
    isReplanningChapter,
    isRunningFullAudit,
    isStreaming,
    streamingChapterId,
    repairStreamingChapterId,
    chapterAuditReports,
    chapterRuntimePackage,
    latestStateSnapshot,
    chapterStateSnapshot,
    backgroundSyncActivities,
    chapterRunStatus,
    repairRunStatus,
    manualDirectorHandoff,
  } = props;

  const isSelectedChapterStreaming = Boolean(selectedChapter && isStreaming && streamingChapterId === selectedChapter.id);
  const isSelectedChapterRepairing = Boolean(selectedChapter && isRepairingChapter && repairStreamingChapterId === selectedChapter.id);
  const isExecutionContractPending = isGeneratingTaskSheet || isGeneratingSceneCards;
  const runtimePackage = chapterRuntimePackage?.chapterId === selectedChapter?.id ? chapterRuntimePackage : null;
  const displayedStatus = selectedChapter ? resolveDisplayedChapterStatus(selectedChapter) : undefined;

  const selectedChapterLabel = selectedChapter
    ? uiI18n.t("presentation.chapterTitle",{ns:"novelChapterExecution",order:selectedChapter.order,title:selectedChapter.title||uiI18n.t("presentation.untitledChapter",{ns:"novelChapterExecution"})})
    : uiI18n.t("presentation.selectAChapter", {ns: "novelChapterExecution"});

  const primaryAction = resolvePrimaryAction({
    novelId,
    selectedChapter: selectedChapter
      ? {
        ...selectedChapter,
        chapterStatus: displayedStatus ?? selectedChapter.chapterStatus,
      }
      : undefined,
    hasCharacters,
    isGeneratingChapterPlan,
    isRunningFullAudit,
    isSelectedChapterStreaming,
    isSelectedChapterRepairing,
    onGenerateChapterPlan,
    onRunFullAudit,
    onAutoRepair,
    onGenerateSelectedChapter,
  });
  const executionFlow = resolveChapterExecutionFlow({
    selectedChapter,
    chapterAuditReports,
    chapterRuntimePackage: runtimePackage,
    chapterStateSnapshot,
    latestStateSnapshot,
    chapterRunStatus,
    repairRunStatus,
    isStreaming,
    streamingChapterId,
    isRepairStreaming: isRepairingChapter,
    repairStreamingChapterId,
    isRunningFullAudit,
    backgroundActivities: backgroundSyncActivities,
  });

  const showQuickEditorAction = Boolean(selectedChapter && primaryAction.kind !== "open_editor");
  const showQuickAuditAction = Boolean(selectedChapter && primaryAction.kind !== "audit");
  const showQuickRepairAction = Boolean(
    selectedChapter
      && (
        displayedStatus === "needs_repair"
        || (
          displayedStatus === "pending_review"
          && (selectedChapter.generationState === "reviewed" || selectedChapter.generationState === "approved")
          && chapterAuditReports.length > 0
        )
      )
      && primaryAction.kind !== "repair",
  );

  return (
    <Card className="self-start overflow-hidden border-border/70 lg:sticky lg:top-4">
      <CardHeader className="gap-3 border-b bg-gradient-to-b from-muted/30 to-background pb-4">
        <div className="space-y-1">
          <CardTitle className="text-base">{uiI18n.t("aiExecution", {ns: "novelChapterExecution"})}</CardTitle>
          <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("startWithTheRecommendedActionOrExpandAdditionalChecks", {ns: "novelChapterExecution"})}</p>
        </div>
        <div className="rounded-2xl border border-border/70 bg-background/90 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("selectedChapter", {ns: "novelChapterExecution"})}</div>
          <div className="mt-1 text-sm font-semibold text-foreground">{selectedChapterLabel}</div>
          {selectedChapter ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge variant="secondary">{chapterStatusLabel(displayedStatus ?? selectedChapter.chapterStatus)}</Badge>
              <Badge variant="outline">{chapterSuggestedActionLabel(selectedChapter)}</Badge>
            </div>
          ) : null}
        </div>
        <ChapterExecutionStatusFlow
          stages={executionFlow.stages}
          currentStageKey={executionFlow.currentStage.key}
          currentStageNote={executionFlow.currentStage.note}
        />
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {manualDirectorHandoff?.enabled ? (
          <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
            <div className="text-sm font-semibold text-foreground">{uiI18n.t("returnThisChapterSEditsToAiDirector", {ns: "novelChapterExecution"})}</div>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("confirmYourEditsSoAiDirectorCanUseThis", {ns: "novelChapterExecution"})}</p>
            <Button
              type="button"
              className="mt-3 w-full"
              onClick={manualDirectorHandoff.onAccept}
              disabled={manualDirectorHandoff.isAccepting}
            >
              {manualDirectorHandoff.isAccepting ? uiI18n.t("confirming", {ns: "novelChapterExecution"}) : uiI18n.t("confirmEditsAndContinue", {ns: "novelChapterExecution"})}
            </Button>
          </div>
        ) : null}
        <div className="rounded-2xl border border-primary/15 bg-primary/5 p-4">
          <div className="text-xs text-muted-foreground">{uiI18n.t("recommendedNextAction", {ns: "novelChapterExecution"})}</div>
          <div className="mt-2 text-sm leading-6 text-foreground">{primaryAction.reason}</div>
          <div className="mt-3">
            <PrimaryActionButton action={primaryAction} className="w-full" />
          </div>
          <div className="mt-3 grid gap-2">
            {showQuickEditorAction ? (
              <Button asChild variant="outline" className="w-full">
                <Link to={`/novels/${novelId}/chapters/${selectedChapter!.id}`}>{uiI18n.t("openChapterEditor", {ns: "novelChapterExecution"})}</Link>
              </Button>
            ) : null}
            {showQuickAuditAction ? (
              <AiButton className="w-full" variant="outline" onClick={onRunFullAudit} disabled={!selectedChapter || isReviewingChapter}>
                {isRunningFullAudit ? uiI18n.t("runningAFullReview", {ns: "novelChapterExecution"}) : uiI18n.t("runFullReview", {ns: "novelChapterExecution"})}
              </AiButton>
            ) : null}
            {showQuickRepairAction ? (
              <AiButton className="w-full" variant="secondary" onClick={onAutoRepair} disabled={!selectedChapter || isSelectedChapterRepairing}>
                {isSelectedChapterRepairing && repairActionKind === "autoRepair" ? uiI18n.t("revising", {ns: "novelChapterExecution"}) : uiI18n.t("fixIssuesAutomatically", {ns: "novelChapterExecution"})}
              </AiButton>
            ) : null}
          </div>
          <div className="mt-3 text-xs leading-6 text-muted-foreground">{uiI18n.t("useTheRecommendedActionIfYouAreUnsureWhat", {ns: "novelChapterExecution"})}</div>
        </div>

        <details className="rounded-2xl border border-border/70 p-4">
          <summary className="cursor-pointer list-none text-sm font-semibold text-foreground">{uiI18n.t("prepareAssetsAndRunFocusedChecks", {ns: "novelChapterExecution"})}</summary>
          <div className="mt-3 grid gap-2">
            <AiButton size="sm" variant="outline" onClick={onGenerateTaskSheet} disabled={!selectedChapter || isExecutionContractPending}>
              {isGeneratingTaskSheet ? uiI18n.t("generatingTheTaskSheet", {ns: "novelChapterExecution"}) : uiI18n.t("generateTaskSheet", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onGenerateSceneCards} disabled={!selectedChapter || isExecutionContractPending}>
              {isGeneratingSceneCards ? uiI18n.t("planningScenes", {ns: "novelChapterExecution"}) : uiI18n.t("planScenes", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onSummarizeChapter} disabled={!selectedChapter || isSummarizingChapter}>
              {isSummarizingChapter ? uiI18n.t("generatingASummary", {ns: "novelChapterExecution"}) : uiI18n.t("generateSummary", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onReplanChapter} disabled={!selectedChapter || isReplanningChapter}>
              {isReplanningChapter ? uiI18n.t("adjustingUpcomingPlans", {ns: "novelChapterExecution"}) : uiI18n.t("adjustUpcomingChapterPlans", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onCheckContinuity} disabled={!selectedChapter || isReviewingChapter}>
              {isReviewingChapter && reviewActionKind === "continuity" ? uiI18n.t("checkingContinuity", {ns: "novelChapterExecution"}) : uiI18n.t("checkContinuity", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onCheckCharacterConsistency} disabled={!selectedChapter || isReviewingChapter}>
              {isReviewingChapter && reviewActionKind === "character_consistency" ? uiI18n.t("checkingCharacterConsistency", {ns: "novelChapterExecution"}) : uiI18n.t("checkCharacterConsistency", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onCheckPacing} disabled={!selectedChapter || isReviewingChapter}>
              {isReviewingChapter && reviewActionKind === "pacing" ? uiI18n.t("checkingPacing", {ns: "novelChapterExecution"}) : uiI18n.t("checkPacing", {ns: "novelChapterExecution"})}
            </AiButton>
          </div>
        </details>

        <details className="rounded-2xl border border-border/70 p-4">
          <summary className="cursor-pointer list-none text-sm font-semibold text-foreground">{uiI18n.t("refineTheWriting", {ns: "novelChapterExecution"})}</summary>
          <div className="mt-3 grid gap-2">
            <AiButton size="sm" variant="outline" onClick={onRewriteChapter} disabled={!hasCharacters || !selectedChapter || isSelectedChapterStreaming}>
              {isSelectedChapterStreaming && generationActionKind === "rewrite" ? uiI18n.t("rewritingThisChapter", {ns: "novelChapterExecution"}) : uiI18n.t("rewriteChapter", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onExpandChapter} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "expand" ? uiI18n.t("expandingThisChapter", {ns: "novelChapterExecution"}) : uiI18n.t("expandChapter", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onCompressChapter} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "compress" ? uiI18n.t("shorteningThisChapter", {ns: "novelChapterExecution"}) : uiI18n.t("shortenChapter", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onStrengthenConflict} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "strengthenConflict" ? uiI18n.t("strengtheningConflict", {ns: "novelChapterExecution"}) : uiI18n.t("strengthenConflict", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onEnhanceEmotion} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "enhanceEmotion" ? uiI18n.t("deepeningEmotion", {ns: "novelChapterExecution"}) : uiI18n.t("deepenEmotion", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onUnifyStyle} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "unifyStyle" ? uiI18n.t("aligningTheWritingStyle", {ns: "novelChapterExecution"}) : uiI18n.t("alignWritingStyle", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onAddDialogue} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "addDialogue" ? uiI18n.t("addingDialogue", {ns: "novelChapterExecution"}) : uiI18n.t("addDialogue", {ns: "novelChapterExecution"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onAddDescription} disabled={!selectedChapter || isSelectedChapterRepairing}>
              {isSelectedChapterRepairing && repairActionKind === "addDescription" ? uiI18n.t("addingDescription", {ns: "novelChapterExecution"}) : uiI18n.t("addDescription", {ns: "novelChapterExecution"})}
            </AiButton>
          </div>
        </details>

        <details className="rounded-2xl border border-border/70 p-4">
          <summary className="cursor-pointer list-none text-sm font-semibold text-foreground">{uiI18n.t("advancedWritingStrategy", {ns: "novelChapterExecution"})}</summary>
          <div className="mt-2 text-xs leading-6 text-muted-foreground">{uiI18n.t("keepTheDefaultsIfYouAreUnsureAdjustThem", {ns: "novelChapterExecution"})}</div>
          <div className="mt-3 grid gap-3">
            <label htmlFor="chapter-strategy-run-mode" className="space-y-1 text-xs text-muted-foreground">
              <span>{uiI18n.t("writingMode", {ns: "novelChapterExecution"})}</span>
              <SelectControl
                id="chapter-strategy-run-mode"
                className="w-full rounded-xl border bg-background p-2 text-sm text-foreground"
                value={strategy.runMode}
                onChange={(event) => onStrategyChange("runMode", event.target.value)}
              >
                <option value="fast">{uiI18n.t("fast", {ns: "novelChapterExecution"})}</option>
                <option value="polish">{uiI18n.t("polished", {ns: "novelChapterExecution"})}</option>
              </SelectControl>
            </label>
            <label htmlFor="chapter-strategy-word-size" className="space-y-1 text-xs text-muted-foreground">
              <span>{uiI18n.t("length", {ns: "novelChapterExecution"})}</span>
              <SelectControl
                id="chapter-strategy-word-size"
                className="w-full rounded-xl border bg-background p-2 text-sm text-foreground"
                value={strategy.wordSize}
                onChange={(event) => onStrategyChange("wordSize", event.target.value)}
              >
                <option value="short">{uiI18n.t("short", {ns: "novelChapterExecution"})}</option>
                <option value="medium">{uiI18n.t("medium", {ns: "novelChapterExecution"})}</option>
                <option value="long">{uiI18n.t("long", {ns: "novelChapterExecution"})}</option>
              </SelectControl>
            </label>
            <label htmlFor="chapter-strategy-conflict" className="space-y-1 text-xs text-muted-foreground">
              <span>{uiI18n.t("conflictIntensity", {ns: "novelChapterExecution"})}</span>
              <input
                id="chapter-strategy-conflict"
                className="w-full rounded-xl border bg-background p-2 text-sm text-foreground"
                type="number"
                min={0}
                max={100}
                value={strategy.conflictLevel}
                onChange={(event) => onStrategyChange("conflictLevel", Number(event.target.value || 0))}
              />
            </label>
            <label htmlFor="chapter-strategy-pace" className="space-y-1 text-xs text-muted-foreground">
              <span>{uiI18n.t("pacing", {ns: "novelChapterExecution"})}</span>
              <SelectControl
                id="chapter-strategy-pace"
                className="w-full rounded-xl border bg-background p-2 text-sm text-foreground"
                value={strategy.pace}
                onChange={(event) => onStrategyChange("pace", event.target.value)}
              >
                <option value="slow">{uiI18n.t("slow", {ns: "novelChapterExecution"})}</option>
                <option value="balanced">{uiI18n.t("balanced", {ns: "novelChapterExecution"})}</option>
                <option value="fast">{uiI18n.t("fast2", {ns: "novelChapterExecution"})}</option>
              </SelectControl>
            </label>
            <label htmlFor="chapter-strategy-ai-freedom" className="space-y-1 text-xs text-muted-foreground">
              <span>{uiI18n.t("aiCreativeFreedom", {ns: "novelChapterExecution"})}</span>
              <SelectControl
                id="chapter-strategy-ai-freedom"
                className="w-full rounded-xl border bg-background p-2 text-sm text-foreground"
                value={strategy.aiFreedom}
                onChange={(event) => onStrategyChange("aiFreedom", event.target.value)}
              >
                <option value="low">{uiI18n.t("low", {ns: "novelChapterExecution"})}</option>
                <option value="medium">{uiI18n.t("medium", {ns: "novelChapterExecution"})}</option>
                <option value="high">{uiI18n.t("high", {ns: "novelChapterExecution"})}</option>
              </SelectControl>
            </label>
            <Button className="w-full" size="sm" onClick={onApplyStrategy} disabled={isApplyingStrategy || !selectedChapter}>
              {isApplyingStrategy ? uiI18n.t("applyingStrategy", {ns: "novelChapterExecution"}) : uiI18n.t("applyStrategyToThisChapter", {ns: "novelChapterExecution"})}
            </Button>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
