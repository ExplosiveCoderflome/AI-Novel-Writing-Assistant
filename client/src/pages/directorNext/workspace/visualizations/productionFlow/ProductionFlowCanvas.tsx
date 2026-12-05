import { useEffect, useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Clock,
  FileCode2,
  GitBranch,
  Loader2,
  PauseCircle,
  SkipForward,
  Sparkles,
} from "lucide-react";
import type {
  DirectorProductionFlowProjection,
  ProductionFlowNodeStatus,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { useTranslation as useUiTranslation, i18n as uiI18n } from "@/i18n";
import { flowBranchLabel, flowStageText, flowStepText } from "@/pages/promptWorkbench/creationFlow/presentation";
import {
  buildProductionFlowGraph,
  type LiveStepNode,
  type ProductionFlowScope,
  type StageHeaderNode,
} from "./layout";
import "./productionFlow.css";

function statusMeta(status: ProductionFlowNodeStatus) {
  switch (status) {
    case "completed":
      return {
        label: uiI18n.t("productionFlowStatusCompleted", { ns: "directorNext" }),
        badgeClass: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
        cardClass: "bg-background/95 hover:bg-background",
        Icon: CheckCircle2,
        iconClass: "text-emerald-600 dark:text-emerald-400",
      };
    case "running":
      return {
        label: uiI18n.t("productionFlowStatusRunning", { ns: "directorNext" }),
        badgeClass: "bg-primary/14 text-primary",
        cardClass: "bg-background ring-1 ring-primary/60 pf-node-running",
        Icon: Loader2,
        iconClass: "text-primary animate-spin",
      };
    case "waiting_gate":
      return {
        label: uiI18n.t("productionFlowStatusWaitingGate", { ns: "directorNext" }),
        badgeClass: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
        cardClass: "bg-background ring-1 ring-amber-500/60",
        Icon: Clock,
        iconClass: "text-amber-600 dark:text-amber-400",
      };
    case "attention":
      return {
        label: uiI18n.t("productionFlowStatusAttention", { ns: "directorNext" }),
        badgeClass: "bg-warning/18 text-warning",
        cardClass: "bg-background ring-1 ring-warning/55",
        Icon: AlertTriangle,
        iconClass: "text-warning",
      };
    case "paused":
      return {
        label: uiI18n.t("productionFlowStatusPaused", { ns: "directorNext" }),
        badgeClass: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
        cardClass: "bg-background ring-1 ring-amber-500/45",
        Icon: PauseCircle,
        iconClass: "text-amber-600 dark:text-amber-400",
      };
    case "skipped":
      return {
        label: uiI18n.t("productionFlowStatusSkipped", { ns: "directorNext" }),
        badgeClass: "bg-muted text-muted-foreground",
        cardClass: "bg-muted/40 opacity-75 hover:opacity-100",
        Icon: SkipForward,
        iconClass: "text-muted-foreground",
      };
    default:
      return {
        label: uiI18n.t("productionFlowStatusPending", { ns: "directorNext" }),
        badgeClass: "bg-muted/70 text-muted-foreground",
        cardClass: "bg-background/70 hover:bg-background/95",
        Icon: Circle,
        iconClass: "text-muted-foreground/60",
      };
  }
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 10_000) return `${(tokens / 1000).toFixed(1)}k`;
  if (tokens >= 1_000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

function StageHeaderNodeView({ data }: NodeProps<StageHeaderNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { stage, order, doneCount, totalCount, hasActive, hasAttention, onFocusStage } = data;
  const stageId = stage.id as ProductionFlowStageId;
  return (
    <button
      type="button"
      onClick={() => onFocusStage(stageId)}
      className={`nodrag nopan group flex h-full w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors ${
        hasActive
          ? "bg-primary/10 text-foreground"
          : hasAttention
            ? "bg-warning/10 text-foreground"
            : "bg-background/80 hover:bg-background"
      }`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tabular-nums text-primary">
            {String(order + 1).padStart(2, "0")}
          </span>
          <span className="truncate text-sm font-semibold text-foreground">
            {flowStageText(stage)}
          </span>
        </div>
        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
          {uiI18n.t("productionFlowStageProgress", {
            ns: "directorNext",
            done: doneCount,
            total: totalCount,
          })}
        </p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors group-hover:bg-primary/15 group-hover:text-primary">
        {uiI18n.t("productionFlowFocusStage", { ns: "directorNext" })}
        <ArrowUpRight className="size-3" aria-hidden="true" />
      </span>
    </button>
  );
}

function LiveStepNodeView({ data }: NodeProps<LiveStepNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { step, branchLabel, isBranch, state, selected, onSelect } = data;
  const meta = statusMeta(state.status);
  const Icon = meta.Icon;
  const hasPrompts = Boolean(step.templates?.length);

  return (
    <div className="relative h-full w-full">
      <Handle type="target" id="top-in" position={Position.Top} />
      <Handle type="target" id="left-in" position={Position.Left} />
      <Handle type="target" id="bottom-in" position={Position.Bottom} />
      <Handle type="source" id="bottom-out" position={Position.Bottom} />
      <Handle type="source" id="right-out" position={Position.Right} />
      <Handle type="source" id="top-out" position={Position.Top} />

      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(step.id)}
        className={`nodrag nopan flex h-full w-full flex-col justify-between rounded-xl px-3 py-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${meta.cardClass} ${
          selected ? "ring-2 ring-primary bg-background shadow-sm" : ""
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {isBranch && branchLabel ? (
              <span className="mb-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                <GitBranch className="size-2.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{flowBranchLabel(step.id, branchLabel)}</span>
              </span>
            ) : null}
            <div className="flex items-center gap-1.5">
              <Icon className={`size-3.5 shrink-0 ${meta.iconClass}`} aria-hidden="true" />
              <span className="truncate text-[13px] font-semibold leading-snug text-foreground">
                {flowStepText(step)}
              </span>
            </div>
          </div>
          <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${meta.badgeClass}`}>
            {meta.label}
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate">
            {state.outputSummary || flowStepText(step, "artifact")}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
            {state.invocationCount > 0 ? (
              <span className="inline-flex items-center gap-0.5 rounded bg-muted/70 px-1.5 py-0.5 text-[10px] text-foreground/80">
                <Sparkles className="size-2.5 text-primary" aria-hidden="true" />
                {state.invocationCount}
                {state.totalTokens > 0 ? ` · ${formatCompactTokens(state.totalTokens)}` : ""}
              </span>
            ) : hasPrompts ? (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground/80" title={uiI18n.t("productionFlowHasPromptHint", { ns: "directorNext" })}>
                <FileCode2 className="size-3" aria-hidden="true" />
              </span>
            ) : null}
          </span>
        </div>
      </button>
    </div>
  );
}

const nodeTypes = {
  stageHeader: StageHeaderNodeView,
  liveStep: LiveStepNodeView,
};

function ViewportController({
  scope,
  showBranches,
  focusStepRequest,
}: {
  scope: ProductionFlowScope;
  showBranches: boolean;
  focusStepRequest: { stepId: string; nonce: number } | null;
}) {
  const ready = useNodesInitialized();
  const { fitView, getNode, setCenter } = useReactFlow();

  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.14, maxZoom: 1.08, duration: 240 });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, scope, showBranches, fitView]);

  useEffect(() => {
    if (!ready || !focusStepRequest) return;
    const node = getNode(focusStepRequest.stepId);
    if (!node) return;
    const cx = node.position.x + (node.width ?? 220) / 2;
    const cy = node.position.y + (node.height ?? 84) / 2;
    void setCenter(cx, cy, { zoom: 1, duration: 300 });
  }, [ready, focusStepRequest, getNode, setCenter]);

  return null;
}

export function ProductionFlowCanvas({
  projection,
  scope,
  showBranches,
  selectedStepId,
  focusStepRequest,
  onSelectStep,
  onFocusStage,
}: {
  projection: DirectorProductionFlowProjection | null;
  scope: ProductionFlowScope;
  showBranches: boolean;
  selectedStepId: string | null;
  focusStepRequest: { stepId: string; nonce: number } | null;
  onSelectStep: (stepId: string) => void;
  onFocusStage: (stageId: ProductionFlowStageId) => void;
}) {
  const { nodes, edges } = useMemo(
    () => buildProductionFlowGraph({
      projection,
      scope,
      showBranches,
      selectedStepId,
      onSelectStep,
      onFocusStage,
    }),
    [projection, scope, showBranches, selectedStepId, onSelectStep, onFocusStage],
  );

  return (
    <div className="pf-canvas-shell">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnScroll
        minZoom={0.35}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="color-mix(in srgb, var(--foreground) 12%, transparent)" />
        <Controls showInteractive={false} position="bottom-left" />
        <ViewportController
          scope={scope}
          showBranches={showBranches}
          focusStepRequest={focusStepRequest}
        />
      </ReactFlow>
    </div>
  );
}
