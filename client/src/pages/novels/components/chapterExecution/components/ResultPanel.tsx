import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {
  Chapter,
  StoryPlan,
} from "@ai-novel/shared/types/novel";
import type { SSEFrame } from "@ai-novel/shared/types/api";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import MarkdownViewer from "@/components/common/MarkdownViewer";
import {hasText,resolveDisplayedChapterStatus} from "../domain/chapterState";
import {type AssetTabKey} from "../domain/types";

interface ChapterExecutionResultPanelProps {
  selectedChapter: Chapter | undefined;
  onOpenReferencePanel: (tab: Exclude<AssetTabKey, "content">) => void;
  chapterPlan?: StoryPlan | null;
  streamContent: string;
  streamError?: string | null;
  isStreaming: boolean;
  streamingChapterId?: string | null;
  streamingChapterLabel?: string | null;
  chapterRunStatus?: Extract<SSEFrame, { type: "run_status" }> | null;
  onAbortStream: () => void;
  onRunFullAudit: () => void;
  isRunningFullAudit: boolean;
  onAutoRepair: () => void;
  isRepairStreaming: boolean;
  repairStreamingChapterId?: string | null;
}

function WorkspaceNotice(props: { title: string; description: string }) {
  useUiTranslation("novelChapterExecution");
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-900">
      <div className="font-medium">{props.title}</div>
      <div className="mt-1 leading-6 text-amber-800">{props.description}</div>
    </div>
  );
}

export default function ChapterExecutionResultPanel(props: ChapterExecutionResultPanelProps) {
  useUiTranslation("novelChapterExecution");
  const {
    selectedChapter,
    onOpenReferencePanel,
    chapterPlan,
    streamContent,
    streamError,
    isStreaming,
    streamingChapterId,
    streamingChapterLabel,
    chapterRunStatus,
    onAbortStream,
    onRunFullAudit,
    isRunningFullAudit,
    onAutoRepair,
    isRepairStreaming,
    repairStreamingChapterId,
  } = props;

  const contentViewportRef = useRef<HTMLDivElement | null>(null);
  const isSelectedChapterStreaming = isStreaming && !!selectedChapter && streamingChapterId === selectedChapter.id;
  const isSelectedChapterFinalizing = isSelectedChapterStreaming && chapterRunStatus?.phase === "finalizing";
  useEffect(() => {
    if (!isSelectedChapterStreaming && !isSelectedChapterFinalizing) {
      return;
    }
    const viewport = contentViewportRef.current;
    if (!viewport) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      viewport.scrollTop = viewport.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [streamContent, isSelectedChapterFinalizing, isSelectedChapterStreaming, selectedChapter?.id]);

  if (!selectedChapter) {
    return (
      <div className="rounded-xl border border-dashed p-8 text-sm leading-7 text-muted-foreground">{uiI18n.t("selectAChapterToViewItsTextTaskSheet", {ns: "novelChapterExecution"})}</div>
    );
  }

  const chapterLabel = uiI18n.t("presentation.chapterNumber",{ns:"novelChapterExecution",order:selectedChapter.order});
  const chapterTitle = selectedChapter.title || uiI18n.t("presentation.untitledChapter", {ns: "novelChapterExecution"});
  const chapterObjective = chapterPlan?.objective ?? selectedChapter.expectation ?? uiI18n.t("presentation.addAChapterPlanToDefineThisChapterS2", {ns: "novelChapterExecution"});
  const savedChapterContent = selectedChapter.content?.trim() ?? "";

  const visibleLiveWritingOutput = streamingChapterId === selectedChapter.id ? streamContent : "";
  const hasVisibleLiveWritingOutput = hasText(visibleLiveWritingOutput);
  const useLiveWritingPanel = isSelectedChapterStreaming || hasVisibleLiveWritingOutput;
  const isReceivedDraft = useLiveWritingPanel && !isSelectedChapterStreaming;
  const contentPanelTitle = isSelectedChapterFinalizing
    ? uiI18n.t("presentation.finalizingChapter", {ns: "novelChapterExecution"})
    : isReceivedDraft
      ? uiI18n.t("receivedDraft", {ns: "novelChapterExecution"})
      : useLiveWritingPanel
        ? uiI18n.t("presentation.liveDraft", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.savedText", {ns: "novelChapterExecution"});
  const contentPanelContent = useLiveWritingPanel
    ? visibleLiveWritingOutput
    : savedChapterContent;
  const contentPanelWordCount = contentPanelContent.trim().length;

  const isSelectedChapterRepairStreaming = isRepairStreaming && repairStreamingChapterId === selectedChapter.id;

  const writingInOtherChapter = isStreaming && streamingChapterId && streamingChapterId !== selectedChapter.id;

  const displayedStatus = resolveDisplayedChapterStatus(selectedChapter);
  const needsAuditPrompt = displayedStatus === "pending_review"
    && selectedChapter.generationState !== "reviewed"
    && selectedChapter.generationState !== "approved";
  const needsConfirmationPrompt = displayedStatus === "pending_review"
    && (selectedChapter.generationState === "reviewed" || selectedChapter.generationState === "approved");
  const needsRepairPrompt = displayedStatus === "needs_repair";

  const openQualityPanel = () => {
    onOpenReferencePanel("quality");
  };

  const openRepairPanel = () => {
    onOpenReferencePanel("repair");
  };

  const runAutoRepairFromWorkspace = () => {
    openRepairPanel();
    onAutoRepair();
  };

  return (
    <div className="h-full">
      <Card className="h-full overflow-hidden border-border/70">
        <CardContent className="flex h-full min-h-0 flex-col gap-5 pt-5">
          {writingInOtherChapter ? (
            <WorkspaceNotice
              title={uiI18n.t("anotherChapterIsBeingWritten", {ns: "novelChapterExecution"})}
              description={uiI18n.t("isBeingGeneratedOpenThatChapterToViewIts", {ns: "novelChapterExecution", value1: uiTextValue((streamingChapterLabel ?? uiI18n.t("anotherChapter", {ns: "novelChapterExecution"})), "template")})}
            />
          ) : null}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] border border-border/80 bg-background shadow-sm">
            <div className="flex flex-col gap-3 border-b bg-muted/20 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={isSelectedChapterStreaming ? "default" : "secondary"}>
                    {isSelectedChapterFinalizing
                      ? uiI18n.t("finalizing2", {ns: "novelChapterExecution"})
                      : isSelectedChapterStreaming
                        ? uiI18n.t("writingLive", {ns: "novelChapterExecution"})
                        : isReceivedDraft
                          ? uiI18n.t("receivedDraft", {ns: "novelChapterExecution"})
                          : uiI18n.t("savedVersion", {ns: "novelChapterExecution"})}
                  </Badge>
                  <Badge variant="outline">{chapterLabel}</Badge>
                  <Badge variant="outline"><UiText namespace="novelChapterExecution" messageKey="charactersShown" values={{contentPanelWordCount: (contentPanelWordCount)}} /></Badge>
                </div>
                <div>
                  <div className="text-base font-semibold text-foreground">{chapterTitle}</div>
                  <div className="mt-1 text-xs leading-6 text-muted-foreground">
                    {contentPanelTitle}。{isSelectedChapterFinalizing
                      ? (chapterRunStatus?.message ?? uiI18n.t("theTextIsReadyToReadTheDraftAnd", {ns: "novelChapterExecution"}))
                      : isSelectedChapterStreaming
                        ? uiI18n.t("watchTheChapterTakeShapeAsAiWritesYou", {ns: "novelChapterExecution"})
                        : chapterObjective}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="characters" values={{contentPanelWordCount: (contentPanelWordCount)}} /></span>
                {needsAuditPrompt ? (
                  <Button size="sm" onClick={onRunFullAudit} disabled={isRunningFullAudit}>
                    {isRunningFullAudit ? uiI18n.t("reviewing", {ns: "novelChapterExecution"}) : uiI18n.t("reviewChapter", {ns: "novelChapterExecution"})}
                  </Button>
                ) : null}
                {needsConfirmationPrompt ? (
                  <Button size="sm" variant="outline" onClick={openQualityPanel}>{uiI18n.t("viewSuggestions", {ns: "novelChapterExecution"})}</Button>
                ) : null}
                {(needsConfirmationPrompt || needsRepairPrompt) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={runAutoRepairFromWorkspace}
                    disabled={isSelectedChapterRepairStreaming}
                  >
                    {isSelectedChapterRepairStreaming ? uiI18n.t("revising3", {ns: "novelChapterExecution"}) : uiI18n.t("fixIssues", {ns: "novelChapterExecution"})}
                  </Button>
                ) : null}
                {isSelectedChapterStreaming && !isSelectedChapterFinalizing ? (
                  <Button size="sm" variant="secondary" onClick={onAbortStream}>{uiI18n.t("stopGeneration", {ns: "novelChapterExecution"})}</Button>
                ) : null}
              </div>
            </div>

            {streamError ? (
              <div role="alert" className="mx-5 mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm leading-6 text-destructive">
                {streamError}
              </div>
            ) : null}
            <div ref={contentViewportRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-6 lg:px-10">
              {contentPanelContent ? (
                <article className="mx-auto max-w-4xl text-[15px] leading-8 text-foreground">
                  <MarkdownViewer content={contentPanelContent} />
                </article>
              ) : (
                <div className="mx-auto max-w-3xl rounded-3xl border border-dashed bg-muted/15 p-8 text-sm leading-7 text-muted-foreground">{uiI18n.t("thisChapterHasNoTextPrepareItsPlanOr", {ns: "novelChapterExecution"})}</div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
