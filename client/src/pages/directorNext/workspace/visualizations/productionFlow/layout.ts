import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type {
  DirectorProductionFlowProjection,
  ProductionFlowNodeState,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { stages, type FlowStage, type Step } from "@/pages/promptWorkbench/creationFlow/flowDefinition";

export type ProductionFlowScope = "overview" | ProductionFlowStageId;

export interface StageHeaderNodeData extends Record<string, unknown> {
  stage: FlowStage;
  order: number;
  doneCount: number;
  totalCount: number;
  hasActive: boolean;
  hasAttention: boolean;
  onFocusStage: (stageId: ProductionFlowStageId) => void;
}

export interface LiveStepNodeData extends Record<string, unknown> {
  step: Step;
  stage: FlowStage;
  order: number;
  branchLabel?: string;
  isBranch: boolean;
  state: ProductionFlowNodeState;
  selected: boolean;
  horizontal: boolean;
  onSelect: (stepId: string) => void;
}

export type StageHeaderNode = Node<StageHeaderNodeData, "stageHeader">;
export type LiveStepNode = Node<LiveStepNodeData, "liveStep">;
export type ProductionFlowGraphNode = StageHeaderNode | LiveStepNode;

function fallbackNodeState(stepId: string, stageId: ProductionFlowStageId): ProductionFlowNodeState {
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

function isStepDone(state: ProductionFlowNodeState | undefined): boolean {
  return state?.status === "completed" || state?.status === "attention" || state?.status === "skipped";
}

function edgeStyle(active: boolean, branch: boolean): { className: string; animated: boolean } {
  if (active) return { className: "pf-edge pf-edge-active", animated: true };
  if (branch) return { className: "pf-edge pf-edge-branch", animated: false };
  return { className: "pf-edge pf-edge-main", animated: false };
}

export function buildProductionFlowGraph(params: {
  projection: DirectorProductionFlowProjection | null;
  scope: ProductionFlowScope;
  showBranches: boolean;
  selectedStepId: string | null;
  onSelectStep: (stepId: string) => void;
  onFocusStage: (stageId: ProductionFlowStageId) => void;
}): { nodes: ProductionFlowGraphNode[]; edges: Edge[] } {
  const { projection, scope, showBranches, selectedStepId, onSelectStep, onFocusStage } = params;
  const nodeMap = projection?.nodes ?? {};
  const nodes: ProductionFlowGraphNode[] = [];
  const edges: Edge[] = [];

  if (scope === "overview") {
    const colWidth = 228;
    const branchColWidth = 196;
    const branchGap = 36;
    const stageGap = 52;
    const headerHeight = 64;
    const stepHeight = 82;
    const stepGapY = 26;
    const startY = headerHeight + 22;

    let cursorX = 0;
    const stageLastMainId: string[] = [];

    stages.forEach((stage, stageIndex) => {
      const stageId = stage.id as ProductionFlowStageId;
      const branches = showBranches ? (stage.branches ?? []) : [];
      const hasBranches = branches.length > 0;
      const stageWidth = colWidth + (hasBranches ? branchGap + branchColWidth : 0);

      const mainStates = stage.main.map(step => nodeMap[step.id] ?? fallbackNodeState(step.id, stageId));
      const doneCount = mainStates.filter(isStepDone).length;
      const hasActive = mainStates.some(s => s.status === "running" || s.status === "waiting_gate");
      const hasAttention = mainStates.some(s => s.status === "attention" || s.status === "paused");

      nodes.push({
        id: `stage-header-${stage.id}`,
        type: "stageHeader",
        position: { x: cursorX, y: 0 },
        width: stageWidth,
        height: headerHeight,
        selectable: false,
        draggable: false,
        focusable: false,
        data: {
          stage,
          order: stageIndex,
          doneCount,
          totalCount: stage.main.length,
          hasActive,
          hasAttention,
          onFocusStage,
        },
      });

      const stepPositions = new Map<string, number>();

      stage.main.forEach((step, idx) => {
        const y = startY + idx * (stepHeight + stepGapY);
        stepPositions.set(step.id, y);
        const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
        nodes.push({
          id: step.id,
          type: "liveStep",
          position: { x: cursorX, y },
          width: colWidth,
          height: stepHeight,
          draggable: false,
          focusable: false,
          data: {
            step,
            stage,
            order: idx,
            isBranch: false,
            state,
            selected: selectedStepId === step.id,
            horizontal: false,
            onSelect: onSelectStep,
          },
        });
        if (idx > 0) {
          const prev = stage.main[idx - 1];
          const isRunning = state.status === "running" || state.status === "waiting_gate";
          const style = edgeStyle(isRunning, false);
          edges.push({
            id: `e-main-${prev.id}-${step.id}`,
            source: prev.id,
            target: step.id,
            sourceHandle: "bottom-out",
            targetHandle: "top-in",
            type: "smoothstep",
            animated: style.animated,
            className: style.className,
            markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
          });
        }
      });

      if (stageIndex > 0) {
        const prevStageLast = stageLastMainId[stageIndex - 1];
        const firstStep = stage.main[0];
        const firstState = nodeMap[firstStep.id];
        const style = edgeStyle(firstState?.status === "running" || firstState?.status === "waiting_gate", false);
        edges.push({
          id: `e-handoff-${prevStageLast}-${firstStep.id}`,
          source: prevStageLast,
          target: firstStep.id,
          sourceHandle: "right-out",
          targetHandle: "left-in",
          type: "smoothstep",
          animated: style.animated,
          className: `${style.className} pf-edge-handoff`,
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
        });
      }
      stageLastMainId.push(stage.main[stage.main.length - 1].id);

      if (hasBranches) {
        let nextBranchY = startY;
        const branchX = cursorX + colWidth + branchGap;
        for (const branch of branches) {
          const fromY = stepPositions.get(branch.from) ?? startY;
          let y = Math.max(fromY, nextBranchY);
          branch.steps.forEach((step, idx) => {
            const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
            nodes.push({
              id: step.id,
              type: "liveStep",
              position: { x: branchX, y },
              width: branchColWidth,
              height: stepHeight - 8,
              draggable: false,
              focusable: false,
              data: {
                step,
                stage,
                order: idx,
                branchLabel: idx === 0 ? branch.label : undefined,
                isBranch: true,
                state,
                selected: selectedStepId === step.id,
                horizontal: false,
                onSelect: onSelectStep,
              },
            });
            if (idx === 0) {
              const style = edgeStyle(state.status === "running" || state.status === "waiting_gate", true);
              edges.push({
                id: `e-branch-${branch.from}-${step.id}`,
                source: branch.from,
                target: step.id,
                sourceHandle: "right-out",
                targetHandle: "left-in",
                type: "smoothstep",
                animated: style.animated,
                className: style.className,
                markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10 },
              });
            } else {
              const prev = branch.steps[idx - 1];
              const style = edgeStyle(state.status === "running", true);
              edges.push({
                id: `e-branch-${prev.id}-${step.id}`,
                source: prev.id,
                target: step.id,
                sourceHandle: "bottom-out",
                targetHandle: "top-in",
                type: "smoothstep",
                animated: style.animated,
                className: style.className,
                markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10 },
              });
            }
            y += stepHeight + 16;
          });
          nextBranchY = y;
        }
      }

      cursorX += stageWidth + stageGap;
    });

    return { nodes, edges };
  }

  // Focused single-stage view: horizontal main spine + visible branches underneath
  const stage = stages.find(item => item.id === scope) ?? stages[0];
  const stageId = stage.id as ProductionFlowStageId;
  const mainWidth = 224;
  const mainHeight = 96;
  const mainGapX = 48;
  const branchWidth = 212;
  const branchHeight = 82;
  const branchOffsetY = mainHeight + 56;
  const branchRowGap = 18;

  const mainXById = new Map<string, number>();

  stage.main.forEach((step, idx) => {
    const x = idx * (mainWidth + mainGapX);
    mainXById.set(step.id, x);
    const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
    nodes.push({
      id: step.id,
      type: "liveStep",
      position: { x, y: 0 },
      width: mainWidth,
      height: mainHeight,
      draggable: false,
      focusable: false,
      data: {
        step,
        stage,
        order: idx,
        isBranch: false,
        state,
        selected: selectedStepId === step.id,
        horizontal: true,
        onSelect: onSelectStep,
      },
    });
    if (idx > 0) {
      const prev = stage.main[idx - 1];
      const style = edgeStyle(state.status === "running" || state.status === "waiting_gate", false);
      edges.push({
        id: `e-stage-main-${prev.id}-${step.id}`,
        source: prev.id,
        target: step.id,
        sourceHandle: "right-out",
        targetHandle: "left-in",
        type: "smoothstep",
        animated: style.animated,
        className: style.className,
        markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
      });
    }
  });

  const branches = stage.branches ?? [];
  const laneBottomByColumn = new Map<number, number>();

  branches.forEach(branch => {
    const fromX = mainXById.get(branch.from) ?? 0;
    let y = laneBottomByColumn.get(fromX) ?? branchOffsetY;
    branch.steps.forEach((step, idx) => {
      const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
      const x = fromX + idx * (branchWidth + 32);
      nodes.push({
        id: step.id,
        type: "liveStep",
        position: { x, y },
        width: branchWidth,
        height: branchHeight,
        draggable: false,
        focusable: false,
        data: {
          step,
          stage,
          order: idx,
          branchLabel: idx === 0 ? branch.label : undefined,
          isBranch: true,
          state,
          selected: selectedStepId === step.id,
          horizontal: true,
          onSelect: onSelectStep,
        },
      });
      if (idx === 0) {
        const style = edgeStyle(state.status === "running" || state.status === "waiting_gate", true);
        edges.push({
          id: `e-stage-branch-${branch.from}-${step.id}`,
          source: branch.from,
          target: step.id,
          sourceHandle: "bottom-out",
          targetHandle: "top-in",
          type: "smoothstep",
          animated: style.animated,
          className: style.className,
          markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10 },
        });
      } else {
        const prev = branch.steps[idx - 1];
        const style = edgeStyle(state.status === "running", true);
        edges.push({
          id: `e-stage-branch-${prev.id}-${step.id}`,
          source: prev.id,
          target: step.id,
          sourceHandle: "right-out",
          targetHandle: "left-in",
          type: "smoothstep",
          animated: style.animated,
          className: style.className,
          markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10 },
        });
      }
      const nextLaneY = y + branchHeight + branchRowGap;
      laneBottomByColumn.set(x, Math.max(laneBottomByColumn.get(x) ?? branchOffsetY, nextLaneY));
    });
    if (branch.join && mainXById.has(branch.join)) {
      const last = branch.steps[branch.steps.length - 1];
      edges.push({
        id: `e-stage-join-${last.id}-${branch.join}`,
        source: last.id,
        target: branch.join,
        sourceHandle: "top-out",
        targetHandle: "bottom-in",
        type: "smoothstep",
        className: "pf-edge pf-edge-branch",
        markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10 },
      });
    }
    laneBottomByColumn.set(fromX, y + branchHeight + branchRowGap);
  });

  return { nodes, edges };
}
