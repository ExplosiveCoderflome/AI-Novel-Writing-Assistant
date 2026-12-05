import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type {
  DirectorProductionFlowProjection,
  ProductionFlowNodeState,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { stages, type FlowStage, type Step } from "@/pages/promptWorkbench/creationFlow/flowDefinition";
import {
  coverHeight,
  layoutBookMap,
  sideWidth,
  spineX,
  stepHeight,
  stepWidth,
  type BookMapCover,
  type BookMapLink,
  type BookMapStation,
  type Point,
} from "@/pages/promptWorkbench/creationFlow/overview/bookMapLayout";

export { spineX };
export type ProductionFlowScope = "overview" | ProductionFlowStageId;

export interface StageCoverNodeData extends Record<string, unknown> {
  cover: BookMapCover;
  doneCount: number;
  totalCount: number;
  hasActive: boolean;
  hasWaitingGate: boolean;
  hasAttention: boolean;
  allDone: boolean;
  lit: boolean;
  onFocusStage: (stageId: ProductionFlowStageId) => void;
}

export interface BookStationNodeData extends Record<string, unknown> {
  station: BookMapStation;
  order: number;
  ports: string;
  state: ProductionFlowNodeState;
  selected: boolean;
  illustrated: boolean;
  onSelect: (stepId: string) => void;
}

export interface AtlasRouteEdgeData extends Record<string, unknown> {
  link: BookMapLink;
  stage: string;
  progress: "done" | "active" | "gate" | "attention" | "pending";
}

export type StageCoverNode = Node<StageCoverNodeData, "cover">;
export type BookStationNode = Node<BookStationNodeData, "station">;
export type ProductionFlowGraphNode = StageCoverNode | BookStationNode;
export type AtlasRouteEdge = Edge<AtlasRouteEdgeData, "route">;

export function fallbackNodeState(stepId: string, stageId: ProductionFlowStageId): ProductionFlowNodeState {
  return {
    stepId,
    stageId,
    status: "pending",
    statusReason: null,
    artifactType: null,
    artifactStatus: null,
    protectedUserContent: false,
    reviewRoute: null,
    outputSummary: null,
    invocationCount: 0,
    totalTokens: 0,
    totalDurationMs: 0,
    latestInvocation: null,
    recentInvocations: [],
  };
}

export function isStepDone(state: ProductionFlowNodeState | undefined): boolean {
  return state?.status === "completed" || state?.status === "attention" || state?.status === "skipped";
}

function edgeProgress(
  sourceState: ProductionFlowNodeState | undefined,
  targetState: ProductionFlowNodeState | undefined,
  kind: BookMapLink["kind"],
): AtlasRouteEdgeData["progress"] {
  if (kind === "return") return isStepDone(sourceState) ? "done" : "pending";
  if (targetState?.status === "running") return "active";
  if (targetState?.status === "waiting_gate") return "gate";
  if (targetState?.status === "attention") return "attention";
  if (isStepDone(sourceState) && isStepDone(targetState)) return "done";
  return "pending";
}

export function roundedRoute(points: Point[]): string {
  const unique = points.filter((p, i) => !i || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  if (!unique.length) return "";
  let path = `M ${unique[0].x} ${unique[0].y}`;
  for (let i = 1; i < unique.length - 1; i++) {
    const prev = unique[i - 1];
    const turn = unique[i];
    const next = unique[i + 1];
    const before = Math.hypot(turn.x - prev.x, turn.y - prev.y);
    const after = Math.hypot(next.x - turn.x, next.y - turn.y);
    if (!before || !after) continue;
    const radius = Math.min(8, before / 2, after / 2);
    path += ` L ${turn.x + ((prev.x - turn.x) * radius) / before} ${turn.y + ((prev.y - turn.y) * radius) / before}`;
    path += ` Q ${turn.x} ${turn.y} ${turn.x + ((next.x - turn.x) * radius) / after} ${turn.y + ((next.y - turn.y) * radius) / after}`;
  }
  const end = unique[unique.length - 1];
  return `${path} L ${end.x} ${end.y}`;
}

export function buildProductionFlowGraph(params: {
  projection: DirectorProductionFlowProjection | null;
  scope: ProductionFlowScope;
  showBranches: boolean;
  selectedStepId: string | null;
  onSelectStep: (stepId: string) => void;
  onFocusStage: (stageId: ProductionFlowStageId) => void;
}): { nodes: ProductionFlowGraphNode[]; edges: AtlasRouteEdge[] } {
  const { projection, scope, showBranches, selectedStepId, onSelectStep, onFocusStage } = params;
  const nodeMap = projection?.nodes ?? {};

  if (scope === "overview") {
    const layout = layoutBookMap(stages, showBranches);
    const byId = new Map(layout.stations.map(station => [station.step.id, station]));
    const ports = new Map(layout.stations.map(station => [station.step.id, new Set<string>()]));
    for (const link of layout.links) {
      ports.get(link.source)?.add(link.sourceHandle);
      ports.get(link.target)?.add(link.targetHandle);
    }

    const activeStageId = selectedStepId
      ? byId.get(selectedStepId)?.stage.id ?? projection?.activeStageId ?? null
      : projection?.activeStageId ?? null;

    const coverNodes: StageCoverNode[] = layout.covers.map(cover => {
      const stageId = cover.stage.id as ProductionFlowStageId;
      const states = cover.stage.main.map(step => nodeMap[step.id] ?? fallbackNodeState(step.id, stageId));
      const doneCount = states.filter(isStepDone).length;
      const hasActive = states.some(item => item.status === "running");
      const hasWaitingGate = states.some(item => item.status === "waiting_gate");
      const hasAttention = states.some(item => item.status === "attention" || item.status === "paused");
      return {
        id: `stage-${cover.stage.id}`,
        type: "cover",
        position: { x: cover.x, y: 0 },
        width: cover.width,
        height: coverHeight,
        selectable: false,
        draggable: false,
        focusable: false,
        data: {
          cover,
          doneCount,
          totalCount: cover.stage.main.length,
          hasActive,
          hasWaitingGate,
          hasAttention,
          allDone: doneCount === cover.stage.main.length,
          lit: activeStageId === cover.stage.id || hasActive || hasWaitingGate,
          onFocusStage,
        },
      };
    });

    const stepOrderById = new Map<string, number>();
    for (const stage of stages) {
      stage.main.forEach((step, idx) => stepOrderById.set(step.id, idx));
      for (const branch of stage.branches ?? []) {
        branch.steps.forEach((step, idx) => stepOrderById.set(step.id, idx));
      }
    }

    const stationNodes: BookStationNode[] = layout.stations.map(station => {
      const stageId = station.stage.id as ProductionFlowStageId;
      const state = nodeMap[station.step.id] ?? fallbackNodeState(station.step.id, stageId);
      return {
        id: station.step.id,
        type: "station",
        position: { x: station.x, y: station.y },
        width: station.side ? sideWidth : stepWidth,
        height: stepHeight,
        draggable: false,
        focusable: false,
        data: {
          station,
          order: stepOrderById.get(station.step.id) ?? 0,
          ports: [...(ports.get(station.step.id) ?? [])].join(" "),
          state,
          selected: selectedStepId === station.step.id,
          illustrated: false,
          onSelect: onSelectStep,
        },
      };
    });

    const edges: AtlasRouteEdge[] = layout.links.map(link => {
      const source = byId.get(link.source)!;
      const sourceState = nodeMap[link.source];
      const targetState = nodeMap[link.target];
      const progress = edgeProgress(sourceState, targetState, link.kind);
      return {
        id: `${link.source}-${link.target}`,
        source: link.source,
        target: link.target,
        sourceHandle: link.sourceHandle,
        targetHandle: link.targetHandle,
        type: "route",
        animated: progress === "active" || progress === "gate",
        className: `pf-atlas-link pf-atlas-link-${link.kind} pf-link-${progress}`,
        data: { link, stage: source.stage.id, progress },
        markerEnd: { type: MarkerType.ArrowClosed, width: 9, height: 9, color: "context-stroke" },
      };
    });

    return { nodes: [...coverNodes, ...stationNodes], edges };
  }

  // Focused single-stage illustrated view (matching Prompt Workbench FlowCanvas aesthetic)
  const stage: FlowStage = stages.find(item => item.id === scope) ?? stages[0];
  const stageId = stage.id as ProductionFlowStageId;
  const mainWidth = 196;
  const mainHeight = 166;
  const mainGapX = 44;
  const branchWidth = 190;
  const branchHeight = 56;
  const branchTop = mainHeight + 54;
  const branchGapY = 16;

  const nodes: BookStationNode[] = [];
  const edges: AtlasRouteEdge[] = [];
  const mainX = new Map<string, number>();

  stage.main.forEach((step: Step, idx: number) => {
    const x = idx * (mainWidth + mainGapX);
    mainX.set(step.id, x);
    const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
    nodes.push({
      id: step.id,
      type: "station",
      position: { x, y: 0 },
      width: mainWidth,
      height: mainHeight,
      draggable: false,
      focusable: false,
      data: {
        station: { step, stage, x, y: 0, side: false },
        order: idx,
        ports: "",
        state,
        selected: selectedStepId === step.id,
        illustrated: true,
        onSelect: onSelectStep,
      },
    });
    if (idx > 0) {
      const prev = stage.main[idx - 1];
      const progress = edgeProgress(nodeMap[prev.id], state, "main");
      const link: BookMapLink = {
        source: prev.id,
        target: step.id,
        sourceHandle: "right-out",
        targetHandle: "left-in",
        kind: "main",
        bends: [],
      };
      edges.push({
        id: `stage-${prev.id}-${step.id}`,
        source: prev.id,
        target: step.id,
        sourceHandle: "right-out",
        targetHandle: "left-in",
        type: "route",
        animated: progress === "active" || progress === "gate",
        className: `pf-atlas-link pf-atlas-link-main pf-link-${progress}`,
        data: { link, stage: stage.id, progress },
        markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10, color: "context-stroke" },
      });
    }
  });

  const colBottom = new Map<number, number>();
  for (const branch of stage.branches ?? []) {
    const fromX = mainX.get(branch.from) ?? 0;
    const y = colBottom.get(fromX) ?? branchTop;
    branch.steps.forEach((step, idx) => {
      const x = fromX + idx * (branchWidth + 30);
      const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
      nodes.push({
        id: step.id,
        type: "station",
        position: { x, y },
        width: branchWidth,
        height: branchHeight,
        draggable: false,
        focusable: false,
        data: {
          station: { step, stage, x, y, side: true, condition: idx === 0 ? branch.label : undefined },
          order: idx,
          ports: idx === 0 ? "top-in" : "left-in",
          state,
          selected: selectedStepId === step.id,
          illustrated: false,
          onSelect: onSelectStep,
        },
      });
      const sourceId = idx === 0 ? branch.from : branch.steps[idx - 1].id;
      const progress = edgeProgress(nodeMap[sourceId], state, "branch");
      const link: BookMapLink = {
        source: sourceId,
        target: step.id,
        sourceHandle: idx === 0 ? "bottom-out" : "right-out",
        targetHandle: idx === 0 ? "top-in" : "left-in",
        kind: "branch",
        bends: [],
      };
      edges.push({
        id: `stage-branch-${sourceId}-${step.id}`,
        source: sourceId,
        target: step.id,
        sourceHandle: link.sourceHandle,
        targetHandle: link.targetHandle,
        type: "route",
        animated: progress === "active" || progress === "gate",
        className: `pf-atlas-link pf-atlas-link-branch pf-link-${progress}`,
        data: { link, stage: stage.id, progress },
        markerEnd: { type: MarkerType.ArrowClosed, width: 9, height: 9, color: "context-stroke" },
      });
      colBottom.set(x, Math.max(colBottom.get(x) ?? y + branchHeight + branchGapY, y + branchHeight + branchGapY));
    });
    colBottom.set(fromX, y + branchHeight + branchGapY);
  }

  return { nodes, edges };
}
