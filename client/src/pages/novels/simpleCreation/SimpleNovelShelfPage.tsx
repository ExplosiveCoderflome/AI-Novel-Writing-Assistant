import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber, formatDateTime, localizeMessage } from "@/i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import DirectorVersionControl from "@/components/directorVersion/DirectorVersionControl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  BookOpenText,
  CheckCircle2,
  Clock3,
  Eye,
  FileText,
  Loader2,
  PauseCircle,
  Settings2,
  Sparkles,
} from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { ChapterQualityDebtDetails, ChapterQualityDebtSource } from "@ai-novel/shared/types/chapterQualityLoop";
import type { SimpleCreationShelfChapterStatus } from "@ai-novel/shared/types/novel";
import {
  getSimpleCreationShelf,
  setNovelCreationExperience,
} from "@/api/novel";
import { continueNovelWorkflow } from "@/api/novelWorkflow";
import { queryKeys } from "@/api/queryKeys";
import { stripLegacyTaskUrlParams } from "@/lib/legacyTaskUrlParams";
import { getTaskCenterLink } from "@/lib/novelWorkflowTaskUi";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/toast";
import SimpleCreationMaterialsPanel from "./SimpleCreationMaterialsPanel";
import OnboardingTip from "@/components/onboarding/OnboardingTip";
import { WorkspaceReadError } from "@/components/onboarding/WorkspaceReadError";
import SimpleCreationIssueGovernancePanel from "./SimpleCreationIssueGovernancePanel";
import NovelBookDeliveryActions from "../components/NovelBookDeliveryActions";

const STATUS_LABELS: Record<SimpleCreationShelfChapterStatus, string> = {
  get waiting_planning(){return uiI18n.t("presentation.awaitingPlanning", {ns: "simpleCreation"});},
  get waiting_writing(){return uiI18n.t("presentation.awaitingDrafting", {ns: "simpleCreation"});},
  get generating(){return uiI18n.t("presentation.generating", {ns: "simpleCreation"});},
  get reviewing(){return uiI18n.t("presentation.reviewingAndRepairing", {ns: "simpleCreation"});},
  get quality_debt(){return uiI18n.t("presentation.savedNeedsRefinement", {ns: "simpleCreation"});},
  get replan_required(){return uiI18n.t("presentation.awaitingReplanning", {ns: "simpleCreation"});},
  get completed(){return uiI18n.t("presentation.completed", {ns: "simpleCreation"});},
  get error(){return uiI18n.t("presentation.error", {ns: "simpleCreation"});},
};

const QUALITY_DEBT_SOURCE_LABELS: Record<ChapterQualityDebtSource, string> = {
  get manual_review(){return uiI18n.t("presentation.manualReview", {ns: "simpleCreation"});},
  get pipeline_review(){return uiI18n.t("presentation.aiProseReview", {ns: "simpleCreation"});},
  get repair_recheck(){return uiI18n.t("presentation.recheckAfterAiRepair", {ns: "simpleCreation"});},
};

function formatQualityDebtSource(source: ChapterQualityDebtSource | null): string {
  return source ? QUALITY_DEBT_SOURCE_LABELS[source] : uiI18n.t("presentation.historicalQualityRecord", {ns: "simpleCreation"});
}

function formatQualityDebtAttempts(details: ChapterQualityDebtDetails): string {
  if (details.repairAttemptsUsed === null) {
    return uiI18n.t("presentation.unknownRepairAttempts", {ns: "simpleCreation", allowed: details.repairAttemptsAllowed});
  }
  if (details.repairAttemptsAllowed === 0) {
    return uiI18n.t("presentation.disabledRepairAttempts", {ns: "simpleCreation", used: details.repairAttemptsUsed});
  }
  return uiI18n.t("presentation.repairAttempts", {ns: "simpleCreation", used: details.repairAttemptsUsed, allowed: details.repairAttemptsAllowed});
}

function formatQualityDebtTime(value: string | null): string {
  if (!value) return uiI18n.t("presentation.timeNotRecorded", {ns: "simpleCreation"});
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? uiI18n.t("presentation.timeNotRecorded", {ns: "simpleCreation"})
    : formatDateTime(date, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? uiI18n.t("presentation.updateTimeUnknown", {ns: "simpleCreation"})
    : uiI18n.t("presentation.updatedAt", {ns: "simpleCreation", date: formatDateTime(date, { month: "short", day: "numeric" })});
}

function formatWordCount(value: number): string {
  const count = Math.max(0, Math.round(value));
  return uiI18n.t("presentation.characterLength", {ns: "simpleCreation", count, quantity: formatNumber(count)});
}

export default function SimpleNovelShelfPage() {
  useUiTranslation("simpleCreation");
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const selectedChapterId = searchParams.get("chapterId");

  useEffect(() => {
    const cleaned = stripLegacyTaskUrlParams(searchParams);
    if (cleaned.toString() !== searchParams.toString()) {
      setSearchParams(cleaned, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const shelfQuery = useQuery({
    queryKey: queryKeys.novels.simpleShelf(id),
    queryFn: () => getSimpleCreationShelf(id),
    enabled: Boolean(id),
    retry: false,
    refetchInterval: (query) => {
      if (!query.state.data?.data) return false;
      const status = query.state.data?.data?.progress.status;
      return status === "running" || status === "queued" ? 3000 : 10000;
    },
  });
  const shelf = shelfQuery.data?.data ?? null;
  const readableChapters = useMemo(
    () => shelf?.chapters.filter((chapter) => Boolean(chapter.content?.trim())) ?? [],
    [shelf?.chapters],
  );
  const selectedChapter = useMemo(
    () => selectedChapterId
      ? readableChapters.find((chapter) => chapter.id === selectedChapterId)
      : readableChapters.at(-1),
    [readableChapters, selectedChapterId],
  );
  const selectChapter = useCallback((chapterId: string) => setSearchParams((current) => {
    const next = stripLegacyTaskUrlParams(current);
    next.set("chapterId", chapterId);
    return next;
  }, { replace: true }), [setSearchParams]);

  useEffect(() => {
    // Keep the initial reading position while background writing adds chapters.
    if (!selectedChapterId && selectedChapter && shelf?.novel.creationExperience === "simple") {
      selectChapter(selectedChapter.id);
    }
  }, [selectedChapterId, selectedChapter, shelf?.novel.creationExperience, selectChapter]);

  useEffect(() => {
    if (shelf?.novel.creationExperience === "professional") {
      navigate(`/novels/${id}/edit`, { replace: true });
    }
  }, [id, navigate, shelf?.novel.creationExperience]);

  const retryMutation = useMutation({
    mutationFn: async () => {
      const directorTaskId = shelf?.progress.directorTaskId;
      if (!directorTaskId) {
        throw new Error(uiI18n.t("presentation.noRecoverableAiTaskFound", {ns: "simpleCreation"}));
      }
      // 书架已投影出本书最近的自动导演任务。重规划检查点会将任务标记为
      // failed，因此不能再用“仅运行中任务”的查询覆盖这个恢复锚点。
      return continueNovelWorkflow(directorTaskId, { continuationMode: "auto_execute_range" });
    },
    onSuccess: async () => {
      toast.success(shelf?.progress.recoveryAction === "replan_and_continue"
        ? uiI18n.t("presentation.aiIsPreservingSavedProseReplanningLaterChaptersAnd", {ns: "simpleCreation"})
        : uiI18n.t("presentation.aiIsPreparingUpcomingContentAndContinuingTheNovel", {ns: "simpleCreation"}));
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.simpleShelf(id) });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.recoveryFailedTryAgain", {ns: "simpleCreation"})),
  });

  const switchExperienceMutation = useMutation({
    mutationFn: () => setNovelCreationExperience(id, "professional"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["novels", id] });
      navigate(`/novels/${id}/edit`, { replace: true });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotSwitchModesTryAgain", {ns: "simpleCreation"})),
  });

  if (id && shelfQuery.isPending) {
    return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> {(" " + uiI18n.t("openingTheChapterShelf", {ns: "simpleCreation"}))}</div>;
  }
  if (!shelf) {
    return <WorkspaceReadError resource="章节书架" error={shelfQuery.error} retrying={shelfQuery.isFetching}
      onRetry={() => void shelfQuery.refetch()} />;
  }

  const savedDraftCount = readableChapters.length;
  const stableChapterCount = shelf.progress.completedChapters;
  const totalChapterCount = shelf.progress.totalChapters || shelf.chapters.length;
  const interruption = shelf.progress.interruption;
  const interruptionTitle = interruption && {
    replan: uiI18n.t("presentation.laterChaptersNeedReplanning", {ns: "simpleCreation"}),
    failed: uiI18n.t("presentation.creationInterrupted", {ns: "simpleCreation"}),
    waiting_confirmation: uiI18n.t("presentation.awaitingConfirmationToContinue", {ns: "simpleCreation"}),
    paused: uiI18n.t("presentation.creationPaused", {ns: "simpleCreation"}),
  }[interruption.kind];

  return (
    <div className="min-h-screen bg-muted/20">
      <div className="mx-auto max-w-[1480px] space-y-4 px-3 py-4 sm:px-5 lg:px-8">
        <header className="overflow-hidden rounded-3xl border border-border bg-background shadow-sm">
          <div className="bg-muted/[0.28] px-5 py-5 sm:px-7 sm:py-6">
            <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
              <div className="min-w-0">
                <Button variant="ghost" size="sm" asChild className="-ml-2 px-2 text-muted-foreground hover:bg-background hover:text-foreground">
                  <Link to="/novels"><ArrowLeft className="h-4 w-4" /> {(" " + uiI18n.t("backToNovelList", {ns: "simpleCreation"}))}</Link>
                </Button>
                <div className="mt-4 flex items-start gap-3">
                  <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 sm:flex">
                    <BookOpenText className="h-6 w-6 text-primary" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{shelf.novel.title}</h1>
                      <DirectorVersionControl novelId={id!} version="v1" />
                      <Badge variant="outline">{uiI18n.t("simpleModeReadingShelf", {ns: "simpleCreation"})}</Badge>
                    </div>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{uiI18n.t("readTheNovelAndTrackItsProgressHereWhile", {ns: "simpleCreation"})}</p>
                  </div>
                </div>
              </div>

              <div className="w-full rounded-2xl border border-border/80 bg-background/80 p-4 shadow-sm xl:max-w-sm">
                <div className="flex items-center justify-between gap-3 text-sm text-foreground">
                  <span className="text-muted-foreground">{uiI18n.t("creationProgress", {ns: "simpleCreation"})}</span>
                  <span className="font-semibold">{shelf.progress.percent}%</span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary/70 transition-all" style={{ width: `${shelf.progress.percent}%` }} />
                </div>
                <div className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                  {shelf.progress.status === "paused" || shelf.progress.status === "failed" ? <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /> : <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
                  <span>{shelf.progress.currentAction}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 divide-x border-t border-border sm:grid-cols-4">
            <div className="p-4 sm:px-6"><div className="text-xs text-muted-foreground">{uiI18n.t("finalizedDrafts", {ns: "simpleCreation"})}</div><div className="mt-1 text-sm font-normal text-muted-foreground"><UiText namespace="simpleCreation" messageKey="presentation.stableProgress" count={totalChapterCount} values={{quantity: <span className="text-xl font-semibold text-foreground">{formatNumber(stableChapterCount)}</span>, target: totalChapterCount ? formatNumber(totalChapterCount) : "—"}} /></div></div>
            <div className="p-4 sm:px-6"><div className="text-xs text-muted-foreground">{uiI18n.t("savedProse", {ns: "simpleCreation"})}</div><div className="mt-1 text-sm font-normal text-muted-foreground"><UiText namespace="simpleCreation" messageKey="presentation.readableChapters" count={savedDraftCount} values={{quantity: <span className="text-xl font-semibold text-foreground">{formatNumber(savedDraftCount)}</span>}} /></div></div>
            <div className="p-4 sm:px-6"><div className="text-xs text-muted-foreground">{uiI18n.t("currentTask", {ns: "simpleCreation"})}</div><div className="mt-1 truncate text-sm font-medium text-foreground">{shelf.progress.status === "paused" ? uiI18n.t("pausedAwaitingRecovery", {ns: "simpleCreation"}) : shelf.progress.currentAction}</div></div>
            <div className="p-4 sm:px-6"><div className="text-xs text-muted-foreground">{uiI18n.t("qualityFollowUps", {ns: "simpleCreation"})}</div><div className="mt-1 text-sm font-normal text-muted-foreground"><UiText namespace="simpleCreation" messageKey="presentation.qualityItems" count={shelf.materials.openQualityDebtCount} values={{quantity: <span className="text-xl font-semibold text-foreground">{formatNumber(shelf.materials.openQualityDebtCount)}</span>}} /></div></div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/20 px-5 py-3 sm:px-7">
            {shelf.progress.directorTaskId ? (
              <Button variant="outline" size="sm" asChild>
                <Link to={getTaskCenterLink(shelf.progress.directorTaskId)}>{uiI18n.t("viewAiDirectorProgress", {ns: "simpleCreation"})}</Link>
              </Button>
            ) : null}
            {shelf.progress.canRetry ? (
              <Button size="sm" onClick={() => retryMutation.mutate()} disabled={retryMutation.isPending}>
                {retryMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {shelf.progress.recoveryAction === "replan_and_continue" ? uiI18n.t("replanAndContinue", {ns: "simpleCreation"}) : uiI18n.t("continueWriting", {ns: "simpleCreation"})}
              </Button>
            ) : null}
            <div className="flex-1" />
            <NovelBookDeliveryActions novelId={id} title={shelf.novel.title} completion={shelf.bookCompletion} allowDraftExport />
            <Button variant="ghost" size="sm" onClick={() => switchExperienceMutation.mutate()} disabled={switchExperienceMutation.isPending}><Settings2 className="h-4 w-4" /> {(" " + uiI18n.t("professionalMode", {ns: "simpleCreation"}))}</Button>
          </div>
          {interruption ? (
            <div className="flex items-start gap-3 border-t border-amber-200 bg-amber-50 px-5 py-3 text-sm leading-6 text-amber-950 sm:px-7">
              <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <div className="font-medium">{interruptionTitle}</div>
                {interruption.detail ? <div className="text-amber-900/75">{interruption.detail}</div> : null}
              </div>
            </div>
          ) : null}
        </header>

        <OnboardingTip
          storageKey="simple-creation-shelf"
          title={uiI18n.t("readSavedProse", {ns: "simpleCreation"})}
          description={uiI18n.t("savedProseAppearsOnTheShelfChaptersUnderReview", {ns: "simpleCreation"})}
          next={uiI18n.t("presentation.chooseAChapterOnTheLeftToReadIts", {ns: "simpleCreation"})}
        />

        <SimpleCreationIssueGovernancePanel
          novelId={id}
          directorTaskId={shelf.progress.directorTaskId}
        />
        <SimpleCreationMaterialsPanel materials={shelf.materials} />

        <section className="flex min-h-[650px] flex-col overflow-hidden rounded-3xl border border-border bg-background shadow-sm lg:sticky lg:top-4 lg:h-[calc(100dvh-6rem)] lg:min-h-[560px]">
          <div className="flex shrink-0 flex-col gap-2 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><FileText className="h-4 w-4" /></span>
              <div><div className="font-semibold text-foreground">{uiI18n.t("proseReader", {ns: "simpleCreation"})}</div><div className="text-xs text-muted-foreground">{uiI18n.t("chooseAChapterToReadItsSavedVersionOn", {ns: "simpleCreation"})}</div></div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-xs text-muted-foreground"><UiText namespace="simpleCreation" messageKey="chaptersWithProseFinalized" values={{savedDraftCount: (savedDraftCount), stableChapterCount: (stableChapterCount)}} /></div>
              <Button variant="outline" size="sm" asChild>
                <Link to={`/novels/${id}/preview${selectedChapter ? `?chapterId=${encodeURIComponent(selectedChapter.id)}` : ""}`}>
                  <Eye className="h-4 w-4" /> {(" " + uiI18n.t("openPreviewMode", {ns: "simpleCreation"}))}</Link>
              </Button>
            </div>
          </div>

          <div className="grid min-h-0 flex-1 lg:grid-cols-[300px_minmax(0,1fr)]">
            <aside className="min-h-0 border-b border-border bg-muted/20 p-3 lg:overflow-y-auto lg:border-b-0 lg:border-r">
              <div className="flex items-center justify-between px-2 py-2">
                <div className="text-sm font-semibold text-foreground">{uiI18n.t("chapterList", {ns: "simpleCreation"})}</div>
                <Badge variant="secondary"><UiText namespace="simpleCreation" messageKey="chapters3" values={{length: (shelf.chapters.length)}} /></Badge>
              </div>
              <div className="space-y-2 pr-1">
                {shelf.chapters.length === 0 ? <div className="rounded-xl border border-dashed border-border bg-background p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("aiIsPreparingTheNovelPlanTheFirstChapters", {ns: "simpleCreation"})}</div> : null}
                {shelf.chapters.map((chapter) => {
                  const readable = Boolean(chapter.content?.trim());
                  const active = selectedChapter?.id === chapter.id;
                  return (
                    <button
                      key={chapter.id}
                      type="button"
                      disabled={!readable}
                      onClick={() => selectChapter(chapter.id)}
                      className={`group w-full rounded-2xl border p-3 text-left transition ${active ? "border-primary bg-primary/10 shadow-sm" : "border-border/70 bg-background hover:border-primary/40 hover:bg-primary/[0.03]"} ${readable ? "" : "cursor-default opacity-60"}`}
                    >
                      <div className="flex items-start gap-3">
                        <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-semibold ${active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                          {chapter.order}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2">
                            <span className="min-w-0 truncate text-sm font-medium text-foreground">{chapter.title || uiI18n.t("awaitingATitle", {ns: "simpleCreation"})}</span>
                            <Badge className={`shrink-0 ${chapter.status === "quality_debt" ? "border-amber-200 bg-amber-50 text-amber-800" : ""}`} variant={chapter.status === "completed" ? "outline" : chapter.status === "replan_required" || chapter.status === "error" ? "destructive" : "secondary"}>{STATUS_LABELS[chapter.status]}</Badge>
                          </span>
                          <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                            {readable ? chapter.status === "quality_debt" ? <><AlertTriangle className="h-3 w-3 text-amber-600" /> {formatWordCount(chapter.wordCount)}</> : <><CheckCircle2 className="h-3 w-3 text-emerald-600" /> {formatWordCount(chapter.wordCount)}</> : <><Clock3 className="h-3 w-3" /> {(" " + uiI18n.t("awaitingProse", {ns: "simpleCreation"}))}</>}
                          </span>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs leading-5 text-muted-foreground">{uiI18n.t("ordinaryQualityIssuesAreRecordedAsFollowUpsSo", {ns: "simpleCreation"})}</div>
            </aside>

            <main className="min-w-0 bg-background lg:min-h-0 lg:overflow-y-auto">
              {selectedChapter?.content ? (
                <>
                  <div className="border-b border-border/80 bg-background px-5 py-5 sm:px-8 lg:sticky lg:top-0 lg:z-10">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium tracking-wide text-muted-foreground"><UiText namespace="simpleCreation" messageKey="chapterOrderLabel" values={{order: (selectedChapter.order)}} /></span>
                      <Badge className={selectedChapter.status === "quality_debt" ? "border-amber-200 bg-amber-50 text-amber-800" : ""} variant={selectedChapter.status === "completed" ? "outline" : selectedChapter.status === "replan_required" || selectedChapter.status === "error" ? "destructive" : "secondary"}>{STATUS_LABELS[selectedChapter.status]}</Badge>
                      <span className="text-xs text-muted-foreground">{formatWordCount(selectedChapter.wordCount)} · {formatUpdatedAt(selectedChapter.updatedAt)}</span>
                    </div>
                    <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{selectedChapter.title}</h2>
                    {selectedChapter.status === "quality_debt" ? (
                      <div className="mt-3 rounded-xl bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-950">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium">{uiI18n.t("proseSavedLocalIssuesDoNotStopFurtherWriting", {ns: "simpleCreation"})}</div>
                            {selectedChapter.qualityDebt ? (
                              <>
                                <div className="mt-1 text-amber-900/80">{localizeMessage(selectedChapter.qualityDebt.reasonUiMessage,selectedChapter.qualityDebt.reason)}</div>
                                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-amber-900/70">
                                  <span><UiText namespace="simpleCreation" messageKey="sourceLabel" values={{value1: (formatQualityDebtSource(selectedChapter.qualityDebt.source))}} /></span>
                                  <span><UiText namespace="simpleCreation" messageKey="automaticRepair" values={{value1: (formatQualityDebtAttempts(selectedChapter.qualityDebt))}} /></span>
                                  <span>{formatQualityDebtTime(selectedChapter.qualityDebt.evaluatedAt)}</span>
                                </div>
                                <Button asChild size="sm" variant="outline" className="mt-3 bg-background text-foreground">
                                  <Link to={`/novels/${id}/chapters/${encodeURIComponent(selectedChapter.id)}`}>{uiI18n.t("editAndReviewAgain", {ns: "simpleCreation"})}</Link>
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : selectedChapter.status === "replan_required" ? (
                      <div className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{uiI18n.t("aiNeedsToReplanThisChapterAndItsNeighbors", {ns: "simpleCreation"})}</span>
                      </div>
                    ) : selectedChapter.status !== "completed" ? (
                      <div className="mt-3 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-5 text-sky-900">
                        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
                        <span>{uiI18n.t("thisIsTheSavedVersionItMayUpdateAfter", {ns: "simpleCreation"})}</span>
                      </div>
                    ) : null}
                  </div>
                  <article className="mx-auto max-w-3xl px-5 py-8 pb-20 text-[16px] leading-8 text-foreground sm:px-10 sm:py-10 sm:pb-24 lg:px-14">
                    <div className="whitespace-pre-wrap">{selectedChapter.content}</div>
                  </article>
                </>
              ) : (
                <div className="flex min-h-full items-center justify-center px-6 py-20 text-center">
                  <div className="max-w-md">
                    <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-background text-muted-foreground shadow-sm"><BookOpen className="h-7 w-7" /></span>
                    <div className="mt-5 text-lg font-semibold text-foreground">{selectedChapterId ? uiI18n.t("chapterNotReadable", {ns: "simpleCreation"}) : uiI18n.t("chooseAChapterWithProse", {ns: "simpleCreation"})}</div>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("savedChaptersReadable", {ns: "simpleCreation"})}</p>
                  </div>
                </div>
              )}
            </main>
          </div>
        </section>

      </div>
    </div>
  );
}
