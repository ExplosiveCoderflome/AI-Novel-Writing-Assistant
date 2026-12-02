import type { ParseKeys } from "i18next";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  RefreshCw,
  Save,
  Wand2,
} from "lucide-react";
import {
  assembleDramaSourceBundle,
  checkDramaProjectCompliance,
  createDramaEpisodeBatchJob,
  createDramaVideoProviderTask,
  downloadDramaEpisodeExport,
  downloadDramaExport,
  generateDramaEpisodeScript,
  generateDramaOutline,
  generateDramaStoryboard,
  generateDramaStrategy,
  generateDramaShotKeyframe,
  generateDramaVideoPrompt,
  getDramaProject,
  importDramaCharacterFromLibrary,
  listDramaCharacterLibrary,
  listDramaTTSProviders,
  listDramaVideoProviders,
  repairDramaEpisode,
  refreshDramaVideoProviderTask,
  reviewDramaEpisode,
  saveDramaCharacterToLibrary,
  type DramaBatchCostBreakdown,
  type DramaEpisodeExportFormat,
  type DramaEpisode,
  type DramaProjectDetail,
  updateDramaCharacter,
  updateDramaEpisode,
} from "@/api/drama";
import { queryKeys } from "@/api/queryKeys";
import { DramaCharactersPanel } from "@/pages/drama/components/DramaCharactersPanel";
import { DramaEpisodeAudioPanel } from "@/pages/drama/components/DramaEpisodeAudioPanel";
import { DramaNextStepPanel } from "@/pages/drama/components/DramaNextStepPanel";
import { DramaQualityPanel } from "@/pages/drama/components/DramaQualityPanel";
import { DramaSourcePanel } from "@/pages/drama/components/DramaSourcePanel";
import { DramaVisualPanel } from "@/pages/drama/components/DramaVisualPanel";
import { dramaProjectLabel, dramaTrackLabel } from "@/pages/drama/dramaDisplay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";

const TABS = ["source", "strategy", "episodes", "quality", "characters", "visual", "export"] as const;
type DramaTab = typeof TABS[number];
type NoticeKey = Extract<ParseKeys<"drama">, `completion.notice.${string}`>;

function notice(messageKey: NoticeKey, values?: Record<string, string | number>) {
  return <UiText namespace="drama" messageKey={messageKey} values={values} />;
}

function safeJson<T>(input: string | null | undefined, fallback: T): T {
  if (!input) {
    return fallback;
  }
  try {
    return JSON.parse(input) as T;
  } catch {
    return fallback;
  }
}

function compactText(input: unknown): string {
  if (typeof input === "string") {
    return input;
  }
  if (input == null) {
    return "";
  }
  return JSON.stringify(input, null, 2);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function readBatchCost(raw: string | null | undefined): DramaBatchCostBreakdown | null {
  const parsed = safeJson<{ cost?: DramaBatchCostBreakdown }>(raw, {});
  return parsed.cost ?? null;
}

function summarizeBatchCosts(project: DramaProjectDetail): DramaBatchCostBreakdown | null {
  const costs = (project.batchJobs ?? [])
    .map((job) => readBatchCost(job.progress))
    .filter((cost): cost is DramaBatchCostBreakdown => Boolean(cost));
  if (!costs.length) {
    return null;
  }
  const currency = costs[0]?.currency ?? "CNY";
  return {
    currency,
    estimated: costs.reduce((sum, cost) => sum + (cost.estimated ?? 0), 0),
    actual: costs.reduce((sum, cost) => sum + (cost.actual ?? 0), 0),
    estimatedUnits: {},
    actualUnits: {},
    unit: {},
  };
}

function formatBatchCost(cost: DramaBatchCostBreakdown, amount: number): string {
  return `${cost.currency} ${formatNumber(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ProjectProgress(props: { project: DramaProjectDetail }) {
  useUiTranslation("drama");
  const hasBundle = Boolean(props.project.sourceBundle);
  const hasStrategy = Boolean(props.project.strategy);
  const episodeCount = props.project.episodes?.length ?? 0;
  const scriptedCount = props.project.episodes?.filter((episode) => Boolean(episode.content?.trim())).length ?? 0;
  const reviewedCount = props.project.episodes?.filter((episode) =>
    ["reviewed", "needs_repair", "approved"].includes(episode.status)
  ).length ?? 0;
  const steps = [
    { key: "materials", done: hasBundle },
    { key: "strategy", done: hasStrategy },
    { key: "episodes", done: episodeCount > 0 },
    { key: "scripts", done: scriptedCount > 0 },
    { key: "quality", done: reviewedCount > 0 },
  ] as const;

  return (
    <div className="grid gap-2 sm:grid-cols-5">
      {steps.map((step) => (
        <div key={step.key} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <CheckCircle2 className={step.done ? "h-4 w-4 text-emerald-600" : "h-4 w-4 text-muted-foreground"} />
          <span>{uiI18n.t(`completion.progress.${step.key}`, { ns: "drama" })}</span>
        </div>
      ))}
    </div>
  );
}

function StrategyPanel({ project }: { project: DramaProjectDetail }) {
  useUiTranslation("drama");
  const strategy = safeJson<Record<string, unknown>>(project.strategy, {});
  const entries = Object.entries(strategy);
  if (!project.strategy) {
    return <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noDramaStrategyGenerated", {ns: "drama"})}</div>;
  }
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {entries.length > 0 ? entries.map(([key, value]) => (
        <Card key={key} className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-base">{dramaProjectLabel("strategyField", key)}</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">{compactText(value)}</pre>
          </CardContent>
        </Card>
      )) : (
        <Card className="rounded-lg">
          <CardContent className="pt-6">
            <pre className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">{project.strategy}</pre>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function EpisodeCard(props: {
  episode: DramaEpisode;
  selected: boolean;
  onSelect: () => void;
}) {
  useUiTranslation("drama");
  return (
    <button
      type="button"
      className={`w-full rounded-lg border p-3 text-left text-sm transition ${props.selected ? "border-primary bg-primary/5" : "hover:border-primary/50"}`}
      onClick={props.onSelect}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium"><UiText namespace="drama" messageKey="episodeNumber" values={{order: (props.episode.order)}} /></span>
        <Badge variant={props.episode.isPaywall ? "default" : "secondary"}>{props.episode.isPaywall ? uiI18n.t("paywallEpisode", {ns: "drama"}) : uiI18n.t("regularEpisode", {ns: "drama"})}</Badge>
        <Badge variant="outline">{dramaProjectLabel("status", props.episode.status)}</Badge>
      </div>
      <div className="mt-2 font-medium">{props.episode.title}</div>
      <div className="mt-1 line-clamp-2 text-muted-foreground">{props.episode.hookOpening || props.episode.cliffhanger || uiI18n.t("noHookInfo", {ns: "drama"})}</div>
    </button>
  );
}

function QualityFlags({ episode }: { episode: DramaEpisode }) {
  useUiTranslation("drama");
  const quality = safeJson<{
    status?: string;
    score?: Record<string, number>;
    flags?: Array<{ severity?: string; code?: string; evidence?: string; suggestion?: string }>;
    repairPlan?: { mode?: string; instruction?: string };
  }>(episode.qualityFlags, {});
  if (!episode.qualityFlags) {
    return <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("noQualityCheckResults", {ns: "drama"})}</div>;
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={quality.status === "approved" ? "default" : "secondary"}>{quality.status ? dramaProjectLabel("status", quality.status) : uiI18n.t("checked", {ns: "drama"})}</Badge>
        {quality.score?.overall != null ? <span className="text-sm text-muted-foreground"><UiText namespace="drama" messageKey="overallScore" values={{overall: (quality.score.overall)}} /></span> : null}
      </div>
      {quality.score ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(quality.score).map(([key, value]) => (
            <div key={key} className="rounded-md border px-3 py-2 text-sm">
              <div className="text-xs text-muted-foreground">{dramaProjectLabel("score", key)}</div>
              <div className="mt-1 font-medium">{value}</div>
            </div>
          ))}
        </div>
      ) : null}
      {quality.flags?.length ? (
        <div className="space-y-2">
          {quality.flags.map((flag, index) => (
            <div key={`${flag.code ?? "flag"}-${index}`} className="rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{dramaProjectLabel("severity", flag.severity || "notice")}</Badge>
                <span className="font-medium">{flag.code || uiI18n.t("qualityHint", {ns: "drama"})}</span>
              </div>
              <p className="mt-2 text-muted-foreground">{flag.evidence}</p>
              <p className="mt-1">{flag.suggestion}</p>
            </div>
          ))}
        </div>
      ) : null}
      {quality.repairPlan?.instruction ? (
        <div className="rounded-md border border-dashed p-3 text-sm">
          <div className="font-medium">{uiI18n.t("needsRepair", {ns: "drama"})}</div>
          <p className="mt-1 text-muted-foreground">{quality.repairPlan.instruction}</p>
        </div>
      ) : null}
    </div>
  );
}

function episodeFields(episode?: DramaEpisode) {
  return {
    title: episode?.title ?? "",
    hookOpening: episode?.hookOpening ?? "",
    cliffhanger: episode?.cliffhanger ?? "",
    content: episode?.content ?? "",
    durationSec: episode?.durationSec != null ? String(episode.durationSec) : "",
  };
}
type EpisodeFields = ReturnType<typeof episodeFields>;

function EpisodesPanel(props: {
  drafts: Record<string, EpisodeFields>;
  onEdit: (episode: DramaEpisode, fields: EpisodeFields) => void;
  project: DramaProjectDetail;
  selectedOrder: number | null;
  onSelectOrder: (order: number) => void;
  ttsProviders: Array<{ provider: string; label: string; description?: string }>;
  onBatchJob: (order: number, input: { type: "tts"; provider?: string; failedShotIds?: string[] }) => void;
  onGenerateScript: (order: number) => void;
  onReview: (order: number) => void;
  onRepair: (order: number) => void;
  onSave: (order: number, input: EpisodeFields) => void;
  busy: boolean;
}) {
  useUiTranslation("drama");
  const episodes = props.project.episodes ?? [];
  const selectedEpisode = episodes.find((episode) => episode.order === props.selectedOrder) ?? episodes[0];
  const unsaved = selectedEpisode && props.drafts[selectedEpisode.id];
  const draft = unsaved ?? episodeFields(selectedEpisode);
  const setDraft = (update: (current: EpisodeFields) => EpisodeFields) => {
    if (selectedEpisode) props.onEdit(selectedEpisode, update(draft));
  };

  if (episodes.length === 0) {
    return <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noEpisodeOutline_97f176", {ns: "drama"})}</div>;
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
      <div className="space-y-2">
        {episodes.map((episode) => (
          <EpisodeCard
            key={episode.id}
            episode={episode}
            selected={selectedEpisode?.id === episode.id}
            onSelect={() => props.onSelectOrder(episode.order)}
          />
        ))}
      </div>
      {selectedEpisode ? (
        <Card className="rounded-lg">
          <CardHeader className="gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-2">
              <CardTitle className="text-lg"><UiText namespace="drama" messageKey="episodeOrderTitle" values={{order: (selectedEpisode.order), title: (selectedEpisode.title)}} /></CardTitle>
              {unsaved ? <p role="status" className="text-sm text-warning">{uiI18n.t("completion.unsavedEpisode", { ns: "drama" })}</p> : null}
              <CardDescription>{selectedEpisode.hookOpening || uiI18n.t("noOpeningHook", {ns: "drama"})}</CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" type="button" disabled={props.busy} onClick={() => props.onGenerateScript(selectedEpisode.order)}>
                <Wand2 className="h-4 w-4" />
                {uiI18n.t("generateScript", {ns: "drama"})}</Button>
              <Button size="sm" type="button" variant="outline" disabled={props.busy || !selectedEpisode.content?.trim()} onClick={() => props.onReview(selectedEpisode.order)}>
                <CheckCircle2 className="h-4 w-4" />
                {uiI18n.t("qualityCheck", {ns: "drama"})}</Button>
              <Button size="sm" type="button" variant="outline" disabled={props.busy || !selectedEpisode.content?.trim()} onClick={() => props.onRepair(selectedEpisode.order)}>
                <RefreshCw className="h-4 w-4" />
                {uiI18n.t("repair", {ns: "drama"})}</Button>
              <Button size="sm" type="button" variant="outline" disabled={props.busy} onClick={() => props.onSave(selectedEpisode.order, draft)}>
                <Save className="h-4 w-4" />
                {uiI18n.t("saveEdits", {ns: "drama"})}</Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-md border p-3 text-sm"><UiText namespace="drama" messageKey="episodeDurationSummary" values={{value1: (selectedEpisode.durationSec ?? uiI18n.t("pendingGeneration", {ns: "drama"}))}} /></div>
              <div className="rounded-md border p-3 text-sm"><UiText namespace="drama" messageKey="episodeEmotionSummary" values={{value1: (selectedEpisode.emotionNet ?? uiI18n.t("pendingGeneration", {ns: "drama"}))}} /></div>
              <div className="rounded-md border p-3 text-sm"><UiText namespace="drama" messageKey="statusWithValue" values={{value1: (dramaProjectLabel("status", selectedEpisode.status))}} /></div>
            </div>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{uiI18n.t("episodeInfoHeading", {ns: "drama"})}</h3>
              <div className="grid gap-3 lg:grid-cols-2">
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium">{uiI18n.t("titleLabel", {ns: "drama"})}</span>
                  <input className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} />
                </label>
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium">{uiI18n.t("estimatedDurationSeconds", {ns: "drama"})}</span>
                  <input className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={draft.durationSec} onChange={(event) => setDraft((current) => ({ ...current, durationSec: event.target.value }))} />
                </label>
                <label className="block space-y-1.5 text-sm lg:col-span-2">
                  <span className="font-medium">{uiI18n.t("openingHookLabel", {ns: "drama"})}</span>
                  <textarea className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm" value={draft.hookOpening} onChange={(event) => setDraft((current) => ({ ...current, hookOpening: event.target.value }))} />
                </label>
                <label className="block space-y-1.5 text-sm lg:col-span-2">
                  <span className="font-medium">{uiI18n.t("closingCliffhangerLabel", {ns: "drama"})}</span>
                  <textarea className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm" value={draft.cliffhanger} onChange={(event) => setDraft((current) => ({ ...current, cliffhanger: event.target.value }))} />
                </label>
              </div>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{uiI18n.t("scriptHeading", {ns: "drama"})}</h3>
              <textarea
                className="min-h-[420px] w-full rounded-md border bg-background px-3 py-2 text-sm leading-6"
                value={draft.content}
                placeholder={uiI18n.t("scriptEmptyPlaceholder", {ns: "drama"})}
                onChange={(event) => setDraft((current) => ({ ...current, content: event.target.value }))}
              />
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{uiI18n.t("qualityResultsHeading", {ns: "drama"})}</h3>
              <QualityFlags episode={selectedEpisode} />
            </section>
            <DramaEpisodeAudioPanel
              projectId={props.project.id}
              episode={selectedEpisode}
              batchJobs={props.project.batchJobs}
              ttsProviders={props.ttsProviders}
              busy={props.busy}
              onBatchJob={props.onBatchJob}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default function DramaProjectPage() {
  useUiTranslation("drama");
  const { id } = useParams();
  return <DramaProjectWorkspace key={id} id={id} />;
}

function DramaProjectWorkspace({ id }: { id?: string }) {
  useUiTranslation("drama");
  const [drafts, setDrafts] = useState<Record<string, EpisodeFields>>({});
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<DramaTab>("source");
  const [selectedOrder, setSelectedOrder] = useState<number | null>(null);
  const [selectedVideoProvider, setSelectedVideoProvider] = useState("mock");

  const projectQuery = useQuery({
    queryKey: queryKeys.drama.project(id ?? "none"),
    queryFn: () => getDramaProject(id!),
    enabled: Boolean(id),
  });
  const characterLibraryQuery = useQuery({
    queryKey: queryKeys.drama.characterLibrary(id),
    queryFn: () => listDramaCharacterLibrary(id),
    enabled: Boolean(id),
  });
  const videoProvidersQuery = useQuery({
    queryKey: queryKeys.drama.videoProviders,
    queryFn: listDramaVideoProviders,
  });
  const ttsProvidersQuery = useQuery({
    queryKey: queryKeys.drama.ttsProviders,
    queryFn: listDramaTTSProviders,
  });

  const project = projectQuery.data?.data;
  const videoProviders = videoProvidersQuery.data?.data ?? [];
  const ttsProviders = ttsProvidersQuery.data?.data ?? [];
  const activeVideoProvider = videoProviders.some((provider) => provider.provider === selectedVideoProvider)
    ? selectedVideoProvider
    : videoProviders[0]?.provider ?? "mock";
  const selectedOrderValue = useMemo(() => {
    if (selectedOrder) {
      return selectedOrder;
    }
    return project?.episodes?.[0]?.order ?? null;
  }, [project?.episodes, selectedOrder]);
  const batchCostSummary = project ? summarizeBatchCosts(project) : null;

  const invalidateProject = async () => {
    if (!id) {
      return;
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.drama.project(id) });
    await queryClient.invalidateQueries({ queryKey: queryKeys.drama.projects });
    await queryClient.invalidateQueries({ queryKey: queryKeys.drama.characterLibrary(id) });
  };

  const actionMutation = useMutation({
    mutationFn: async (input: { action: () => Promise<unknown>; message: ReturnType<typeof notice> }) => {
      await input.action();
      return input.message;
    },
    onSuccess: async (message) => {
      await invalidateProject();
      toast.success(message);
    },
  });

  const runAction = (action: () => Promise<unknown>, message: ReturnType<typeof notice>) => {
    return actionMutation.mutateAsync({ action, message });
  };

  const handleExport = async (format: "markdown" | "json") => {
    if (!project) {
      return;
    }
    const blob = await downloadDramaExport(project.id, format);
    downloadBlob(blob, `${project.title}-short-drama.${format === "json" ? "json" : "md"}`);
  };

  const handleEpisodeExport = async (order: number, format: DramaEpisodeExportFormat) => {
    if (!project) {
      return;
    }
    const blob = await downloadDramaEpisodeExport(project.id, order, format);
    const suffix = format === "timeline-json" ? "timeline.json" : "srt";
    downloadBlob(blob, `${project.title}-E${order}.${suffix}`);
  };

  const handleSaveEpisode = (order: number, input: EpisodeFields) => {
    if (!project) {
      return;
    }
    const durationSec = input.durationSec.trim() ? Number(input.durationSec) : undefined;
    if (!input.title.trim()) {
      toast.error(notice("completion.notice.episodeTitleRequired"));
      return;
    }
    const episode = project.episodes?.find(item => item.order === order);
    if (!episode) return;
    void runAction(
      () => updateDramaEpisode(project.id, order, {
        title: input.title.trim(),
        hookOpening: input.hookOpening.trim() || null,
        cliffhanger: input.cliffhanger.trim() || null,
        content: input.content,
        durationSec: durationSec !== undefined && Number.isFinite(durationSec) ? durationSec : null,
      }),
      notice("completion.notice.episodeSaved", { order }),
    ).then(() => {
      setDrafts(current => {
        if (current[episode.id] !== input) return current;
        const next = { ...current };
        delete next[episode.id];
        return next;
      });
    }).catch(() => { /* The request reports the error; retain the draft for retry. */ });
  };

  const changeEpisodeScript = (order: number, repair: boolean) => {
    const episode = project?.episodes?.find(item => item.order === order);
    if (!episode || !project) return;
    if (drafts[episode.id]) {
      setSelectedOrder(order);
      setActiveTab("episodes");
      toast.info(notice("completion.notice.saveBeforeAi"));
      return;
    }
    return repair
      ? runAction(() => repairDramaEpisode(project.id, order), notice("completion.notice.episodeRepaired", { order }))
      : runAction(() => generateDramaEpisodeScript(project.id, order), notice("completion.notice.scriptReady", { order }));
  };

  if (projectQuery.isLoading) {
    return <div className="rounded-md border p-4 text-sm text-muted-foreground">{uiI18n.t("loadingDramaProject", {ns: "drama"})}</div>;
  }

  if (!project) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/drama"><ArrowLeft className="h-4 w-4" />{uiI18n.t("backToDramaWorkspace", {ns: "drama"})}</Link>
        </Button>
        <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("dramaProjectNotFound", {ns: "drama"})}</div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Button asChild variant="ghost" size="sm" className="px-0">
            <Link to="/drama"><ArrowLeft className="h-4 w-4" />{uiI18n.t("dramaWorkspaceTitle", {ns: "drama"})}</Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-normal">{project.title}</h1>
            <Badge variant="secondary">{dramaProjectLabel("status", project.status)}</Badge>
            <Badge variant="outline">{dramaTrackLabel(project.track)}</Badge>
            <Badge variant="outline"><UiText namespace="drama" messageKey="episodeCountBadge" values={{targetEpisodes: (project.targetEpisodes)}} /></Badge>
            {batchCostSummary ? (
              <Badge variant="outline"><UiText namespace="drama" messageKey="productionCostUsedEstimated" values={{value1: (formatBatchCost(batchCostSummary, batchCostSummary.actual)), value2: (formatBatchCost(batchCostSummary, batchCostSummary.estimated))}} /></Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">{uiI18n.t("dramaPipelineDescription", {ns: "drama"})}</p>
        </div>
        <Button type="button" variant="outline" disabled={projectQuery.isFetching} onClick={() => void projectQuery.refetch()}>
          <RefreshCw className="h-4 w-4" />
          {uiI18n.t("refreshAction", {ns: "drama"})}</Button>
      </div>

      <ProjectProgress project={project} />

      <DramaNextStepPanel
        project={project}
        busy={actionMutation.isPending}
        onSetTab={setActiveTab}
        onSelectEpisode={setSelectedOrder}
        onAssembleSource={() => runAction(() => assembleDramaSourceBundle(project.id), notice("completion.notice.sourceReady"))}
        onGenerateStrategy={() => runAction(() => generateDramaStrategy(project.id), notice("completion.notice.strategyReady"))}
        onGenerateOutline={() => {
          const unsaved = project.episodes?.find(episode => episode.order <= 12 && drafts[episode.id]);
          if (unsaved) {
            setSelectedOrder(unsaved.order);
            setActiveTab("episodes");
            toast.info(notice("completion.notice.saveBeforeOutline", { order: unsaved.order }));
            return;
          }
          return runAction(() => generateDramaOutline(project.id, { startOrder: 1, count: 12 }), notice("completion.notice.outlineReady"));
        }}
        onGenerateScript={order => changeEpisodeScript(order, false)}
        onReviewEpisode={(order) => runAction(() => reviewDramaEpisode(project.id, order), notice("completion.notice.reviewComplete", { order }))}
        onRepairEpisode={order => changeEpisodeScript(order, true)}
        onGenerateStoryboard={(order) => runAction(() => generateDramaStoryboard(project.id, order), notice("completion.notice.storyboardReady", { order }))}
        onGenerateVideoPrompt={(shot) => runAction(() => generateDramaVideoPrompt(project.id, shot.id), notice("completion.notice.videoPromptReady", { order: shot.order }))}
        onCreateProviderTask={(prompt) => runAction(() => createDramaVideoProviderTask(prompt.id, activeVideoProvider), notice("completion.notice.videoTaskCreated"))}
        onExportMarkdown={() => void handleExport("markdown")}
      />

      <div className="flex gap-2 overflow-x-auto border-b pb-2">
        {TABS.map((tab) => (
          <Button
            key={tab}
            type="button"
            size="sm"
            variant={activeTab === tab ? "default" : "ghost"}
            onClick={() => setActiveTab(tab)}
          >
            {uiI18n.t(`completion.tab.${tab}`, { ns: "drama" })}
          </Button>
        ))}
      </div>

      {activeTab === "source" ? <DramaSourcePanel project={project} /> : null}
      {activeTab === "strategy" ? <StrategyPanel project={project} /> : null}
      {activeTab === "episodes" ? (
        <EpisodesPanel
          drafts={drafts}
          onEdit={(episode, fields) => setDrafts(current => {
            const next = { ...current };
            if (JSON.stringify(fields) === JSON.stringify(episodeFields(episode))) delete next[episode.id];
            else next[episode.id] = fields;
            return next;
          })}
          project={project}
          selectedOrder={selectedOrderValue}
          onSelectOrder={setSelectedOrder}
          ttsProviders={ttsProviders}
          onBatchJob={(order, input) => runAction(() => createDramaEpisodeBatchJob(project.id, order, input), notice("completion.notice.audioTaskCreated"))}
          busy={actionMutation.isPending}
          onGenerateScript={order => changeEpisodeScript(order, false)}
          onReview={(order) => runAction(() => reviewDramaEpisode(project.id, order), notice("completion.notice.reviewComplete", { order }))}
          onRepair={order => changeEpisodeScript(order, true)}
          onSave={handleSaveEpisode}
        />
      ) : null}
      {activeTab === "quality" ? (
        <DramaQualityPanel
          project={project}
          busy={actionMutation.isPending}
          onSelectEpisode={setSelectedOrder}
          onOpenEpisodes={() => setActiveTab("episodes")}
          onReview={(order) => runAction(() => reviewDramaEpisode(project.id, order), notice("completion.notice.reviewComplete", { order }))}
          onComplianceAll={() => runAction(() => checkDramaProjectCompliance(project.id), notice("completion.notice.complianceComplete"))}
          onRepair={order => changeEpisodeScript(order, true)}
        />
      ) : null}
      {activeTab === "characters" ? (
        <DramaCharactersPanel
          project={project}
          library={characterLibraryQuery.data?.data ?? []}
          busy={actionMutation.isPending}
          onSave={(character, input) => {
            if (!input.name.trim()) {
              toast.error(notice("completion.notice.nameRequired"));
              return;
            }
            runAction(
              () => updateDramaCharacter(project.id, character.id, {
                name: input.name.trim(),
                archetype: input.screenRole.trim() || undefined,
                persona: input.audienceRead.trim() || undefined,
                speechStyle: input.lineRule.trim() || undefined,
                visualAnchor: input.visualAnchor.trim() || undefined,
                voiceProfile: input.voiceAnchor.trim() || undefined,
                relations: input.relationMap.trim() || undefined,
              }),
              notice("completion.notice.characterSaved", { name: input.name || character.name }),
            );
          }}
          onSaveToLibrary={(character) => runAction(
            () => saveDramaCharacterToLibrary(project.id, character.id),
            notice("completion.notice.characterInLibrary", { name: character.name }),
          )}
          onImportFromLibrary={(libraryId) => runAction(
            () => importDramaCharacterFromLibrary(project.id, libraryId),
            notice("completion.notice.characterImported"),
          )}
          onRefreshProject={() => void projectQuery.refetch()}
        />
      ) : null}
      {activeTab === "visual" ? (
        <DramaVisualPanel
          project={project}
          selectedOrder={selectedOrderValue}
          onSelectOrder={setSelectedOrder}
          busy={actionMutation.isPending}
          onStoryboard={(order) => runAction(() => generateDramaStoryboard(project.id, order), notice("completion.notice.storyboardReady", { order }))}
          onBatchJob={(order, input) => runAction(() => createDramaEpisodeBatchJob(project.id, order, input), notice("completion.notice.batchCreated"))}
          onKeyframe={(shot, provider, useCharacterRefImages, overrides) => runAction(() => generateDramaShotKeyframe(project.id, shot.id, provider, useCharacterRefImages, overrides), notice("completion.notice.keyframeReady", { order: shot.order }))}
          onVideoPrompt={(shot) => runAction(() => generateDramaVideoPrompt(project.id, shot.id), notice("completion.notice.videoPromptReady", { order: shot.order }))}
          videoProviders={videoProviders}
          selectedProvider={activeVideoProvider}
          onSelectProvider={setSelectedVideoProvider}
          onProviderTask={(prompt, provider) => runAction(() => createDramaVideoProviderTask(prompt.id, provider), notice("completion.notice.videoTaskCreated"))}
          onRefreshProviderTask={(prompt) => runAction(() => refreshDramaVideoProviderTask(prompt.id), notice("completion.notice.videoTaskRefreshed"))}
        />
      ) : null}
      {activeTab === "export" ? (
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-lg">{uiI18n.t("exportDramaMaterials", {ns: "drama"})}</CardTitle>
            <CardDescription>{uiI18n.t("exportDramaMaterialsDescription", {ns: "drama"})}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void handleExport("markdown")}>
              <Download className="h-4 w-4" />
              {uiI18n.t("exportMarkdownAction", {ns: "drama"})}</Button>
            <Button type="button" variant="outline" onClick={() => void handleExport("json")}>
              <Download className="h-4 w-4" />
              {uiI18n.t("exportJsonAction", {ns: "drama"})}</Button>
            {selectedOrderValue ? (
              <>
                <Button type="button" variant="outline" onClick={() => void handleEpisodeExport(selectedOrderValue, "srt")}>
                  <Download className="h-4 w-4" />
                  {uiI18n.t("exportEpisodeSrt", {ns: "drama"})}</Button>
                <Button type="button" variant="outline" onClick={() => void handleEpisodeExport(selectedOrderValue, "timeline-json")}>
                  <Download className="h-4 w-4" />
                  {uiI18n.t("exportEditDraft", {ns: "drama"})}</Button>
              </>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
