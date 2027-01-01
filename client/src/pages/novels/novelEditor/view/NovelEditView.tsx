import {presentNovelWorkspaceTabLabel as getNovelWorkspaceTabLabel} from "../navigationLabels.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {presentDirectorField} from "@/lib/directorPresentation";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import KnowledgeBindingPanel from "@/components/knowledge/KnowledgeBindingPanel";
import AITakeoverContainer from "@/components/workflow/AITakeoverContainer";
import ChapterManagementTab from "../../components/ChapterManagementTab";
import DirectorFactDebugDialog from "../../components/DirectorFactDebugDialog";
import DirectorStepCalibrationDialog from "../../components/DirectorStepCalibrationDialog";
import NovelCharacterPanel from "../../components/NovelCharacterPanel";
import NovelTaskDrawer from "../../components/NovelTaskDrawer";
import OutlineTab from "../../components/OutlineTab";
import PipelineTab from "../../components/PipelineTab";
import StoryMacroPlanTab from "../../components/StoryMacroPlanTab";
import StructuredOutlineTab from "../../components/StructuredOutlineTab";
import VersionHistoryTab from "../../components/VersionHistoryTab";
import BasicInfoTab from "../../components/BasicInfoTab";
import WorldSetupTab from "../../components/WorldSetupTab";
import { devResetNovelChapters } from "@/api/novel";
import { toast } from "@/components/ui/toast";
import { queryKeys } from "@/api/queryKeys";
import MobileNovelEditView from "../../mobile/MobileNovelEditView";
import type { NovelEditViewProps } from "../../components/NovelEditView.types";
import {
  getNovelWorkspaceFlowStepIndex,

  NOVEL_WORKSPACE_FLOW_STEPS,
  normalizeNovelWorkspaceTab,
  tabFromDirectorDisplayStage,
} from "../navigation/policy";
import { StepHero } from "../../components/workspaceShell";
import DirectorVersionControl from "@/components/directorVersion/DirectorVersionControl";
import { DemoAiUnavailableNotice } from "@/components/layout/demo/DemoAiUnavailableNotice";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";

export default function NovelEditView(props: NovelEditViewProps) {
  useUiTranslation("novelEditView");
  const isMobileViewport = useIsMobileViewport();

  if (isMobileViewport) {
    return <MobileNovelEditView {...props} />;
  }

  return <DesktopNovelEditView {...props} />;
}

function DesktopNovelEditView(props: NovelEditViewProps) {
  useUiTranslation("novelEditView");
  useUiTranslation("directorMetadata");
  const {
    id,
    activeTab,
    workflowCurrentTab,
    exportControls,
    basicTab,
    worldTab,
    storyMacroTab,
    outlineTab,
    structuredTab,
    chapterTab,
    pipelineTab,
    characterTab,
    takeover,
    taskDrawer,
    directorStepCalibration,
    activeStepTakeoverEntry,
    onSwitchToSimpleMode,
    isSwitchingToSimpleMode = false,
  } = props;

  const [isProjectToolsOpen, setIsProjectToolsOpen] = useState(false);
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const demo = useDemoSession();
  const queryClient = useQueryClient();

  const resetChaptersMutation = useMutation({
    mutationFn: () => devResetNovelChapters(id),
    onSuccess: async (result) => {
      toast.success(uiI18n.t("presentation.resetComplete", {ns:"novelEditView",count:result.resetCount}));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapters(id) }),
      ]);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotResetChaptersPleaseTryAgain", {ns: "novelEditView"}));
    },
  });

  const totalChapters = chapterTab.chapters.length;
  const generatedChapters = chapterTab.chapters.filter((item) => Boolean(item.content?.trim())).length;
  const pendingRepairs = pipelineTab.chapterReports.filter(
    (item) => item.overall < pipelineTab.pipelineForm.qualityThreshold,
  ).length;
  const currentModel = pipelineTab.pipelineJob?.payload
    ? (() => {
        try {
          const parsed = JSON.parse(pipelineTab.pipelineJob.payload) as { model?: string };
          return parsed.model ?? "default";
        } catch {
          return "default";
        }
      })()
    : "default";

  const pendingResourceProposalCount = taskDrawer?.resourceProposals?.length ?? 0;
  const taskAttentionLabel = (() => {
    if (pendingResourceProposalCount > 0) {
      return uiI18n.t("presentation.resourceCount", {ns:"novelEditView",count:pendingResourceProposalCount});
    }
    if (!taskDrawer?.task) {
      return null;
    }
    if (taskDrawer.task.pendingManualRecovery) {
      return uiI18n.t("presentation.awaitingRecovery", {ns: "novelEditView"});
    }
    if (taskDrawer.task.status === "failed") {
      return uiI18n.t("presentation.error", {ns: "novelEditView"});
    }
    if (taskDrawer.task.status === "waiting_approval") {
      return uiI18n.t("presentation.awaitingReview", {ns: "novelEditView"});
    }
    if (taskDrawer.task.status === "running" || taskDrawer.task.status === "queued") {
      return uiI18n.t("presentation.inProgress", {ns: "novelEditView"});
    }
    return uiI18n.t("presentation.latestTask", {ns: "novelEditView"});
  })();

  const normalizedActiveTab = normalizeNovelWorkspaceTab(activeTab);
  const normalizedWorkflowTab = normalizeNovelWorkspaceTab(workflowCurrentTab ?? activeTab);
  const guidedFlowTab = normalizedActiveTab === "history"
    ? normalizedWorkflowTab === "history"
      ? "basic"
      : normalizedWorkflowTab
    : normalizedActiveTab;
  const novelTitle = basicTab.basicForm.title.trim() || uiI18n.t("presentation.untitledNovel", {ns: "novelEditView"});
  const directorDisplayState = taskDrawer?.snapshot?.displayState ?? null;
  const currentPageLabel = getNovelWorkspaceTabLabel(normalizedActiveTab);
  const currentStepLabel = presentDirectorField(directorDisplayState,"stageLabel") ?? currentPageLabel;
  const recommendedWorkflowTab = directorDisplayState
    ? tabFromDirectorDisplayStage(directorDisplayState.stageKey)
    : normalizedWorkflowTab;
  const workflowStepLabel = recommendedWorkflowTab
    ? getNovelWorkspaceTabLabel(recommendedWorkflowTab)
    : null;
  const stepIndex = directorDisplayState?.stepIndex ?? getNovelWorkspaceFlowStepIndex(guidedFlowTab);
  const progressLabel = stepIndex >= 0
    ? uiI18n.t("presentation.stepProgress", {ns:"novelEditView",index:stepIndex+1,total:directorDisplayState?.totalSteps ?? NOVEL_WORKSPACE_FLOW_STEPS.length})
    : null;
  const showWorkflowRecommendation = Boolean(
    recommendedWorkflowTab
    && recommendedWorkflowTab !== normalizedActiveTab,
  );
  const isTakeoverLoading = takeover?.mode === "loading";
  const hideTakeoverEntry = takeover?.mode === "running" || takeover?.mode === "waiting";
  const workspaceTone = taskDrawer?.task?.status === "failed"
    ? "danger"
    : taskDrawer?.task?.status === "waiting_approval"
      ? "warning"
      : taskDrawer?.task?.status === "running" || taskDrawer?.task?.status === "queued"
        ? "info"
        : "neutral";

  const renderActivePanel = () => {
    switch (activeTab) {
      case "basic":
        return <BasicInfoTab {...basicTab} />;
      case "world":
        return <WorldSetupTab {...worldTab} />;
      case "outline":
        return <OutlineTab {...outlineTab} />;
      case "story_macro":
        return <StoryMacroPlanTab {...storyMacroTab} />;
      case "structured":
        return <StructuredOutlineTab {...structuredTab} />;
      case "chapter":
        return <ChapterManagementTab {...chapterTab} />;
      case "pipeline":
        return <PipelineTab {...pipelineTab} />;
      case "character":
        return <NovelCharacterPanel {...characterTab} />;
      case "history":
        return <VersionHistoryTab novelId={id} />;
      default:
        return <BasicInfoTab {...basicTab} />;
    }
  };

  return (
    <div className="space-y-5 lg:space-y-6">
      {id ? (
        <StepHero
          tone={workspaceTone}
          eyebrow={(
            <>
              <span className="truncate font-semibold text-foreground">{novelTitle}</span>
              <DirectorVersionControl novelId={id} version="v1"/>
              {progressLabel ? <span>{progressLabel}</span> : null}
              <span><UiText namespace="novelEditView" messageKey="currentPageCurrentpagelabel" values={{currentPageLabel: (currentPageLabel)}} /></span>
            </>
          )}
          title={currentStepLabel}
          description={showWorkflowRecommendation && workflowStepLabel
            ? uiI18n.t("suggestedNextStepOpenWorkflowsteplabelToContinue", {ns: "novelEditView", workflowStepLabel: uiTextValue((workflowStepLabel), "template")})
            : uiI18n.t("prepareTheWritingAssetsForThisStepOrLet", {ns: "novelEditView"})}
          actions={(
            <>
            {onSwitchToSimpleMode ? (
              <Button type="button" variant="outline" onClick={onSwitchToSimpleMode} disabled={isSwitchingToSimpleMode}>
                {isSwitchingToSimpleMode ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {uiI18n.t("simpleMode", {ns: "novelEditView"})}</Button>
            ) : null}
            {!demo && !hideTakeoverEntry ? (
              isTakeoverLoading ? (
                <Button type="button" size="sm" disabled>
                  <Loader2 className="animate-spin" />
                  {uiI18n.t("aiDirectorTakeover", {ns: "novelEditView"})}</Button>
              ) : activeStepTakeoverEntry
            ) : null}

            {!demo ? (
            <Dialog open={isExportDialogOpen} onOpenChange={setIsExportDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="outline">{uiI18n.t("exportTab", {ns: "novelEditView"})}</Button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>{uiI18n.t("exportProjectContent", {ns: "novelEditView"})}</DialogTitle>
                  <DialogDescription>{uiI18n.t("exportTheStepYouAreViewingExportTheBook", {ns: "novelEditView"})}</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base"><UiText namespace="novelEditView" messageKey="currentStepCurrentsteplabel" values={{currentStepLabel: (currentStepLabel)}} /></CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => exportControls.onExportCurrent("markdown")}
                        disabled={!exportControls.canExportCurrentStep || exportControls.isExportingCurrentMarkdown}
                      >
                        {exportControls.isExportingCurrentMarkdown ? uiI18n.t("exporting", {ns: "novelEditView"}) : "Markdown"}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => exportControls.onExportCurrent("json")}
                        disabled={!exportControls.canExportCurrentStep || exportControls.isExportingCurrentJson}
                      >
                        {exportControls.isExportingCurrentJson ? uiI18n.t("exporting", {ns: "novelEditView"}) : "JSON"}
                      </Button>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">{uiI18n.t("wholeNovel", {ns: "novelEditView"})}</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => exportControls.onExportFull("txt")}
                        disabled={exportControls.isExportingFullTxt}
                      >
                        {exportControls.isExportingFullTxt ? uiI18n.t("exporting", {ns: "novelEditView"}) : uiI18n.t("chapterTextTxt", {ns: "novelEditView"})}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => exportControls.onExportFull("zip")}
                        disabled={exportControls.isExportingFullZip}
                      >
                        {exportControls.isExportingFullZip ? uiI18n.t("exporting", {ns: "novelEditView"}) : uiI18n.t("chaptersZip", {ns: "novelEditView"})}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => exportControls.onExportFull("markdown")}
                        disabled={exportControls.isExportingFullMarkdown}
                      >
                        {exportControls.isExportingFullMarkdown ? uiI18n.t("exporting", {ns: "novelEditView"}) : "Markdown"}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => exportControls.onExportFull("json")}
                        disabled={exportControls.isExportingFullJson}
                      >
                        {exportControls.isExportingFullJson ? uiI18n.t("exporting", {ns: "novelEditView"}) : "JSON"}
                      </Button>
                    </CardContent>
                  </Card>
                </div>
              </DialogContent>
            </Dialog>
            ) : null}

            <DirectorFactDebugDialog novelId={id} taskId={taskDrawer?.task?.id ?? null} />

            <Dialog open={isProjectToolsOpen} onOpenChange={setIsProjectToolsOpen}>
              <DialogTrigger asChild>
                <Button variant="outline">{uiI18n.t("projectTools", {ns: "novelEditView"})}</Button>
              </DialogTrigger>
              <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-4xl overflow-auto">
                <DialogHeader>
                  <DialogTitle>{uiI18n.t("projectTools", {ns: "novelEditView"})}</DialogTitle>
                  <DialogDescription>{uiI18n.t("viewProjectStatisticsTheSelectedModelRecentTasksAnd", {ns: "novelEditView"})}</DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 md:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle>{uiI18n.t("chapterProgress", {ns: "novelEditView"})}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p><UiText namespace="novelEditView" messageKey="generatedchaptersNumberValue2NumberWritten" values={{generatedChapters: (generatedChapters), value2: (Math.max(totalChapters, 1))}} /></p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>{uiI18n.t("chaptersAwaitingRepair", {ns: "novelEditView"})}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p>{pendingRepairs}</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>{uiI18n.t("selectedModel", {ns: "novelEditView"})}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p>{currentModel}</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>{uiI18n.t("latestTask", {ns: "novelEditView"})}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p>{pipelineTab.pipelineJob?.status ?? "idle"}</p>
                    </CardContent>
                  </Card>
                </div>
                <KnowledgeBindingPanel targetType="novel" targetId={id} title={uiI18n.t("referenceKnowledge", {ns: "novelEditView"})} />

                {/* 开发工具区 —— 仅在 DEV 环境可见 */}
                {import.meta.env.DEV ? (
                  <Card className="border-dashed border-yellow-500/60 bg-yellow-50/30 dark:bg-yellow-950/10">
                    <CardHeader>
                      <CardTitle className="text-sm text-yellow-700 dark:text-yellow-400">{uiI18n.t("developerTools", {ns: "novelEditView"})}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      <p className="text-xs text-muted-foreground">{uiI18n.t("resettingClearsAllChapterTextFactLedgersSummariesAnd", {ns: "novelEditView"})}</p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-yellow-500/60 text-yellow-700 hover:bg-yellow-100 dark:text-yellow-400 dark:hover:bg-yellow-900/30"
                        disabled={resetChaptersMutation.isPending}
                        onClick={() => {
                          if (window.confirm(uiI18n.t("presentation.confirmReset", {ns:"novelEditView",count:totalChapters}))) {
                            resetChaptersMutation.mutate();
                          }
                        }}
                      >
                        {resetChaptersMutation.isPending
                          ? <><Loader2 className="animate-spin" />{uiI18n.t("resetting", {ns: "novelEditView"})}</>
                          : <><RotateCcw />{uiI18n.t("resetAllChapterText", {ns: "novelEditView"})}</>}
                      </Button>
                    </CardContent>
                  </Card>
                ) : null}
              </DialogContent>
            </Dialog>

            <Button
              variant={taskDrawer?.task?.status === "failed" ? "destructive" : "secondary"}
              onClick={() => taskDrawer?.onOpenChange(true)}
            >
              {uiI18n.t("executionDetails", {ns: "novelEditView"})}{taskAttentionLabel ? <Badge variant="secondary">{taskAttentionLabel}</Badge> : null}
            </Button>
            {directorStepCalibration ? <DirectorStepCalibrationDialog {...directorStepCalibration} /> : null}
            </>
          )}
        />
      ) : null}

      {demo ? <DemoAiUnavailableNotice compact /> : null}

      <div className="space-y-4 pt-1">
        {takeover ? (
          <AITakeoverContainer
            mode={takeover.mode}
            title={takeover.title}
            description={takeover.description}
            progress={takeover.progress}
            currentAction={takeover.currentAction}
            checkpointLabel={takeover.checkpointLabel}
            taskId={takeover.taskId}
            actions={takeover.actions}
          >
            {renderActivePanel()}
          </AITakeoverContainer>
        ) : (
          renderActivePanel()
        )}
      </div>

      {taskDrawer ? <NovelTaskDrawer {...taskDrawer} /> : null}
    </div>
  );
}
