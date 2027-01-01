import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber, formatDateTime, localizeMessage } from "@/i18n";
import type {
  AuditReport,
  Chapter,
  ReplanRecommendation,
  ReplanResult,
  StoryPlan,
  StoryStateSnapshot,
} from "@ai-novel/shared/types/novel";
import type { SSEFrame } from "@ai-novel/shared/types/api";
import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import {
  readChapterQualityDebtDetails,
  type ChapterQualityDebtDetails,
  type ChapterQualityDebtSource,
} from "@ai-novel/shared/types/chapterQualityLoop";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import StreamOutput from "@/components/common/StreamOutput";
import {
  ChapterRuntimeAuditCard,
  ChapterRuntimeContextCard,
  ChapterRuntimeLengthCard,
  ChapterRuntimeStyleReviewCard,
} from "../ChapterRuntimePanels";
import {
  hasText,
  parseChapterScenePlanForDisplay,
  type AssetTabKey,
  MetricBadge,
} from "../chapterExecution.shared";

interface ChapterExecutionReferencePanelProps {
  selectedChapter?: Chapter;
  assetTab: AssetTabKey;
  onAssetTabChange: (tab: AssetTabKey) => void;
  chapterPlan?: StoryPlan | null;
  latestStateSnapshot?: StoryStateSnapshot | null;
  chapterAuditReports: AuditReport[];
  replanRecommendation?: ReplanRecommendation | null;
  onReplanChapter: () => void;
  isReplanningChapter: boolean;
  lastReplanResult?: ReplanResult | null;
  chapterQualityReport?: {
    coherence: number;
    repetition: number;
    pacing: number;
    voice: number;
    engagement: number;
    overall: number;
    issues?: string | null;
  };
  chapterRuntimePackage?: ChapterRuntimePackage | null;
  reviewResult: {
    issues?: Array<{ category: string; fixSuggestion: string }>;
  } | null;
  openAuditIssues: Array<{ id: string; auditType: string; fixSuggestion: string }>;
  repairStreamContent: string;
  repairStreamError?: string | null;
  isRepairStreaming: boolean;
  repairStreamingChapterId?: string | null;
  repairStreamingChapterLabel?: string | null;
  repairRunStatus?: Extract<SSEFrame, { type: "run_status" }> | null;
  onAbortRepair: () => void;
}

function PanelHintCard(props: { title: string; content: string }) {
  useUiTranslation("novelChapterInsights");
  return (
    <div className="rounded-xl border border-border/70 bg-background/90 p-3">
      <div className="text-xs text-muted-foreground">{props.title}</div>
      <div className="mt-2 text-sm leading-6 text-foreground">{props.content}</div>
    </div>
  );
}

function ReferenceNotice(props: { title: string; description: string }) {
  useUiTranslation("novelChapterInsights");
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-sm text-amber-900">
      <div className="font-medium">{props.title}</div>
      <div className="mt-1 leading-6 text-amber-800">{props.description}</div>
    </div>
  );
}

const QUALITY_DEBT_SOURCE_LABELS: Record<ChapterQualityDebtSource, string> = {
  get manual_review(){return uiI18n.t("presentation.manualReview", {ns: "novelChapterInsights"});},
  get pipeline_review(){return uiI18n.t("presentation.aiTextReview", {ns: "novelChapterInsights"});},
  get repair_recheck(){return uiI18n.t("presentation.reviewAfterAiRevision", {ns: "novelChapterInsights"});},
};

function formatQualityDebtAttempts(details: ChapterQualityDebtDetails): string {
  if (details.repairAttemptsUsed === null) {
    return uiI18n.t("presentation.attemptsUnknown",{ns:"novelChapterInsights",allowed:details.repairAttemptsAllowed});
  }
  if (details.repairAttemptsAllowed === 0) {
    return uiI18n.t("presentation.attemptsDisabled",{ns:"novelChapterInsights",used:details.repairAttemptsUsed});
  }
  return uiI18n.t("presentation.attemptsRatio",{ns:"novelChapterInsights",used:details.repairAttemptsUsed,allowed:details.repairAttemptsAllowed});
}

function formatQualityDebtTime(value: string | null): string {
  if (!value) return uiI18n.t("presentation.timeNotRecorded", {ns: "novelChapterInsights"});
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? uiI18n.t("presentation.timeNotRecorded", {ns: "novelChapterInsights"})
    : formatDateTime(date,{ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function ChapterExecutionReferencePanel(props: ChapterExecutionReferencePanelProps) {
  useUiTranslation("novelChapterInsights");
  const {
    selectedChapter,
    assetTab,
    onAssetTabChange,
    chapterPlan,
    latestStateSnapshot,
    chapterAuditReports,
    replanRecommendation,
    onReplanChapter,
    isReplanningChapter,
    lastReplanResult,
    chapterQualityReport,
    chapterRuntimePackage,
    reviewResult,
    openAuditIssues,
    repairStreamContent,
    repairStreamError,
    isRepairStreaming,
    repairStreamingChapterId,
    repairStreamingChapterLabel,
    repairRunStatus,
    onAbortRepair,
  } = props;

  if (!selectedChapter) {
    return (
      <div className="rounded-2xl border border-dashed border-border/70 bg-background p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("selectAChapterToViewItsTaskSheetScene", {ns: "novelChapterInsights"})}</div>
    );
  }

  const runtimePackage = chapterRuntimePackage?.chapterId === selectedChapter.id ? chapterRuntimePackage : null;
  const chapterObjective = chapterPlan?.objective ?? selectedChapter.expectation ?? uiI18n.t("presentation.addAChapterPlanToDefineThisChapterS", {ns: "novelChapterInsights"});
  const scenePlan = parseChapterScenePlanForDisplay(selectedChapter);
  const isSelectedChapterRepairStreaming = isRepairStreaming && repairStreamingChapterId === selectedChapter.id;
  const isSelectedChapterRepairFinalizing = isSelectedChapterRepairStreaming && repairRunStatus?.phase === "finalizing";
  const visibleRepairStreamContent = repairStreamingChapterId === selectedChapter.id ? repairStreamContent : "";
  const hasVisibleRepairOutput = hasText(visibleRepairStreamContent);
  const repairingOtherChapter = isRepairStreaming && repairStreamingChapterId && repairStreamingChapterId !== selectedChapter.id;
  const detailTab = assetTab === "content" ? "taskSheet" : assetTab;
  const qualityDebt = readChapterQualityDebtDetails(selectedChapter.riskFlags);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border/70 bg-background p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-base font-semibold text-foreground">{uiI18n.t("contextDiagnostics", {ns: "novelChapterInsights"})}</div>
            <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("viewTheChapterSTasksQualityFeedbackAndRevision", {ns: "novelChapterInsights"})}</div>
          </div>
          <Badge variant="outline" className="shrink-0"><UiText namespace="novelChapterInsights" messageKey="chapter2" values={{order: (selectedChapter.order)}} /></Badge>
        </div>
      </div>

      {qualityDebt ? (
        <div className="rounded-2xl bg-amber-50/80 p-4 text-sm text-amber-950">
          <div className="font-semibold">{uiI18n.t("thisChapterHasQualityIssuesToRefine", {ns: "novelChapterInsights"})}</div>
          <div className="mt-2 leading-6 text-amber-900/85">{localizeMessage(qualityDebt.reasonUiMessage,qualityDebt.reason)}</div>
          <div className="mt-3 grid gap-2 text-xs text-amber-900/75 sm:grid-cols-2">
            <span><UiText namespace="novelChapterInsights" messageKey="sourceLabel" values={{value1: (qualityDebt.source ? QUALITY_DEBT_SOURCE_LABELS[qualityDebt.source] : uiI18n.t("earlierQualityRecord", {ns: "novelChapterInsights"}))}} /></span>
            <span><UiText namespace="novelChapterInsights" messageKey="automaticRepair" values={{value1: (formatQualityDebtAttempts(qualityDebt))}} /></span>
            <span><UiText namespace="novelChapterInsights" messageKey="recorded" values={{value1: (formatQualityDebtTime(qualityDebt.evaluatedAt))}} /></span>
          </div>
          {qualityDebt.issueCodes.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs text-amber-900/70">{uiI18n.t("issueCodes", {ns: "novelChapterInsights"})}</span>
              {qualityDebt.issueCodes.map((code) => <Badge key={code} variant="secondary">{code}</Badge>)}
            </div>
          ) : null}
          <Button asChild size="sm" variant="outline" className="mt-3 bg-background text-foreground">
            <Link to={`/novels/${selectedChapter.novelId}/edit?stage=pipeline&chapterId=${encodeURIComponent(selectedChapter.id)}`}>{uiI18n.t("openQualityRevision", {ns: "novelChapterInsights"})}</Link>
          </Button>
        </div>
      ) : null}

      <Tabs value={detailTab} onValueChange={(value) => onAssetTabChange(value as AssetTabKey)}>
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-2xl bg-muted/50 p-1.5">
          <TabsTrigger value="taskSheet" className="rounded-xl text-xs">{uiI18n.t("taskSheet", {ns: "novelChapterInsights"})}</TabsTrigger>
          <TabsTrigger value="sceneCards" className="rounded-xl text-xs">{uiI18n.t("scenesTab", {ns: "novelChapterInsights"})}</TabsTrigger>
          <TabsTrigger value="quality" className="rounded-xl text-xs">{uiI18n.t("quality", {ns: "novelChapterInsights"})}</TabsTrigger>
          <TabsTrigger value="repair" className="rounded-xl text-xs">{uiI18n.t("repair", {ns: "novelChapterInsights"})}</TabsTrigger>
          <TabsTrigger value="content" className="col-span-2 rounded-xl text-xs">{uiI18n.t("contextDiagnostics2", {ns: "novelChapterInsights"})}</TabsTrigger>
        </TabsList>

        <TabsContent value="taskSheet" className="space-y-3">
          <div className="rounded-2xl border bg-muted/20 p-4">
            <div className="text-xs text-muted-foreground">{uiI18n.t("chapterTaskSheet", {ns: "novelChapterInsights"})}</div>
            <div className="mt-3 whitespace-pre-wrap text-sm leading-7">
              {selectedChapter.taskSheet?.trim() || uiI18n.t("generateATaskSheetWithAiBeforeContinuingThis", {ns: "novelChapterInsights"})}
            </div>
          </div>
          <PanelHintCard title={uiI18n.t("chapterGoal", {ns: "novelChapterInsights"})} content={chapterObjective} />
          <PanelHintCard title={uiI18n.t("latestState", {ns: "novelChapterInsights"})} content={latestStateSnapshot?.summary || uiI18n.t("presentation.noStateSummaryIsAvailable", {ns: "novelChapterInsights"})} />
          <ChapterRuntimeContextCard
            runtimePackage={runtimePackage}
            chapterPlan={chapterPlan}
            stateSnapshot={latestStateSnapshot}
          />
        </TabsContent>

        <TabsContent value="sceneCards" className="space-y-3">
          <ChapterRuntimeLengthCard runtimePackage={runtimePackage} />
          {scenePlan ? (
            <div className="space-y-3">
              <div className="rounded-2xl border bg-muted/20 p-4">
                <div className="text-xs text-muted-foreground">{uiI18n.t("sceneLengthPlan", {ns: "novelChapterInsights"})}</div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <MetricBadge label={uiI18n.t("chapterGoal", {ns: "novelChapterInsights"})} value={uiI18n.t("presentation.characterCount",{ns:"novelChapterInsights",count:scenePlan.targetWordCount})} />
                  <MetricBadge label={uiI18n.t("sceneCount", {ns: "novelChapterInsights"})} value={formatNumber(scenePlan.scenes.length)} />
                </div>
              </div>
              {scenePlan.scenes.map((scene, index) => (
                <div key={scene.key} className="rounded-2xl border bg-background p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline"><UiText namespace="novelChapterInsights" messageKey="sceneNumberLabel" values={{value1: (index + 1)}} /></Badge>
                    <Badge variant="secondary"><UiText namespace="novelChapterInsights" messageKey="characters" values={{targetWordCount: (scene.targetWordCount)}} /></Badge>
                  </div>
                  <div className="mt-3 text-sm font-semibold text-foreground">{scene.title}</div>
                  <div className="mt-2 text-sm leading-6 text-muted-foreground">{scene.purpose}</div>
                  <div className="mt-3 space-y-2">
                    <PanelHintCard title={uiI18n.t("mustAdvance", {ns: "novelChapterInsights"})} content={scene.mustAdvance.join("；") || uiI18n.t("presentation.none2", {ns: "novelChapterInsights"})} />
                    <PanelHintCard title={uiI18n.t("mustPreserve", {ns: "novelChapterInsights"})} content={scene.mustPreserve.join("；") || uiI18n.t("presentation.none2", {ns: "novelChapterInsights"})} />
                    <PanelHintCard title={uiI18n.t("entryState", {ns: "novelChapterInsights"})} content={scene.entryState} />
                    <PanelHintCard title={uiI18n.t("endingState", {ns: "novelChapterInsights"})} content={scene.exitState} />
                  </div>
                  {scene.forbiddenExpansion.length > 0 ? (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-sm leading-6 text-amber-900"><UiText namespace="novelChapterInsights" messageKey="doNotExpand" values={{value1: (scene.forbiddenExpansion.join("；"))}} /></div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border bg-muted/20 p-4">
              <div className="text-xs text-muted-foreground">{uiI18n.t("scenePlan", {ns: "novelChapterInsights"})}</div>
              <div className="mt-3 whitespace-pre-wrap text-sm leading-7">
                {selectedChapter.sceneCards?.trim()
                  ? uiI18n.t("regenerateTheOlderScenePlanToPrepareTheChapter", {ns: "novelChapterInsights"})
                  : uiI18n.t("noScenePlanIsAvailable", {ns: "novelChapterInsights"})}
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="quality" className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <MetricBadge label={uiI18n.t("overall", {ns: "novelChapterInsights"})} value={String(chapterQualityReport?.overall ?? selectedChapter.qualityScore ?? "-")} />
            <MetricBadge label={uiI18n.t("coherence", {ns: "novelChapterInsights"})} value={String(chapterQualityReport?.coherence ?? "-")} />
            <MetricBadge label={uiI18n.t("repetition", {ns: "novelChapterInsights"})} value={String(chapterQualityReport?.repetition ?? "-")} />
            <MetricBadge label={uiI18n.t("pacingLabel", {ns: "novelChapterInsights"})} value={String(chapterQualityReport?.pacing ?? selectedChapter.pacingScore ?? "-")} />
            <MetricBadge label={uiI18n.t("writingStyle", {ns: "novelChapterInsights"})} value={String(chapterQualityReport?.voice ?? "-")} />
            <MetricBadge label={uiI18n.t("engagement", {ns: "novelChapterInsights"})} value={String(chapterQualityReport?.engagement ?? "-")} />
          </div>

          <div className="rounded-2xl border p-4 text-sm">
            <div className="font-semibold text-foreground">{uiI18n.t("recentReviewIssues", {ns: "novelChapterInsights"})}</div>
            {reviewResult?.issues?.length ? (
              <div className="mt-3 space-y-2 text-xs text-muted-foreground">
                {reviewResult.issues.slice(0, 5).map((item, index) => (
                  <div key={`${item.category}-${index}`} className="rounded-xl border p-3">
                    <div className="font-medium text-foreground">{item.category}</div>
                    <div className="mt-1 leading-6">{item.fixSuggestion}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 text-xs leading-6 text-muted-foreground">{uiI18n.t("noRecentReviewIssues", {ns: "novelChapterInsights"})}</div>
            )}
          </div>

          <div className="rounded-2xl border p-4 text-sm">
            <div className="font-semibold text-foreground">{uiI18n.t("detailedReviewIssues", {ns: "novelChapterInsights"})}</div>
            {openAuditIssues.length > 0 ? (
              <div className="mt-3 space-y-2 text-xs text-muted-foreground">
                {openAuditIssues.slice(0, 6).map((item) => (
                  <div key={item.id} className="rounded-xl border p-3">
                    <div className="font-medium text-foreground">{item.auditType}</div>
                    <div className="mt-1 leading-6">{item.fixSuggestion}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 text-xs leading-6 text-muted-foreground">{uiI18n.t("noDetailedReviewIssues", {ns: "novelChapterInsights"})}</div>
            )}
          </div>

          <ChapterRuntimeAuditCard
            runtimePackage={runtimePackage}
            auditReports={chapterAuditReports}
            replanRecommendation={replanRecommendation}
            onReplan={onReplanChapter}
            isReplanning={isReplanningChapter}
            lastReplanResult={lastReplanResult}
          />
          <ChapterRuntimeStyleReviewCard styleReview={runtimePackage?.styleReview} />
        </TabsContent>

        <TabsContent value="repair" className="space-y-3">
          {repairingOtherChapter ? (
            <ReferenceNotice
              title={uiI18n.t("anotherChapterIsBeingRevised", {ns: "novelChapterInsights"})}
              description={uiI18n.t("isBeingRevisedOpenThatChapterToViewIts", {ns: "novelChapterInsights", value1: uiTextValue((repairStreamingChapterLabel ?? uiI18n.t("anotherChapter", {ns: "novelChapterInsights"})), "template")})}
            />
          ) : null}

          {(isSelectedChapterRepairStreaming || hasVisibleRepairOutput) ? (
            <StreamOutput
              title={uiI18n.t("revisionOutput", {ns: "novelChapterInsights"})}
              emptyText={isSelectedChapterRepairFinalizing
                ? (repairRunStatus?.message ?? uiI18n.t("revisionOutputIsCompleteTheTextIsBeingSaved", {ns: "novelChapterInsights"}))
                : uiI18n.t("waitingForRevisionOutput", {ns: "novelChapterInsights"})}
              content={visibleRepairStreamContent}
              isStreaming={isSelectedChapterRepairStreaming}
              onAbort={isSelectedChapterRepairFinalizing ? undefined : onAbortRepair}
              error={repairStreamingChapterId === selectedChapter.id ? repairStreamError : null}
            />
          ) : null}

          <div className="rounded-2xl border bg-muted/20 p-4">
            <div className="text-xs text-muted-foreground">{uiI18n.t("revisionHistory", {ns: "novelChapterInsights"})}</div>
            <div className="mt-3 max-h-[420px] overflow-y-auto whitespace-pre-wrap text-sm leading-7">
              {selectedChapter.repairHistory?.trim() || uiI18n.t("noRevisionHistoryIsAvailable", {ns: "novelChapterInsights"})}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="content" className="space-y-3">
          <ChapterRuntimeContextCard
            runtimePackage={null}
            chapterPlan={chapterPlan}
            stateSnapshot={latestStateSnapshot}
          />
          <ChapterRuntimeAuditCard
            runtimePackage={null}
            auditReports={chapterAuditReports}
            replanRecommendation={replanRecommendation}
            onReplan={onReplanChapter}
            isReplanning={isReplanningChapter}
            lastReplanResult={lastReplanResult}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
