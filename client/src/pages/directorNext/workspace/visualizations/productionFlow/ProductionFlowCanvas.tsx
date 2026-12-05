import { useEffect, useMemo } from "react";
import {
  BaseEdge,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  type EdgeProps,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Clock,
  GitBranch,
  Loader2,
  Pause,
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
import { StageImprint } from "@/pages/promptWorkbench/creationFlow/overview/StageImprint";
import { ManuscriptFigure } from "@/pages/promptWorkbench/creationFlow/ManuscriptFigure";
import { stages } from "@/pages/promptWorkbench/creationFlow/flowDefinition";
import {
  buildProductionFlowGraph,
  type LiveStepNode,
  type ProductionFlowScope,
  type SerpentineEdgeData,
  type StageHeaderNode,
} from "./layout";
import "./productionFlow.css";

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

function isElevatedStatus(status: ProductionFlowNodeStatus): boolean {
  return status === "running" || status === "waiting_gate" || status === "attention" || status === "paused";
}

function stampLabel(status: ProductionFlowNodeStatus): string | null {
  switch (status) {
    case "running":
      return uiI18n.t("productionFlowStatusRunning", { ns: "directorNext" });
    case "waiting_gate":
      return uiI18n.t("productionFlowStatusWaitingGate", { ns: "directorNext" });
    case "attention":
      return uiI18n.t("productionFlowStatusAttention", { ns: "directorNext" });
    case "paused":
      return uiI18n.t("productionFlowStatusPaused", { ns: "directorNext" });
    default:
      return null;
  }
}

function SerpentineEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  style,
  data,
}: EdgeProps) {
  const turn = (data as SerpentineEdgeData | undefined)?.turn;
  let path: string;
  const dy = targetY - sourceY;
  const radius = Math.min(56, Math.max(20, Math.abs(dy) / 2));

  if (turn === "right") {
    const turnX = Math.max(sourceX, targetX) + radius + 16;
    path = [
      `M ${sourceX} ${sourceY}`,
      `L ${turnX - radius} ${sourceY}`,
      `A ${radius} ${radius} 0 0 1 ${turnX} ${sourceY + radius}`,
      `L ${turnX} ${targetY - radius}`,
      `A ${radius} ${radius} 0 0 1 ${turnX - radius} ${targetY}`,
      `L ${targetX} ${targetY}`,
    ].join(" ");
  } else if (turn === "left") {
    const turnX = Math.min(sourceX, targetX) - radius - 16;
    path = [
      `M ${sourceX} ${sourceY}`,
      `L ${turnX + radius} ${sourceY}`,
      `A ${radius} ${radius} 0 0 0 ${turnX} ${sourceY + radius}`,
      `L ${turnX} ${targetY - radius}`,
      `A ${radius} ${radius} 0 0 0 ${turnX + radius} ${targetY}`,
      `L ${targetX} ${targetY}`,
    ].join(" ");
  } else {
    path = `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;
  }

  return <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />;
}

function StageCoverNodeView({ data }: NodeProps<StageHeaderNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { stage, order, doneCount, totalCount, hasActive, hasWaitingGate, hasAttention, allDone, onFocusStage } = data;
  const stageId = stage.id as ProductionFlowStageId;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div className="relative h-full w-full" data-stage={stage.id}>
      <Handle type="target" id="left-in" position={Position.Left} />
      <Handle type="target" id="right-in" position={Position.Right} />
      <Handle type="source" id="left-out" position={Position.Left} />
      <Handle type="source" id="right-out" position={Position.Right} />

      <button
        type="button"
        onClick={() => onFocusStage(stageId)}
        className="pf-cover-plate nodrag nopan group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <StageImprint stage={stage.id} />
        <div className="relative flex items-start justify-between gap-2">
          <span className="pf-cover-folio">{String(order + 1).padStart(2, "0")}</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-black/25 px-1.5 py-0.5 text-[10px] font-medium text-[#fff2d3]">
            {allDone ? (
              <Check className="size-2.5 stroke-[3]" aria-hidden="true" />
            ) : hasActive ? (
              <Loader2 className="size-2.5 animate-spin" aria-hidden="true" />
            ) : hasWaitingGate ? (
              <Clock className="size-2.5" aria-hidden="true" />
            ) : hasAttention ? (
              <AlertTriangle className="size-2.5" aria-hidden="true" />
            ) : null}
            <span className="tabular-nums">{doneCount}/{totalCount}</span>
          </span>
        </div>

        <div className="relative space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="pf-cover-title truncate">{flowStageText(stage)}</span>
            <ArrowUpRight
              className="size-3.5 shrink-0 opacity-75 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100"
              aria-hidden="true"
            />
          </div>
          <div className="pf-cover-bar" aria-hidden="true">
            <span style={{ width: `${Math.max(pct, hasActive ? 18 : 0)}%` }} />
          </div>
        </div>
      </button>
    </div>
  );
}

function MedallionIcon({ status, order }: { status: ProductionFlowNodeStatus; order: number }) {
  switch (status) {
    case "completed":
      return <Check className="size-3.5 stroke-[2.75]" aria-hidden="true" />;
    case "running":
      return <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />;
    case "waiting_gate":
      return <Clock className="size-3.5 stroke-[2.25]" aria-hidden="true" />;
    case "attention":
      return <AlertTriangle className="size-3.5" aria-hidden="true" />;
    case "paused":
      return <Pause className="size-3" aria-hidden="true" />;
    case "skipped":
      return <SkipForward className="size-3" aria-hidden="true" />;
    default:
      return <span className="text-[10px] font-semibold tabular-nums">{order + 1}</span>;
  }
}

function LiveStepNodeView({ data }: NodeProps<LiveStepNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { step, stage, order, branchLabel, isBranch, illustrated, state, selected, onSelect } = data;
  const elevated = isElevatedStatus(state.status);
  const stamp = stampLabel(state.status);

  if (illustrated) {
    return (
      <div className="relative h-full w-full" data-stage={stage.id}>
        <Handle type="target" id="left-in" position={Position.Left} style={{ top: 41 }} />
        <Handle type="source" id="right-out" position={Position.Right} style={{ top: 41 }} />
        <Handle type="source" id="bottom-out" position={Position.Bottom} />
        <Handle type="target" id="bottom-in" position={Position.Bottom} />

        <button
          type="button"
          aria-pressed={selected}
          data-status={state.status}
          data-selected={selected ? "true" : "false"}
          onClick={() => onSelect(step.id)}
          className="pf-craft-card nodrag nopan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="pf-craft-figure">
            <ManuscriptFigure id={step.id} />
            <span
              className="absolute left-2 top-2 inline-flex size-6 items-center justify-center rounded-full text-[11px] font-bold shadow-xs"
              style={{
                background:
                  state.status === "completed"
                    ? "var(--pf-stage-ink)"
                    : state.status === "running" || state.status === "attention"
                      ? "var(--pf-proof)"
                      : state.status === "waiting_gate" || state.status === "paused"
                        ? "var(--pf-gate)"
                        : "var(--pf-surface)",
                color:
                  state.status === "pending" || state.status === "skipped"
                    ? "var(--muted-foreground)"
                    : "#fff8ea",
              }}
            >
              <MedallionIcon status={state.status} order={order} />
            </span>
            {stamp ? (
              <span
                className="absolute right-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs"
                style={{
                  background: state.status === "waiting_gate" || state.status === "paused" ? "var(--pf-gate)" : "var(--pf-proof)",
                }}
              >
                {stamp}
              </span>
            ) : null}
          </div>

          <div className="flex min-h-0 flex-1 flex-col justify-between px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-[13.5px] font-semibold leading-snug text-foreground">
                {flowStepText(step)}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                {state.outputSummary || flowStepText(step, "artifact")}
              </p>
            </div>
            {state.invocationCount > 0 ? (
              <div className="mt-1.5 flex items-center gap-1 text-[10px] font-medium tabular-nums text-muted-foreground">
                <Sparkles className="size-2.5 shrink-0" style={{ color: "var(--pf-stage-ink)" }} aria-hidden="true" />
                <span>{state.invocationCount}</span>
                {state.totalTokens > 0 ? <span>· {formatCompactTokens(state.totalTokens)}</span> : null}
              </div>
            ) : null}
          </div>

          {state.status === "running" ? <span className="pf-running-bar" aria-hidden="true" /> : null}
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full" data-stage={stage.id}>
      <Handle type="target" id="top-in" position={Position.Top} />
      <Handle type="target" id="left-in" position={Position.Left} />
      <Handle type="target" id="right-in" position={Position.Right} />
      <Handle type="target" id="bottom-in" position={Position.Bottom} />
      <Handle type="source" id="bottom-out" position={Position.Bottom} />
      <Handle type="source" id="right-out" position={Position.Right} />
      <Handle type="source" id="left-out" position={Position.Left} />
      <Handle type="source" id="top-out" position={Position.Top} />

      <button
        type="button"
        aria-pressed={selected}
        data-status={state.status}
        data-elevated={elevated ? "true" : "false"}
        data-selected={selected ? "true" : "false"}
        onClick={() => onSelect(step.id)}
        className="pf-river-station nodrag nopan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* Top caption above the river track */}
        <div className="flex h-[32px] w-full flex-col items-center justify-end pb-1">
          {isBranch && branchLabel ? (
            <span className="inline-flex max-w-full items-center gap-0.5 text-[10px] font-medium" style={{ color: "var(--pf-stage-ink)" }}>
              <GitBranch className="size-2.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{flowBranchLabel(step.id, branchLabel)}</span>
            </span>
          ) : stamp ? (
            <span
              className="mb-0.5 rounded-full px-1.5 py-0.2 text-[9.5px] font-semibold leading-tight text-white"
              style={{
                background: state.status === "waiting_gate" || state.status === "paused" ? "var(--pf-gate)" : "var(--pf-proof)",
              }}
            >
              {stamp}
            </span>
          ) : null}
          <span className={`max-w-full truncate text-[12.5px] font-semibold leading-tight ${
            state.status === "skipped" ? "line-through text-muted-foreground" : "text-foreground"
          }`}>
            {flowStepText(step)}
          </span>
        </div>

        {/* Center medallion directly on the 50% serpentine ink rail */}
        <span className="pf-medallion">
          <MedallionIcon status={state.status} order={order} />
        </span>

        {/* Bottom real output & micro-telemetry below the river track */}
        <div className="flex h-[32px] w-full flex-col items-center justify-start pt-1">
          <span className="max-w-full truncate text-[10.5px] leading-tight text-muted-foreground">
            {state.outputSummary || flowStepText(step, "artifact")}
          </span>
          {state.invocationCount > 0 ? (
            <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] tabular-nums text-muted-foreground/85">
              <Sparkles className="size-2.5" style={{ color: "var(--pf-stage-ink)" }} aria-hidden="true" />
              {state.invocationCount}
              {state.totalTokens > 0 ? ` · ${formatCompactTokens(state.totalTokens)}` : ""}
            </span>
          ) : null}
        </div>

        {state.status === "running" ? <span className="pf-running-bar" aria-hidden="true" /> : null}
      </button>
    </div>
  );
}

const nodeTypes = {
  stageHeader: StageCoverNodeView,
  liveStep: LiveStepNodeView,
};

const edgeTypes = {
  serpentine: SerpentineEdge,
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
      void fitView({ padding: 0.1, maxZoom: 1.06, duration: 260 });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, scope, showBranches, fitView]);

  useEffect(() => {
    if (!ready || !focusStepRequest) return;
    const node = getNode(focusStepRequest.stepId);
    if (!node) return;
    const cx = node.position.x + (node.width ?? 180) / 2;
    const cy = node.position.y + (node.height ?? 96) / 2;
    void setCenter(cx, cy, { zoom: 1, duration: 320 });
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
  onBackToOverview,
}: {
  projection: DirectorProductionFlowProjection | null;
  scope: ProductionFlowScope;
  showBranches: boolean;
  selectedStepId: string | null;
  focusStepRequest: { stepId: string; nonce: number } | null;
  onSelectStep: (stepId: string) => void;
  onFocusStage: (stageId: ProductionFlowStageId) => void;
  onBackToOverview?: () => void;
}) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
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

  const focusedStage = scope !== "overview" ? stages.find(item => item.id === scope) : null;

  return (
    <div className="pf-canvas-shell" data-stage={focusedStage?.id}>
      {focusedStage && onBackToOverview ? (
        <div className="pointer-events-auto absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full bg-background/90 px-3 py-1.5 text-xs backdrop-blur-xs">
          <button
            type="button"
            onClick={onBackToOverview}
            className="inline-flex items-center gap-1 font-medium text-foreground/85 hover:text-primary"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            {uiI18n.t("productionFlowOverviewTab", { ns: "directorNext" })}
          </button>
          <span className="text-muted-foreground">/</span>
          <span className="font-semibold text-foreground">{flowStageText(focusedStage)}</span>
        </div>
      ) : null}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnScroll
        minZoom={0.35}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
      >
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
