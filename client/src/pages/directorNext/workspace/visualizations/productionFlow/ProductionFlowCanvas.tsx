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
  Check,
  Clock,
  FileCode2,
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
        badgeClass: "bg-emerald-600/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
        medallionClass: "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950",
        Icon: Check,
        iconClass: "size-3.5 stroke-[2.5]",
      };
    case "running":
      return {
        label: uiI18n.t("productionFlowStatusRunning", { ns: "directorNext" }),
        badgeClass: "bg-primary text-primary-foreground",
        medallionClass: "bg-primary text-primary-foreground",
        Icon: Loader2,
        iconClass: "size-3.5 animate-spin",
      };
    case "waiting_gate":
      return {
        label: uiI18n.t("productionFlowStatusWaitingGate", { ns: "directorNext" }),
        badgeClass: "bg-amber-500 text-white dark:text-amber-950",
        medallionClass: "bg-amber-500 text-white dark:text-amber-950",
        Icon: Clock,
        iconClass: "size-3.5 stroke-[2.25]",
      };
    case "attention":
      return {
        label: uiI18n.t("productionFlowStatusAttention", { ns: "directorNext" }),
        badgeClass: "bg-orange-500/20 text-orange-700 dark:text-orange-300",
        medallionClass: "bg-orange-500 text-white dark:text-orange-950",
        Icon: AlertTriangle,
        iconClass: "size-3.5",
      };
    case "paused":
      return {
        label: uiI18n.t("productionFlowStatusPaused", { ns: "directorNext" }),
        badgeClass: "bg-amber-500/20 text-amber-800 dark:text-amber-300",
        medallionClass: "bg-amber-500/80 text-white dark:text-amber-950",
        Icon: Pause,
        iconClass: "size-3",
      };
    case "skipped":
      return {
        label: uiI18n.t("productionFlowStatusSkipped", { ns: "directorNext" }),
        badgeClass: "bg-muted text-muted-foreground",
        medallionClass: "bg-muted text-muted-foreground",
        Icon: SkipForward,
        iconClass: "size-3",
      };
    default:
      return {
        label: uiI18n.t("productionFlowStatusPending", { ns: "directorNext" }),
        badgeClass: "bg-muted/80 text-muted-foreground",
        medallionClass: "border border-border bg-background text-muted-foreground",
        Icon: null,
        iconClass: "",
      };
  }
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

function StageHeaderNodeView({ data }: NodeProps<StageHeaderNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { stage, order, doneCount, totalCount, hasActive, hasWaitingGate, hasAttention, allDone, onFocusStage } = data;
  const stageId = stage.id as ProductionFlowStageId;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div className="pf-stage-ribbon relative h-full w-full" data-stage={stage.id}>
      <Handle type="target" id="stage-top" position={Position.Top} />
      <Handle type="source" id="stage-bottom" position={Position.Bottom} />

      <button
        type="button"
        onClick={() => onFocusStage(stageId)}
        className={`nodrag nopan group flex h-full w-full flex-col justify-between rounded-xl px-3.5 py-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          hasActive
            ? "bg-primary/14 ring-1 ring-primary/50"
            : hasWaitingGate
              ? "bg-amber-500/14 ring-1 ring-amber-500/50"
              : allDone
                ? "bg-emerald-500/10 ring-1 ring-emerald-600/25"
                : "bg-background/90 hover:bg-background"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ${
                allDone
                  ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950"
                  : hasActive
                    ? "bg-primary text-primary-foreground"
                    : hasWaitingGate
                      ? "bg-amber-500 text-white dark:text-amber-950"
                      : "bg-muted text-foreground/75"
              }`}
            >
              {allDone ? <Check className="size-3 stroke-[2.75]" aria-hidden="true" /> : order + 1}
            </span>
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {flowStageText(stage)}
            </span>
          </div>
          <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden="true" />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] tabular-nums">
            <span className={hasActive ? "font-medium text-primary" : hasWaitingGate ? "font-medium text-amber-700 dark:text-amber-300" : hasAttention ? "font-medium text-orange-600 dark:text-orange-300" : "text-muted-foreground"}>
              {hasActive
                ? uiI18n.t("productionFlowStatusRunning", { ns: "directorNext" })
                : hasWaitingGate
                  ? uiI18n.t("productionFlowStatusWaitingGate", { ns: "directorNext" })
                  : uiI18n.t("productionFlowStageProgress", { ns: "directorNext", done: doneCount, total: totalCount })}
            </span>
            <span className="font-semibold text-foreground/80">{pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                allDone
                  ? "bg-emerald-600 dark:bg-emerald-500"
                  : hasWaitingGate
                    ? "bg-amber-500"
                    : hasActive
                      ? "bg-primary"
                      : "bg-foreground/40"
              }`}
              style={{ width: `${Math.max(pct, hasActive ? 18 : 0)}%` }}
            />
          </div>
        </div>
      </button>
    </div>
  );
}

function LiveStepNodeView({ data }: NodeProps<LiveStepNode>) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const { step, order, branchLabel, isBranch, state, selected, onSelect } = data;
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
        data-status={state.status}
        data-selected={selected ? "true" : "false"}
        onClick={() => onSelect(step.id)}
        className="pf-step-card nodrag nopan flex h-full w-full flex-col justify-between px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <span className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums ${meta.medallionClass}`}>
              {Icon ? <Icon className={meta.iconClass} aria-hidden="true" /> : String(order + 1)}
            </span>
            <div className="min-w-0 flex-1">
              {isBranch && branchLabel ? (
                <span className="mb-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                  <GitBranch className="size-2.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{flowBranchLabel(step.id, branchLabel)}</span>
                </span>
              ) : null}
              <p className="truncate text-[13px] font-semibold leading-snug text-foreground">
                {flowStepText(step)}
              </p>
            </div>
          </div>
          <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${meta.badgeClass}`}>
            {meta.label}
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 pl-7 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate">
            {state.outputSummary || flowStepText(step, "artifact")}
          </span>
          <span className="flex shrink-0 items-center gap-1 tabular-nums">
            {state.invocationCount > 0 ? (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-foreground/85">
                <Sparkles className="size-2.5 text-primary" aria-hidden="true" />
                {state.invocationCount}
                {state.totalTokens > 0 ? ` · ${formatCompactTokens(state.totalTokens)}` : ""}
              </span>
            ) : hasPrompts ? (
              <span className="inline-flex items-center text-muted-foreground/75" title={uiI18n.t("productionFlowHasPromptHint", { ns: "directorNext" })}>
                <FileCode2 className="size-3" aria-hidden="true" />
              </span>
            ) : null}
          </span>
        </div>

        {state.status === "running" ? <span className="pf-running-bar" aria-hidden="true" /> : null}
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
      void fitView({ padding: 0.1, maxZoom: 1.05, duration: 240 });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, scope, showBranches, fitView]);

  useEffect(() => {
    if (!ready || !focusStepRequest) return;
    const node = getNode(focusStepRequest.stepId);
    if (!node) return;
    const cx = node.position.x + (node.width ?? 220) / 2;
    const cy = node.position.y + (node.height ?? 86) / 2;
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
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} color="color-mix(in srgb, var(--foreground) 13%, transparent)" />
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
