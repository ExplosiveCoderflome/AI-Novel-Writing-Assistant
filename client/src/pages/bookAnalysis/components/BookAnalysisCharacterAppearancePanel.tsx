import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { TaskRecordActions } from "@/components/taskQueue/TaskRecordActions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ScanLine, Square } from "lucide-react";
import type {
  BookAnalysisCharacter,
  BookAnalysisCharacterAppearanceScanJob,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import {
  cancelBookAnalysisCharacterAppearanceScanJob,
  generateBookAnalysisCharacterAppearanceImage,
  getBookAnalysisCharacterAppearance,
  getBookAnalysisCharacterAppearanceScanJob,
  getLatestBookAnalysisCharacterAppearanceScanJob,
  listBookAnalysisCharacterImages,
  listBookAnalysisCharacterAppearanceTerms,
  mergeBookAnalysisCharacterAppearanceTerms,
  prepareBookAnalysisCharacterAppearanceImage,
  scanBookAnalysisCharacterAppearance,
  updateBookAnalysisCharacterAppearanceTerm,
} from "@/api/bookAnalysis";
import {
  isAppearanceScanJobActiveStatus,
  isAppearanceScanJobNotFoundError,
  resolveAppearanceScanPresentation,
  shouldRetryAppearanceScanJobQuery,
} from "./appearanceScanState";
import { getImageTask, resolveImageAssetUrl } from "@/api/images";
import { queryKeys } from "@/api/queryKeys";
import { ImageGenerationConfirmDialog } from "@/components/image/ImageGenerationConfirmDialog";
import { useImageGenerationFlow } from "@/components/image/useImageGenerationFlow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface BookAnalysisCharacterAppearancePanelProps {
  analysisId: string;
  character: BookAnalysisCharacter;
  disabled: boolean;
}

const COVERAGE_MARKS = [25, 50, 75, 100];
const SNAPSHOT_PAGE_SIZE = 12;

function formatJsonSummary(value: Record<string, unknown> | null | undefined): string {
  if (!value || Object.keys(value).length === 0) {
    return uiI18n.t("display.noTraits", {ns: "bookAnalysis"});
  }
  return Object.entries(value)
    .slice(0, 6)
    .map(([key, item]) => `${key}：${typeof item === "string" ? item : JSON.stringify(item)}`)
    .join("；");
}

export default function BookAnalysisCharacterAppearancePanel(props: BookAnalysisCharacterAppearancePanelProps) {
  return <CharacterAppearance key={`${props.analysisId}:${props.character.id}`} {...props} />;
}

function CharacterAppearance({
  analysisId,
  character,
  disabled,
}: BookAnalysisCharacterAppearancePanelProps) {
  useUiTranslation("bookAnalysis");
  const queryClient = useQueryClient();
  const flow = useImageGenerationFlow();
  const [targetPercent, setTargetPercent] = useState(25);
  const [activeTaskId, setActiveTaskId] = useState("");
  const [activeScanJobId, setActiveScanJobId] = useState("");
  const activeJobRef = useRef(activeScanJobId);
  activeJobRef.current = activeScanJobId;
  const finishedJobRef = useRef("");
  const [lastScanJob, setLastScanJob] = useState<BookAnalysisCharacterAppearanceScanJob | null>(null);
  const [scanJobNotFoundHint, setScanJobNotFoundHint] = useState(false);
  const [selectedTermIds, setSelectedTermIds] = useState<string[]>([]);
  const [selectedReferenceAssetIds, setSelectedReferenceAssetIds] = useState<string[]>([]);
  const [showAllSnapshots, setShowAllSnapshots] = useState(false);
  const [snapshotPage, setSnapshotPage] = useState(0);
  const referenceInitializedForCharacter = useRef("");
  const currentCharacterKeyRef = useRef(`${analysisId}:${character.id}`);
  currentCharacterKeyRef.current = `${analysisId}:${character.id}`;
  const queryKey = ["book-analysis-character-appearance", analysisId, character.id];
  const termsQueryKey = ["book-analysis-character-appearance-terms", analysisId, character.id, "pending"];
  const latestScanJobQueryKey = ["book-analysis-character-appearance-scan-job-latest", analysisId, character.id];
  const appearanceQuery = useQuery({
    queryKey,
    queryFn: () => getBookAnalysisCharacterAppearance(analysisId, character.id),
    refetchInterval: activeScanJobId ? 2500 : false,
  });
  const appearance = appearanceQuery.data?.data ?? character.appearance ?? null;
  const meaningfulSnapshots = useMemo(
    () => (appearance?.snapshots ?? []).filter((snapshot) => (
      snapshot.manuallyEdited
      || snapshot.evidence.length > 0
      || Boolean(snapshot.summaryCaption?.trim())
      || snapshot.images.some((image) => Boolean(image.imageAsset))
    )),
    [appearance],
  );
  const snapshotPool = showAllSnapshots ? appearance?.snapshots ?? [] : meaningfulSnapshots;
  const snapshotPageCount = Math.max(1, Math.ceil(snapshotPool.length / SNAPSHOT_PAGE_SIZE));
  const currentSnapshotPage = Math.min(snapshotPage, snapshotPageCount - 1);
  const visibleSnapshots = snapshotPool.slice(
    currentSnapshotPage * SNAPSHOT_PAGE_SIZE,
    (currentSnapshotPage + 1) * SNAPSHOT_PAGE_SIZE,
  );
  const termsQuery = useQuery({
    queryKey: termsQueryKey,
    queryFn: () => listBookAnalysisCharacterAppearanceTerms(analysisId, character.id, "pending"),
  });
  const pendingTerms = termsQuery.data?.data ?? [];
  const characterImagesQuery = useQuery({
    queryKey: ["book-analysis-character-images", analysisId, character.id],
    queryFn: () => listBookAnalysisCharacterImages(analysisId, character.id),
  });
  const characterImages = characterImagesQuery.data?.data ?? [];

  const latestScanJobQuery = useQuery({
    queryKey: latestScanJobQueryKey,
    queryFn: () => getLatestBookAnalysisCharacterAppearanceScanJob(analysisId, character.id),
    enabled: Boolean(analysisId && character.id),
  });

  const scanMutation = useMutation({
    mutationFn: () => {
      const requestCharacterKey = `${analysisId}:${character.id}`;
      return scanBookAnalysisCharacterAppearance(analysisId, character.id, { targetPercent }).then((response) => ({
        requestCharacterKey,
        response,
      }));
    },
    onSuccess: async ({ requestCharacterKey, response }) => {
      if (currentCharacterKeyRef.current === requestCharacterKey && response.data?.jobId) {
        setScanJobNotFoundHint(false);
        if (isAppearanceScanJobActiveStatus(response.data.status)) {
          setLastScanJob(null);
          finishedJobRef.current = "";
          setActiveScanJobId(response.data.jobId);
        } else {
          setActiveScanJobId("");
          setLastScanJob(response.data);
        }
      }
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: termsQueryKey });
      await queryClient.invalidateQueries({ queryKey: latestScanJobQueryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.bookAnalysis.characters(analysisId) });
    },
  });

  const cancelScanMutation = useMutation({
    mutationFn: (jobId: string) => {
      const requestCharacterKey = `${analysisId}:${character.id}`;
      return cancelBookAnalysisCharacterAppearanceScanJob(analysisId, character.id, jobId).then((response) => ({
        requestCharacterKey,
        response,
      }));
    },
    onSuccess: async ({ requestCharacterKey, response }, jobId) => {
      if (activeJobRef.current !== jobId) return;
      finishedJobRef.current = jobId;
      if (currentCharacterKeyRef.current === requestCharacterKey) {
        setScanJobNotFoundHint(false);
        setActiveScanJobId("");
        if (response.data) {
          setLastScanJob(response.data);
        }
      }
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: latestScanJobQueryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.bookAnalysis.characters(analysisId) });
    },
    onError: (error, jobId) => {
      if (activeJobRef.current !== jobId) return;
      if (isAppearanceScanJobNotFoundError(error)) {
        finishedJobRef.current = jobId;
        setActiveScanJobId("");
        setScanJobNotFoundHint(true);
        void queryClient.invalidateQueries({ queryKey: latestScanJobQueryKey });
      }
    },
  });

  const mergeTermsMutation = useMutation({
    mutationFn: () => mergeBookAnalysisCharacterAppearanceTerms(analysisId, character.id, { termIds: selectedTermIds }),
    onSuccess: async () => {
      setSelectedTermIds([]);
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: termsQueryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.bookAnalysis.characters(analysisId) });
    },
  });

  const rejectTermMutation = useMutation({
    mutationFn: (termId: string) =>
      updateBookAnalysisCharacterAppearanceTerm(analysisId, character.id, termId, { status: "rejected" }),
    onSuccess: async () => {
      setSelectedTermIds((current) => current.filter((id) => pendingTerms.some((term) => term.id === id)));
      await queryClient.invalidateQueries({ queryKey: termsQueryKey });
    },
  });

  const scanJobQuery = useQuery({
    queryKey: ["book-analysis-character-appearance-scan-job", analysisId, character.id, activeScanJobId || "none"],
    queryFn: () => getBookAnalysisCharacterAppearanceScanJob(analysisId, character.id, activeScanJobId),
    enabled: Boolean(activeScanJobId),
    refetchInterval: (query) => {
      if (isAppearanceScanJobNotFoundError(query.state.error)) {
        return false;
      }
      const status = query.state.data?.data?.status;
      return !status || isAppearanceScanJobActiveStatus(status) ? 2000 : false;
    },
    retry: shouldRetryAppearanceScanJobQuery,
  });
  const scanJob = scanJobQuery.data?.data;
  const displayedScanJob = (scanJob && scanJob.characterId === character.id ? scanJob : null)
    ?? (lastScanJob && lastScanJob.characterId === character.id ? lastScanJob : null);
  const scanPresentation = resolveAppearanceScanPresentation(displayedScanJob);
  const scanActive = scanMutation.isPending
    || Boolean(activeScanJobId && (!scanJob || isAppearanceScanJobActiveStatus(scanJob.status)));
  const canCancelActiveScan = Boolean(activeScanJobId && (!scanJob || isAppearanceScanJobActiveStatus(scanJob.status)));

  useEffect(() => {
    setActiveScanJobId("");
    setLastScanJob(null);
    setScanJobNotFoundHint(false);
    scanMutation.reset();
    cancelScanMutation.reset();
  }, [analysisId, character.id]);

  useEffect(() => {
    const latestJob = latestScanJobQuery.data?.data;
    if (!latestJob || latestJob.characterId !== character.id) {
      return;
    }
    if (isAppearanceScanJobActiveStatus(latestJob.status)) {
      if (!activeScanJobId && latestJob.jobId !== finishedJobRef.current) {
        setScanJobNotFoundHint(false);
        setLastScanJob(null);
        setActiveScanJobId(latestJob.jobId);
      }
      return;
    }
    if (!activeScanJobId && !lastScanJob) {
      setLastScanJob(latestJob);
    }
  }, [activeScanJobId, character.id, lastScanJob, latestScanJobQuery.data?.data]);

  useEffect(() => {
    if (!activeScanJobId || !scanJobQuery.error) {
      return;
    }
    if (!isAppearanceScanJobNotFoundError(scanJobQuery.error)) {
      return;
    }
    finishedJobRef.current = activeScanJobId;
    setActiveScanJobId("");
    setScanJobNotFoundHint(true);
    void queryClient.invalidateQueries({ queryKey: latestScanJobQueryKey });
  }, [activeScanJobId, latestScanJobQueryKey, queryClient, scanJobQuery.error]);

  useEffect(() => {
    if (!scanJob || !activeScanJobId) {
      return;
    }
    if (isAppearanceScanJobActiveStatus(scanJob.status)) {
      return;
    }
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: latestScanJobQueryKey });
    void queryClient.invalidateQueries({ queryKey: queryKeys.bookAnalysis.characters(analysisId) });
    finishedJobRef.current = activeScanJobId;
    setLastScanJob(scanJob);
    setActiveScanJobId("");
  }, [activeScanJobId, analysisId, latestScanJobQueryKey, queryClient, queryKey, scanJob]);

  useEffect(() => {
    const available = new Set(pendingTerms.map((term) => term.id));
    setSelectedTermIds((current) => current.filter((id) => available.has(id)));
  }, [pendingTerms]);

  useEffect(() => {
    const key = `${analysisId}:${character.id}`;
    if (referenceInitializedForCharacter.current === key) {
      return;
    }
    if (characterImages.length === 0) {
      setSelectedReferenceAssetIds([]);
      return;
    }
    const primary = characterImages.find((image) => image.isPrimary) ?? characterImages[0];
    setSelectedReferenceAssetIds(primary ? [primary.id] : []);
    referenceInitializedForCharacter.current = key;
  }, [analysisId, character.id, characterImages]);

  useEffect(() => {
    setSnapshotPage(0);
  }, [character.id, showAllSnapshots]);

  const taskQuery = useQuery({
    queryKey: queryKeys.images.task(activeTaskId || "none"),
    queryFn: () => getImageTask(activeTaskId),
    enabled: Boolean(activeTaskId),
    refetchInterval: (query) => {
      const status = query.state.data?.data?.status;
      return status === "queued" || status === "running" ? 1500 : false;
    },
  });
  const activeTask = taskQuery.data?.data;

  useEffect(() => {
    if (!activeTask || !activeTaskId) {
      return;
    }
    if (activeTask.status === "queued" || activeTask.status === "running") {
      return;
    }
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: queryKeys.bookAnalysis.characters(analysisId) });
    setActiveTaskId("");
  }, [activeTask, activeTaskId, analysisId, queryClient, queryKey]);

  const startGenerateSnapshotImage = (snapshotId: string) => {
    void flow.start({
      prepare: async () => (await prepareBookAnalysisCharacterAppearanceImage(analysisId, character.id, snapshotId, {
        referenceImageAssetIds: selectedReferenceAssetIds,
      })).data!,
      generate: async (overrides) => {
        const response = await generateBookAnalysisCharacterAppearanceImage(analysisId, character.id, snapshotId, {
          count: 2,
          stylePreset: "同一角色章节形象演变图",
          referenceImageAssetIds: selectedReferenceAssetIds,
          overrides,
        });
        if (response.data?.id) {
          setActiveTaskId(response.data.id);
        }
        return response;
      },
    });
  };

  const toggleTerm = (termId: string, checked: boolean) => {
    setSelectedTermIds((current) =>
      checked ? Array.from(new Set([...current, termId])) : current.filter((id) => id !== termId),
    );
  };

  const toggleReferenceAsset = (assetId: string, checked: boolean) => {
    setSelectedReferenceAssetIds((current) =>
      checked ? Array.from(new Set([...current, assetId])) : current.filter((id) => id !== assetId),
    );
  };

  const currentAppearance = character.profile.appearance?.trim() || "";

  return (
    <div className="mt-4 space-y-5">
      <ImageGenerationConfirmDialog {...flow.dialogProps} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{uiI18n.t("appearanceEvolution", {ns: "bookAnalysis"})}</span>
          <Badge variant="secondary" className="border-0 bg-muted/70 font-normal">{appearance?.coveragePercent ?? 0}%</Badge>
          <span className="text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="chapterSnapshots" values={{value1: (appearance?.snapshots.length ?? 0)}} /></span>
        </div>
      </div>

      <div className="rounded-xl bg-muted/30 px-4 py-3 text-sm">
        <div className="text-[11px] font-medium tracking-wide text-muted-foreground">{uiI18n.t("currentAppearance", {ns: "bookAnalysis"})}</div>
        <div className="mt-1.5 whitespace-pre-wrap leading-6 text-foreground/90">{currentAppearance || uiI18n.t("noAppearanceDescription", {ns: "bookAnalysis"})}</div>
      </div>

      {characterImages.length > 0 ? (
        <section className="rounded-xl bg-muted/20 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">{uiI18n.t("baseAppearanceReference", {ns: "bookAnalysis"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("baseAppearanceHint", {ns: "bookAnalysis"})}</div>
            </div>
            <span className="text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="selectedCount" values={{length: (selectedReferenceAssetIds.length)}} /></span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {characterImages.map((image) => (
              <label
                key={image.id}
                className={`group relative cursor-pointer overflow-hidden rounded-xl bg-background transition-all ${
                  selectedReferenceAssetIds.includes(image.id)
                    ? "ring-2 ring-primary/45 ring-offset-2 ring-offset-background"
                    : "ring-1 ring-border/35 hover:ring-border/70"
                }`}
              >
                <input
                  type="checkbox"
                  checked={selectedReferenceAssetIds.includes(image.id)}
                  onChange={(event) => toggleReferenceAsset(image.id, event.target.checked)}
                  disabled={disabled || Boolean(activeTaskId)}
                  className="sr-only"
                />
                <img
                  src={resolveImageAssetUrl(image.url)}
                  alt={uiI18n.t("characterBaseAppearanceReference", {ns: "bookAnalysis", name: uiTextValue((character.name), "template")})}
                  className="aspect-[4/3] w-full object-cover"
                  loading="lazy"
                />
                {selectedReferenceAssetIds.includes(image.id) ? (
                  <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </span>
                ) : null}
                <span className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs">
                  <span className="truncate font-medium">{image.isPrimary ? uiI18n.t("primaryImage", {ns: "bookAnalysis"}) : uiI18n.t("referenceNumber", {ns: "bookAnalysis", value1: uiTextValue((image.sortOrder + 1), "template")})}</span>
                  <span className="truncate text-[10px] text-muted-foreground">{image.provider}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      ) : characterImagesQuery.isLoading ? (
        <div className="text-xs text-muted-foreground">{uiI18n.t("loadingBaseAppearanceImages", {ns: "bookAnalysis"})}</div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/35 pt-4">
        <div>
          <div className="mb-2 text-xs font-medium text-muted-foreground">{uiI18n.t("scanProgress", {ns: "bookAnalysis"})}</div>
          <div className="flex flex-wrap gap-1 rounded-full bg-muted/45 p-1">
            {COVERAGE_MARKS.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant="ghost"
                className={targetPercent === value
                  ? "h-8 rounded-full bg-background px-3 text-foreground shadow-sm hover:bg-background"
                  : "h-8 rounded-full px-3 text-muted-foreground"}
                onClick={() => setTargetPercent(value)}
                disabled={disabled || scanActive}
                aria-pressed={targetPercent === value}
              >
                {value}%
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCancelActiveScan ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => cancelScanMutation.mutate(activeScanJobId)}
              disabled={disabled || cancelScanMutation.isPending}
            >
              <Square className="mr-1.5 h-3 w-3" aria-hidden="true" />
              {cancelScanMutation.isPending
                ? uiI18n.t("stoppingAppearanceScan", { ns: "bookAnalysis" })
                : uiI18n.t(scanPresentation?.cancelActionKey ?? "stopAppearanceScan", { ns: "bookAnalysis" })}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="rounded-full"
            onClick={() => {
              setScanJobNotFoundHint(false);
              scanMutation.mutate();
            }}
            disabled={disabled || scanActive || cancelScanMutation.isPending}
          >
            <ScanLine className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {scanActive
              ? uiI18n.t("scanning", { ns: "bookAnalysis" })
              : uiI18n.t(scanPresentation?.primaryActionKey ?? "scanToPercent", {
                ns: "bookAnalysis",
                targetPercent: uiTextValue((targetPercent), "template"),
              })}
          </Button>
        </div>
      </div>

      {appearanceQuery.isLoading ? <div className="text-xs text-muted-foreground">{uiI18n.t("loadingAppearanceEvolution", {ns: "bookAnalysis"})}</div> : null}
      {scanMutation.error ? (
        <div className="text-xs text-destructive">
          {scanMutation.error instanceof Error ? scanMutation.error.message : uiI18n.t("appearanceScanFailed", {ns: "bookAnalysis"})}
        </div>
      ) : null}
      {cancelScanMutation.error && !isAppearanceScanJobNotFoundError(cancelScanMutation.error) ? (
        <div className="text-xs text-destructive">
          {cancelScanMutation.error instanceof Error ? cancelScanMutation.error.message : uiI18n.t("cancelAppearanceScanFailed", {ns: "bookAnalysis"})}
        </div>
      ) : null}
      {scanJobNotFoundHint ? (
        <div className="rounded-xl bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {uiI18n.t("scanJobNotFoundHint", { ns: "bookAnalysis" })}
        </div>
      ) : null}
      {displayedScanJob && scanPresentation ? (
        <div
          className={
            scanPresentation.tone === "warning"
              ? "rounded-xl bg-warning/10 px-3 py-2 text-xs text-foreground"
              : scanPresentation.tone === "danger"
                ? "rounded-xl bg-destructive/5 px-3 py-2 text-xs text-destructive"
                : "rounded-xl bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
          }
        >
          {uiI18n.t("appearanceScanLabel", { ns: "bookAnalysis" })}
          {uiI18n.t(scanPresentation.statusKey, { ns: "bookAnalysis" })}
          {displayedScanJob.error ? <span className="ml-2 text-destructive">{displayedScanJob.error}</span> : null}
        </div>
      ) : null}
      {scanJobQuery.error && !isAppearanceScanJobNotFoundError(scanJobQuery.error) ? (
        <div className="text-xs text-destructive">
          {scanJobQuery.error instanceof Error ? scanJobQuery.error.message : uiI18n.t("loadScanProgressFailed", {ns: "bookAnalysis"})}
        </div>
      ) : null}
      {mergeTermsMutation.error ? (
        <div className="text-xs text-destructive">
          {mergeTermsMutation.error instanceof Error ? mergeTermsMutation.error.message : uiI18n.t("mergeAppearanceFailed", {ns: "bookAnalysis"})}
        </div>
      ) : null}
      {activeTask ? (
        <div className="rounded-xl bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {uiI18n.t("currentImageTaskLabel", {ns: "bookAnalysis"})}{uiI18n.t(`display.imageStatus.${activeTask.status}`, { ns: "bookAnalysis", defaultValue: activeTask.status })}
          <TaskRecordActions kind="image_generation" id={activeTask.id} status={activeTask.status} title={uiI18n.t("characterAppearanceImageGeneration", {ns: "bookAnalysis"})} allowStop allowDelete={false} />
          {activeTask.error ? <span className="ml-2 text-destructive">{activeTask.error}</span> : null}
        </div>
      ) : null}

      {appearance ? (
        <>
          {pendingTerms.length > 0 || termsQuery.isLoading ? (
            <section className="rounded-xl bg-muted/20 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium">{uiI18n.t("pendingAppearanceTerms", {ns: "bookAnalysis"})}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("selectTrustedTermsHint", {ns: "bookAnalysis"})}</div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-full"
                  onClick={() => mergeTermsMutation.mutate()}
                  disabled={disabled || selectedTermIds.length === 0 || mergeTermsMutation.isPending}
                >
                  {mergeTermsMutation.isPending ? uiI18n.t("mergingEllipsis", {ns: "bookAnalysis"}) : uiI18n.t("mergeAppearance", {ns: "bookAnalysis"})}
                </Button>
              </div>
              {termsQuery.isLoading ? <div className="mt-3 text-xs text-muted-foreground">{uiI18n.t("loadingTerms", {ns: "bookAnalysis"})}</div> : null}
              {pendingTerms.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {pendingTerms.map((term) => (
                    <label
                      key={term.id}
                      className={`flex max-w-full cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-xs transition-colors ${
                        selectedTermIds.includes(term.id) ? "bg-primary/10 text-primary" : "bg-background text-foreground"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedTermIds.includes(term.id)}
                        onChange={(event) => toggleTerm(term.id, event.target.checked)}
                        disabled={disabled || mergeTermsMutation.isPending}
                        className="size-3 accent-primary"
                      />
                      <span className="font-medium">{term.text}</span>
                      <span className="text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="chapterNumber" values={{value1: (term.chapterIndex + 1)}} /></span>
                      {term.evidence.length > 0 ? <span className="text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="evidenceCount" values={{length: (term.evidence.length)}} /></span> : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 rounded-full px-1.5 text-xs"
                        onClick={(event) => {
                          event.preventDefault();
                          rejectTermMutation.mutate(term.id);
                        }}
                        disabled={disabled || rejectTermMutation.isPending}
                      >{uiI18n.t("ignore", {ns: "bookAnalysis"})}</Button>
                    </label>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
          <div className="border-t border-border/35 pt-4 text-sm">
            <div className="font-medium">{uiI18n.t("stableAppearanceFeatures", {ns: "bookAnalysis"})}</div>
            <div className="mt-2 whitespace-pre-wrap leading-6 text-foreground/85">{formatJsonSummary(appearance.consolidatedAppearance)}</div>
          </div>
          {appearance.variantPolicy && Object.keys(appearance.variantPolicy).length > 0 ? (
            <div className="rounded-xl bg-warning/5 px-4 py-3 text-sm text-foreground">
              {formatJsonSummary(appearance.variantPolicy)}
            </div>
          ) : null}
          {appearance.snapshots.length > 0 ? (
            <section className="space-y-4 border-t border-border/35 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">{uiI18n.t("chapterAppearanceRecords", {ns: "bookAnalysis"})}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {showAllSnapshots
                      ? uiI18n.t("showAllChapterSnapshots", {ns: "bookAnalysis", length: uiTextValue((appearance.snapshots.length), "template")})
                      : uiI18n.t("showKeyChaptersWithAppearance", {ns: "bookAnalysis", length: uiTextValue((meaningfulSnapshots.length), "template")})}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={showAllSnapshots ? "outline" : "secondary"}
                    onClick={() => setShowAllSnapshots((current) => !current)}
                  >
                    {showAllSnapshots ? uiI18n.t("showKeyChaptersOnly", {ns: "bookAnalysis"}) : uiI18n.t("viewAllChapters", {ns: "bookAnalysis"})}
                  </Button>
                  {snapshotPageCount > 1 ? (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSnapshotPage((current) => Math.max(0, current - 1))}
                        disabled={currentSnapshotPage === 0}
                      >{uiI18n.t("previousPage", {ns: "bookAnalysis"})}</Button>
                      <span className="min-w-16 text-center text-xs text-muted-foreground">
                        {currentSnapshotPage + 1} / {snapshotPageCount}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSnapshotPage((current) => Math.min(snapshotPageCount - 1, current + 1))}
                        disabled={currentSnapshotPage >= snapshotPageCount - 1}
                      >{uiI18n.t("nextPage", {ns: "bookAnalysis"})}</Button>
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="space-y-0">
                {visibleSnapshots.map((snapshot) => (
                  <article key={snapshot.id} className="relative border-l border-primary/20 pb-6 pl-5 last:pb-0">
                    <span className="absolute -left-[5px] top-2 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary/60" aria-hidden="true" />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="font-medium"><UiText namespace="bookAnalysis" messageKey="chapterNumber" values={{value1: (snapshot.chapterIndex + 1)}} /></div>
                        {snapshot.manuallyEdited ? <Badge variant="secondary" className="border-0 font-normal">{uiI18n.t("manuallyKept", {ns: "bookAnalysis"})}</Badge> : null}
                        {(() => {
                          const readyCount = snapshot.images.filter((image) => image.imageAsset).length;
                          return readyCount > 0 ? <span className="text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="imageCount" values={{readyCount: (readyCount)}} /></span> : null;
                        })()}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="rounded-full"
                        onClick={() => startGenerateSnapshotImage(snapshot.id)}
                        disabled={disabled || Boolean(activeTaskId)}
                      >{uiI18n.t("generatedImage", {ns: "bookAnalysis"})}</Button>
                    </div>
                    {snapshot.chapterTitle ? (
                      <div className="mt-1 text-xs text-muted-foreground">{snapshot.chapterTitle}</div>
                    ) : null}
                    {snapshot.summaryCaption ? (
                      <div className="mt-2 text-sm">{snapshot.summaryCaption}</div>
                    ) : null}
                    <div className="mt-2 text-xs text-muted-foreground">
                      {snapshot.evidence.length > 0 ? uiI18n.t("evidenceItemsCount", {ns: "bookAnalysis", length: uiTextValue((snapshot.evidence.length), "template")}) : uiI18n.t("noEvidence", {ns: "bookAnalysis"})}
                    </div>
                    {snapshot.images.some((image) => image.imageAsset) ? (
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {snapshot.images
                          .filter((image) => image.imageAsset)
                          .map((image) => (
                            <img
                              key={image.id}
                              src={resolveImageAssetUrl(image.imageAsset!.url)}
                              alt={uiI18n.t("characterChapterAppearanceImage", {ns: "bookAnalysis", name: uiTextValue((character.name), "template"), value2: uiTextValue((snapshot.chapterIndex + 1), "template")})}
                              className="aspect-square w-full rounded-xl object-cover"
                              loading="lazy"
                            />
                          ))}
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
              {visibleSnapshots.length === 0 ? (
                <div className="rounded-xl bg-muted/25 p-4 text-sm text-muted-foreground">{uiI18n.t("noChaptersWithAppearance", {ns: "bookAnalysis"})}</div>
              ) : null}
            </section>
          ) : null}
        </>
      ) : (
        <div className="text-xs text-muted-foreground">{uiI18n.t("incrementalScanHint", {ns: "bookAnalysis"})}</div>
      )}
    </div>
  );
}
