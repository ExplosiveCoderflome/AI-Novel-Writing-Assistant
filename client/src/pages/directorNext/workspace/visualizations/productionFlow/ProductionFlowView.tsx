import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Clock, Crosshair, GitBranch, Layers, Loader2, RefreshCw } from "lucide-react";
import type {
  DirectorProductionFlowProjection,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { getDirectorProductionFlow } from "@/api/directorNext";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { Button } from "@/components/ui/button";
import { stages } from "@/pages/promptWorkbench/creationFlow/flowDefinition";
import { flowStageText } from "@/pages/promptWorkbench/creationFlow/presentation";
import type { Selection, WorkspaceBook } from "../../model";
import { isStepDone, type ProductionFlowScope } from "./layout";
import { ProductionFlowCanvas } from "./ProductionFlowCanvas";
import { ProductionFlowInspector } from "./ProductionFlowInspector";

const STAGE_ACCENT: Record<ProductionFlowStageId, string> = {
  opening: "#265e62",
  foundation: "#765064",
  volumes: "#855931",
  preparation: "#44617f",
  writing: "#516742",
};

function buildPreviewProjection(book: WorkspaceBook): DirectorProductionFlowProjection {
  const firstChapter = book.chapters[0];
  const make = (stepId: string, stageId: ProductionFlowStageId, status: DirectorProductionFlowProjection["nodes"][string]["status"], outputSummary: string | null = null) => ({
    stepId,
    stageId,
    status,
    statusReason: null,
    artifactType: null,
    artifactStatus: status === "completed" ? ("confirmed" as const) : null,
    protectedUserContent: false,
    reviewRoute: null,
    outputSummary,
    invocationCount: status === "completed" || status === "running" ? 1 : 0,
    totalTokens: status === "completed" ? 2450 : 0,
    totalDurationMs: status === "completed" ? 4200 : 0,
    latestInvocation: null,
    recentInvocations: [],
  });
  return {
    novelId: book.novel.id,
    runId: "preview-run",
    runStatus: "running",
    driver: "assisted",
    activeStepId: "draft",
    activeStageId: "writing",
    selectedChapter: firstChapter ? {
      chapterId: firstChapter.id,
      planId: null,
      order: firstChapter.order,
      title: firstChapter.title,
      status: firstChapter.status,
      hasContent: Boolean(firstChapter.content?.trim()),
      wordCount: firstChapter.wordCount,
      hasQualityDebt: Boolean(firstChapter.qualityDebt),
    } : null,
    chapters: book.chapters.map(row => ({
      chapterId: row.id,
      planId: null,
      order: row.order,
      title: row.title,
      status: row.status,
      hasContent: Boolean(row.content?.trim()),
      wordCount: row.wordCount,
      hasQualityDebt: Boolean(row.qualityDebt),
    })),
    summary: {
      completedCoreSteps: 18,
      totalCoreSteps: 23,
      totalInvocations: 14,
      totalTokens: 34200,
      completedChapters: book.chapters.filter(row => row.content?.trim()).length,
      estimatedChapters: book.novel.estimatedChapterCount ?? 20,
      qualityDebtCount: book.materials.openQualityDebtCount ?? 0,
    },
    nodes: {
      idea: make("idea", "opening", "completed", "已保存开书想法"),
      directions: make("directions", "opening", "completed"),
      candidates: make("candidates", "opening", "completed"),
      titles: make("titles", "opening", "completed"),
      choose: make("choose", "opening", "completed", book.novel.title),
      story: make("story", "foundation", "completed", "已生成故事主线"),
      contract: make("contract", "foundation", "completed", "已保存书级创作约定"),
      world: make("world", "foundation", "completed", book.materials.world?.name ?? "本书世界"),
      cast: make("cast", "foundation", "completed", `${book.materials.characters.length} 位角色`),
      strategy: make("strategy", "volumes", "completed", `${book.materials.volumes.length} 卷策略`),
      critique: make("critique", "volumes", "completed"),
      skeleton: make("skeleton", "volumes", "completed"),
      beats: make("beats", "volumes", "completed"),
      "chapter-list": make("chapter-list", "volumes", "completed"),
      mission: make("mission", "preparation", "completed", "已生成本章任务单"),
      "check-mission": make("check-mission", "preparation", "completed"),
      sync: make("sync", "preparation", "completed"),
      materials: make("materials", "preparation", "completed"),
      draft: make("draft", "writing", "running", "正在生成正文"),
      review: make("review", "writing", "pending"),
      save: make("save", "writing", "pending"),
      extract: make("extract", "writing", "pending"),
      finish: make("finish", "writing", "pending"),
    },
    updatedAt: new Date().toISOString(),
  };
}

export function ProductionFlowView({
  book,
  preview = false,
  onSelectAsset,
  onEditChapter,
}: {
  book: WorkspaceBook;
  preview?: boolean;
  onSelectAsset: (selection: Selection) => void;
  onEditChapter?: (chapterId: string) => void;
}) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const novelId = book.novel.id;
  const [scope, setScope] = useState<ProductionFlowScope>("overview");
  const [showBranches, setShowBranches] = useState(false);
  const [requestedChapterId, setRequestedChapterId] = useState<string | undefined>(undefined);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ stepId: string; nonce: number } | null>(null);

  const flowQuery = useQuery({
    queryKey: ["director-production-flow", novelId, requestedChapterId ?? "auto"],
    queryFn: async () => {
      const response = await getDirectorProductionFlow(novelId, requestedChapterId);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("productionFlowLoadFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    enabled: !preview && Boolean(novelId),
    staleTime: 4_000,
    refetchInterval: 8_000,
    retry: false,
  });

  const previewProjection = useMemo(
    () => (preview ? buildPreviewProjection(book) : null),
    [preview, book],
  );
  const projection = preview ? previewProjection : (flowQuery.data ?? null);

  useEffect(() => {
    if (!projection) return;
    if (selectedStepId && projection.nodes[selectedStepId]) return;
    const defaultId = projection.activeStepId
      ?? Object.values(projection.nodes).reverse().find(n => n.status === "waiting_gate" || n.status === "running" || n.status === "attention" || n.status === "completed")?.stepId
      ?? "story";
    setSelectedStepId(defaultId);
  }, [projection, selectedStepId]);

  const effectiveSelectedNode = selectedStepId && projection?.nodes[selectedStepId]
    ? projection.nodes[selectedStepId]
    : null;

  function handleLocateActive() {
    if (!projection?.activeStepId) return;
    setSelectedStepId(projection.activeStepId);
    if (scope !== "overview" && projection.activeStageId && scope !== projection.activeStageId) {
      setScope(projection.activeStageId);
    }
    setFocusRequest(prev => ({ stepId: projection.activeStepId!, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  const chapterSelectValue = projection?.selectedChapter
    ? (projection.selectedChapter.chapterId ?? projection.selectedChapter.planId ?? "")
    : "";

  const stageProgress = useMemo(() => {
    const nodeMap = projection?.nodes ?? {};
    return stages.map((stage, idx) => {
      const stageId = stage.id as ProductionFlowStageId;
      const states = stage.main.map(step => nodeMap[step.id]);
      const done = states.filter(isStepDone).length;
      const total = stage.main.length;
      const running = states.some(item => item?.status === "running");
      const waitingGate = states.some(item => item?.status === "waiting_gate");
      const allDone = done === total;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      return { stage, stageId, order: idx + 1, done, total, running, waitingGate, allDone, pct };
    });
  }, [projection]);

  const overallPct = projection && projection.summary.totalCoreSteps > 0
    ? Math.round((projection.summary.completedCoreSteps / projection.summary.totalCoreSteps) * 100)
    : 0;

  return (
    <div className="min-w-0 space-y-4 px-2 pb-6 [container-type:inline-size] sm:px-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="text-xl font-semibold sm:text-2xl">
                {uiI18n.t("productionFlowTitle", { ns: "directorNext" })}
              </h2>
              {projection ? (
                <span className="text-xs font-medium tabular-nums text-muted-foreground">
                  {projection.summary.completedCoreSteps}/{projection.summary.totalCoreSteps} ({overallPct}%)
                  {" · "}
                  {uiI18n.t("productionFlowSummaryChapters", { ns: "directorNext" })}{" "}
                  {projection.summary.completedChapters}
                  {projection.summary.estimatedChapters ? `/${projection.summary.estimatedChapters}` : ""}
                  {projection.summary.totalTokens > 0 ? ` · ${formatNumber(projection.summary.totalTokens)} tokens` : ""}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground sm:text-sm sm:leading-6">
              {uiI18n.t("productionFlowDescription", { ns: "directorNext" })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {projection?.activeStepId ? (
              <Button size="sm" onClick={handleLocateActive}>
                <Crosshair className="mr-1.5 size-3.5" aria-hidden="true" />
                {uiI18n.t("productionFlowLocateActive", { ns: "directorNext" })}
              </Button>
            ) : null}
            {!preview ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={flowQuery.isFetching}
                onClick={() => void flowQuery.refetch()}
                aria-label={uiI18n.t("productionFlowRefresh", { ns: "directorNext" })}
              >
                <RefreshCw className={`size-3.5 ${flowQuery.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>

        {/* Sleek Editorial Stage Itinerary Bar (Zero Repeated Boxes!) */}
        <nav
          aria-label={uiI18n.t("productionFlowStageFilterAria", { ns: "directorNext" })}
          className="flex items-stretch gap-1 overflow-x-auto border-y border-border/60 py-1"
        >
          <button
            type="button"
            aria-pressed={scope === "overview"}
            onClick={() => setScope("overview")}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              scope === "overview"
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            }`}
          >
            <Layers className="size-3.5" aria-hidden="true" />
            {uiI18n.t("productionFlowOverviewTab", { ns: "directorNext" })}
          </button>

          <span className="my-2 w-px shrink-0 bg-border/60" aria-hidden="true" />

          <div className="flex min-w-0 flex-1 items-stretch gap-1">
            {stageProgress.map(item => {
              const selected = scope === item.stageId;
              const pigment = STAGE_ACCENT[item.stageId];
              return (
                <button
                  key={item.stageId}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setScope(selected ? "overview" : item.stageId)}
                  className={`group relative flex min-w-[7.5rem] flex-1 flex-col justify-between gap-1 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                    selected ? "bg-muted/80" : "hover:bg-muted/45"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="font-serif text-xs italic"
                        style={{ color: selected || item.allDone || item.running ? pigment : undefined }}
                      >
                        {String(item.order).padStart(2, "0")}
                      </span>
                      <span className="truncate text-xs font-semibold text-foreground">
                        {flowStageText(item.stage)}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] tabular-nums text-muted-foreground">
                      {item.running ? (
                        <Loader2 className="size-2.5 animate-spin text-[#c0442a]" aria-hidden="true" />
                      ) : item.waitingGate ? (
                        <Clock className="size-2.5 text-[#c47a16]" aria-hidden="true" />
                      ) : item.allDone ? (
                        <Check className="size-2.5 stroke-[2.75]" style={{ color: pigment }} aria-hidden="true" />
                      ) : null}
                      {item.done}/{item.total}
                    </span>
                  </div>
                  <div className="h-[2px] w-full overflow-hidden rounded-full bg-foreground/10">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(item.pct, item.running ? 24 : 0)}%`,
                        backgroundColor: item.running ? "#c0442a" : item.waitingGate ? "#c47a16" : pigment,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Minimal Controls & Proof Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#265e62] dark:bg-[#6ec6c9]" aria-hidden="true" />
              {uiI18n.t("productionFlowStatusCompleted", { ns: "directorNext" })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#c0442a] dark:bg-[#f28b6e]" aria-hidden="true" />
              {uiI18n.t("productionFlowStatusRunning", { ns: "directorNext" })} / {uiI18n.t("productionFlowStatusAttention", { ns: "directorNext" })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#c47a16] dark:bg-[#f5b942]" aria-hidden="true" />
              {uiI18n.t("productionFlowStatusWaitingGate", { ns: "directorNext" })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full border border-dashed border-foreground/35" aria-hidden="true" />
              {uiI18n.t("productionFlowStatusPending", { ns: "directorNext" })}
            </span>
            {projection && projection.summary.qualityDebtCount > 0 ? (
              <span className="font-medium text-[#c0442a] dark:text-[#f28b6e]">
                · {uiI18n.t("productionFlowSummaryQualityDebts", {
                  ns: "directorNext",
                  count: projection.summary.qualityDebtCount,
                })}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {scope === "overview" ? (
              <button
                type="button"
                aria-pressed={showBranches}
                onClick={() => setShowBranches(prev => !prev)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  showBranches
                    ? "bg-primary/14 text-primary"
                    : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <GitBranch className="size-3.5" aria-hidden="true" />
                {uiI18n.t("productionFlowToggleBranches", { ns: "directorNext" })}
              </button>
            ) : null}

            {projection && projection.chapters.length > 0 ? (
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <span className="shrink-0">{uiI18n.t("productionFlowChapterScopeLabel", { ns: "directorNext" })}</span>
                <select
                  value={chapterSelectValue}
                  onChange={event => setRequestedChapterId(event.target.value || undefined)}
                  className="h-8 max-w-56 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                >
                  {projection.chapters.map(item => {
                    const key = item.chapterId ?? item.planId ?? String(item.order);
                    return (
                      <option key={key} value={key}>
                        {uiI18n.t("chapterPlanHeading", {
                          ns: "directorNext",
                          chapterOrder: item.order,
                          title: item.title,
                        })}
                      </option>
                    );
                  })}
                </select>
              </label>
            ) : null}
          </div>
        </div>
      </header>

      {flowQuery.isError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span>{flowQuery.error.message}</span>
          <Button size="sm" variant="outline" onClick={() => void flowQuery.refetch()}>
            {uiI18n.t("productionFlowRetry", { ns: "directorNext" })}
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 [@container_(min-width:60rem)]:grid-cols-[minmax(0,1fr)_24rem]">
        <ProductionFlowCanvas
          projection={projection}
          scope={scope}
          showBranches={showBranches}
          selectedStepId={selectedStepId}
          focusStepRequest={focusRequest}
          onSelectStep={setSelectedStepId}
          onFocusStage={stageId => setScope(stageId)}
          onBackToOverview={() => setScope("overview")}
        />
        <ProductionFlowInspector
          novelId={novelId}
          book={book}
          stepId={selectedStepId}
          nodeState={effectiveSelectedNode}
          selectedChapter={projection?.selectedChapter ?? null}
          preview={preview}
          onSelectAsset={onSelectAsset}
          onEditChapter={onEditChapter}
        />
      </div>
    </div>
  );
}
