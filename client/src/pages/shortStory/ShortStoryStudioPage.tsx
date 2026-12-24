import { saveNovelExport } from "@/lib/novelExport";
import { formatDateTime, formatNumber, i18n as uiI18n, presentErrorMessage, useTranslation as useUiTranslation } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { ShortStoryReferenceSummary } from "@/components/creation/ShortStoryReferenceSummary";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BookOpen,
  Download,
  FileText,
  Loader2,
  PencilLine,
  RefreshCw,
  Save,
  Sparkles,
  Undo2,
  WandSparkles,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { countShortStoryWords } from "@ai-novel/shared/types/writingLanguageDefaults";
import type { ShortStoryProjection, ShortStoryRevisionImpact } from "@ai-novel/shared/types/creationStudio";
import {
  applyShortStoryRevision,
  shortStoryReviewNeedsModelAdjustment,
  deriveShortStoryLongForm,
  discardShortStoryRevision,
  getShortStory,
  previewShortStoryRevision,
  previewShortStoryReplan,
  retryShortStoryProduction,
  undoShortStoryRevision,
  updateShortStorySegment,
} from "@/api/creationStudio";
import { downloadNovelExport } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

export default function ShortStoryStudioPage() {
  const novelId = useParams<{ id: string }>().id ?? "";
  return <ShortStoryStudio key={novelId} novelId={novelId} />;
}

type SegmentDraft = Pick<ShortStoryProjection["segments"][number], "id" | "order" | "version" | "content"> & { originalContent: string };
type RevisionAction = "apply" | "discard" | "undo";
type StoryResponse = Awaited<ReturnType<typeof getShortStory>>;

function ShortStoryStudio({ novelId }: { novelId: string }) {
  useUiTranslation("shortStory");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<SegmentDraft[] | null>(null);
  const [revisionInstruction, setRevisionInstruction] = useState("");
  const [hiddenRevisionId, setHiddenRevisionId] = useState<string | null>(null);
  const [undoIntentVersionId, setUndoIntentVersionId] = useState<string | null>(null);
  const storyQueryKey = ["short-story", novelId] as const;
  const refreshStory = () => queryClient.invalidateQueries({ queryKey: storyQueryKey });
  const captureStory = () => queryClient.getQueryData<StoryResponse>(storyQueryKey);
  const showPreview = (
    response: { data?: ShortStoryRevisionImpact }, _request: void, start: StoryResponse | undefined,
  ) => {
    const preview = response.data;
    if (preview) {
      // A newer read may have invalidated the preview while the model was running.
      queryClient.setQueryData<StoryResponse>(storyQueryKey, (current) =>
        current === start && current?.data
          ? { ...current, data: { ...current.data, pendingRevision: preview } }
          : current,
      );
    }
    return refreshStory();
  };
  const clearCachedPreview = (intentVersionId?: string) => {
    if (!intentVersionId) return;
    queryClient.setQueryData<StoryResponse>(storyQueryKey, (current) =>
      current?.data?.pendingRevision?.intentVersionId === intentVersionId
        ? { ...current, data: { ...current.data, pendingRevision: null } }
        : current,
    );
  };

  const storyQuery = useQuery({
    queryKey: storyQueryKey,
    queryFn: () => getShortStory(novelId),
    enabled: Boolean(novelId),
    refetchInterval: (query) => {
      const production = query.state.data?.data?.production;
      if (production?.diagnostic?.retryAt && Date.parse(production.diagnostic.retryAt) > Date.now()) return 1000;
      const status = production?.status;
      return status === "queued" || status === "running" ? 1800 : false;
    },
  });
  const story = storyQuery.data?.data ?? null;
  const editing = drafts !== null;
  const changedSegments = drafts?.filter((draft) => draft.content !== draft.originalContent) ?? [];
  const revisionImpact = story?.pendingRevision?.intentVersionId === hiddenRevisionId ? null : story?.pendingRevision ?? null;
  const writingLanguage = normalizeWritingLanguage(story?.novel.writingLanguage);
  const manuscriptLength = story ? countShortStoryWords(story.continuousContent, writingLanguage) : 0;
  const isProducing = story?.production.status === "queued" || story?.production.status === "running";

  const saveMutation = useMutation({
    mutationFn: async () => {
      for (const segment of changedSegments) {
        const response = await updateShortStorySegment(novelId, segment.id, {
          content: segment.content,
          expectedVersion: segment.version,
        });
        const saved = response.data;
        if (saved) {
          clearCachedPreview(story?.pendingRevision?.intentVersionId);
          setDrafts((current) => current?.map((draft) => draft.id === saved.id
            ? { ...draft, version: saved.version, content: saved.content, originalContent: saved.content }
            : draft) ?? null);
        }
      }
    },
    onSuccess: async () => {
      if (revisionImpact) setHiddenRevisionId(revisionImpact.intentVersionId);
      await refreshStory();
      setDrafts(null);
      toast.success(uiI18n.t("presentation.manuscriptSavedASnapshotOfThePreviousTextIs", {ns: "shortStory"}));
    },
    onError: async (error) => {
      await refreshStory();
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.saveFailedRefreshAndTryAgain", {ns: "shortStory"}));
    },
  });

  const revisionPreviewMutation = useMutation({
    mutationFn: () => previewShortStoryRevision(novelId, { instruction: revisionInstruction.trim() }),
    onMutate: captureStory,
    onSuccess: showPreview,
    onError: async (error) => {
      await refreshStory();
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.couldNotInterpretThisRevisionRequest", {ns: "shortStory"}));
    },
  });

  const replanPreviewMutation = useMutation({
    mutationFn: () => previewShortStoryReplan(novelId),
    onMutate: captureStory,
    onSuccess: showPreview,
    onError: async (error) => {
      await refreshStory();
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.couldNotGenerateAnAdjustmentPlan", {ns: "shortStory"}));
    },
  });

  const revisionMutation = useMutation({
    mutationFn: async ({ action, intentVersionId }: { action: RevisionAction; intentVersionId: string }) => {
      if (action === "apply") await applyShortStoryRevision(novelId, intentVersionId);
      if (action === "discard") await discardShortStoryRevision(novelId, intentVersionId);
      if (action === "undo") await undoShortStoryRevision(novelId, intentVersionId);
    },
    onSuccess: async (_, { action, intentVersionId }) => {
      const usedPreviewId = action === "undo" ? story?.pendingRevision?.intentVersionId : intentVersionId;
      setHiddenRevisionId(usedPreviewId ?? null);
      clearCachedPreview(usedPreviewId);
      if (action === "apply") setRevisionInstruction("");
      await refreshStory();
      if (action === "apply") {
        toast.success(uiI18n.t("presentation.revisionStartedWithinTheConfirmedScope", {ns: "shortStory"}));
      } else if (action === "undo") {
        setUndoIntentVersionId(null);
        await queryClient.invalidateQueries({ queryKey: queryKeys.novels.all });
        toast.success(uiI18n.t("presentation.revisionUndone", {ns: "shortStory"}));
      }
    },
    onError: async (error, { action }) => {
      await refreshStory();
      const fallback = {
        apply: "presentation.couldNotApplyTheRevision",
        discard: "presentation.discardRevisionFailed",
        undo: "presentation.undoRevisionFailed",
      } as const;
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t(fallback[action], {ns: "shortStory"}));
    },
  });

  const exportMutation = useMutation({
    mutationFn: () => downloadNovelExport(novelId, "txt", "full", story?.novel.title).then(saveNovelExport),
    onSuccess: (result) => {
      if (result === "cancelled") return;
      toast.success(uiI18n.t(result === "started" ? "presentation.exportStarted" : "presentation.exportSaved", {ns: "novelList"}));
    },
    onError: (error) => toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.exportFailed", {ns: "shortStory"})),
  });

  const deriveMutation = useMutation({
    mutationFn: () => deriveShortStoryLongForm(novelId),
    onSuccess: (response) => {
      if (response.data?.resumeRoute) navigate(response.data.resumeRoute);
    },
    onError: (error) => toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.couldNotDevelopThisStoryIntoANovel", {ns: "shortStory"})),
  });

  const retryMutation = useMutation({
    mutationFn: () => retryShortStoryProduction(novelId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["short-story", novelId] });
      toast.success(uiI18n.t("presentation.generationResumedFromTheSavedStoppingPoint", {ns: "shortStory"}));
    },
    onError: async (error) => {
      await queryClient.invalidateQueries({ queryKey: ["short-story", novelId] });
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.couldNotContinueGeneration", {ns: "shortStory"}));
    },
  });

  const revisionBusy = revisionMutation.isPending || revisionPreviewMutation.isPending
    || replanPreviewMutation.isPending || retryMutation.isPending;
  const blockRevisionActions = editing || isProducing || revisionBusy || undoIntentVersionId !== null;
  const applyingRevision = revisionMutation.isPending && revisionMutation.variables?.action === "apply";
  const undoPending = revisionMutation.isPending && revisionMutation.variables?.action === "undo";
  const canConfirmUndo = Boolean(undoIntentVersionId && undoIntentVersionId === story?.undoableRevision?.intentVersionId)
    && !editing && !isProducing && !revisionBusy;
  const revisionPreview = revisionImpact ? (
    <RevisionPreview
      impact={revisionImpact}
      novel={story?.novel}
      disabled={blockRevisionActions}
      applying={applyingRevision}
      onCancel={() => revisionMutation.mutate({ action: "discard", intentVersionId: revisionImpact.intentVersionId })}
      onConfirm={() => revisionMutation.mutate({ action: "apply", intentVersionId: revisionImpact.intentVersionId })}
    />
  ) : null;

  if (storyQuery.isLoading) {
    return <CenteredStatus label={uiI18n.t("openingTheStory", {ns: "shortStory"})} />;
  }
  if (!story) {
    return (
      <div className="mx-auto max-w-2xl py-16 text-center">
        <h1 className="text-xl font-semibold">{uiI18n.t("couldNotOpenTheStory", {ns: "shortStory"})}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{uiI18n.t("returnToTheWorksListAndTryAgain", {ns: "shortStory"})}</p>
        <Button asChild className="mt-5"><Link to="/novels">{uiI18n.t("backToWorksList", {ns: "shortStory"})}</Link></Button>
      </div>
    );
  }

  return (
    <div className="min-w-0 bg-muted/15 p-3 sm:p-4 xl:p-5">
      <header className="mb-4 rounded-xl border bg-background px-4 py-3 shadow-sm sm:px-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <Button asChild variant="ghost" size="sm" className="-ml-2 shrink-0 text-muted-foreground">
                <Link to="/novels"><ArrowLeft className="mr-1.5 h-4 w-4" />{uiI18n.t("works", {ns: "shortStory"})}</Link>
              </Button>
              <span className="h-4 w-px bg-border" />
              <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{story.novel.title}</h1>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {story.intent?.understanding ?? uiI18n.t("aiIsPreparingThisStorySCreativeDirection", {ns: "shortStory"})}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 lg:justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportMutation.mutate()}
              disabled={exportMutation.isPending || !story.continuousContent}
            >
              <Download className="mr-2 h-4 w-4" />{exportMutation.isPending ? uiI18n.t("exportingStatus", {ns: "shortStory"}) : uiI18n.t("exportStory", {ns: "shortStory"})}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => deriveMutation.mutate()}
              disabled={deriveMutation.isPending || isProducing}
            >
              <BookOpen className="mr-2 h-4 w-4" />{deriveMutation.isPending ? uiI18n.t("preparing", {ns: "shortStory"}) : uiI18n.t("developIntoANovel", {ns: "shortStory"})}
            </Button>
          </div>
        </div>
      </header>

      {story.reference ? <div className="mb-4"><ShortStoryReferenceSummary reference={story.reference} /></div> : null}
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <main className="min-w-0 space-y-4">
          {isProducing ? (
            <Card className="border-primary/20 bg-primary/[0.03] shadow-none">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-4 text-sm">
                      <span className="truncate font-medium">{story.production.currentAction ?? uiI18n.t("aiIsWritingTheFullStory", {ns: "shortStory"})}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{formatNumber(Math.round(story.production.progress * 100) / 100, { style: "percent" })}</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${Math.max(3, Math.round(story.production.progress * 100))}%` }}
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {story.production.recoveryAction ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm" role="status">
              <div className="font-medium text-destructive">
                {story.production.recoveryAction === "preview_replan" ? uiI18n.t("confirmTheNewStoryDirection", {ns: "shortStory"})
                  : story.production.recoveryAction === "preview_revision" ? uiI18n.t("reviewTheRevisionScopeAgain", {ns: "shortStory"})
                  : story.production.recoveryAction === "retry_revision" ? uiI18n.t("revisionInterrupted", {ns: "shortStory"})
                  : shortStoryReviewNeedsModelAdjustment(story.production) ? uiI18n.t("reviewNeedsModelAdjustment", {ns: "shortStory"})
                  : uiI18n.t("generationInterrupted", {ns: "shortStory"})}
              </div>
              <p className="mt-1 break-words text-muted-foreground">
                {story.production.checkpointSummary
                  ?? (shortStoryReviewNeedsModelAdjustment(story.production)
                    ? uiI18n.t("reviewModelBudgetGuidance", {ns: "shortStory"})
                    : (story.production.diagnostic?.message ?? story.production.error ?? uiI18n.t("continueFromTheSavedContent", {ns: "shortStory"})))}
              </p>
              {story.production.recoveryAction === "preview_replan" ? (
                <Button className="mt-3" size="sm" onClick={() => replanPreviewMutation.mutate()}
                  disabled={blockRevisionActions}>
                  {replanPreviewMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {replanPreviewMutation.isPending ? uiI18n.t("preparingTheAdjustmentPlan", {ns: "shortStory"}) : uiI18n.t("reviewTheAdjustmentPlan", {ns: "shortStory"})}
                </Button>
              ) : story.production.recoveryAction === "preview_revision" ? (
                <p className="mt-2 text-muted-foreground">{uiI18n.t("savedTextAndSnapshotsArePreservedDescribeYourChange", {ns: "shortStory"})}</p>
              ) : (
                <Button className="mt-3" variant="outline" size="sm" onClick={() => retryMutation.mutate()}
                  disabled={blockRevisionActions || Boolean(story.production.diagnostic?.retryAt && Date.parse(story.production.diagnostic.retryAt) > Date.now())}>
                  {retryMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  {story.production.recoveryAction === "retry_revision" ? uiI18n.t("continueRevision", {ns: "shortStory"}) : uiI18n.t("continueGeneration", {ns: "shortStory"})}
                </Button>
              )}
              {story.production.diagnostic ? (
                <details className="mt-3 text-xs leading-6 text-muted-foreground">
                  <summary className="cursor-pointer">{uiI18n.t("viewFailureDetails", {ns: "shortStory"})}</summary>
                  <p>{story.production.diagnostic.message}</p>
                  <p><UiText namespace="shortStory" messageKey="diagnosticIdAttempts" values={{id: (story.production.diagnostic.id), attempts: formatNumber(story.production.diagnostic.attempts)}} /></p>
                  <p><UiText namespace="shortStory" messageKey="model" values={{value1: (story.production.diagnostic.provider ?? uiI18n.t("unknown", {ns: "shortStory"})), value2: (story.production.diagnostic.model ?? uiI18n.t("unknown", {ns: "shortStory"}))}} /></p>
                  <p><UiText namespace="shortStory" messageKey="finishReasonHttp" values={{value1: (story.production.diagnostic.response.finishReason ?? uiI18n.t("unknown", {ns: "shortStory"})), value2: (story.production.diagnostic.response.httpStatus ?? uiI18n.t("unknown", {ns: "shortStory"}))}} /></p>
                  {story.production.diagnostic.retryAt ? <p><UiText namespace="shortStory" messageKey="retryAvailable" values={{value1: formatDateTime(story.production.diagnostic.retryAt)}} /></p> : null}
                </details>
              ) : null}
              {revisionImpact?.mode === "replan" ? revisionPreview : null}
            </div>
          ) : null}

          <ShortStoryStyleReviewPanel story={story} isProducing={isProducing} />

          <section className="min-w-0 overflow-hidden rounded-xl border bg-background shadow-sm">
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur sm:px-5">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <FileText className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-medium">{editing ? uiI18n.t("editManuscript", {ns: "shortStory"}) : uiI18n.t("completeDraft", {ns: "shortStory"})}</div>
                  <div className="mt-0.5 text-xs tabular-nums text-muted-foreground"><UiText namespace="shortStory" messageKey="presentation.manuscriptStats" values={{characters:uiI18n.t(writingLanguage === "en" ? "presentation.wordCount" : "presentation.characterCount",{ns:"shortStory",count:manuscriptLength,quantity:formatNumber(manuscriptLength)}),changes:editing&&changedSegments.length>0 ? " "+uiI18n.t("presentation.unsavedCount",{ns:"shortStory",count:changedSegments.length,quantity:formatNumber(changedSegments.length)}):""}} /></div>
                </div>
              </div>
              <div className="flex gap-2">
                {editing ? (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDrafts(null)}
                      disabled={saveMutation.isPending}
                    >{uiI18n.t("cancelAction", {ns: "shortStory"})}</Button>
                    <Button size="sm" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || changedSegments.length === 0}>
                      {saveMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                      {uiI18n.t("saveChanges", {ns: "shortStory"})}</Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setDrafts(story.segments.map(({ id, order, version, content }) => ({ id, order, version, content, originalContent: content })))} disabled={blockRevisionActions || story.segments.length === 0}>
                    <PencilLine className="mr-2 h-4 w-4" />{uiI18n.t("editDirectly", {ns: "shortStory"})}</Button>
                )}
              </div>
            </div>

            <article className="min-h-[calc(100vh-15rem)] px-5 py-7 sm:px-8 sm:py-9 xl:px-10 2xl:px-12">
              {drafts ? (
                <div className="overflow-hidden rounded-lg border border-input bg-background focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/10">
                  {drafts.map((segment) => (
                    <textarea
                      key={segment.id}
                      aria-label={uiI18n.t("presentation.manuscriptSection", { ns: "shortStory", order: segment.order })}
                      value={segment.content}
                      onChange={(event) => {
                        const content = event.target.value;
                        setDrafts((current) => current?.map((draft) => draft.id === segment.id ? { ...draft, content } : draft) ?? null);
                      }}
                      disabled={saveMutation.isPending}
                      className="block w-full resize-none border-0 bg-transparent px-5 py-3 text-[16px] leading-8 outline-none first:pt-6 last:pb-6"
                      style={{ minHeight: `${Math.max(180, Math.ceil(segment.content.length / 42) * 32)}px` }}
                    />
                  ))}
                </div>
              ) : story.segments.length === 0 ? (
                <div className="flex min-h-[45vh] items-center justify-center text-sm text-muted-foreground">
                  {isProducing ? uiI18n.t("theFirstCompletedPassageWillAppearHere", {ns: "shortStory"}) : uiI18n.t("noManuscriptTextYet", {ns: "shortStory"})}
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-[16px] leading-8 text-foreground selection:bg-primary/15">
                  {story.continuousContent || uiI18n.t("theManuscriptIsStillBeingGenerated", {ns: "shortStory"})}
                </div>
              )}
            </article>
          </section>
        </main>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-20 xl:self-start">
          <Card className="border-primary/15 shadow-sm">
            <CardContent className="space-y-4 p-4 sm:p-5">
              <div>
                <label htmlFor="short-story-revision-instruction" className="flex items-center gap-2 text-base font-semibold">
                  <WandSparkles className="h-4 w-4 text-primary" />
                  {uiI18n.t("reviseTheStoryInOneSentence", {ns: "shortStory"})}</label>
                <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{uiI18n.t("previewTheAffectedScopeFirstAiWillReviseThe", {ns: "shortStory"})}</p>
              </div>
              <textarea
                id="short-story-revision-instruction"
                value={revisionInstruction}
                onChange={(event) => {
                  setRevisionInstruction(event.target.value);
                  if (revisionImpact && revisionImpact.mode !== "replan") setHiddenRevisionId(revisionImpact.intentVersionId);
                }}
                placeholder={uiI18n.t("forExampleMakeTheEndingWarmerButKeepThe", {ns: "shortStory"})}
                className="min-h-32 w-full resize-y rounded-lg border border-input bg-background px-3.5 py-3 text-sm leading-6 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
                disabled={isProducing || revisionBusy || story.production.recoveryAction === "preview_replan"}
              />
              <Button
                className="w-full"
                onClick={() => revisionPreviewMutation.mutate()}
                disabled={!revisionInstruction.trim() || blockRevisionActions || story.production.recoveryAction === "preview_replan"}
              >
                {revisionPreviewMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                {uiI18n.t("previewRevisionScope", {ns: "shortStory"})}</Button>

              {story.production.diagnostic && !story.production.recoveryAction && !revisionPreviewMutation.isPending ? <div className="rounded-lg bg-destructive/5 p-3 text-sm leading-6" role="status">
                <p>{story.production.diagnostic.message}</p>
                <p className="mt-1 text-xs text-muted-foreground"><UiText namespace="shortStory" messageKey="diagnosticIdAttempts" values={{id: (story.production.diagnostic.id), attempts: formatNumber(story.production.diagnostic.attempts)}} /></p>
              </div> : null}
              {revisionImpact?.mode !== "replan" ? revisionPreview : null}
              {story.undoableRevision ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={blockRevisionActions}
                  onClick={() => setUndoIntentVersionId(story.undoableRevision?.intentVersionId ?? null)}
                >
                  <Undo2 className="mr-2 h-4 w-4" />{uiI18n.t("presentation.undoLatestRevision", {ns: "shortStory"})}
                </Button>
              ) : null}
            </CardContent>
          </Card>

          <details className="rounded-xl border bg-background px-4 py-3 text-sm shadow-sm">
            <summary className="cursor-pointer font-medium">{uiI18n.t("storyDirectionAndSuggestions", {ns: "shortStory"})}</summary>
            <div className="mt-4 space-y-4 border-t pt-4 text-muted-foreground">
              <div>
                <div className="text-xs font-medium text-foreground">{uiI18n.t("creativeDirection", {ns: "shortStory"})}</div>
                <p className="mt-1.5 leading-6">{story.intent?.direction.premise ?? uiI18n.t("notGeneratedYet", {ns: "shortStory"})}</p>
              </div>
              {story.plan?.qualityDebt.length ? (
                <div>
                  <div className="text-xs font-medium text-foreground">{uiI18n.t("possibleImprovements", {ns: "shortStory"})}</div>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5">
                    {story.plan.qualityDebt.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              ) : (
                <p>{uiI18n.t("noOutstandingQualitySuggestions", {ns: "shortStory"})}</p>
              )}
            </div>
          </details>
        </aside>
      </div>
      <Dialog open={undoIntentVersionId !== null} onOpenChange={(open) => {
        if (!open && !undoPending) setUndoIntentVersionId(null);
      }}>
        <AppDialogContent
          className="max-w-md"
          title={uiI18n.t("presentation.undoLatestRevision", {ns: "shortStory"})}
          description={uiI18n.t("presentation.undoRevisionDescription", {ns: "shortStory"})}
          bodyClassName={canConfirmUndo || undoPending ? "hidden" : undefined}
          footer={(
            <>
              <Button variant="outline" disabled={undoPending} onClick={() => setUndoIntentVersionId(null)}>
                {uiI18n.t("cancelAction", {ns: "shortStory"})}
              </Button>
              <Button
                variant="destructive"
                disabled={!canConfirmUndo}
                onClick={() => {
                  if (undoIntentVersionId) revisionMutation.mutate({ action: "undo", intentVersionId: undoIntentVersionId });
                }}
              >
                {undoPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {uiI18n.t("presentation.undoRevisionConfirm", {ns: "shortStory"})}
              </Button>
            </>
          )}
        >
          <p role="status" className="text-sm text-muted-foreground">
            {uiI18n.t("presentation.undoRevisionUnavailable", {ns: "shortStory"})}
          </p>
        </AppDialogContent>
      </Dialog>
    </div>
  );
}

function ShortStoryStyleReviewPanel(props: { story: ShortStoryProjection; isProducing: boolean }) {
  const { t } = useUiTranslation("shortStory", { keyPrefix: "presentation.styleReview" });
  const styleIssues = props.story.segments.flatMap((segment) => (
    (segment.qualityResult?.issues ?? [])
      .filter((issue) => issue.category === "style_expression")
      .map((issue) => ({ segmentOrder: segment.order, issue }))
  ));
  const audit = props.story.plan?.auditResult;
  const expressionReviewCompleted = audit?.expressionReviewCompleted === true;
  const auditStyleIssues = (audit?.issues ?? [])
    .filter((issue) => issue.category === "style_expression")
    .map((issue) => ({ segmentOrder: issue.affectedSegmentOrders[0] ?? null, issue }));
  const visibleIssues = expressionReviewCompleted || auditStyleIssues.length > 0 ? auditStyleIssues : styleIssues;
  const hasCompleteDraft = props.story.plan?.status === "completed"
    || (props.story.segments.length > 0 && props.story.segments.every(segment => segment.status === "completed"));
  const status = props.isProducing ? t("afterGeneration")
    : visibleIssues.length > 0 ? t("noteCount", { count: visibleIssues.length })
    : expressionReviewCompleted ? t("complete")
    : hasCompleteDraft ? t("noResult") : t("awaitingDraft");

  return (
    <section className="rounded-xl bg-muted/25 p-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-foreground">{t("title")}</div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <span className="rounded-full bg-background px-2.5 py-1 text-xs text-muted-foreground">
          {status}
        </span>
      </div>
      {props.isProducing ? (
        <div className="mt-3 text-sm leading-6 text-muted-foreground">{t("reviewingAfterDraft")}</div>
      ) : visibleIssues.length > 0 ? (
        <div className="mt-3 space-y-2">
          {visibleIssues.slice(0, 6).map(({ segmentOrder, issue }, index) => (
            <div key={`${issue.code}-${segmentOrder}-${index}`} className="rounded-lg bg-background/70 p-3 text-xs leading-5">
              <div className="font-medium text-foreground">
                {segmentOrder ? <UiText namespace="shortStory" messageKey="presentation.styleReview.sectionIssue" values={{ order: segmentOrder, description: issue.description }} /> : issue.description}
              </div>
              {issue.repairInstruction ? <div className="mt-1 text-muted-foreground">
                <UiText namespace="shortStory" messageKey="presentation.styleReview.suggestion" values={{ instruction: issue.repairInstruction }} />
              </div> : null}
            </div>
          ))}
          {visibleIssues.length > 6 ? <div className="text-xs text-muted-foreground">{t("additionalNotes", { count: visibleIssues.length - 6 })}</div> : null}
        </div>
      ) : (
        <div className="mt-3 text-sm leading-6 text-muted-foreground">
          {expressionReviewCompleted ? t("noIssues") : hasCompleteDraft ? t("editableDraft") : t("resultsAfterDraft")}
        </div>
      )}
    </section>
  );
}

export function RevisionPreview(props: {
  impact: ShortStoryRevisionImpact;
  novel?: ShortStoryProjection["novel"];
  disabled: boolean;
  applying: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useUiTranslation("shortStory");
  const impact = props.impact;
  const strategyLabel = impact.recommendedStrategy === "local_patch"
    ? uiI18n.t("presentation.localRevision", {ns: "shortStory"})
    : impact.recommendedStrategy === "rewrite_downstream"
      ? uiI18n.t("presentation.reviseFromTheAffectedSectionOnward", {ns: "shortStory"})
      : uiI18n.t("presentation.replanTheEntireStory", {ns: "shortStory"});
  return (
    <div className={impact.mode === "replan" ? "mt-4 rounded-lg bg-background/80 p-4" : "rounded-xl border border-primary/25 bg-primary/[0.03] p-4"}>
      <div className="font-medium">{impact.mode === "replan" ? uiI18n.t("storyAdjustmentPlan", {ns: "shortStory"}) : uiI18n.t("aiSUnderstandingOfYourRevision", {ns: "shortStory"})}</div>
      <p className="mt-2 text-sm leading-6">{impact.understoodGoal}</p>
      <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <PreviewFact label={uiI18n.t("recommendedApproach", {ns: "shortStory"})} value={strategyLabel} />
        <PreviewFact label={uiI18n.t("affectedScope", {ns: "shortStory"})} value={uiI18n.t("presentation.affectedSections",{ns:"shortStory",count:impact.affectedSegmentIds.length,quantity:formatNumber(impact.affectedSegmentIds.length)})} />
        <PreviewFact label={uiI18n.t("ending", {ns: "shortStory"})} value={impact.changesEnding ? uiI18n.t("presentation.willChange", {ns: "shortStory"}) : uiI18n.t("presentation.preserved", {ns: "shortStory"})} />
        <PreviewFact label={uiI18n.t("coreIntent", {ns: "shortStory"})} value={impact.changesCoreIntent ? uiI18n.t("presentation.willChange", {ns: "shortStory"}) : uiI18n.t("presentation.preserved", {ns: "shortStory"})} />
      </div>
      <p className="mt-4 text-sm leading-6 text-muted-foreground">{impact.summary}</p>
      {impact.direction ? <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <RevisionField label={uiI18n.t("revisionFields.title", {ns: "shortStory"})} current={props.novel?.title} proposed={impact.direction.title} />
        <RevisionField label={uiI18n.t("revisionFields.description", {ns: "shortStory"})} current={props.novel?.description} proposed={impact.direction.premise} />
        <RevisionField label={uiI18n.t("revisionFields.coreExperience", {ns: "shortStory"})} current={props.novel?.bookSellingPoint} proposed={impact.direction.coreExperience} />
        <RevisionField label={uiI18n.t("revisionFields.targetWordCount", {ns: "shortStory"})} current={props.novel ? formatNumber(props.novel.targetWordCount) : undefined} proposed={formatNumber(impact.recommendedTargetWordCount)} />
      </div> : null}
      {impact.endingPromise ? <p className="mt-3 text-sm leading-6"><strong>{uiI18n.t("endingPlan", {ns: "shortStory"})}</strong>{impact.endingPromise}</p> : null}
      {impact.preservedFacts?.length ? <div className="mt-3 text-sm leading-6"><strong>{uiI18n.t("storyFactsToPreserve", {ns: "shortStory"})}</strong><ul className="list-disc pl-5">{impact.preservedFacts.map((fact) => <li key={fact}>{fact}</li>)}</ul></div> : null}
      {impact.segmentPurposes?.length ? <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm leading-6">{impact.segmentPurposes.map((segment) => <li key={segment.order}>{segment.purpose}</li>)}</ol> : null}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">{uiI18n.t("confirmToGenerateTheRevisionTheManuscriptUpdatesWhen", {ns: "shortStory"})}</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={props.onCancel} disabled={props.disabled}>{uiI18n.t("keepTheCurrentText", {ns: "shortStory"})}</Button>
        <Button onClick={props.onConfirm} disabled={props.disabled}>
          {props.applying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {impact.mode === "replan" ? uiI18n.t("confirmAndContinue", {ns: "shortStory"}) : uiI18n.t("confirmAndApply", {ns: "shortStory"})}
        </Button>
      </div>
    </div>
  );
}

function RevisionField(props: { label: string; current?: string | null; proposed: string }) {
  // current === undefined 表示当前投影未提供该字段（旧服务端），此时无法判断是否变化。
  const known = props.current !== undefined;
  const current = props.current?.trim() ? props.current : known ? uiI18n.t("revisionFields.empty", {ns: "shortStory"}) : uiI18n.t("revisionFields.unavailable", {ns: "shortStory"});
  const changed = known && (props.current ?? "") !== props.proposed;
  return <div data-revision-field={changed ? "changed" : known ? "unchanged" : "unknown"} className={changed ? "rounded-lg bg-primary/10 px-3 py-2 text-sm" : "rounded-lg bg-background px-3 py-2 text-sm"}>
    <div className="text-xs text-muted-foreground">{props.label}</div>
    <div className="mt-1 whitespace-pre-wrap break-words">{current} <span className="text-muted-foreground">→</span> {props.proposed}</div>
    {known ? <div className={changed ? "mt-1 text-xs font-medium text-primary" : "mt-1 text-xs text-muted-foreground"}>
      {changed ? uiI18n.t("revisionFields.willChange", {ns: "shortStory"}) : uiI18n.t("revisionFields.unchanged", {ns: "shortStory"})}
    </div> : null}
  </div>;
}

function PreviewFact(props: { label: string; value: string }) {
  useUiTranslation("shortStory");
  return (
    <div className="rounded-lg bg-background px-3 py-2">
      <div className="text-xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 font-medium">{props.value}</div>
    </div>
  );
}

function CenteredStatus({ label }: { label: string }) {
  useUiTranslation("shortStory");
  return (
    <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      {label}
    </div>
  );
}
