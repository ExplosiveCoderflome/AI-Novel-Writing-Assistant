import { createUiMessageError } from "@/i18n";
import { WritingLanguageField } from "@/components/creation/WritingLanguageField";
import { DEFAULT_WRITING_LANGUAGE, normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { getWritingLanguageScaleDefaults } from "@ai-novel/shared/types/writingLanguageDefaults";
import { creativeCarryoverClosenessModeSchema } from "@ai-novel/shared/types/creativeCarryoverContract";
import UiText from "@/components/i18n/LocalizedText";
import { getLocale, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { getBookAnalysis } from "@/api/bookAnalysis";
import { ShortStoryReferenceSummary } from "@/components/creation/ShortStoryReferenceSummary";
import { isReadableBookAnalysisSection } from "@/pages/bookAnalysis/bookAnalysisWorkspaceViewModel";
import { BOOK_ANALYSIS_SECTIONS, type BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, Check, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type {
  CreationDirection,
  NarrativeForm,
} from "@ai-novel/shared/types/creationStudio";
import type { WritingPlatform, WritingPlatformPreference } from "@ai-novel/shared/types/writingPlatform";
import {
  confirmCreationDirection,
  getCreationStudioTask,
  interpretCreationIdea,
  regenerateCreationDirections,
} from "@/api/creationStudio";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useCreationSetup } from "@/components/onboarding/CreationSetupContext";
import { WorkspaceReadError } from "@/components/onboarding/WorkspaceReadError";

function normalizeTarget(form: NarrativeForm, value: number, writingLanguage: WritingLanguage): number {
  const defaults = getWritingLanguageScaleDefaults(writingLanguage);
  if (form === "short_story") {
    return Math.max(defaults.shortStoryMinWords, Math.min(defaults.shortStoryMaxWords, Math.round(value)));
  }
  return Math.max(defaults.longNovelMinWords, Math.min(defaults.longNovelMaxWords, Math.round(value)));
}

function defaultTargetFor(form: NarrativeForm, writingLanguage: WritingLanguage): number {
  const defaults = getWritingLanguageScaleDefaults(writingLanguage);
  return form === "short_story" ? defaults.shortStoryDefaultWords : defaults.longNovelDefaultWords;
}

export default function CreationStudioPage() {
  useUiTranslation("creationStudio");
  const [params] = useSearchParams();
  return <CreationStudioWorkspace key={params.get("taskId")?.trim() || "new"} />;
}

function CreationStudioWorkspace() {
  useUiTranslation("creationStudio");
  const navigate = useNavigate();
  const { requireCreationSetup, openModelSettings } = useCreationSetup();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const taskId = searchParams.get("taskId")?.trim() ?? "";
  const shortStoryEntry = searchParams.get("form") === "short_story";
  const longNovelEntry = searchParams.get("form") === "long_novel";
  const entryWritingLanguage = normalizeWritingLanguage(searchParams.get("writingLanguage") || getLocale());
  const [referenceGoal, setReferenceGoal] = useState<string>(() => uiI18n.t("defaultReferenceGoal", {ns: "creationStudio"}));
  const [referenceSections, setReferenceSections] = useState<BookAnalysisSectionKey[]>([]);
  const [idea, setIdea] = useState(() => taskId ? "" : (searchParams.get("idea") ?? "").slice(0, 12000));
  const [writingLanguage, setWritingLanguage] = useState<WritingLanguage>(() => taskId ? DEFAULT_WRITING_LANGUAGE : entryWritingLanguage);
  const [selectedDirectionId, setSelectedDirectionId] = useState("");
  const [narrativeForm, setNarrativeForm] = useState<NarrativeForm>(longNovelEntry ? "long_novel" : "short_story");
  const [targetWordCount, setTargetWordCount] = useState(() =>
    defaultTargetFor(longNovelEntry ? "long_novel" : "short_story", taskId ? DEFAULT_WRITING_LANGUAGE : entryWritingLanguage),
  );
  const [confirmedBaseline, setConfirmedBaseline] = useState("");
  const [initialPlatformPreference, setInitialPlatformPreference] = useState<WritingPlatformPreference>("ai_recommend");
  const [writingPlatform, setWritingPlatform] = useState<WritingPlatform>("fanqie_free");

  const taskQuery = useQuery({
    queryKey: ["creation-studio", taskId],
    queryFn: () => getCreationStudioTask(taskId),
    enabled: Boolean(taskId),
    refetchInterval: (query) => {
      const status = query.state.data?.data?.status;
      return status === "queued" || status === "running" ? 1500 : false;
    },
    retry: false,
  });
  const task = taskQuery.data?.data ?? null;
  const [retryClock, setRetryClock] = useState(Date.now);
  const retryAt = task?.diagnostic?.retryAt;
  const retryWaiting = Boolean(retryAt && Date.parse(retryAt) > retryClock);
  useEffect(() => {
    if (!retryWaiting) return;
    const timer = window.setTimeout(() => setRetryClock(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [retryWaiting, retryClock]);
  const interpretation = task?.interpretation ?? null;
  const savedLanguage = task ? normalizeWritingLanguage(task.writingLanguage) : undefined;
  useEffect(() => {
    if (savedLanguage) setWritingLanguage(savedLanguage);
  }, [task?.taskId, savedLanguage]);
  const referenceAnalysisId = searchParams.get("bookAnalysisId") ?? task?.referenceSelection?.analysisId ?? "";
  const requestedCloseness = creativeCarryoverClosenessModeSchema.safeParse(searchParams.get("referenceClosenessMode"));
  const referenceClosenessMode = requestedCloseness.success ? requestedCloseness.data : task?.referenceSelection?.closenessMode;
  const requestedDocumentId = searchParams.get("sourceDocumentId") ?? task?.referenceSelection?.documentId ?? "";
  const referenceRequested = Boolean(referenceAnalysisId || requestedDocumentId || task?.reference);
  const referenceQuery = useQuery({ queryKey: ["short-story-reference", referenceAnalysisId],
    queryFn: () => getBookAnalysis(referenceAnalysisId), enabled: Boolean(referenceAnalysisId && !interpretation), retry: false });
  const sourceAnalysis = referenceQuery.data?.data;
  const referenceDocumentId = requestedDocumentId || sourceAnalysis?.documentId || "";
  const availableReferenceSections = sourceAnalysis?.sections.filter((section) =>
    (section.status === "succeeded" || section.frozen) && isReadableBookAnalysisSection(section)
  ) ?? [];
  const referenceUnavailable = referenceRequested && !interpretation && (!sourceAnalysis || sourceAnalysis.documentId !== referenceDocumentId || sourceAnalysis.status !== "succeeded");
  const referenceSelectionReady = !referenceRequested || (!referenceUnavailable && Boolean(referenceGoal.trim()) && referenceSections.length > 0);
  const canGenerateWithoutIdea = referenceRequested && referenceSelectionReady;
  useEffect(() => {
    if (!sourceAnalysis) return;
    const availableKeys = new Set(availableReferenceSections.map((section) => section.sectionKey));
    const selectedKeys = task?.referenceSelection?.sectionKeys ?? availableReferenceSections.map((section) => section.sectionKey);
    setReferenceSections(selectedKeys.filter((key) => availableKeys.has(key)));
  }, [sourceAnalysis]);
  useEffect(() => {
    if (task?.referenceSelection) setReferenceGoal(task.referenceSelection.goal);
  }, [task?.taskId, task?.referenceSelection?.goal]);

  useEffect(() => {
    if (!task) return;
    setIdea((current) => current || task.idea);
    if (!interpretation) return;
    setNarrativeForm(interpretation.recommendedNarrativeForm);
    setTargetWordCount(interpretation.recommendedTargetWordCount);
    setSelectedDirectionId((current) => current || interpretation.directions[0].id);
    setWritingPlatform(interpretation.recommendedWritingPlatform);
    setConfirmedBaseline(`${interpretation.recommendedNarrativeForm}:${interpretation.recommendedTargetWordCount}:${interpretation.recommendedWritingPlatform}:${savedLanguage}`);
  }, [task?.taskId, interpretation, savedLanguage]);

  const currentScaleKey = `${narrativeForm}:${targetWordCount}:${writingPlatform}:${writingLanguage}`;
  const scaleNeedsRefresh = Boolean(interpretation && confirmedBaseline && currentScaleKey !== confirmedBaseline);
  const selectedDirection = useMemo(
    () => interpretation?.directions.find((direction) => direction.id === selectedDirectionId) ?? null,
    [interpretation, selectedDirectionId],
  );

  const interpretMutation = useMutation({
    mutationFn: () => taskId ? regenerateCreationDirections(taskId, {
      ...(referenceRequested ? {reference:{analysisId:referenceAnalysisId,documentId:referenceDocumentId,sectionKeys:referenceSections,goal:referenceGoal.trim(),closenessMode:referenceClosenessMode}} : {}),
      narrativeForm: referenceRequested || shortStoryEntry ? "short_story" : narrativeForm,
      writingLanguage, targetWordCount, writingPlatformPreference: initialPlatformPreference,
    }) : interpretCreationIdea({
      ...(referenceRequested ? {reference:{analysisId:referenceAnalysisId,documentId:referenceDocumentId,sectionKeys:referenceSections,goal:referenceGoal.trim(),closenessMode:referenceClosenessMode}} : {}),
      idea: idea.trim(),
      writingLanguage,
      preferredNarrativeForm: shortStoryEntry ? "short_story" : undefined,
      ...(longNovelEntry ? {preferredNarrativeForm: "long_novel" as const} : {}),
      writingPlatformPreference: initialPlatformPreference,
    }),
    onSuccess: (response) => {
      const created = response.data;
      if (!created) return;
      queryClient.setQueryData(["creation-studio", created.taskId], response);
      setSearchParams({ taskId: created.taskId, ...(referenceRequested || shortStoryEntry ? {form:"short_story"} : longNovelEntry ? {form:"long_novel"} : {}) }, { replace: true });
      if (created.status === "failed") { toast.error(created.diagnostic?.message ?? created.error ?? uiI18n.t("directionIncompleteNotice", {ns: "creationStudio"})); return; }
      toast.success(uiI18n.t("twoDirectionsReady", {ns: "creationStudio"}));
    },
    onError: async (error) => {
      if (taskId) await queryClient.invalidateQueries({ queryKey: ["creation-studio", taskId] });
      toast.error(error instanceof Error ? error.message : uiI18n.t("ideaReadFailed", {ns: "creationStudio"}));
    },
  });

  const regenerateMutation = useMutation({
    mutationFn: () => regenerateCreationDirections(taskId, {
      narrativeForm,
      targetWordCount: normalizeTarget(narrativeForm, targetWordCount, writingLanguage),
      writingLanguage,
      writingPlatformPreference: writingPlatform,
      feedback: writingLanguage === "en"
        ? "Adapt both story directions to the selected writing language, word count target, and pacing style."
        : "请按我选择的创作语言、作品规模与目标平台重新适配两个方向。",
    }),
    onSuccess: async (response) => {
      setConfirmedBaseline(`${narrativeForm}:${normalizeTarget(narrativeForm, targetWordCount, writingLanguage)}:${writingPlatform}:${writingLanguage}`);
      setSelectedDirectionId(response.data?.interpretation?.directions[0].id ?? "");
      await queryClient.invalidateQueries({ queryKey: ["creation-studio", taskId] });
      toast.success(uiI18n.t("directionsUpdated", {ns: "creationStudio"}));
    },
    onError: async (error) => { await queryClient.invalidateQueries({queryKey:["creation-studio",taskId]}); toast.error(error instanceof Error ? error.message : uiI18n.t("directionsUpdateFailed", {ns: "creationStudio"})); },
  });

  const confirmMutation = useMutation({
    mutationFn: () => {
      if (!selectedDirection) throw createUiMessageError({key: "creationStudio:selectDirectionFirst", fallback: "请先选择一个方向。"});
      return confirmCreationDirection(taskId, {
        writingLanguage,
        directionId: selectedDirection.id,
        narrativeForm,
        targetWordCount: normalizeTarget(narrativeForm, targetWordCount, writingLanguage),
        idempotencyKey: `creation:${taskId}:${selectedDirection.id}`,
        writingPlatform,
      });
    },
    onSuccess: (response) => {
      if (response.data?.resumeRoute) navigate(response.data.resumeRoute);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("creationStartFailed", {ns: "creationStudio"})),
  });

  if (taskId && taskQuery.isPending) {
    return <CenteredStatus label={uiI18n.t("restoringCreationIdea", {ns: "creationStudio"})} />;
  }
  if (taskId && !task) {
    return <WorkspaceReadError resource="创作任务" error={taskQuery.error} retrying={taskQuery.isFetching}
      onRetry={() => void taskQuery.refetch()} />;
  }

  const generateDirections = () => { if (requireCreationSetup()) interpretMutation.mutate(); };
  const updateDirections = () => { if (requireCreationSetup()) regenerateMutation.mutate(); };
  const confirmDirection = () => { if (requireCreationSetup()) confirmMutation.mutate(); };
  const generationError = interpretMutation.error ?? regenerateMutation.error ?? confirmMutation.error;
  const generatingTask = task?.status === "queued" || task?.status === "running";
  if (task?.novelId) {
    return (
      <section className="mx-auto max-w-lg space-y-4 py-16 text-center">
        <h1 className="text-xl font-semibold">{uiI18n.t("continueWork", {ns: "creationStudio"})}</h1>
        <p className="text-sm text-muted-foreground">{uiI18n.t("confirmedWorkDescription", {ns: "creationStudio"})}</p>
        <Button asChild><Link to={task.resumeRoute}>{uiI18n.t("openConfirmedWork", {ns: "creationStudio"})}</Link></Button>
      </section>
    );
  }

  return (
    <div className="w-full space-y-10 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-3 text-muted-foreground hover:text-foreground">
          <Link to="/novels"><ArrowLeft className="mr-2 h-4 w-4" />{uiI18n.t("backToWorksList", {ns: "creationStudio"})}</Link>
        </Button>
        <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
          <Link to="/novels/create">
            {uiI18n.t("fullSettings", {ns: "creationStudio"})}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      <section className="w-full pt-3 sm:pt-8">
        <div className="text-[11px] font-medium uppercase tracking-[0.24em] text-muted-foreground">
          {shortStoryEntry ? uiI18n.t("shortStoryCreationRange", {ns: "creationStudio"}) : uiI18n.t("aiCreationStudio", {ns: "creationStudio"})}
        </div>
        <h1 className="mt-4 max-w-3xl text-4xl font-semibold leading-[1.08] tracking-[-0.045em] text-foreground sm:text-5xl lg:text-[3.5rem]">
          {shortStoryEntry ? uiI18n.t("fromIdeaToShortStory", {ns: "creationStudio"}) : uiI18n.t("fromIdeaToCompleteWork", {ns: "creationStudio"})}
        </h1>
        <p className="mt-5 max-w-2xl text-sm leading-7 text-muted-foreground sm:text-base">
          {shortStoryEntry
            ? uiI18n.t("shortStoryIdeaDescription", {ns: "creationStudio"})
            : uiI18n.t("ideaDescriptionNoPlanning", {ns: "creationStudio"})}
        </p>
      </section>

      {task?.status === "failed" || generationError ? <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm" role="status">
        <p>{task?.diagnostic?.message ?? task?.error ?? generationError?.message ?? uiI18n.t("directionGenerationIncomplete", {ns: "creationStudio"})}</p>
        {task?.diagnostic ? <p className="mt-2 text-xs text-muted-foreground"><UiText namespace="creationStudio" messageKey="diagnosticAttemptSummary" values={{id: (task.diagnostic.id), attempts: (task.diagnostic.attempts), value3: (task.diagnostic.model ?? uiI18n.t("modelUnknown", {ns: "creationStudio"}))}} /></p> : null}
        {retryWaiting && retryAt ? <p className="mt-2 text-xs text-muted-foreground"><UiText namespace="creationStudio" messageKey="continueAfterTime" values={{value1: (new Date(retryAt).toLocaleTimeString(uiI18n.resolvedLanguage))}} /></p> : null}
        {interpretation && task?.status === "failed" ? <Button className="mt-3" variant="outline" onClick={updateDirections} disabled={regenerateMutation.isPending || retryWaiting}>{uiI18n.t("regenerateDirections", {ns: "creationStudio"})}</Button> : null}
        <Button className="mt-3" variant="ghost" onClick={openModelSettings}>{uiI18n.t("checkModelSettings", {ns: "creationStudio"})}</Button>
      </div> : null}
      {task?.reference ? <div className="space-y-3"><ShortStoryReferenceSummary reference={task.reference} confirmed={Boolean(task.novelId)} />
        {task.reference.sourceState !== "available" && !task.novelId ? <Button variant="outline" onClick={updateDirections} disabled={regenerateMutation.isPending || retryWaiting}>{uiI18n.t("rereadReferenceAndGenerate", {ns: "creationStudio"})}</Button> : null}
      </div> : referenceRequested ? <section className="space-y-3 rounded-xl bg-muted/30 p-4" aria-label={uiI18n.t("referenceCreationSettings", {ns: "creationStudio"})}>
        <p className="text-sm font-medium"><UiText namespace="creationStudio" messageKey="referenceNovelTitleSummary" values={{value1: (sourceAnalysis?.documentTitle ?? uiI18n.t("readingReferenceSource", {ns: "creationStudio"}))}} /></p>
        {referenceUnavailable && !referenceQuery.isLoading ? <p className="text-sm text-destructive">{uiI18n.t("referenceUnavailableMessage", {ns: "creationStudio"})}</p> : null}
        <label className="block text-sm">{uiI18n.t("whatToBorrow", {ns: "creationStudio"})}<Input className="mt-2" value={referenceGoal} maxLength={4000} onChange={(event) => setReferenceGoal(event.target.value)} /></label>
        <div className="flex flex-wrap gap-4 text-sm" aria-label={uiI18n.t("selectBookAnalysisConclusion", {ns: "creationStudio"})}>{availableReferenceSections.map((section) => <label className="flex items-center gap-2" key={section.sectionKey}>
          <input type="checkbox" checked={referenceSections.includes(section.sectionKey)} onChange={(event) => setReferenceSections((keys) => event.target.checked ? [...keys,section.sectionKey] : keys.filter((key) => key !== section.sectionKey))} />
          {BOOK_ANALYSIS_SECTIONS.find((item) => item.key === section.sectionKey)?.title ?? section.title}
        </label>)}</div>
      </section> : null}
      <div className="mx-auto w-full max-w-4xl">
        <WritingLanguageField
          value={writingLanguage}
          onChange={(nextLanguage) => {
            const prevDefault = defaultTargetFor(narrativeForm, writingLanguage);
            const nextDefaults = getWritingLanguageScaleDefaults(nextLanguage);
            const min = narrativeForm === "short_story" ? nextDefaults.shortStoryMinWords : nextDefaults.longNovelMinWords;
            const max = narrativeForm === "short_story" ? nextDefaults.shortStoryMaxWords : nextDefaults.longNovelMaxWords;
            setWritingLanguage(nextLanguage);
            if (targetWordCount === prevDefault || targetWordCount < min || targetWordCount > max) {
              setTargetWordCount(defaultTargetFor(narrativeForm, nextLanguage));
            }
          }}
        />
      </div>
      {!interpretation ? (
        <section
          aria-labelledby="creation-idea-heading"
          className="mx-auto w-full max-w-4xl rounded-2xl bg-muted/20 p-3 shadow-[0_14px_44px_rgba(15,23,42,0.06)] transition focus-within:bg-background focus-within:ring-2 focus-within:ring-primary/30 sm:p-4"
        >
          <div className="flex items-start justify-between gap-4 px-1 pt-1">
            <div>
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("stepOneStartingPoint", {ns: "creationStudio"})}</div>
              <h2 id="creation-idea-heading" className="mt-2 text-xl font-semibold tracking-[-0.02em]">{uiI18n.t("whereStoryBegins", {ns: "creationStudio"})}</h2>
            </div>
            {idea ? (
              <span className="pt-1 text-xs tabular-nums text-muted-foreground">
                {idea.length.toLocaleString(uiI18n.resolvedLanguage)} / 12,000
              </span>
            ) : null}
          </div>
          <textarea
            value={idea}
            readOnly={Boolean(taskId)}
            onChange={(event) => setIdea(event.target.value)}
            placeholder={referenceRequested
              ? uiI18n.t("referenceIdeaPlaceholder", {ns: "creationStudio"})
              : uiI18n.t("ideaExamplePlaceholder", {ns: "creationStudio"})}
            aria-label={shortStoryEntry ? uiI18n.t("writeShortStoryIdea", {ns: "creationStudio"}) : uiI18n.t("writeStoryIdea", {ns: "creationStudio"})}
            className="mt-5 min-h-[180px] w-full resize-none bg-transparent px-1 py-1 text-base leading-7 text-foreground outline-none placeholder:text-muted-foreground/60 sm:text-lg sm:leading-8"
            maxLength={12000}
            autoFocus
          />
          <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
              <span className="shrink-0">{uiI18n.t("targetPlatform", {ns: "creationStudio"})}</span>
              <Select
                value={initialPlatformPreference}
                onValueChange={(value) => setInitialPlatformPreference(value as WritingPlatformPreference)}
              >
                <SelectTrigger aria-label={uiI18n.t("selectTargetPlatform", {ns: "creationStudio"})} className="h-9 min-w-[11rem] rounded-md px-2.5 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ai_recommend">{uiI18n.t("letAiRecommend", {ns: "creationStudio"})}</SelectItem>
                  <SelectItem value="fanqie_free">{uiI18n.t("fanqieFreeWebNovel", {ns: "creationStudio"})}</SelectItem>
                  {!shortStoryEntry ? <SelectItem value="qidian_male">{uiI18n.t("qidianMaleChannel", {ns: "creationStudio"})}</SelectItem> : null}
                  {!shortStoryEntry ? <SelectItem value="jinjiang_female">{uiI18n.t("jinjiangFemaleChannel", {ns: "creationStudio"})}</SelectItem> : null}
                  <SelectItem value="zhihu_story">{uiI18n.t("zhihuShortStory", {ns: "creationStudio"})}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-xs leading-5 text-muted-foreground">{referenceRequested ? uiI18n.t("referenceIdeaOptionalHint", {ns: "creationStudio"}) : uiI18n.t("anyElementEnoughHint", {ns: "creationStudio"})}</span>
              <Button
                size="lg"
                className="h-11 rounded-full px-6 shadow-none"
                onClick={generateDirections}
                disabled={(!idea.trim() && !canGenerateWithoutIdea) || interpretMutation.isPending || generatingTask || retryWaiting || !referenceSelectionReady}
              >
                {interpretMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                {generatingTask ? uiI18n.t("generatingDirections", {ns: "creationStudio"}) : taskId || interpretMutation.isError ? uiI18n.t("regenerateDirectionsAction", {ns: "creationStudio"}) : uiI18n.t("generateCreationDirections", {ns: "creationStudio"})}
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-6">
          <Card className="border-border/70 bg-muted/20">
            <CardContent className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_18rem]">
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-primary">{uiI18n.t("aiUnderstandingOfWork", {ns: "creationStudio"})}</div>
                <p className="mt-2 text-sm leading-7 text-foreground">{interpretation.understanding}</p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{interpretation.recommendationReason}</p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground"><UiText namespace="creationStudio" messageKey="platformSuggestion" values={{writingPlatformReason: (interpretation.writingPlatformReason)}} /></p>
                {interpretation.productionFoundation ? (
                  <div className="mt-4 border-t border-border/60 pt-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("aiSuggestedFoundation", {ns: "creationStudio"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">
                      {interpretation.productionFoundation.genre.path}
                      <span className="mx-2 text-muted-foreground">×</span>
                      {interpretation.productionFoundation.primaryStoryMode.path}
                      {interpretation.productionFoundation.secondaryStoryMode
                        ? ` + ${interpretation.productionFoundation.secondaryStoryMode.path}`
                        : ""}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {interpretation.productionFoundation.summary}
                    </p>
                  </div>
                ) : null}
              </div>
              <ScaleControls
                shortOnly={referenceRequested}
                writingLanguage={writingLanguage}
                narrativeForm={narrativeForm}
                targetWordCount={targetWordCount}
                onFormChange={(form) => {
                  setNarrativeForm(form);
                  setTargetWordCount(defaultTargetFor(form, writingLanguage));
                  setWritingPlatform("fanqie_free");
                }}
                onTargetChange={setTargetWordCount}
                writingPlatform={writingPlatform}
                onPlatformChange={setWritingPlatform}
              />
            </CardContent>
          </Card>

          {scaleNeedsRefresh ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/60 bg-amber-50/50 px-4 py-3 dark:bg-amber-950/10">
              <p className="text-sm text-muted-foreground">{uiI18n.t("scaleOrPlatformChanged", {ns: "creationStudio"})}</p>
              <Button
                variant="outline"
                onClick={updateDirections}
                disabled={regenerateMutation.isPending}
              >
                <RefreshCw className={cn("mr-2 h-4 w-4", regenerateMutation.isPending && "animate-spin")} />
                {uiI18n.t("updateDirectionsForNewScale", {ns: "creationStudio"})}</Button>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            {interpretation.directions.map((direction) => (
              <DirectionCard
                key={direction.id}
                direction={direction}
                selected={direction.id === selectedDirectionId}
                onSelect={() => setSelectedDirectionId(direction.id)}
              />
            ))}
          </div>

          <div className="sticky bottom-3 z-10 flex flex-col gap-3 rounded-2xl border bg-background/95 p-4 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm font-medium">{selectedDirection ? uiI18n.t("willStartWithTitle", {ns: "creationStudio", title: uiTextValue((selectedDirection.title), "template")}) : uiI18n.t("pleaseSelectDirection", {ns: "creationStudio"})}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {narrativeForm === "short_story" ? uiI18n.t("willGenerateShortStory", {ns: "creationStudio"}) : uiI18n.t("willHandToAiDirector", {ns: "creationStudio"})}
              </div>
            </div>
            <Button
              size="lg"
              onClick={confirmDirection}
              disabled={!selectedDirection || scaleNeedsRefresh || confirmMutation.isPending || task?.status === "failed" || Boolean(task?.reference && task.reference.sourceState !== "available")}
            >
              {confirmMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
              {uiI18n.t("confirmDirectionAndStart", {ns: "creationStudio"})}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function DirectionCard(props: {
  direction: CreationDirection;
  selected: boolean;
  onSelect: () => void;
}) {
  useUiTranslation("creationStudio");
  const direction = props.direction;
  return (
    <button type="button" className="h-full text-left" onClick={props.onSelect} aria-pressed={props.selected}>
      <Card className={cn(
        "h-full transition hover:border-primary/50 hover:shadow-sm",
        props.selected && "border-primary ring-2 ring-primary/15",
      )}>
        <CardContent className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-xl font-semibold">{direction.title}</h2>
            <span className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
              props.selected ? "border-primary bg-primary text-primary-foreground" : "border-border",
            )}>
              {props.selected ? <Check className="h-3.5 w-3.5" /> : null}
            </span>
          </div>
          <p className="text-sm leading-7 text-foreground">{direction.premise}</p>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <DirectionFact label={uiI18n.t("coreExperience", {ns: "creationStudio"})} value={direction.coreExperience} />
            <DirectionFact label={uiI18n.t("protagonist", {ns: "creationStudio"})} value={direction.protagonist} />
            <DirectionFact label={uiI18n.t("mainConflict", {ns: "creationStudio"})} value={direction.centralConflict} />
            <DirectionFact label={uiI18n.t("endingPayoff", {ns: "creationStudio"})} value={direction.endingPromise} />
          </div>
          <div className="flex flex-wrap gap-2">
            {direction.styleKeywords.map((keyword) => (
              <span key={keyword} className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{keyword}</span>
            ))}
          </div>
        </CardContent>
      </Card>
    </button>
  );
}

function DirectionFact(props: { label: string; value: string }) {
  useUiTranslation("creationStudio");
  return (
    <div>
      <div className="text-xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 leading-6">{props.value}</div>
    </div>
  );
}

function ScaleControls(props: {
  shortOnly?: boolean;
  writingLanguage: WritingLanguage;
  narrativeForm: NarrativeForm;
  targetWordCount: number;
  onFormChange: (value: NarrativeForm) => void;
  onTargetChange: (value: number) => void;
  writingPlatform: WritingPlatform;
  onPlatformChange: (value: WritingPlatform) => void;
}) {
  useUiTranslation("creationStudio");
  const scaleDefaults = getWritingLanguageScaleDefaults(props.writingLanguage);
  return (
    <div className="space-y-3 rounded-xl border bg-background p-4">
      <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("workScale", {ns: "creationStudio"})}</div>
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          size="sm"
          variant={props.narrativeForm === "short_story" ? "default" : "outline"}
          onClick={() => props.onFormChange("short_story")}
        >{uiI18n.t("shortStory", {ns: "creationStudio"})}</Button>
        <Button
          type="button"
          size="sm"
          variant={props.narrativeForm === "long_novel" ? "default" : "outline"}
          disabled={props.shortOnly}
          onClick={() => props.onFormChange("long_novel")}
        >{uiI18n.t("longForm", {ns: "creationStudio"})}</Button>
      </div>
      <label className="block">
        <span className="text-xs text-muted-foreground">
          {props.writingLanguage === "en"
            ? uiI18n.t("targetWordCountEn", {ns: "creationStudio"})
            : uiI18n.t("targetCharacterCount", {ns: "creationStudio"})}
        </span>
        <Input
          className="mt-1"
          type="number"
          min={props.narrativeForm === "short_story" ? scaleDefaults.shortStoryMinWords : scaleDefaults.longNovelMinWords}
          max={props.narrativeForm === "short_story" ? scaleDefaults.shortStoryMaxWords : scaleDefaults.longNovelMaxWords}
          step={props.writingLanguage === "en" && props.narrativeForm === "short_story" ? 500 : 1000}
          value={props.targetWordCount}
          onChange={(event) => props.onTargetChange(Number(event.target.value))}
        />
      </label>
      <div className="block">
        <span className="text-xs text-muted-foreground">{uiI18n.t("targetPlatform", {ns: "creationStudio"})}</span>
        <Select
          value={props.writingPlatform}
          onValueChange={(value) => props.onPlatformChange(value as WritingPlatform)}
        >
          <SelectTrigger className="mt-1 h-10 rounded-md">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fanqie_free">{uiI18n.t("fanqieFreeWebNovel", {ns: "creationStudio"})}</SelectItem>
            {props.narrativeForm === "long_novel" ? <SelectItem value="qidian_male">{uiI18n.t("qidianMaleChannel", {ns: "creationStudio"})}</SelectItem> : null}
            {props.narrativeForm === "long_novel" ? <SelectItem value="jinjiang_female">{uiI18n.t("jinjiangFemaleChannel", {ns: "creationStudio"})}</SelectItem> : null}
            {props.narrativeForm === "short_story" ? <SelectItem value="zhihu_story">{uiI18n.t("zhihuShortStory", {ns: "creationStudio"})}</SelectItem> : null}
          </SelectContent>
        </Select>
        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">{uiI18n.t("platformAdaptationHint", {ns: "creationStudio"})}</p>
      </div>
    </div>
  );
}

function CenteredStatus({ label }: { label: string }) {
  useUiTranslation("creationStudio");
  return (
    <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      {label}
    </div>
  );
}
