import { authorFeedback, createUiMessageError } from "../../i18n/index.ts";
import {presentDirectorField} from "@/lib/directorPresentation";
import { presentNovelWorkspaceTabLabel } from "@/pages/novels/novelEditor/navigation/presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  History,
  LayoutDashboard,
  ListTodo,
} from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { DirectorLockScope } from "@ai-novel/shared/types/novelDirector";
import type { VolumePlan } from "@ai-novel/shared/types/novel";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import { getNovelDetail, getNovelQualityReport, getNovelVolumeWorkspace } from "@/api/novel";
import { getNovelWorld } from "@/api/novelWorldSlice";
import { getDirectorBookAutomationProjection, getDirectorRuntimeProjection, getDirectorTaskSnapshot } from "@/api/novelDirector";
import { continueNovelWorkflow, getActiveAutoDirectorTask } from "@/api/novelWorkflow";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import DirectorBookAutomationCard from "@/components/autoDirector/DirectorBookAutomationCard";
import NovelAutoDirectorProgressPanel from "@/pages/novels/components/NovelAutoDirectorProgressPanel";
import { stripLegacyTaskUrlParams } from "@/lib/legacyTaskUrlParams";
import { cn } from "@/lib/utils";
import { resolveDirectorContinueMode, resolveWorkflowContinuationFeedback } from "@/lib/novelWorkflowContinuation";
import {
  applyAutoDirectorResetStepReadiness,
  extractAutoDirectorResetStepsFromMeta,
  resolveAutoDirectorResetStepsForWorkflowProgress,
  shouldShowBookAutomationProjectionWithoutActiveTask,
} from "./novelWorkspaceRailState";
import { shouldQueryLongFormWorkspaceRailData } from "./novelWorkspaceRailPolicy";
import {
  NOVEL_WORKSPACE_FLOW_STEPS,
  normalizeNovelWorkspaceTab,
  tabFromDirectorProgress,
  type NovelWorkspaceFlowTab,
  type NovelWorkspaceTab,
} from "@/pages/novels/novelWorkspaceNavigation";

interface NovelWorkspaceRailProps {
  novelId: string;
  chapterId?: string;
  collapsed: boolean;
  onToggle: () => void;
  onSwitchToProjectNav?: () => void;
}

function hasVolumePlanContent(volume: VolumePlan): boolean {
  return [
    volume.summary,
    volume.openingHook,
    volume.mainPromise,
    volume.primaryPressureSource,
    volume.coreSellingPoint,
    volume.escalationMode,
    volume.protagonistChange,
    volume.midVolumeRisk,
    volume.climax,
    volume.payoffType,
    volume.nextVolumeHook,
    volume.resetPoint,
  ].some((value) => Boolean(value?.trim())) || volume.openPayoffs.length > 0;
}

function hasChapterPlanContent(chapter: VolumePlan["chapters"][number]): boolean {
  return Boolean(chapter.summary?.trim())
    || Boolean(chapter.purpose?.trim())
    || Boolean(chapter.mustAvoid?.trim())
    || Boolean(chapter.taskSheet?.trim())
    || typeof chapter.conflictLevel === "number"
    || typeof chapter.revealLevel === "number"
    || typeof chapter.targetWordCount === "number"
    || chapter.payoffRefs.length > 0;
}

function formatTaskStatus(status: string | null | undefined): string {
  const key = status === "running" || status === "queued" || status === "waiting_approval" || status === "failed" || status === "succeeded" ? status : "idle";
  return uiI18n.t(`presentation.workspace.taskStatus.${key}`, { ns: "layout" });
}

export default function NovelWorkspaceRail(props: NovelWorkspaceRailProps) {
  useUiTranslation(["layout", "novelEditView"]);
  const { novelId, chapterId = "", collapsed, onToggle, onSwitchToProjectNav } = props;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [progressDialogOpen, setProgressDialogOpen] = useState(false);
  const activeTab = useMemo<NovelWorkspaceTab>(() => {
    if (location.pathname.includes("/chapters/")) {
      return "chapter";
    }
    return normalizeNovelWorkspaceTab(searchParams.get("stage"));
  }, [location.pathname, searchParams]);
  const novelDetailQuery = useQuery({
    queryKey: queryKeys.novels.detail(novelId),
    queryFn: () => getNovelDetail(novelId),
    enabled: Boolean(novelId),
  });
  const novelDetail = novelDetailQuery.data?.data;
  const shouldLoadLongFormData = shouldQueryLongFormWorkspaceRailData({
    novelId,
    isDetailResolved: Boolean(novelDetail),
    narrativeForm: novelDetail?.narrativeForm,
  });
  const novelWorldQuery = useQuery({
    queryKey: queryKeys.novels.novelWorld(novelId),
    queryFn: () => getNovelWorld(novelId),
    enabled: shouldLoadLongFormData,
  });
  const volumeWorkspaceQuery = useQuery({
    queryKey: queryKeys.novels.volumeWorkspace(novelId),
    queryFn: () => getNovelVolumeWorkspace(novelId),
    enabled: shouldLoadLongFormData,
  });
  const qualityReportQuery = useQuery({
    queryKey: queryKeys.novels.qualityReport(novelId),
    queryFn: () => getNovelQualityReport(novelId),
    enabled: shouldLoadLongFormData,
  });
  const activeTaskQuery = useQuery({
    queryKey: queryKeys.novels.autoDirectorTask(novelId),
    queryFn: () => getActiveAutoDirectorTask(novelId),
    enabled: shouldLoadLongFormData,
    refetchInterval: (query) => {
      const task = query.state.data?.data;
      return task && (task.status === "queued" || task.status === "running" || task.status === "waiting_approval")
        ? 4000
        : false;
    },
  });
  const bookAutomationQuery = useQuery({
    queryKey: queryKeys.novels.directorBookAutomation(novelId),
    queryFn: () => getDirectorBookAutomationProjection(novelId),
    enabled: shouldLoadLongFormData,
    retry: false,
    refetchInterval: (query) => {
      const status = query.state.data?.data?.projection?.status;
      return status === "queued" || status === "running" || status === "waiting_approval" ? 4000 : false;
    },
  });

  const workspace = volumeWorkspaceQuery.data?.data;
  const qualitySummary = qualityReportQuery.data?.data?.summary;
  const latestActiveTask = activeTaskQuery.isFetchedAfterMount
    ? activeTaskQuery.data?.data ?? null
    : null;
  const activeTask = latestActiveTask?.status === "cancelled" ? null : latestActiveTask;
  const latestBookAutomationProjection = bookAutomationQuery.data?.data?.projection ?? null;
  const bookAutomationProjection = latestBookAutomationProjection?.status === "cancelled"
    ? null
    : latestBookAutomationProjection;
  const visibleBookAutomationProjection = useMemo(() => {
    if (!bookAutomationProjection) {
      return null;
    }
    if (activeTask) {
      return bookAutomationProjection;
    }
    return shouldShowBookAutomationProjectionWithoutActiveTask({
      status: bookAutomationProjection.status,
      latestTaskId: bookAutomationProjection.latestTask?.id ?? null,
    })
      ? bookAutomationProjection
      : null;
  }, [activeTask, bookAutomationProjection]);
  const runtimeProjectionQuery = useQuery({
    queryKey: queryKeys.tasks.directorRuntime(activeTask?.id ?? "none"),
    queryFn: () => getDirectorRuntimeProjection(activeTask?.id as string),
    enabled: Boolean(activeTask?.id),
    retry: false,
    refetchInterval: () => (
      activeTask && (activeTask.status === "queued" || activeTask.status === "running" || activeTask.status === "waiting_approval")
        ? 4000
        : false
    ),
  });
  const runtimeSnapshotQuery = useQuery({
    queryKey: queryKeys.tasks.directorTaskSnapshot(activeTask?.id ?? "none"),
    queryFn: () => getDirectorTaskSnapshot(activeTask?.id as string),
    enabled: Boolean(activeTask?.id),
    retry: false,
    refetchInterval: () => (
      activeTask && (activeTask.status === "queued" || activeTask.status === "running" || activeTask.status === "waiting_approval")
        ? 4000
        : false
    ),
  });
  const runtimeProjectionFromQuery = runtimeProjectionQuery.data?.data?.projection ?? null;
  const runtimeSnapshot = runtimeSnapshotQuery.data?.data?.snapshot ?? null;
  const dashboardView = runtimeSnapshot?.dashboardView ?? null;
  const runtimeProjection = runtimeSnapshot?.projection ?? runtimeProjectionFromQuery;
  const resetSteps = useMemo(
    () => extractAutoDirectorResetStepsFromMeta(activeTask?.meta),
    [activeTask?.meta],
  );
  const reviewScope = useMemo(() => {
    const rawMeta = activeTask?.meta;
    if (!rawMeta || typeof rawMeta !== "object") {
      return null;
    }
    const directorSession = (rawMeta as { directorSession?: { reviewScope?: DirectorLockScope | null } }).directorSession;
    return directorSession?.reviewScope ?? null;
  }, [activeTask?.meta]);
  const workflowCurrentTab = useMemo(
    () => tabFromDirectorProgress({
      currentStage: activeTask?.currentStage,
      currentItemKey: activeTask?.currentItemKey,
      checkpointType: activeTask?.checkpointType,
      reviewScope,
      status: activeTask?.status,
    }),
    [
      activeTask?.checkpointType,
      activeTask?.currentItemKey,
      activeTask?.currentStage,
      reviewScope,
    ],
  );
  const effectiveResetSteps = useMemo(
    () => resolveAutoDirectorResetStepsForWorkflowProgress(resetSteps, workflowCurrentTab),
    [resetSteps, workflowCurrentTab],
  );

  const stepReadiness = useMemo(() => {
    const basicReady = Boolean(novelDetail?.title?.trim());
    const worldReady = Boolean(novelWorldQuery.data?.data?.hasNovelWorld);
    const outlineReady = Boolean(workspace?.strategyPlan) || (workspace?.volumes ?? []).some((volume) => hasVolumePlanContent(volume));
    const structuredReady = (workspace?.beatSheets ?? []).some((sheet) => sheet.beats.length > 0)
      || (workspace?.volumes ?? []).some((volume) => volume.chapters.some((chapter) => hasChapterPlanContent(chapter)));
    const chapterReady = (novelDetail?.chapters ?? []).some((chapter) => Boolean(chapter.content?.trim()));
    const characterReady = (novelDetail?.characters ?? []).length > 0;
    const storyMacroReady = characterReady
      || outlineReady
      || structuredReady
      || chapterReady
      || Boolean(novelDetail?.bible)
      || Boolean((novelDetail?.plotBeats ?? []).length);
    const pipelineReady = Boolean(qualitySummary && qualitySummary.overall >= 75);

    return applyAutoDirectorResetStepReadiness({
      basic: basicReady,
      story_macro: storyMacroReady,
      world: worldReady,
      character: characterReady,
      outline: outlineReady,
      structured: structuredReady,
      chapter: chapterReady,
      pipeline: pipelineReady,
    } satisfies Record<NovelWorkspaceFlowTab, boolean>, effectiveResetSteps);
  }, [effectiveResetSteps, novelDetail?.bible, novelDetail?.chapters, novelDetail?.characters, novelDetail?.plotBeats, novelWorldQuery.data?.data?.hasNovelWorld, qualitySummary, workspace]);

  const workflowIndex = workflowCurrentTab
    ? NOVEL_WORKSPACE_FLOW_STEPS.findIndex((item) => item.key === workflowCurrentTab)
    : -1;

  const stepStates = useMemo(() => (
    NOVEL_WORKSPACE_FLOW_STEPS.map((step, index) => {
      const isSelected = activeTab === step.key;
      const isWorkflowCurrent = workflowCurrentTab === step.key;
      const isReset = effectiveResetSteps.has(step.key);
      const isDone = !isReset && (
        workflowIndex >= 0
          ? index < workflowIndex
          : stepReadiness[step.key]
      );
      const statusLabel = isWorkflowCurrent
        ? isSelected ? "current" : "inProgress"
        : isSelected
          ? "viewing"
          : isDone
            ? "completed"
            : "pending";

      return {
        ...step,
        label: presentNovelWorkspaceTabLabel(step.key),
        isSelected,
        isWorkflowCurrent,
        isDone,
        statusLabel: uiI18n.t(`presentation.workspace.stepStatus.${statusLabel}`, { ns: "layout" }),
      };
    })
  ), [activeTab, effectiveResetSteps, stepReadiness, workflowCurrentTab, workflowIndex, uiI18n.resolvedLanguage]);

  const completedStepCount = stepStates.filter((item) => item.isDone).length;
  const workflowProgressCount = workflowIndex >= 0 ? workflowIndex + 1 : completedStepCount;
  const novelTitle = novelDetail?.title?.trim() || uiI18n.t("aiNovelWritingWorkbench", { ns: "layout" });
  const runtimeActionSummary = runtimeProjection?.nextActionLabel
    ? uiI18n.t("presentation.workspace.nextStep", { ns: "layout", action: runtimeProjection.nextActionLabel })
    : null;
  const runtimeSummary = presentDirectorField(dashboardView,"currentAction")?.trim()
    || (dashboardView?.requiresUserAction
      ? uiI18n.t("presentation.workspace.needsAttention", { ns: "layout", reason: presentDirectorField(dashboardView,"userActionReason") ?? uiI18n.t("presentation.workspace.inspectCheckpoint", { ns: "layout" }) })
      : null)
    || presentDirectorField(runtimeSnapshot?.displayState,"currentAction")?.trim()
      || runtimeProjection?.headline
      || runtimeActionSummary
      || runtimeProjection?.currentLabel
      || runtimeProjection?.lastEventSummary
      || runtimeProjection?.blockedReason
      || null;
  const cockpitSummary = activeTask
    ? runtimeSummary
      || (activeTask.status === "failed"
      ? activeTask.lastError || uiI18n.t("presentation.workspace.interrupted", { ns: "layout" })
      : activeTask.status === "waiting_approval"
        ? uiI18n.t("presentation.workspace.waiting", { ns: "layout", step: presentNovelWorkspaceTabLabel(workflowCurrentTab ?? activeTab) })
      : activeTask.currentItemLabel || uiI18n.t("presentation.workspace.advancing", { ns: "layout", step: presentNovelWorkspaceTabLabel(workflowCurrentTab ?? activeTab) }))
    : uiI18n.t("presentation.workspace.noBackgroundTask", { ns: "layout" });
  const cockpitProjection = useMemo(() => {
    if (!visibleBookAutomationProjection || !runtimeSummary?.trim()) {
      return visibleBookAutomationProjection;
    }
    const summary = runtimeSummary.trim();
    return {
      ...visibleBookAutomationProjection,
      userHeadline: summary,
      headline: summary,
      detail: summary,
      automationSummary: summary,
    };
  }, [runtimeSummary, visibleBookAutomationProjection, uiI18n.resolvedLanguage]);

  const goToTab = (tab: NovelWorkspaceTab) => {
    const next = stripLegacyTaskUrlParams(searchParams);
    next.set("stage", tab);
    if (tab === "chapter" && chapterId) {
      next.set("chapterId", chapterId);
    } else if (tab !== "chapter") {
      next.delete("chapterId");
    }
    navigate(`/novels/${novelId}/edit?${next.toString()}`);
  };

  const openTaskCenter = () => {
    setProgressDialogOpen(false);
    const next = stripLegacyTaskUrlParams(searchParams);
    if (activeTask?.id || visibleBookAutomationProjection?.latestTask?.id) {
      next.set("taskPanel", "1");
    }
    const query = next.toString();
    navigate(`/novels/${novelId}/edit${query ? `?${query}` : ""}`);
  };

  const openProgressDialog = () => {
    if (!activeTask?.id) {
      openTaskCenter();
      return;
    }
    setProgressDialogOpen(true);
  };

  const progressDialogMode = activeTask?.status === "failed" || activeTask?.status === "cancelled"
    ? "execution_failed"
    : "execution_progress";
  const continueDirectorMutation = useMutation({
    mutationFn: async () => {
      if (!activeTask?.id) {
        throw createUiMessageError(authorFeedback("nothingToResume"));
      }
      return continueNovelWorkflow(activeTask.id, {
        continuationMode: resolveDirectorContinueMode(activeTask),
      });
    },
    onSuccess: async (response) => {
      await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.autoDirectorTask(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.directorBookAutomation(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks.detail("novel_workflow", activeTask?.id ?? "") }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks.directorTaskSnapshot(activeTask?.id ?? "") }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks.directorRuntime(activeTask?.id ?? "") }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      const feedback = resolveWorkflowContinuationFeedback(response.data, {
        mode: resolveDirectorContinueMode(activeTask),
      });
      if (feedback.tone === "error") {
        toast.error(feedback.message);
        return;
      }
      toast.success(feedback.message);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("continueFailed", { ns: "interaction" }));
    },
  });

  return (
    <>
      <aside
        className={cn(
          "border-r border-border/60 bg-muted/10 backdrop-blur transition-[width] duration-200",
          collapsed ? "w-[84px]" : "w-[248px]",
        )}
      >
        <div className="flex h-[calc(100dvh-4rem)] flex-col gap-3 p-3">
          <div className={cn("flex items-center gap-2", collapsed ? "justify-center" : "justify-between")}>
            {!collapsed ? (
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-background text-primary shadow-sm">
                  <BookOpenText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">{uiI18n.t("creationWorkbench", {ns: "layout"})}</div>
                  <div className="truncate text-sm font-semibold text-foreground">{novelTitle}</div>
                </div>
              </div>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-muted-foreground"
              onClick={onToggle}
              aria-label={collapsed ? uiI18n.t("expandCreationNav", {ns: "layout"}) : uiI18n.t("collapseCreationNav", {ns: "layout"})}
              title={collapsed ? uiI18n.t("expandCreationNav", {ns: "layout"}) : uiI18n.t("collapseCreationNav", {ns: "layout"})}
            >
              {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </Button>
          </div>

        {!collapsed ? (
          <Button
            type="button"
            variant="outline"
            className="justify-start bg-background"
            onClick={() => navigate("/novels")}
          >{uiI18n.t("backToNovelList", {ns: "layout"})}</Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="mx-auto h-9 w-9"
            onClick={() => navigate("/novels")}
            title={uiI18n.t("backToNovelList", {ns: "layout"})}
            aria-label={uiI18n.t("backToNovelList", {ns: "layout"})}
          >
            <BookOpenText className="h-4 w-4" />
          </Button>
        )}

        {!collapsed ? (
          <div className="rounded-2xl bg-background/75 px-3 py-2 text-xs text-muted-foreground">
            <div className="flex items-center justify-between gap-2">
              <span><UiText namespace="layout" messageKey="flowLabel" values={{value1: presentNovelWorkspaceTabLabel(workflowCurrentTab ?? activeTab)}} /></span>
              <span>{workflowProgressCount}/{NOVEL_WORKSPACE_FLOW_STEPS.length}</span>
            </div>
          </div>
        ) : null}

        <nav className="flex-1 space-y-1 overflow-y-auto pr-1">
          {stepStates.map((step, index) => (
            <button
              key={step.key}
              type="button"
              title={collapsed ? step.label : undefined}
              aria-current={step.isSelected ? "step" : undefined}
              onClick={() => goToTab(step.key)}
              className={cn(
                "relative flex w-full items-center rounded-xl text-left transition-colors",
                collapsed ? "justify-center px-2 py-3" : "gap-3 px-3 py-3",
                step.isWorkflowCurrent && step.isSelected
                  ? "bg-sky-500/15 text-foreground shadow-sm ring-1 ring-sky-500/25"
                  : step.isWorkflowCurrent
                  ? "bg-sky-500/10 text-foreground"
                  : step.isSelected
                    ? "bg-slate-950 text-white shadow-sm"
                    : step.isDone
                      ? "bg-emerald-500/10 text-foreground"
                      : "text-muted-foreground hover:bg-background/75 hover:text-foreground",
              )}
            >
              {step.isWorkflowCurrent && !step.isSelected ? (
                <span className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-sky-400" />
              ) : null}
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  step.isWorkflowCurrent
                    ? "bg-sky-600 text-white"
                    : step.isSelected
                    ? "bg-white/15 text-white"
                    : step.isDone
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-background text-muted-foreground",
                )}
              >
                {index + 1}
              </span>
              {!collapsed ? (
                <>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{step.label}</span>
                  <span
                    className={cn(
                      "shrink-0 text-[11px] font-medium",
                      step.isWorkflowCurrent
                        ? "text-sky-700 dark:text-sky-300"
                        : step.isSelected
                        ? "text-white/80"
                        : step.isDone
                          ? "text-emerald-700 dark:text-emerald-300"
                          : "text-muted-foreground",
                    )}
                  >
                    {step.statusLabel}
                  </span>
                </>
              ) : null}
            </button>
          ))}
        </nav>

        <div className="space-y-2 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => goToTab("history")}
            title={uiI18n.t("versionHistory", {ns: "layout"})}
            className={cn(
              "flex w-full items-center rounded-xl transition-colors hover:bg-background/75",
              collapsed ? "justify-center px-2 py-3" : "gap-3 px-3 py-3 text-left",
              activeTab === "history" && "bg-slate-950 text-white shadow-sm",
            )}
          >
            <History className="h-4 w-4 shrink-0" />
            {!collapsed ? <span className="text-sm font-medium">{uiI18n.t("versionHistory", {ns: "layout"})}</span> : null}
          </button>

          {!collapsed ? (
            <DirectorBookAutomationCard
              projection={cockpitProjection}
              fallbackStatusLabel={formatTaskStatus(activeTask?.status)}
              fallbackSummary={cockpitSummary}
              compact
              onOpenProgress={openProgressDialog}
              onOpenTaskCenter={openTaskCenter}
              onSwitchToProjectNav={onSwitchToProjectNav}
            />
          ) : (
            <div className="flex flex-col items-center gap-2">
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-9 w-9"
                onClick={openProgressDialog}
                title={uiI18n.t("viewDirectorProgressStatus", {ns: "layout", value1: uiTextValue((formatTaskStatus(activeTask?.status)), "template")})}
                aria-label={uiI18n.t("viewDirectorProgress", {ns: "layout"})}
              >
                <ListTodo className="h-4 w-4" />
              </Button>
              {onSwitchToProjectNav ? (
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="h-9 w-9"
                  onClick={onSwitchToProjectNav}
                  title={uiI18n.t("switchToProjectNav", {ns: "layout"})}
                  aria-label={uiI18n.t("switchToProjectNav", {ns: "layout"})}
                >
                  <LayoutDashboard className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          )}
        </div>
      </div>
      </aside>

      <Dialog open={progressDialogOpen} onOpenChange={setProgressDialogOpen}>
        <DialogContent className="max-h-[88vh] overflow-hidden p-0 sm:max-w-5xl">
          <DialogHeader className="border-b px-5 py-4 text-left">
            <DialogTitle>{uiI18n.t("aiDirectorProgress", {ns: "layout"})}</DialogTitle>
            <DialogDescription>{uiI18n.t("aiDirectorProgressDescription", {ns: "layout"})}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[calc(88vh-6.5rem)] overflow-y-auto p-4 sm:p-6">
            <NovelAutoDirectorProgressPanel
              mode={progressDialogMode}
              task={activeTask}
              taskId={activeTask?.id ?? ""}
              titleHint={novelTitle}
              fallbackError={activeTask?.lastError ?? null}
              onConfirmAndContinue={() => continueDirectorMutation.mutate()}
              isConfirmingAndContinuing={continueDirectorMutation.isPending}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
