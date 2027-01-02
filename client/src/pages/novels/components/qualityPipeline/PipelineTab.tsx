import { saveNovelExport } from "@/lib/novelExport";
import { toast } from "@/components/ui/toast";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { formatNumber } from "@/i18n";
import { presentPipelineStage, presentPipelineStatus } from "./presentation";
import { TaskRecordActions } from "@/components/taskQueue/TaskRecordActions";
import type { Chapter, NovelBible, PipelineJob, PlotBeat, QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ActiveRouteModelPill } from "@/pages/settings/models";
import StreamOutput from "@/components/common/StreamOutput";
import CollapsibleSummary from "../CollapsibleSummary";
import WorldInjectionHint from "../WorldInjectionHint";
import { getLowScoreChapterRange, getPipelineStageState, PIPELINE_STAGE_ITEMS } from "./plan";
import DirectorTakeoverEntryPanel from "../DirectorTakeoverEntryPanel";
import SelectControl from "@/components/common/SelectControl";
import NovelDirectorIssuePolicyCard from "../NovelDirectorIssuePolicyCard";

interface PipelineTabProps {
  novelId: string;
  worldInjectionSummary: string | null;
  hasCharacters: boolean;
  directorTakeoverEntry?: ReactNode;
  onGoToCharacterTab: () => void;
  pipelineForm: {
    startOrder: number;
    endOrder: number;
    maxRetries: number;
    runMode: "fast" | "polish";
    autoReview: boolean;
    autoRepair: boolean;
    skipCompleted: boolean;
    qualityThreshold: number;
    repairMode: "detect_only" | "light_repair" | "heavy_repair" | "continuity_only" | "character_only" | "ending_only";
  };
  onPipelineFormChange: (
    field: "startOrder" | "endOrder" | "maxRetries" | "runMode" | "autoReview" | "autoRepair" | "skipCompleted" | "qualityThreshold" | "repairMode",
    value: number | boolean | string,
  ) => void;
  maxOrder: number;
  onGenerateBible: () => void;
  onAbortBible: () => void;
  isBibleStreaming: boolean;
  bibleStreamContent: string;
  bibleStreamError?: string | null;
  onGenerateBeats: () => void;
  onAbortBeats: () => void;
  isBeatsStreaming: boolean;
  beatsStreamContent: string;
  beatsStreamError?: string | null;
  onRunPipeline: (patch?: Partial<PipelineTabProps["pipelineForm"]>) => void;
  isRunningPipeline: boolean;
  pipelineMessage: string;
  pipelineJob?: PipelineJob;
  chapters: Chapter[];
  selectedChapterId: string;
  onSelectedChapterChange: (chapterId: string) => void;
  onReviewChapter: () => void;
  isReviewing: boolean;
  onRepairChapter: () => void;
  isRepairing: boolean;
  onGenerateHook: () => void;
  isGeneratingHook: boolean;
  reviewResult: {
    score: QualityScore;
    issues: ReviewIssue[];
  } | null;
  repairBeforeContent: string;
  repairAfterContent: string;
  repairStreamContent: string;
  repairStreamError?: string | null;
  isRepairStreaming: boolean;
  onAbortRepair: () => void;
  qualitySummary?: QualityScore;
  chapterReports: Array<{
    chapterId?: string | null;
    coherence: number;
    repetition: number;
    pacing: number;
    voice: number;
    engagement: number;
    overall: number;
    issues?: string | null;
  }>;
  bible?: NovelBible | null;
  plotBeats: PlotBeat[];
}

function repairModeLabel(mode: PipelineTabProps["pipelineForm"]["repairMode"]): string {
  const mapping: Record<PipelineTabProps["pipelineForm"]["repairMode"], string> = {
    detect_only: uiI18n.t("presentation.detectOnly", {ns: "novelPipelineTab"}),
    light_repair: uiI18n.t("presentation.automaticLightRepair", {ns: "novelPipelineTab"}),
    heavy_repair: uiI18n.t("presentation.automaticDeepRepair", {ns: "novelPipelineTab"}),
    continuity_only: uiI18n.t("presentation.repairContinuityOnly", {ns: "novelPipelineTab"}),
    character_only: uiI18n.t("presentation.repairCharacterizationOnly", {ns: "novelPipelineTab"}),
    ending_only: uiI18n.t("presentation.repairEndingImpactOnly", {ns: "novelPipelineTab"}),
  };
  return mapping[mode];
}

function stageStatusLabel(state: "pending" | "active" | "completed" | "failed"): string {
  if (state === "active") return uiI18n.t("presentation.inProgress", {ns: "novelPipelineTab"});
  if (state === "completed") return uiI18n.t("presentation.completed", {ns: "novelPipelineTab"});
  if (state === "failed") return uiI18n.t("presentation.failed", {ns: "novelPipelineTab"});
  return uiI18n.t("presentation.pending", {ns: "novelPipelineTab"});
}

export default function PipelineTab(props: PipelineTabProps) {
  useUiTranslation("novelPipelineTab");
  const {
    novelId,
    worldInjectionSummary,
    hasCharacters,
    onGoToCharacterTab,
    pipelineForm,
    onPipelineFormChange,
    maxOrder,
    onGenerateBible,
    onAbortBible,
    isBibleStreaming,
    bibleStreamContent,
    bibleStreamError,
    onGenerateBeats,
    onAbortBeats,
    isBeatsStreaming,
    beatsStreamContent,
    beatsStreamError,
    onRunPipeline,
    isRunningPipeline,
    pipelineMessage,
    pipelineJob,
    chapters,
    selectedChapterId,
    onSelectedChapterChange,
    onReviewChapter,
    isReviewing,
    onRepairChapter,
    isRepairing,
    onGenerateHook,
    isGeneratingHook,
    reviewResult,
    repairBeforeContent,
    repairAfterContent,
    repairStreamContent,
    repairStreamError,
    isRepairStreaming,
    onAbortRepair,
    qualitySummary,
    chapterReports,
    bible,
    plotBeats,
    directorTakeoverEntry,
  } = props;

  const lowScoreRange = getLowScoreChapterRange(chapters, chapterReports, pipelineForm.qualityThreshold);
  const lowScoreReports = chapterReports
    .filter((item) => item.chapterId && item.overall < pipelineForm.qualityThreshold)
    .slice(0, 12);
  const pendingRepairCount = chapterReports.filter((item) => item.chapterId && item.overall < pipelineForm.qualityThreshold).length;

  const exportPipelineReport = async () => {
    const report = {
      generatedAt: new Date().toISOString(),
      pipelineForm,
      pipelineJob,
      qualitySummary,
      chapterReports,
      lowScoreThreshold: pipelineForm.qualityThreshold,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json;charset=utf-8" });
    try {
      await saveNovelExport({ blob, fileName: `pipeline-report-${Date.now()}.json` });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotExportTheNovel", {ns: "novelList"}));
    }
  };

  return (
    <div className="space-y-4">
      <DirectorTakeoverEntryPanel
        title={uiI18n.t("continueFromQualityRepair", {ns: "novelPipelineTab"})}
        description={uiI18n.t("aiChecksActiveChapterBatchesAndRepairCheckpointsBefore", {ns: "novelPipelineTab"})}
        entry={directorTakeoverEntry}
      />
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader className="rounded-2xl bg-muted/20 px-5 py-4">
          <CardTitle>{uiI18n.t("batchWritingAndQualityChecks", {ns: "novelPipelineTab"})}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-0 pt-5">
          <WorldInjectionHint worldInjectionSummary={worldInjectionSummary} />
          {!hasCharacters ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
              <span>{uiI18n.t("addAtLeastOneCharacterBeforeRunningThePipeline", {ns: "novelPipelineTab"})}</span>
              <Button size="sm" variant="outline" onClick={onGoToCharacterTab}>{uiI18n.t("openCharacterManagement", {ns: "novelPipelineTab"})}</Button>
            </div>
          ) : null}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("currentFocus", {ns: "novelPipelineTab"})}</div>
              <div className="mt-1 text-sm font-semibold text-foreground">
                {pendingRepairCount > 0 ? uiI18n.t("reviewPendingrepaircountNumberLowScoringChaptersFirst", {ns: "novelPipelineTab", pendingRepairCount: uiTextValue((pendingRepairCount), "template")}) : uiI18n.t("noLowScoringChaptersFound", {ns: "novelPipelineTab"})}
              </div>
            </div>
            <div className="rounded-xl bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("qualityThreshold", {ns: "novelPipelineTab"})}</div>
              <div className="mt-1 text-sm font-semibold text-foreground">{pipelineForm.qualityThreshold}</div>
            </div>
            <div className="rounded-xl bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("currentRunMode", {ns: "novelPipelineTab"})}</div>
              <div className="mt-1 text-sm font-semibold text-foreground">{pipelineForm.runMode === "polish" ? uiI18n.t("polish", {ns: "novelPipelineTab"}) : uiI18n.t("fast", {ns: "novelPipelineTab"})}</div>
            </div>
          </div>
          {pipelineMessage ? <div className="text-sm text-muted-foreground">{pipelineMessage}</div> : null}
        </CardContent>
      </Card>

      <Card className="border-0 bg-muted/15 shadow-none">
        <CardHeader>
          <CardTitle>{uiI18n.t("qualityRiskQueue", {ns: "novelPipelineTab"})}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <SelectControl
            className="w-full rounded-md border bg-background p-2 text-sm"
            value={selectedChapterId}
            onChange={(event) => onSelectedChapterChange(event.target.value)}
          >
            {chapters.map((chapter) => (
              <option key={chapter.id} value={chapter.id}><UiText namespace="novelPipelineTab" messageKey="chapterOrderNumberTitle" values={{order: (chapter.order), title: (chapter.title)}} /></option>
            ))}
          </SelectControl>
          <div className="flex flex-wrap gap-2">
            <AiButton onClick={onReviewChapter} disabled={isReviewing || !selectedChapterId}>{uiI18n.t("reviewChapter", {ns: "novelPipelineTab"})}</AiButton>
            <AiButton variant="secondary" onClick={onRepairChapter} disabled={isRepairing || !selectedChapterId}>{uiI18n.t("repairChapter", {ns: "novelPipelineTab"})}</AiButton>
            <AiButton variant="outline" onClick={onGenerateHook} disabled={isGeneratingHook || !selectedChapterId}>{uiI18n.t("generateHook", {ns: "novelPipelineTab"})}</AiButton>
          </div>
          {reviewResult ? (
            <div className="rounded-xl bg-background/70 p-3 text-sm">
              <div className="mb-2 font-medium">{uiI18n.t("reviewScores", {ns: "novelPipelineTab"})}</div>
              <div className="grid gap-1 md:grid-cols-2">
                <div><UiText namespace="novelPipelineTab" messageKey="coherenceCoherenceNumber" values={{coherence: (reviewResult.score.coherence)}} /></div>
                <div><UiText namespace="novelPipelineTab" messageKey="repetitionRepetitionNumber" values={{repetition: (reviewResult.score.repetition)}} /></div>
                <div><UiText namespace="novelPipelineTab" messageKey="pacingPacingNumber" values={{pacing: (reviewResult.score.pacing)}} /></div>
                <div><UiText namespace="novelPipelineTab" messageKey="voiceVoiceNumber" values={{voice: (reviewResult.score.voice)}} /></div>
                <div><UiText namespace="novelPipelineTab" messageKey="engagementEngagementNumber" values={{engagement: (reviewResult.score.engagement)}} /></div>
                <div><UiText namespace="novelPipelineTab" messageKey="overallOverallNumber" values={{overall: (reviewResult.score.overall)}} /></div>
              </div>
            </div>
          ) : null}
          <StreamOutput content={repairStreamContent} isStreaming={isRepairStreaming} onAbort={onAbortRepair} error={repairStreamError} />
          {(repairBeforeContent || repairAfterContent) ? (
            <div className="grid gap-3 md:grid-cols-2">
              <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap rounded-xl bg-background/70 p-3 text-xs">{repairBeforeContent || uiI18n.t("presentation.none", {ns: "novelPipelineTab"})}</pre>
              <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap rounded-xl bg-background/70 p-3 text-xs">{repairAfterContent || uiI18n.t("presentation.shownAfterRepair", {ns: "novelPipelineTab"})}</pre>
            </div>
          ) : null}
          {lowScoreReports.length > 0 ? (
            <div className="space-y-2 rounded-xl bg-background/70 p-3 text-xs">
              <div className="font-medium"><UiText namespace="novelPipelineTab" messageKey="lowScoringChaptersThresholdQualitythresholdNumber" values={{qualityThreshold: (pipelineForm.qualityThreshold)}} /></div>
              {lowScoreReports.map((item, index) => (
                <div key={`${item.chapterId}-${index}`} className="flex items-center justify-between">
                  <span>{item.chapterId}</span>
                  <Badge variant="secondary">overall {item.overall}</Badge>
                </div>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <details className="group border-t border-border/60 pt-4">
        <summary className="cursor-pointer list-none">
          <CollapsibleSummary
            title={uiI18n.t("pipelineRunsAndModelSettings", {ns: "novelPipelineTab"})}
            description={uiI18n.t("expandToConfigureAndRunChapterBatchesOrChange", {ns: "novelPipelineTab"})}
          />
        </summary>

        <div className="mt-4 space-y-4">
          <NovelDirectorIssuePolicyCard novelId={novelId} />
          <Card>
            <CardHeader>
              <CardTitle>{uiI18n.t("modelAndConfiguration", {ns: "novelPipelineTab"})}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ActiveRouteModelPill taskType="writer" />
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("startChapter", {ns: "novelPipelineTab"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={maxOrder}
                    value={pipelineForm.startOrder}
                    onChange={(event) => onPipelineFormChange("startOrder", Number(event.target.value) || 1)}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("endChapter", {ns: "novelPipelineTab"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={maxOrder}
                    value={pipelineForm.endOrder}
                    onChange={(event) => onPipelineFormChange("endOrder", Number(event.target.value) || 1)}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("retryLimit", {ns: "novelPipelineTab"})}</div>
                  <Input
                    type="number"
                    min={0}
                    max={5}
                    value={pipelineForm.maxRetries}
                    onChange={(event) => onPipelineFormChange("maxRetries", Number(event.target.value) || 0)}
                  />
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("runMode", {ns: "novelPipelineTab"})}</div>
                  <SelectControl
                    className="w-full rounded-md border bg-background p-2 text-sm"
                    value={pipelineForm.runMode}
                    onChange={(event) => onPipelineFormChange("runMode", event.target.value)}
                  >
                    <option value="fast">{uiI18n.t("fast", {ns: "novelPipelineTab"})}</option>
                    <option value="polish">{uiI18n.t("polish", {ns: "novelPipelineTab"})}</option>
                  </SelectControl>
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("qualityThreshold", {ns: "novelPipelineTab"})}</div>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={pipelineForm.qualityThreshold}
                    onChange={(event) => onPipelineFormChange("qualityThreshold", Number(event.target.value) || 75)}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("repairMode", {ns: "novelPipelineTab"})}</div>
                  <SelectControl
                    className="w-full rounded-md border bg-background p-2 text-sm"
                    value={pipelineForm.repairMode}
                    onChange={(event) => onPipelineFormChange("repairMode", event.target.value)}
                  >
                    <option value="detect_only">{uiI18n.t("detectOnly", {ns: "novelPipelineTab"})}</option>
                    <option value="light_repair">{uiI18n.t("automaticLightRepair", {ns: "novelPipelineTab"})}</option>
                    <option value="heavy_repair">{uiI18n.t("automaticDeepRepair", {ns: "novelPipelineTab"})}</option>
                    <option value="continuity_only">{uiI18n.t("repairContinuityOnly", {ns: "novelPipelineTab"})}</option>
                    <option value="character_only">{uiI18n.t("repairCharacterizationOnly", {ns: "novelPipelineTab"})}</option>
                    <option value="ending_only">{uiI18n.t("repairEndingImpactOnly", {ns: "novelPipelineTab"})}</option>
                  </SelectControl>
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={pipelineForm.autoReview}
                    onChange={(event) => onPipelineFormChange("autoReview", event.target.checked)}
                  />
                  {uiI18n.t("automaticReview", {ns: "novelPipelineTab"})}</label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={pipelineForm.autoRepair}
                    onChange={(event) => onPipelineFormChange("autoRepair", event.target.checked)}
                  />
                  {uiI18n.t("automaticRepair", {ns: "novelPipelineTab"})}</label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={pipelineForm.skipCompleted}
                    onChange={(event) => onPipelineFormChange("skipCompleted", event.target.checked)}
                  />
                  {uiI18n.t("skipCompletedChapters", {ns: "novelPipelineTab"})}</label>
              </div>
              <div className="rounded-md border bg-muted/20 p-2 text-xs text-muted-foreground"><UiText namespace="novelPipelineTab" messageKey="settingsValue1ThresholdQualitythresholdNumberValue3" values={{value1: (pipelineForm.runMode === "polish" ? uiI18n.t("polish", {ns: "novelPipelineTab"}) : uiI18n.t("fast", {ns: "novelPipelineTab"})), qualityThreshold: (pipelineForm.qualityThreshold), value3: (repairModeLabel(pipelineForm.repairMode))}} /></div>
            </CardContent>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{uiI18n.t("pipelineStages", {ns: "novelPipelineTab"})}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {PIPELINE_STAGE_ITEMS.map((stage) => {
                  const state = getPipelineStageState(stage.key, pipelineJob, PIPELINE_STAGE_ITEMS);
                  return (
                    <div
                      key={stage.key}
                      className={`rounded-md border px-3 py-2 text-sm ${
                        state === "active"
                          ? "border-primary bg-primary/10"
                          : state === "completed"
                            ? "border-emerald-500/30 bg-emerald-500/10"
                            : state === "failed"
                              ? "border-red-400/40 bg-red-500/10"
                              : "border-border bg-background"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>{presentPipelineStage(stage.key, stage.label)}</span>
                        <span className="text-xs text-muted-foreground">{stageStatusLabel(state)}</span>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{uiI18n.t("runPanel", {ns: "novelPipelineTab"})}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <AiButton onClick={() => onRunPipeline()} disabled={isRunningPipeline || !hasCharacters}>{uiI18n.t("startBatchWriting", {ns: "novelPipelineTab"})}</AiButton>
                  <AiButton
                    variant="outline"
                    onClick={() => {
                      if (!lowScoreRange) {
                        return;
                      }
                      onRunPipeline({
                        startOrder: lowScoreRange.startOrder,
                        endOrder: lowScoreRange.endOrder,
                        skipCompleted: true,
                      });
                    }}
                    disabled={isRunningPipeline || !lowScoreRange}
                  >{uiI18n.t("rerunLowScoringChapters", {ns: "novelPipelineTab"})}</AiButton>
                  <Button variant="outline" onClick={exportPipelineReport}>{uiI18n.t("exportRunReport", {ns: "novelPipelineTab"})}</Button>
                  <AiButton onClick={onGenerateBible} disabled={isBibleStreaming || !hasCharacters}>{uiI18n.t("generateStoryBible", {ns: "novelPipelineTab"})}</AiButton>
                  <Button variant="secondary" onClick={onAbortBible} disabled={!isBibleStreaming}>{uiI18n.t("stopStoryBibleGeneration", {ns: "novelPipelineTab"})}</Button>
                  <AiButton onClick={onGenerateBeats} disabled={isBeatsStreaming || !hasCharacters}>{uiI18n.t("generatePlotBeats", {ns: "novelPipelineTab"})}</AiButton>
                  <Button variant="secondary" onClick={onAbortBeats} disabled={!isBeatsStreaming}>{uiI18n.t("stopPlotBeatGeneration", {ns: "novelPipelineTab"})}</Button>
                </div>
                {lowScoreRange ? (
                  <div className="text-xs text-muted-foreground"><UiText namespace="novelPipelineTab" messageKey="valuecountNumberLowScoringChaptersRerunRangeChaptersStartorder" values={{valueCount: (lowScoreRange.count), startOrder: (lowScoreRange.startOrder), endOrder: (lowScoreRange.endOrder)}} /></div>
                ) : (
                  <div className="text-xs text-muted-foreground">{uiI18n.t("noChaptersAreBelowTheThreshold", {ns: "novelPipelineTab"})}</div>
                )}
                <div className="rounded-md border p-3 text-sm">
                  <div className="mb-2 font-medium">{uiI18n.t("runStatus", {ns: "novelPipelineTab"})}</div>
                  {pipelineJob ? (
                    <div className="space-y-1">
                      <div><UiText namespace="novelPipelineTab" messageKey="runIdId" values={{id: (pipelineJob.id)}} /></div>
                      <div><UiText namespace="novelPipelineTab" messageKey="status2" values={{status: (presentPipelineStatus(pipelineJob.status))}} /></div>
                      <TaskRecordActions kind="novel_pipeline" id={pipelineJob.id} status={pipelineJob.status} title={uiI18n.t("chapterGeneration", {ns: "novelPipelineTab"})} allowStop allowDelete={false} />
                      <div><UiText namespace="novelPipelineTab" messageKey="currentStageLabel" values={{value1: (presentPipelineStage(pipelineJob.currentStage))}} /></div>
                      <div><UiText namespace="novelPipelineTab" messageKey="currentChapterValue1" values={{value1: (pipelineJob.currentItemLabel || "-")}} /></div>
                      <div><UiText namespace="novelPipelineTab" messageKey="progressValue1Number" values={{value1: (Math.round((pipelineJob.progress ?? 0) * 100))}} /></div>
                      <div><UiText namespace="novelPipelineTab" messageKey="completedCompletedcountNumberTotalcountNumber" values={{completedCount: (pipelineJob.completedCount), totalCount: (pipelineJob.totalCount)}} /></div>
                      <div><UiText namespace="novelPipelineTab" messageKey="retriesRetrycountNumberMaxretriesNumber" values={{retryCount: (pipelineJob.retryCount), maxRetries: (pipelineJob.maxRetries)}} /></div>
                      {pipelineJob.lastErrorType ? <div><UiText namespace="novelPipelineTab" messageKey="failureTypeLasterrortype" values={{lastErrorType: (pipelineJob.lastErrorType)}} /></div> : null}
                      {pipelineJob.error ? <div className="text-red-600"><UiText namespace="novelPipelineTab" messageKey="errorError" values={{error: (pipelineJob.error)}} /></div> : null}
                    </div>
                  ) : (
                    <div className="text-muted-foreground">{uiI18n.t("noPipelineRunIsActive", {ns: "novelPipelineTab"})}</div>
                  )}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <StreamOutput content={bibleStreamContent} isStreaming={isBibleStreaming} onAbort={onAbortBible} error={bibleStreamError} />
                  <StreamOutput content={beatsStreamContent} isStreaming={isBeatsStreaming} onAbort={onAbortBeats} error={beatsStreamError} />
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </details>

      <details className="group rounded-2xl border border-border/70 bg-background/95 p-4">
        <summary className="cursor-pointer list-none">
          <CollapsibleSummary
            title={uiI18n.t("qualityReportsAndSavedMaterials", {ns: "novelPipelineTab"})}
            description={uiI18n.t("expandToReadQualityReportsTheSavedStoryBible", {ns: "novelPipelineTab"})}
          />
        </summary>

        <div className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{uiI18n.t("qualityReportOverview", {ns: "novelPipelineTab"})}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {qualitySummary ? (
                <div className="grid gap-2 md:grid-cols-3">
                  <Badge variant="outline"><UiText namespace="novelPipelineTab" messageKey="coherenceCoherenceNumber" values={{coherence: (qualitySummary.coherence)}} /></Badge>
                  <Badge variant="outline"><UiText namespace="novelPipelineTab" messageKey="repetitionRepetitionNumber" values={{repetition: (qualitySummary.repetition)}} /></Badge>
                  <Badge variant="outline"><UiText namespace="novelPipelineTab" messageKey="pacingPacingNumber" values={{pacing: (qualitySummary.pacing)}} /></Badge>
                  <Badge variant="outline"><UiText namespace="novelPipelineTab" messageKey="voiceVoiceNumber" values={{voice: (qualitySummary.voice)}} /></Badge>
                  <Badge variant="outline"><UiText namespace="novelPipelineTab" messageKey="engagementEngagementNumber" values={{engagement: (qualitySummary.engagement)}} /></Badge>
                  <Badge variant="default"><UiText namespace="novelPipelineTab" messageKey="overallOverallNumber" values={{overall: (qualitySummary.overall)}} /></Badge>
                </div>
              ) : (
                <div className="text-sm text-muted-foreground">{uiI18n.t("noQualityReportYet", {ns: "novelPipelineTab"})}</div>
              )}
              <div className="space-y-2 text-sm">
                {chapterReports.slice(0, 10).map((item, index) => (
                  <div key={`${item.chapterId ?? "novel"}-${index}`} className="rounded-md border p-2">
                    <div><UiText namespace="novelPipelineTab" messageKey="chapterValue1" values={{value1: (item.chapterId ?? uiI18n.t("wholeBook", {ns: "novelPipelineTab"}))}} /></div>
                    <div className="text-muted-foreground"><UiText namespace="novelPipelineTab" messageKey="overallOverallNumberCoherenceCoherenceNumberRepetitionRepetitionNumber" values={{overall: (item.overall), coherence: (item.coherence), repetition: (item.repetition)}} /></div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>{uiI18n.t("savedStoryBible", {ns: "novelPipelineTab"})}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {bible ? (
                  <>
                    <div className="rounded-md border p-2"><div className="font-medium">{uiI18n.t("mainStoryPromise", {ns: "novelPipelineTab"})}</div><div className="text-muted-foreground">{bible.mainPromise ?? uiI18n.t("none", {ns: "novelPipelineTab"})}</div></div>
                    <div className="rounded-md border p-2"><div className="font-medium">{uiI18n.t("coreSetting", {ns: "novelPipelineTab"})}</div><div className="text-muted-foreground">{bible.coreSetting ?? uiI18n.t("none", {ns: "novelPipelineTab"})}</div></div>
                    <div className="rounded-md border p-2">
                      <div className="font-medium">{uiI18n.t("storyBibleWorldNotes", {ns: "novelPipelineTab"})}</div>
                      <div className="text-xs leading-5 text-muted-foreground">{uiI18n.t("theseNotesBelongToTheStoryBibleChapterWriting", {ns: "novelPipelineTab"})}</div>
                      <div className="mt-2 text-muted-foreground">{bible.worldRules ?? uiI18n.t("none", {ns: "novelPipelineTab"})}</div>
                    </div>
                  </>
                ) : (
                  <div className="text-muted-foreground">{uiI18n.t("noStoryBibleYet", {ns: "novelPipelineTab"})}</div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>{uiI18n.t("savedPlotBeats", {ns: "novelPipelineTab"})}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {plotBeats.length > 0 ? (
                  plotBeats.slice(0, 20).map((beat) => (
                    <div key={beat.id} className="rounded-md border p-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-medium"><UiText namespace="novelPipelineTab" messageKey="chapterWithTitle" values={{value1: (beat.chapterOrder ?? "-"), title: (beat.title)}} /></div>
                        <Badge variant="outline">{beat.status}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground"><UiText namespace="novelPipelineTab" messageKey="typeBeattype" values={{beatType: (beat.beatType)}} /></div>
                    </div>
                  ))
                ) : (
                  <div className="text-muted-foreground">{uiI18n.t("noPlotBeatsYet", {ns: "novelPipelineTab"})}</div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </details>
    </div>
  );
}
