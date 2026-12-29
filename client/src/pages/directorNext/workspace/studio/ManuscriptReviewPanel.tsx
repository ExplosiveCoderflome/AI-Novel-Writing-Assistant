import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
} from "lucide-react";
import type {
  CheckupDimension,
  FocusedReviewPlan,
  FullBookCheckupPriorityItem,
  ManuscriptReviewChapterStatus,
  ManuscriptReviewTaskView,
  ReviewCandidatePreviewResult,
} from "@ai-novel/shared/types/novel";
import {
  cancelNovelReviewTask,
  createNovelReviewTask,
  enqueueNovelSecondDraftIssue,
  generateNovelReviewCandidatePreview,
  getNovelReviewTask,
  listNovelReviewTasks,
  pauseNovelReviewTask,
  planNovelFocusedReview,
  recheckNovelReviewTaskAffected,
  resumeNovelReviewTask,
  retryNovelReviewTaskChapter,
  updateNovelReviewDisposition,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";

export interface ManuscriptReviewPanelProps {
  novelId: string;
  sourcePage: "final_review" | "reader" | "studio";
  currentChapterOrder?: number | null;
  preview?: boolean;
  onDiscussChapter?: (chapterOrder: number) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

const CHECKUP_DIM_KEY_MAP = {
  character_motivation_voice: "readerStudio.manuscriptReview.checkupDimCharacter",
  time_and_space: "readerStudio.manuscriptReview.checkupDimTimeSpace",
  setting_and_resources: "readerStudio.manuscriptReview.checkupDimSetting",
  foreshadowing_and_promises: "readerStudio.manuscriptReview.checkupDimForeshadowing",
  pacing_and_ending_payoff: "readerStudio.manuscriptReview.checkupDimPacing",
} as const satisfies Record<CheckupDimension, string>;

const CHAPTER_STATUS_KEY_MAP = {
  pending: "readerStudio.manuscriptReview.chapterStatusPending",
  running: "readerStudio.manuscriptReview.chapterStatusRunning",
  checked: "readerStudio.manuscriptReview.chapterStatusChecked",
  insufficient_evidence: "readerStudio.manuscriptReview.chapterStatusInsufficientEvidence",
  failed: "readerStudio.manuscriptReview.chapterStatusFailed",
  stale: "readerStudio.manuscriptReview.chapterStatusStale",
  uncovered: "readerStudio.manuscriptReview.chapterStatusUncovered",
} as const satisfies Record<ManuscriptReviewChapterStatus, string>;

const CHAPTER_STATUS_TONE_MAP = {
  pending: "text-muted-foreground",
  running: "text-muted-foreground",
  checked: "text-primary",
  insufficient_evidence: "text-warning",
  failed: "text-destructive",
  stale: "text-warning",
  uncovered: "text-muted-foreground",
} as const satisfies Record<ManuscriptReviewChapterStatus, string>;

export function ManuscriptReviewPanel({
  novelId,
  sourcePage,
  currentChapterOrder = null,
  preview = false,
  onDiscussChapter,
  onHandoffToBookEdit,
}: ManuscriptReviewPanelProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const [userRequest, setUserRequest] = useState("");
  const [clarificationText, setClarificationText] = useState("");
  const [draftPlan, setDraftPlan] = useState<FocusedReviewPlan | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [candidatePreview, setCandidatePreview] = useState<ReviewCandidatePreviewResult | null>(null);
  const [candidateLoadingKey, setCandidateLoadingKey] = useState<string | null>(null);

  const tasksQueryKey = ["novel-review-tasks", novelId] as const;
  const tasksQuery = useQuery({
    queryKey: tasksQueryKey,
    queryFn: async () => {
      const response = await listNovelReviewTasks(novelId, { limit: 10 });
      return response.data ?? [];
    },
    enabled: Boolean(novelId) && !preview,
    refetchInterval: (query) => {
      const list = query.state.data ?? [];
      return list.some((task) => task.status === "running" || task.status === "queued") ? 2500 : false;
    },
  });

  const tasks = tasksQuery.data ?? [];
  useEffect(() => {
    if (!activeTaskId && tasks.length > 0) {
      setActiveTaskId(tasks[0].id);
    }
  }, [activeTaskId, tasks]);

  const activeTaskFromList = tasks.find((item) => item.id === activeTaskId) ?? tasks[0] ?? null;

  const activeTaskQuery = useQuery({
    queryKey: ["novel-review-task-detail", novelId, activeTaskFromList?.id ?? ""],
    queryFn: async () => {
      const response = await getNovelReviewTask(novelId, activeTaskFromList!.id);
      return response.data ?? null;
    },
    enabled: Boolean(novelId) && Boolean(activeTaskFromList?.id) && !preview,
    initialData: activeTaskFromList ?? undefined,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "running" || status === "queued" ? 2000 : false;
    },
  });

  const activeTask: ManuscriptReviewTaskView | null = activeTaskQuery.data ?? activeTaskFromList;

  const syncTaskInCache = async (updated?: ManuscriptReviewTaskView | null) => {
    if (updated) {
      setActiveTaskId(updated.id);
      queryClient.setQueryData(["novel-review-task-detail", novelId, updated.id], updated);
    }
    await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
  };

  const planMutation = useMutation({
    mutationFn: async (withClarification: boolean) => {
      const response = await planNovelFocusedReview(novelId, {
        userRequest: userRequest.trim(),
        currentChapterOrder,
        ...(withClarification && clarificationText.trim()
          ? { clarificationAnswers: clarificationText.trim() }
          : {}),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.manuscriptReview.runError"));
      }
      return response.data;
    },
    onSuccess: (plan) => {
      setDraftPlan(plan);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const startFocusedMutation = useMutation({
    mutationFn: async () => {
      const response = await createNovelReviewTask(novelId, {
        kind: "focused_review",
        sourcePage,
        userRequest: userRequest.trim(),
        plan: draftPlan,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.manuscriptReview.runError"));
      }
      return response.data;
    },
    onSuccess: async (task) => {
      setCandidatePreview(null);
      await syncTaskInCache(task);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const startCheckupMutation = useMutation({
    mutationFn: async () => {
      const response = await createNovelReviewTask(novelId, {
        kind: "full_book_checkup",
        sourcePage,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.manuscriptReview.runError"));
      }
      return response.data;
    },
    onSuccess: async (task) => {
      setCandidatePreview(null);
      await syncTaskInCache(task);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const pauseMutation = useMutation({
    mutationFn: async (taskId: string) => (await pauseNovelReviewTask(novelId, taskId)).data,
    onSuccess: syncTaskInCache,
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const resumeMutation = useMutation({
    mutationFn: async (taskId: string) => (await resumeNovelReviewTask(novelId, taskId)).data,
    onSuccess: syncTaskInCache,
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (taskId: string) => (await cancelNovelReviewTask(novelId, taskId)).data,
    onSuccess: syncTaskInCache,
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const retryChapterMutation = useMutation({
    mutationFn: async ({ taskId, chapterId }: { taskId: string; chapterId: string }) =>
      (await retryNovelReviewTaskChapter(novelId, taskId, chapterId)).data,
    onSuccess: syncTaskInCache,
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const recheckAffectedMutation = useMutation({
    mutationFn: async (taskId: string) => (await recheckNovelReviewTaskAffected(novelId, taskId)).data,
    onSuccess: syncTaskInCache,
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const dispositionMutation = useMutation({
    mutationFn: async ({
      taskId,
      itemKey,
      status,
    }: {
      taskId: string;
      itemKey: string;
      status: "kept" | "discussed" | "handed_off";
    }) => (await updateNovelReviewDisposition(novelId, taskId, { itemKey, status })).data,
    onSuccess: syncTaskInCache,
  });

  const enqueueToSecondDraftMutation = useMutation({
    mutationFn: async (input: {
      taskId: string;
      itemKey: string;
      chapterOrder: number;
      reason: string;
      targetQuote?: string | null;
      readerFeedback?: string | null;
      affectedChapterOrders?: number[];
      priority?: "p0" | "p1" | "p2";
      impactWarning?: string | null;
    }) => {
      const response = await enqueueNovelSecondDraftIssue(novelId, {
        chapterOrder: input.chapterOrder,
        source: "focused_review",
        pass: "structure",
        priority: input.priority ?? "p1",
        reason: input.reason,
        targetQuote: input.targetQuote ?? null,
        readerFeedback: input.readerFeedback ?? null,
        affectedChapterOrders: input.affectedChapterOrders,
        impactWarning: input.impactWarning ?? null,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.manuscriptReview.runError"));
      }
      void updateNovelReviewDisposition(novelId, input.taskId, { itemKey: input.itemKey, status: "handed_off" })
        .then(() => syncTaskInCache(null))
        .catch(() => null);
      return response.data;
    },
    onSuccess: (data) => {
      toast.success(
        data.deduplicated
          ? t("readerStudio.handoff.alreadyInPlanToast")
          : t("readerStudio.handoff.addedToPlanToast"),
      );
      void queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    },
  });

  const handleGenerateCandidate = async (taskId: string, item: FullBookCheckupPriorityItem) => {
    const firstVerified = item.evidences.find((ev) => ev.verified) ?? item.evidences[0];
    if (!firstVerified) return;
    setCandidateLoadingKey(item.priorityId);
    try {
      const response = await generateNovelReviewCandidatePreview(novelId, taskId, {
        chapterOrder: firstVerified.chapterOrder,
        paragraph: firstVerified.paragraph,
        issueTitle: item.title,
        issueImpact: item.impact,
        suggestedDirection: item.suggestedDirection,
        itemKey: item.priorityId,
      });
      if (response.data) {
        setCandidatePreview(response.data);
      }
      await syncTaskInCache(null);
    } catch (error) {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.manuscriptReview.runError"));
    } finally {
      setCandidateLoadingKey(null);
    }
  };

  const statusLabel = (status: ManuscriptReviewTaskView["status"]) => {
    switch (status) {
      case "queued": return t("readerStudio.manuscriptReview.statusQueued");
      case "running": return t("readerStudio.manuscriptReview.statusRunning");
      case "paused": return t("readerStudio.manuscriptReview.statusPaused");
      case "completed": return t("readerStudio.manuscriptReview.statusCompleted");
      case "insufficient_evidence": return t("readerStudio.manuscriptReview.statusInsufficientEvidence");
      case "failed": return t("readerStudio.manuscriptReview.statusFailed");
      default: return t("readerStudio.manuscriptReview.statusCancelled");
    }
  };

  const chapterStatusLabel = (status: ManuscriptReviewChapterStatus) => t(CHAPTER_STATUS_KEY_MAP[status]);

  const kindLabel = (kind: ManuscriptReviewTaskView["kind"]) => {
    if (kind === "focused_review") return t("readerStudio.manuscriptReview.kindFocused");
    if (kind === "full_book_checkup") return t("readerStudio.manuscriptReview.kindCheckup");
    return t("readerStudio.manuscriptReview.kindFinal");
  };

  const dimStatusLabel = (status: string) => {
    if (status === "healthy") return t("readerStudio.manuscriptReview.dimHealthy");
    if (status === "watch") return t("readerStudio.manuscriptReview.dimWatch");
    if (status === "attention") return t("readerStudio.manuscriptReview.dimAttention");
    return t("readerStudio.manuscriptReview.dimInsufficient");
  };

  return (
    <div className="space-y-5">
      {!preview ? (
        <section className="space-y-3 rounded-xl border border-border/60 bg-background p-4">
          <div className="space-y-1">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              <span>{t("readerStudio.manuscriptReview.requestLabel")}</span>
              <textarea
                rows={2}
                value={userRequest}
                onChange={(e) => setUserRequest(e.target.value)}
                placeholder={t("readerStudio.manuscriptReview.requestPlaceholder")}
                className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </label>
            <p className="text-xs leading-5 text-muted-foreground">
              {t("readerStudio.manuscriptReview.intro")}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                t("readerStudio.manuscriptReview.quickPromptVoice"),
                t("readerStudio.manuscriptReview.quickPromptRepeat"),
                t("readerStudio.manuscriptReview.quickPromptRomance"),
              ].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setUserRequest(sample)}
                  className="rounded-full bg-muted/45 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {sample}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={startCheckupMutation.isPending}
                onClick={() => startCheckupMutation.mutate()}
              >
                {startCheckupMutation.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 size-3.5" />}
                <span>{startCheckupMutation.isPending ? t("readerStudio.manuscriptReview.startingCheckup") : t("readerStudio.manuscriptReview.startCheckupAction")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                disabled={!userRequest.trim() || planMutation.isPending}
                onClick={() => planMutation.mutate(false)}
              >
                {planMutation.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Sparkles className="mr-1.5 size-3.5" />}
                <span>{planMutation.isPending ? t("readerStudio.manuscriptReview.planning") : t("readerStudio.manuscriptReview.planAction")}</span>
              </Button>
            </div>
          </div>

          {draftPlan ? (
            <div className="mt-3 space-y-2.5 rounded-md bg-background/90 p-3.5 text-xs leading-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-foreground">{t("readerStudio.manuscriptReview.planHeading")}</h4>
                <span className="text-muted-foreground">
                  {t("readerStudio.manuscriptReview.planEstimate", {
                    calls: draftPlan.estimatedCalls,
                    tokens: draftPlan.estimatedTokens,
                  })}
                </span>
              </div>
              <p><span className="font-medium text-muted-foreground">{t("readerStudio.manuscriptReview.planObjective")}{t("readerStudio.punctuation.colon")}</span>{draftPlan.objective}</p>
              <p><span className="font-medium text-muted-foreground">{t("readerStudio.manuscriptReview.planTargets")}{t("readerStudio.punctuation.colon")}</span>{draftPlan.targets.join(t("readerStudio.punctuation.comma"))}</p>
              <p>{t("readerStudio.manuscriptReview.planRange", { from: draftPlan.chapterRange.fromOrder, to: draftPlan.chapterRange.toOrder })} · {draftPlan.chapterRange.rationale}</p>
              <p><span className="font-medium text-muted-foreground">{t("readerStudio.manuscriptReview.planMethod")}{t("readerStudio.punctuation.colon")}</span>{draftPlan.comparisonMethod}</p>
              <p><span className="font-medium text-muted-foreground">{t("readerStudio.manuscriptReview.planEvidence")}{t("readerStudio.punctuation.colon")}</span>{draftPlan.requiredEvidence.join(t("readerStudio.punctuation.comma"))}</p>
              {draftPlan.uncertainties.length > 0 ? (
                <p className="text-muted-foreground">
                  <span className="font-medium">{t("readerStudio.manuscriptReview.planUncertainties")}{t("readerStudio.punctuation.colon")}</span>
                  {draftPlan.uncertainties.join(t("readerStudio.punctuation.semicolon"))}
                </p>
              ) : null}

              {draftPlan.needsClarification && draftPlan.clarificationQuestions.length > 0 ? (
                <div className="space-y-2 rounded-md bg-warning/10 p-3">
                  <p className="font-medium text-foreground">{t("readerStudio.manuscriptReview.clarificationHeading")}</p>
                  <ul className="list-disc space-y-1 pl-4 text-foreground/90">
                    {draftPlan.clarificationQuestions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                  <input
                    type="text"
                    value={clarificationText}
                    onChange={(e) => setClarificationText(e.target.value)}
                    placeholder={t("readerStudio.manuscriptReview.clarificationPlaceholder")}
                    className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    disabled={!clarificationText.trim() || planMutation.isPending}
                    onClick={() => planMutation.mutate(true)}
                  >
                    {t("readerStudio.manuscriptReview.replanAction")}
                  </Button>
                </div>
              ) : null}

              <div className="pt-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={startFocusedMutation.isPending}
                  onClick={() => startFocusedMutation.mutate()}
                >
                  {startFocusedMutation.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Play className="mr-1.5 size-3.5" />}
                  <span>{startFocusedMutation.isPending ? t("readerStudio.manuscriptReview.starting") : t("readerStudio.manuscriptReview.startByPlanAction")}</span>
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {tasks.length > 0 ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.manuscriptReview.taskHistoryHeading")}</h3>
            <div className="flex flex-wrap gap-1.5">
              {tasks.slice(0, 5).map((task) => {
                const selected = activeTask?.id === task.id;
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => {
                      setActiveTaskId(task.id);
                      setCandidatePreview(null);
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                      selected
                        ? "bg-primary/15 font-medium text-primary"
                        : "bg-muted/50 text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {kindLabel(task.kind)} · {statusLabel(task.status)}
                  </button>
                );
              })}
            </div>
          </div>

          {activeTask ? (
            <div className="space-y-4 rounded-lg bg-muted/25 p-4 text-xs leading-5">
              {activeTask.pendingManualRecovery && activeTask.pauseReason === "server_restarted" ? (
                <div className="flex items-start gap-2 rounded-md bg-warning/15 px-3 py-2 text-foreground">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                  <span>{t("readerStudio.manuscriptReview.restartRecoveryNotice")}</span>
                </div>
              ) : null}

              {activeTask.status === "insufficient_evidence" ? (
                <div
                  data-insufficient-evidence-banner
                  className="flex items-start gap-2 rounded-md bg-warning/15 px-3 py-2 text-foreground"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-foreground">
                      {t("readerStudio.manuscriptReview.allInsufficientBannerHeading")}
                    </p>
                    <p className="text-foreground/90">
                      {localizeMessage(
                        activeTask.lastErrorUiMessage ?? undefined,
                        activeTask.lastError ?? t("readerStudio.manuscriptReview.allInsufficientBannerHint"),
                      )}
                    </p>
                    <p className="text-muted-foreground">
                      {t("readerStudio.manuscriptReview.allInsufficientBannerHint")}
                    </p>
                  </div>
                </div>
              ) : null}

              {activeTask.status === "failed" && activeTask.lastError ? (
                <div className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-destructive">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{localizeMessage(activeTask.lastErrorUiMessage ?? undefined, activeTask.lastError)}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-foreground">
                    {kindLabel(activeTask.kind)} · {statusLabel(activeTask.status)}
                  </p>
                  {activeTask.userRequest ? (
                    <p className="text-muted-foreground">{activeTask.userRequest}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeTask.status === "running" || activeTask.status === "queued" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2.5 text-xs"
                      disabled={pauseMutation.isPending}
                      onClick={() => pauseMutation.mutate(activeTask.id)}
                    >
                      <Pause className="size-3" />
                      {t("readerStudio.manuscriptReview.pauseAction")}
                    </Button>
                  ) : null}
                  {activeTask.status === "paused" || activeTask.status === "failed" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2.5 text-xs"
                      disabled={resumeMutation.isPending}
                      onClick={() => resumeMutation.mutate(activeTask.id)}
                    >
                      <Play className="size-3" />
                      {t("readerStudio.manuscriptReview.resumeAction")}
                    </Button>
                  ) : null}
                  {activeTask.status !== "completed" && activeTask.status !== "cancelled" && activeTask.status !== "insufficient_evidence" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-2.5 text-xs text-muted-foreground hover:text-destructive"
                      disabled={cancelMutation.isPending}
                      onClick={() => cancelMutation.mutate(activeTask.id)}
                    >
                      <Square className="size-3" />
                      {t("readerStudio.manuscriptReview.cancelAction")}
                    </Button>
                  ) : null}
                  {(activeTask.coverage.staleCount > 0 || activeTask.coverage.failedCount > 0 || activeTask.coverage.insufficientEvidenceCount > 0) && activeTask.status !== "cancelled" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2.5 text-xs"
                      disabled={recheckAffectedMutation.isPending}
                      onClick={() => recheckAffectedMutation.mutate(activeTask.id)}
                    >
                      <RefreshCw className="size-3" />
                      {t("readerStudio.manuscriptReview.recheckAffectedAction")}
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap gap-2" data-coverage-summary>
                <span className="rounded bg-background px-2 py-0.5 text-foreground">{t("readerStudio.manuscriptReview.coverageChecked", { count: activeTask.coverage.checkedCount })}</span>
                <span className="rounded bg-background px-2 py-0.5 text-muted-foreground">{t("readerStudio.manuscriptReview.coverageUncovered", { count: activeTask.coverage.uncoveredCount })}</span>
                <span className="rounded bg-background px-2 py-0.5 text-muted-foreground">{t("readerStudio.manuscriptReview.coverageInsufficient", { count: activeTask.coverage.insufficientEvidenceCount })}</span>
                <span className="rounded bg-background px-2 py-0.5 text-destructive">{t("readerStudio.manuscriptReview.coverageFailed", { count: activeTask.coverage.failedCount })}</span>
                <span className="rounded bg-background px-2 py-0.5 text-warning">{t("readerStudio.manuscriptReview.coverageStale", { count: activeTask.coverage.staleCount })}</span>
                {activeTask.coverage.reusedCount > 0 ? (
                  <span className="rounded bg-primary/10 px-2 py-0.5 text-primary">{t("readerStudio.manuscriptReview.coverageReused", { count: activeTask.coverage.reusedCount })}</span>
                ) : null}
              </div>

              <p className="text-muted-foreground">{t("readerStudio.manuscriptReview.isolationNote")}</p>

              {activeTask.focusedSummary ? (
                <div className="space-y-3 border-t border-border/60 pt-3">
                  <h4 className="text-sm font-semibold text-foreground">{t("readerStudio.manuscriptReview.focusedConclusionHeading")}</h4>
                  <p className="text-foreground/90">
                    {localizeMessage(activeTask.focusedSummary.conclusionUiMessage ?? undefined, activeTask.focusedSummary.conclusion)}
                  </p>
                  <p className="text-muted-foreground">
                    {localizeMessage(activeTask.focusedSummary.coverageNoteUiMessage ?? undefined, activeTask.focusedSummary.coverageNote)}
                  </p>
                  {activeTask.focusedSummary.groups.length > 0 ? (
                    <div className="space-y-2.5">
                      <h5 className="font-medium text-foreground">
                        {t("readerStudio.manuscriptReview.groupsHeading", { count: activeTask.focusedSummary.groups.length })}
                      </h5>
                      {activeTask.focusedSummary.groups.map((group) => {
                        const disp = activeTask.dispositions[group.groupId];
                        return (
                          <div key={group.groupId} className="space-y-1.5 rounded-md bg-background/85 p-3">
                            <p className="font-semibold text-foreground">{group.title}</p>
                            <p className="text-foreground/90">{group.summary}</p>
                            <p className="text-muted-foreground">
                              {t("readerStudio.manuscriptReview.impactLabel")}{t("readerStudio.punctuation.colon")}{group.impact} · {t("readerStudio.manuscriptReview.editScopeLabel")}{t("readerStudio.punctuation.colon")}{group.editScope}
                            </p>
                            {group.evidences.map((ev, idx) => (
                              <div key={idx} className="rounded bg-muted/40 px-2.5 py-1.5 text-xs">
                                <span className="font-medium">#{ev.chapterOrder} P{ev.paragraph}</span>{" "}
                                <span className={ev.verified ? "text-primary" : "text-warning"}>
                                  [{ev.verified ? t("readerStudio.manuscriptReview.evidenceVerified") : t("readerStudio.manuscriptReview.evidenceUnverified")}]
                                </span>{" "}
                                <q>{ev.quote}</q>
                              </div>
                            ))}
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => dispositionMutation.mutate({ taskId: activeTask.id, itemKey: group.groupId, status: "kept" })}
                              >
                                {disp?.status === "kept" ? t("readerStudio.manuscriptReview.actionKeptDone") : t("readerStudio.manuscriptReview.actionKeepOriginal")}
                              </Button>
                              {onDiscussChapter && group.chapterOrders[0] ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => onDiscussChapter(group.chapterOrders[0])}
                                >
                                  {t("readerStudio.manuscriptReview.actionDiscuss")}
                                </Button>
                              ) : null}
                              {!preview && group.chapterOrders[0] ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  disabled={enqueueToSecondDraftMutation.isPending}
                                  onClick={() => {
                                    const firstVerified = group.evidences.find((ev) => ev.verified) ?? group.evidences[0];
                                    enqueueToSecondDraftMutation.mutate({
                                      taskId: activeTask.id,
                                      itemKey: group.groupId,
                                      chapterOrder: firstVerified?.chapterOrder ?? group.chapterOrders[0],
                                      reason: `${group.title}${t("readerStudio.punctuation.colon")}${group.summary}`,
                                      targetQuote: firstVerified?.quote ?? null,
                                      readerFeedback: group.recommendedAction || null,
                                      affectedChapterOrders: group.chapterOrders,
                                      impactWarning: group.impact || null,
                                    });
                                  }}
                                >
                                  {t("readerStudio.handoff.addToRevisionPlan")}
                                </Button>
                              ) : null}
                              {onHandoffToBookEdit ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => onHandoffToBookEdit(`${group.title}${t("readerStudio.punctuation.colon")}${group.recommendedAction}`)}
                                >
                                  {t("readerStudio.manuscriptReview.actionHandoffBookEdit")}
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTask.checkupReport ? (
                <div className="space-y-4 border-t border-border/60 pt-3">
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold text-foreground">{t("readerStudio.manuscriptReview.checkupHeading")}</h4>
                    <p className="text-foreground/90">
                      {localizeMessage(activeTask.checkupReport.overallHealthSummaryUiMessage ?? undefined, activeTask.checkupReport.overallHealthSummary)}
                    </p>
                    <p className="text-muted-foreground">
                      {localizeMessage(activeTask.checkupReport.coverageNoteUiMessage ?? undefined, activeTask.checkupReport.coverageNote)}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <h5 className="font-medium text-foreground">{t("readerStudio.manuscriptReview.checkupDimensionsHeading")}</h5>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {activeTask.checkupReport.dimensions.map((dim) => (
                        <div key={dim.dimension} className="rounded-md bg-background/85 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{t(CHECKUP_DIM_KEY_MAP[dim.dimension])}</span>
                            <span className="text-xs text-muted-foreground">{dimStatusLabel(dim.status)}</span>
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            {localizeMessage(dim.summaryUiMessage ?? undefined, dim.summary)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {activeTask.checkupReport.topPriorities.length > 0 ? (
                    <div className="space-y-2.5">
                      <h5 className="font-medium text-foreground">{t("readerStudio.manuscriptReview.checkupTopHeading")}</h5>
                      {activeTask.checkupReport.topPriorities.map((item) => {
                        const disp = activeTask.dispositions[item.priorityId];
                        return (
                          <div key={item.priorityId} className="space-y-2 rounded-md bg-background/90 p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-foreground">
                                {item.rank}. {item.title}
                              </span>
                              <span className="rounded bg-muted px-2 py-0.5 text-muted-foreground">
                                {t(CHECKUP_DIM_KEY_MAP[item.dimension])}
                              </span>
                            </div>
                            <p className="text-foreground/90"><span className="font-medium text-muted-foreground">{t("readerStudio.manuscriptReview.impactLabel")}{t("readerStudio.punctuation.colon")}</span>{item.impact}</p>
                            <p className="text-muted-foreground"><span className="font-medium">{t("readerStudio.manuscriptReview.editScopeLabel")}{t("readerStudio.punctuation.colon")}</span>{item.editScope}</p>
                            {item.evidences.map((ev, idx) => (
                              <div key={idx} className="rounded bg-muted/40 px-2.5 py-1.5 text-xs">
                                <span className="font-medium">#{ev.chapterOrder} P{ev.paragraph}</span>{" "}
                                <span className={ev.verified ? "text-primary" : "text-warning"}>
                                  [{ev.verified ? t("readerStudio.manuscriptReview.evidenceVerified") : t("readerStudio.manuscriptReview.evidenceUnverified")}]
                                </span>{" "}
                                <q>{ev.quote}</q>
                              </div>
                            ))}
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => dispositionMutation.mutate({ taskId: activeTask.id, itemKey: item.priorityId, status: "kept" })}
                              >
                                {disp?.status === "kept" ? t("readerStudio.manuscriptReview.actionKeptDone") : t("readerStudio.manuscriptReview.actionKeepOriginal")}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                disabled={candidateLoadingKey === item.priorityId || item.evidences.length === 0}
                                onClick={() => void handleGenerateCandidate(activeTask.id, item)}
                              >
                                {candidateLoadingKey === item.priorityId
                                  ? t("readerStudio.manuscriptReview.actionGeneratingCandidate")
                                  : t("readerStudio.manuscriptReview.actionGenerateCandidate")}
                              </Button>
                              {onDiscussChapter && item.chapterOrders[0] ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => {
                                    dispositionMutation.mutate({ taskId: activeTask.id, itemKey: item.priorityId, status: "discussed" });
                                    onDiscussChapter(item.chapterOrders[0]);
                                  }}
                                >
                                  {t("readerStudio.manuscriptReview.actionDiscuss")}
                                </Button>
                              ) : null}
                              {!preview && item.chapterOrders[0] ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  disabled={enqueueToSecondDraftMutation.isPending}
                                  onClick={() => {
                                    const firstVerified = item.evidences.find((ev) => ev.verified) ?? item.evidences[0];
                                    enqueueToSecondDraftMutation.mutate({
                                      taskId: activeTask.id,
                                      itemKey: item.priorityId,
                                      chapterOrder: firstVerified?.chapterOrder ?? item.chapterOrders[0],
                                      priority: item.rank <= 2 ? "p0" : "p1",
                                      reason: `${item.title}${t("readerStudio.punctuation.colon")}${item.suggestedDirection || item.impact}`,
                                      targetQuote: firstVerified?.quote ?? null,
                                      readerFeedback: item.impact || null,
                                      affectedChapterOrders: item.chapterOrders,
                                      impactWarning: item.editScope || null,
                                    });
                                  }}
                                >
                                  {t("readerStudio.handoff.addToRevisionPlan")}
                                </Button>
                              ) : null}
                              {onHandoffToBookEdit ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => {
                                    dispositionMutation.mutate({ taskId: activeTask.id, itemKey: item.priorityId, status: "handed_off" });
                                    onHandoffToBookEdit(item.handoffPrompt);
                                  }}
                                >
                                  {t("readerStudio.manuscriptReview.actionHandoffBookEdit")}
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {candidatePreview ? (
                <div className="space-y-2 rounded-md bg-primary/5 p-3">
                  <h5 className="font-semibold text-foreground">
                    {t("readerStudio.manuscriptReview.candidateHeading", {
                      order: candidatePreview.chapterOrder,
                      paragraph: candidatePreview.paragraph,
                    })}
                  </h5>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded bg-background p-2">
                      <p className="mb-1 text-muted-foreground">{t("readerStudio.manuscriptReview.candidateOriginal")}</p>
                      <p className="whitespace-pre-wrap">{candidatePreview.originalText}</p>
                    </div>
                    <div className="rounded bg-background p-2">
                      <p className="mb-1 text-primary">{t("readerStudio.manuscriptReview.candidateSuggested")}</p>
                      <p className="whitespace-pre-wrap">{candidatePreview.candidateText}</p>
                    </div>
                  </div>
                  <p className="text-muted-foreground">{t("readerStudio.manuscriptReview.candidateRationale")}{t("readerStudio.punctuation.colon")}{candidatePreview.rationale}</p>
                </div>
              ) : null}

              <details className="border-t border-border/60 pt-2">
                <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                  {t("readerStudio.manuscriptReview.chapterDetailHeading")}
                </summary>
                <div className="mt-2 divide-y divide-border/40">
                  {activeTask.chapters.map((ch) => (
                    <div key={ch.chapterId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <span className="font-medium text-foreground">
                          {t("readerStudio.manuscriptReview.chapterLine", { order: ch.chapterOrder, title: ch.chapterTitle })}
                        </span>
                        <span className={`ml-2 ${CHAPTER_STATUS_TONE_MAP[ch.status]}`}>
                          {chapterStatusLabel(ch.status)}
                        </span>
                        {ch.errorMessage ? (
                          <p className="text-destructive">
                            {localizeMessage(ch.errorMessageUiMessage ?? undefined, ch.errorMessage)}
                          </p>
                        ) : null}
                      </div>
                      {(ch.status === "failed" || ch.status === "stale" || ch.status === "insufficient_evidence") && activeTask.status !== "cancelled" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={retryChapterMutation.isPending}
                          onClick={() => retryChapterMutation.mutate({ taskId: activeTask.id, chapterId: ch.chapterId })}
                        >
                          <RotateCcw className="size-3" />
                          {t("readerStudio.manuscriptReview.retryChapterAction")}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </details>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
