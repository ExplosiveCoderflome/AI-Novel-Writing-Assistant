import { useMemo, useState } from "react";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Crosshair, GitBranch, RefreshCw } from "lucide-react";
import type {
  DirectorProductionFlowProjection,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { getDirectorProductionFlow } from "@/api/directorNext";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { Selection, WorkspaceBook } from "../../model";
import { WorkspaceSurface } from "../../WorkspaceSurface";
import type { ProductionFlowScope } from "./layout";
import { ProductionFlowCanvas } from "./ProductionFlowCanvas";
import { ProductionFlowInspector } from "./ProductionFlowInspector";

function buildPreviewProjection(book: WorkspaceBook, lang: "zh-CN" | "en"): DirectorProductionFlowProjection {
  const isEn = lang === "en";
  const text = (zh: string, en: string) => (isEn ? en : zh);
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
      hasContent: hasChapterProse(firstChapter),
      wordCount: firstChapter.wordCount,
      hasQualityDebt: Boolean(firstChapter.qualityDebt),
    } : null,
    chapters: book.chapters.map(row => ({
      chapterId: row.id,
      planId: null,
      order: row.order,
      title: row.title,
      status: row.status,
      hasContent: hasChapterProse(row),
      wordCount: row.wordCount,
      hasQualityDebt: Boolean(row.qualityDebt),
    })),
    summary: {
      completedCoreSteps: 18,
      totalCoreSteps: 23,
      totalInvocations: 14,
      totalTokens: 34200,
      completedChapters: book.chapters.filter(hasChapterProse).length,
      estimatedChapters: book.novel.estimatedChapterCount ?? 20,
      qualityDebtCount: book.materials.openQualityDebtCount ?? 0,
    },
    nodes: {
      idea: make("idea", "opening", "completed", text("已保存开书想法", "Opening premise saved")),
      directions: make("directions", "opening", "completed"),
      candidates: make("candidates", "opening", "completed"),
      titles: make("titles", "opening", "completed"),
      choose: make("choose", "opening", "completed", book.novel.title),
      story: make("story", "foundation", "completed", text("已生成故事主线", "Story spine generated")),
      contract: make("contract", "foundation", "completed", text("已保存书级创作约定", "Book contract saved")),
      world: make("world", "foundation", "completed", book.materials.world?.name ?? text("本书世界", "Book world")),
      cast: make("cast", "foundation", "completed", text(`${book.materials.characters.length} 位角色`, `${book.materials.characters.length} characters`)),
      strategy: make("strategy", "volumes", "completed", text(`${book.materials.volumes.length} 卷策略`, `${book.materials.volumes.length} volume strategy`)),
      critique: make("critique", "volumes", "completed"),
      skeleton: make("skeleton", "volumes", "completed"),
      beats: make("beats", "volumes", "completed"),
      "chapter-list": make("chapter-list", "volumes", "completed"),
      mission: make("mission", "preparation", "completed", text("已生成本章任务单", "Chapter task sheet ready")),
      "check-mission": make("check-mission", "preparation", "completed"),
      sync: make("sync", "preparation", "completed"),
      materials: make("materials", "preparation", "completed"),
      draft: make("draft", "writing", "running", text("正在生成正文", "Drafting chapter prose")),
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
  const [inspectorExpanded, setInspectorExpanded] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ stepId: string; nonce: number } | null>(null);

  const uiLocale: "zh-CN" | "en" = uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN";
  const flowQuery = useQuery({
    queryKey: ["director-production-flow", novelId, requestedChapterId ?? "auto", uiLocale],
    queryFn: async () => {
      const response = await getDirectorProductionFlow(novelId, requestedChapterId, uiLocale);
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
    () => (preview ? buildPreviewProjection(book, uiLocale) : null),
    [preview, book, uiLocale],
  );
  const projection = preview ? previewProjection : (flowQuery.data ?? null);

  const effectiveSelectedNode = selectedStepId && projection?.nodes[selectedStepId]
    ? projection.nodes[selectedStepId]
    : null;
  const inspectorOpen = Boolean(selectedStepId && effectiveSelectedNode);

  function handleLocateActive() {
    const targetId = projection?.activeStepId
      ?? (projection ? Object.values(projection.nodes).reverse().find(n => n.status === "attention" || n.status === "waiting_gate" || n.status === "running" || n.status === "paused")?.stepId : null);
    if (!targetId) return;
    setSelectedStepId(targetId);
    if (scope !== "overview" && projection?.activeStageId && scope !== projection.activeStageId) {
      setScope(projection.activeStageId);
    }
    setFocusRequest(prev => ({ stepId: targetId, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  const chapterSelectValue = projection?.selectedChapter
    ? (projection.selectedChapter.chapterId ?? projection.selectedChapter.planId ?? "")
    : "";

  const overallPct = projection && projection.summary.totalCoreSteps > 0
    ? Math.round((projection.summary.completedCoreSteps / projection.summary.totalCoreSteps) * 100)
    : 0;

  return (
    <WorkspaceSurface mode="fluid" className="space-y-3.5 pb-6">
      {/* Calm editorial masthead matching Prompt Workbench BookOverview */}
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border/60 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="text-xl font-semibold sm:text-2xl">
              {uiI18n.t("productionFlowTitle", { ns: "directorNext" })}
            </h2>
            {projection ? (
              <span className="text-xs font-medium tabular-nums text-muted-foreground">
                {uiI18n.t("productionFlowSummarySteps", { ns: "directorNext" })}{" "}
                <strong className="text-foreground">{projection.summary.completedCoreSteps}/{projection.summary.totalCoreSteps}</strong> ({overallPct}%)
                {" · "}
                {uiI18n.t("productionFlowSummaryChapters", { ns: "directorNext" })}{" "}
                <strong className="text-foreground">
                  {projection.summary.completedChapters}
                  {projection.summary.estimatedChapters ? `/${projection.summary.estimatedChapters}` : ""}
                </strong>
                {projection.summary.totalTokens > 0 ? ` · ${formatNumber(projection.summary.totalTokens)} tokens` : ""}
                {projection.summary.qualityDebtCount > 0 ? (
                  <span className="ml-2 font-semibold text-[#b25139] dark:text-[#eda88b]">
                    {uiI18n.t("productionFlowSummaryQualityDebts", {
                      ns: "directorNext",
                      count: projection.summary.qualityDebtCount,
                    })}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {uiI18n.t("productionFlowDescription", { ns: "directorNext" })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scope === "overview" ? (
            <Button
              size="sm"
              variant={showBranches ? "secondary" : "outline"}
              aria-pressed={showBranches}
              onClick={() => setShowBranches(prev => !prev)}
            >
              <GitBranch className="mr-1.5 size-3.5" aria-hidden="true" />
              {uiI18n.t("productionFlowToggleBranches", { ns: "directorNext" })}
            </Button>
          ) : null}

          {projection && projection.chapters.length > 0 ? (
            <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="shrink-0">{uiI18n.t("productionFlowChapterScopeLabel", { ns: "directorNext" })}</span>
              <Select
                size="sm"
                aria-label={uiI18n.t("productionFlowChapterScopeLabel", { ns: "directorNext" })}
                value={chapterSelectValue}
                onValueChange={(next) => setRequestedChapterId(next || undefined)}
                className="w-44 max-w-52"
                options={projection.chapters.map((item) => {
                  const key = item.chapterId ?? item.planId ?? String(item.order);
                  return {
                    value: key,
                    label: uiI18n.t("chapterPlanHeading", {
                      ns: "directorNext",
                      chapterOrder: item.order,
                      title: item.title,
                    }),
                  };
                })}
              />
            </div>
          ) : null}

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
      </header>

      {flowQuery.isError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span>{flowQuery.error.message}</span>
          <Button size="sm" variant="outline" onClick={() => void flowQuery.refetch()}>
            {uiI18n.t("productionFlowRetry", { ns: "directorNext" })}
          </Button>
        </div>
      ) : null}

      {/* Full-bleed Book Atlas; clicking any node opens a wide right-edge drawer over the DirectorPanel area */}
      <div className="relative h-[clamp(540px,72dvh,800px)] min-h-[540px] w-full overflow-hidden rounded-xl">
        <ProductionFlowCanvas
          projection={projection}
          scope={scope}
          showBranches={showBranches}
          selectedStepId={selectedStepId}
          hasInspector={false}
          focusStepRequest={focusRequest}
          onSelectStep={stepId => setSelectedStepId(prev => (prev === stepId ? null : stepId))}
          onFocusStage={stageId => {
            setScope(stageId);
            setSelectedStepId(null);
            setInspectorExpanded(false);
          }}
          onBackToOverview={() => setScope("overview")}
        />
      </div>

      {inspectorOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              className={`fixed inset-y-0 right-0 z-40 h-dvh border-l border-border/70 bg-background shadow-2xl transition-[width] duration-200 ease-out ${
                inspectorExpanded
                  ? "w-[min(58rem,calc(100vw-2rem))]"
                  : "w-[min(36rem,calc(100vw-2rem))]"
              }`}
            >
              <ProductionFlowInspector
                novelId={novelId}
                book={book}
                stepId={selectedStepId}
                nodeState={effectiveSelectedNode}
                selectedChapter={projection?.selectedChapter ?? null}
                preview={preview}
                onSelectAsset={selection => {
                  setSelectedStepId(null);
                  setInspectorExpanded(false);
                  onSelectAsset(selection);
                }}
                onEditChapter={onEditChapter ? chapterId => {
                  setSelectedStepId(null);
                  setInspectorExpanded(false);
                  onEditChapter(chapterId);
                } : undefined}
                expanded={inspectorExpanded}
                onToggleExpanded={() => setInspectorExpanded(prev => !prev)}
                onClose={() => {
                  setSelectedStepId(null);
                  setInspectorExpanded(false);
                }}
              />
            </div>,
            document.body,
          )
        : null}
    </WorkspaceSurface>
  );
}
