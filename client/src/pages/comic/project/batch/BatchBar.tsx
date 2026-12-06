import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDollarSign, Loader2, Play, RotateCcw, RefreshCw } from "lucide-react";
import { estimateBatchCost, getBatchJob, retryBatchJob, startEpisodeBatch, type BatchProgress, type ComicBatchJob } from "@/api/comic";
import type { ApiHttpError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";

export function BatchBar({
  episodeId,
  provider,
  onComplete,
}: {
  episodeId: string;
  provider: string;
  onComplete: () => void;
}) {
  useUiTranslation("comic");
  const queryClient = useQueryClient();
  const [request, setRequest] = useState<{ jobId: string } | null>(null);
  const jobId = request?.jobId;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const [job, setJob] = useState<ComicBatchJob | null>(null);
  const [pollError, setPollError] = useState<"missing" | "unavailable" | null>(null);

  const { data: estimate } = useQuery({
    queryKey: ["comic", "batch-estimate", episodeId, provider, true],
    queryFn: () => estimateBatchCost(episodeId, provider || undefined),
    enabled: Boolean(episodeId),
    staleTime: 30_000,
  });

  const allEstimate = useQuery({
    queryKey: ["comic", "batch-estimate", episodeId, provider, false],
    queryFn: () => estimateBatchCost(episodeId, provider || undefined, false),
    enabled: confirmOpen && Boolean(episodeId),
    staleTime: 0,
  });

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    let polling = false;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stopPolling = () => {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const refreshResults = () => {
      void queryClient.invalidateQueries({ queryKey: ["comic", "batch-estimate", episodeId] });
      onCompleteRef.current();
    };
    const poll = async () => {
      if (cancelled || stopped || polling) return;
      polling = true;
      try {
        const updated = await getBatchJob(request.jobId);
        if (cancelled) return;
        failures = 0;
        setJob(updated);
        if (updated.status !== "running") {
          stopPolling();
          refreshResults();
        }
      } catch (error) {
        if (cancelled) return;
        if ((error as ApiHttpError).status === 404) {
          stopPolling();
          setRequest(null);
          setJob(null);
          setPollError("missing");
          refreshResults();
        } else if (++failures >= 3) {
          // A network failure does not mean the paid generation has stopped.
          stopPolling();
          setPollError("unavailable");
        }
      } finally { polling = false; }
    };
    timer = setInterval(poll, 2500);
    void poll();
    return () => { cancelled = true; stopPolling(); };
  }, [request, episodeId, queryClient]);

  const startMut = useMutation({
    mutationFn: (skipDone: boolean) =>
      startEpisodeBatch(episodeId, { provider: provider || undefined, concurrency: 3, skipDone }),
    onSuccess: ({ jobId: id }) => {
      setRequest({ jobId: id });
      setJob(null);
      setPollError(null);
      setConfirmOpen(false);
    },
    onError: (e) => toast.error(String(e)),
  });

  const retryMut = useMutation({
    mutationFn: () => retryBatchJob(jobId!, provider || undefined),
    onSuccess: ({ jobId: id }) => {
      setRequest({ jobId: id });
      setJob(null);
      setPollError(null);
      setConfirmOpen(false);
    },
    onError: (e) => toast.error(String(e)),
  });

  const progress = job ? (JSON.parse(job.progress) as BatchProgress) : null;
  const isRunning = Boolean(request && (!job || job.status === "running")) || startMut.isPending || retryMut.isPending;
  const hasFailures = (progress?.failedPanelIds?.length ?? 0) > 0 && job?.status !== "running";
  const pendingCount = estimate?.pendingPanels ?? 0;

  return (
    <div className="space-y-2 rounded-lg bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={isRunning || pendingCount === 0}
          onClick={() => startMut.mutate(true)}
        >
          {isRunning && !pollError ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {isRunning ? uiI18n.t(pollError ? "batchProgressUnknown" : "batchGeneratingStatus", {ns: "comic"}) : uiI18n.t("batchGenerateCount", {ns: "comic", value1: uiTextValue((pendingCount > 0 ? uiI18n.t("pendingPanelsCount", {ns: "comic", pendingCount: uiTextValue((pendingCount), "template")}) : ""), "template")})}
        </Button>

        <Button type="button" size="sm" variant="outline"
          disabled={isRunning || !estimate?.totalPanels} onClick={() => setConfirmOpen(true)}>
          <RefreshCw className="h-3.5 w-3.5" />
          {uiI18n.t("regenerateAllPanels", { ns: "comic", count: estimate?.totalPanels ?? 0 })}
        </Button>

        {hasFailures && (
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={isRunning}
            onClick={() => retryMut.mutate()}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {(uiI18n.t("retryButton", {ns: "comic"}) + " ")}{progress!.failedPanelIds.length} {(" " + uiI18n.t("panelsUnit", {ns: "comic"}))}</Button>
        )}

        {estimate && pendingCount > 0 && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <CircleDollarSign className="h-3.5 w-3.5" />
            {(uiI18n.t("approxLabel", {ns: "comic"}) + " ")}{estimate.estimatedCentsCost} ¢
          </span>
        )}

        {job?.status === "completed" && (
          <span className="text-xs font-medium text-green-600 dark:text-green-400">{uiI18n.t("allCompleteStatus", {ns: "comic"})}</span>
        )}
        {job?.status === "partial" && !hasFailures && (
          <span className="text-xs font-medium text-amber-600 dark:text-amber-400">{uiI18n.t("partiallyCompleteStatus", {ns: "comic"})}</span>
        )}
      </div>

      {pollError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
          <p>{uiI18n.t(pollError === "missing" ? "batchTaskMissing" : "batchProgressUnavailable", { ns: "comic" })}</p>
          {pollError === "unavailable" && request && (
            <Button type="button" size="sm" variant="outline" onClick={() => {
              setPollError(null);
              setRequest({ jobId: request.jobId });
            }}>
              <RefreshCw className="h-3.5 w-3.5" />
              {uiI18n.t("batchCheckProgress", { ns: "comic" })}
            </Button>
          )}
        </div>
      )}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AppDialogContent title={uiI18n.t("regenerateAllTitle", { ns: "comic" })}
          description={uiI18n.t("regenerateAllDescription", { ns: "comic" })} className="max-w-md">
          <div className="space-y-4">
            {allEstimate.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("batchEstimateFailed", { ns: "comic" })}</p>
              : <p className="text-sm">{allEstimate.isFetching ? uiI18n.t("batchEstimating", { ns: "comic" })
                : uiI18n.t("regenerateAllCost", { ns: "comic", count: allEstimate.data?.targetPanels ?? allEstimate.data?.totalPanels ?? 0, cost: allEstimate.data?.estimatedCentsCost ?? 0 })}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmOpen(false)}>{uiI18n.t("cancelAction", { ns: "comic" })}</Button>
              <Button disabled={isRunning || allEstimate.isFetching || allEstimate.isError || !allEstimate.data?.totalPanels}
                onClick={() => startMut.mutate(false)}>{uiI18n.t("confirmRegenerateAll", { ns: "comic" })}</Button>
            </div>
          </div>
        </AppDialogContent>
      </Dialog>

      {progress && (
        <div className="space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                job?.status === "partial"
                  ? "bg-amber-500"
                  : job?.status === "completed"
                  ? "bg-green-500"
                  : "bg-primary"
              }`}
              style={{
                width: `${progress.total > 0 ? Math.round(((progress.done + progress.failed) / progress.total) * 100) : 0}%`,
              }}
            />
          </div>
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>
              {progress.done} / {progress.total} {(" " + uiI18n.t("completedProgress", {ns: "comic"}))}{progress.failed > 0 && (
                <span className="ml-1.5 text-destructive"><UiText namespace="comic" messageKey="failedCount" values={{failed: (progress.failed)}} /></span>
              )}
            </span>
            <span>
              {progress.total > 0
                ? `${Math.round(((progress.done + progress.failed) / progress.total) * 100)}%`
                : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
