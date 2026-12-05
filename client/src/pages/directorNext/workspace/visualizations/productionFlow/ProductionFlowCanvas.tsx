import { useEffect, useMemo, type CSSProperties } from "react";
import {
  Background,
  BackgroundVariant,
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
  BookCheck,
  Check,
  Clock,
  CornerDownLeft,
  Feather,
  Hand,
  Layers2,
  Loader2,
  Pause,
  SkipForward,
} from "lucide-react";
import type {
  DirectorProductionFlowProjection,
  ProductionFlowNodeStatus,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { useTranslation as useUiTranslation, i18n as uiI18n } from "@/i18n";
import {
  flowBranchLabel,
  flowRouteLabel,
  flowStageText,
  flowStepText,
} from "@/pages/promptWorkbench/creationFlow/presentation";
import { StageImprint } from "@/pages/promptWorkbench/creationFlow/overview/StageImprint";
import { ManuscriptFigure } from "@/pages/promptWorkbench/creationFlow/ManuscriptFigure";
import { stages } from "@/pages/promptWorkbench/creationFlow/flowDefinition";
import {
  buildProductionFlowGraph,
  roundedRoute,
  spineX,
  type AtlasRouteEdge,
  type BookStationNode,
  type ProductionFlowScope,
  type StageCoverNode,
} from "./layout";
import "./productionFlow.css";

const defaultMarks = { author: Hand, ai: Feather, system: Layers2, destination: CornerDownLeft };

function statusTagLabel(status: ProductionFlowNodeStatus): string | null {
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

function CoverNodeView({ data }: NodeProps<StageCoverNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { cover: { stage, order }, doneCount, totalCount, hasActive, hasWaitingGate, hasAttention, allDone, lit, onFocusStage } = data;
  const stageId = stage.id as ProductionFlowStageId;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div className="h-full w-full" data-stage={stage.id}>
      <button
        type="button"
        data-stage={stage.id}
        className={`pf-atlas-cover nodrag nopan ${lit ? "lit" : ""}`}
        onClick={() => onFocusStage(stageId)}
        aria-label={uiI18n.t("flowViewTheStage", { ns: "promptWorkbench", title: flowStageText(stage) })}
      >
        <StageImprint stage={stage.id} />
        <span className="pf-atlas-cover-number">{String(order + 1).padStart(2, "0")}</span>
        <span className="pf-atlas-cover-badge">
          {allDone ? (
            <Check className="size-3 stroke-[2.75]" aria-hidden="true" />
          ) : hasActive ? (
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          ) : hasWaitingGate ? (
            <Clock className="size-3" aria-hidden="true" />
          ) : hasAttention ? (
            <AlertTriangle className="size-3" aria-hidden="true" />
          ) : null}
          <span>{doneCount}/{totalCount}</span>
        </span>
        <span className="pf-atlas-cover-title">
          <strong>{flowStageText(stage)}</strong>
          <ArrowUpRight size={14} aria-hidden="true" />
        </span>
        <span className="pf-atlas-cover-progress" aria-hidden="true">
          <span style={{ width: `${Math.max(pct, hasActive ? 18 : 0)}%` }} />
        </span>
      </button>
    </div>
  );
}

function StationMarkIcon({
  status,
  stepId,
  stepKind,
}: {
  status: ProductionFlowNodeStatus;
  stepId: string;
  stepKind: keyof typeof defaultMarks;
}) {
  if (status === "completed") return <Check size={13} strokeWidth={2.75} aria-hidden="true" />;
  if (status === "running") return <Loader2 size={13} className="animate-spin" aria-hidden="true" />;
  if (status === "waiting_gate") return <Clock size={13} strokeWidth={2.2} aria-hidden="true" />;
  if (status === "attention") return <AlertTriangle size={13} strokeWidth={2.2} aria-hidden="true" />;
  if (status === "paused") return <Pause size={12} aria-hidden="true" />;
  if (status === "skipped") return <SkipForward size={12} aria-hidden="true" />;
  const Fallback = stepId === "finish" ? BookCheck : defaultMarks[stepKind];
  return <Fallback size={13} strokeWidth={1.7} aria-hidden="true" />;
}

function StationNodeView({ data }: NodeProps<BookStationNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { station: { stage, step, side, condition }, ports, state, selected, illustrated, onSelect } = data;
  const finish = step.id === "finish";
  const tag = statusTagLabel(state.status);
  const subtitle = state.outputSummary
    ?? (condition == null ? flowStepText(step, "artifact") : flowBranchLabel(step.id, condition));

  if (illustrated) {
    return (
      <div className="relative h-full w-full" data-stage={stage.id}>
        <Handle id="left-in" type="target" position={Position.Left} style={{ top: 39 }} />
        <Handle id="right-out" type="source" position={Position.Right} style={{ top: 39 }} />
        <Handle id="bottom-out" type="source" position={Position.Bottom} />
        <Handle id="bottom-in" type="target" position={Position.Bottom} />

        <button
          type="button"
          aria-pressed={selected}
          data-status={state.status}
          data-selected={selected ? "true" : "false"}
          onClick={() => onSelect(step.id)}
          className="pf-stage-station nodrag nopan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="pf-stage-figure">
            <ManuscriptFigure id={step.id} />
            <span
              className="pf-spine-mark absolute left-2 top-2"
              style={{
                background:
                  state.status === "completed"
                    ? "var(--atlas-pigment)"
                    : state.status === "running" || state.status === "attention"
                      ? "var(--atlas-proof)"
                      : state.status === "waiting_gate" || state.status === "paused"
                        ? "var(--atlas-gate)"
                        : "var(--atlas-stock)",
                color:
                  state.status === "pending" || state.status === "skipped"
                    ? "var(--muted-foreground)"
                    : "#fff6df",
              }}
            >
              <StationMarkIcon status={state.status} stepId={step.id} stepKind={step.kind} />
            </span>
            {tag ? (
              <span className="pf-spine-tag absolute right-2 top-2" data-kind={state.status}>
                {tag}
              </span>
            ) : null}
          </span>
          <span className="flex flex-1 flex-col justify-center gap-0.5 px-3 py-2">
            <strong className="truncate text-[14px] font-semibold leading-snug text-foreground">
              {flowStepText(step)}
            </strong>
            <span className="line-clamp-2 text-[11.5px] leading-4 text-muted-foreground">
              {subtitle}
            </span>
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`pf-spine-station ${side ? "optional" : ""} ${finish ? "terminus" : ""}`}
      data-stage={stage.id}
      data-status={state.status}
      data-selected={selected ? "true" : "false"}
      data-ports={ports}
    >
      <Handle id="top-in" type="target" position={Position.Top} />
      <Handle id="bottom-out" type="source" position={Position.Bottom} />
      <Handle id="left-in" type="target" position={Position.Left} />
      <Handle id="left-out" type="source" position={Position.Left} />
      <Handle id="right-in" type="target" position={Position.Right} />
      <Handle id="right-out" type="source" position={Position.Right} />

      <button
        type="button"
        className="nodrag nopan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-pressed={selected}
        onClick={() => onSelect(step.id)}
      >
        <span className="pf-spine-mark">
          <StationMarkIcon status={state.status} stepId={step.id} stepKind={step.kind} />
        </span>
        <span className="pf-spine-name">
          <span className="pf-spine-title-row">
            <strong>{flowStepText(step)}</strong>
            {tag ? (
              <span className="pf-spine-tag" data-kind={state.status}>
                {tag}
              </span>
            ) : null}
          </span>
          <span className="pf-spine-sub">{subtitle}</span>
        </span>
      </button>
    </div>
  );
}

function RouteEdgeView({ id, sourceX, sourceY, targetX, targetY, markerEnd, data }: EdgeProps<AtlasRouteEdge>) {
  useUiTranslation("promptWorkbench");
  if (!data) return null;
  const { link, stage } = data;
  const path = roundedRoute([{ x: sourceX, y: sourceY }, ...link.bends, { x: targetX, y: targetY }]);
  return (
    <g data-stage={stage}>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        label={flowRouteLabel(link)}
        labelX={link.labelAt?.x}
        labelY={link.labelAt?.y}
        labelStyle={{ fill: "var(--atlas-proof)", fontSize: 11.5 }}
        labelBgStyle={{ fill: "var(--atlas-stock)" }}
        labelBgPadding={[6, 2]}
        interactionWidth={0}
      />
    </g>
  );
}

const nodeTypes = {
  cover: CoverNodeView,
  station: StationNodeView,
};

const edgeTypes = {
  route: RouteEdgeView,
};

function ViewportController({
  scope,
  showBranches,
  hasInspector,
  focusStepRequest,
}: {
  scope: ProductionFlowScope;
  showBranches: boolean;
  hasInspector: boolean;
  focusStepRequest: { stepId: string; nonce: number } | null;
}) {
  const ready = useNodesInitialized();
  const { fitView, getNode, setCenter } = useReactFlow();

  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.08, maxZoom: 1.05, duration: 220 });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, scope, showBranches, hasInspector, fitView]);

  useEffect(() => {
    if (!ready || !focusStepRequest) return;
    const node = getNode(focusStepRequest.stepId);
    if (!node) return;
    const cx = node.position.x + (node.width ?? 184) / 2;
    const cy = node.position.y + (node.height ?? 50) / 2;
    void setCenter(cx, cy, { zoom: 1.05, duration: 280 });
  }, [ready, focusStepRequest, getNode, setCenter]);

  return null;
}

export function ProductionFlowCanvas({
  projection,
  scope,
  showBranches,
  selectedStepId,
  hasInspector,
  focusStepRequest,
  onSelectStep,
  onFocusStage,
  onBackToOverview,
}: {
  projection: DirectorProductionFlowProjection | null;
  scope: ProductionFlowScope;
  showBranches: boolean;
  selectedStepId: string | null;
  hasInspector: boolean;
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
    <div
      className="pf-atlas-shell flex flex-col"
      data-stage={focusedStage?.id}
      style={{ "--spine-x": `${spineX}px` } as CSSProperties}
    >
      {focusedStage && onBackToOverview ? (
        <div className="pointer-events-auto absolute left-3 top-3 z-10 flex items-center gap-2 rounded-md border border-[var(--atlas-hair)] bg-[var(--atlas-stock)] px-3 py-1.5 text-xs">
          <button
            type="button"
            onClick={onBackToOverview}
            className="inline-flex items-center gap-1 font-medium text-foreground/85 hover:underline"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            {uiI18n.t("productionFlowOverviewTab", { ns: "directorNext" })}
          </button>
          <span className="text-muted-foreground">/</span>
          <span className="font-semibold text-foreground">{flowStageText(focusedStage)}</span>
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnScroll
          minZoom={0.25}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Cross}
            gap={28}
            size={3}
            lineWidth={0.65}
            color="var(--map-registration)"
          />
          <Controls showInteractive={false} position="bottom-left" />
          <ViewportController
            scope={scope}
            showBranches={showBranches}
            hasInspector={hasInspector}
            focusStepRequest={focusStepRequest}
          />
        </ReactFlow>
      </div>

      <footer className="pf-atlas-key">
        <span>
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#265e62] dark:bg-[#6ec6c9]" />
          {uiI18n.t("productionFlowStatusCompleted", { ns: "directorNext" })}
        </span>
        <span>
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#b25139] dark:bg-[#eda88b]" />
          {uiI18n.t("productionFlowStatusRunning", { ns: "directorNext" })} / {uiI18n.t("productionFlowStatusAttention", { ns: "directorNext" })}
        </span>
        <span>
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#c47a16] dark:bg-[#f5b942]" />
          {uiI18n.t("productionFlowStatusWaitingGate", { ns: "directorNext" })}
        </span>
        <span>
          <i className="inline-block h-2.5 w-2.5 rounded-full border border-foreground/30" />
          {uiI18n.t("productionFlowStatusPending", { ns: "directorNext" })}
        </span>
        <span className="ml-auto text-[11px] opacity-80">
          {uiI18n.t("flowDragToPanSelectAStepOrPrompt", { ns: "promptWorkbench" })}
        </span>
      </footer>
    </div>
  );
}
