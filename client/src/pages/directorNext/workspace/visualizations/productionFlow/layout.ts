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
  hasWaitingGate: boolean;
  hasAttention: boolean;
  allDone: boolean;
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

export function isStepDone(state: ProductionFlowNodeState | undefined): boolean {
  return state?.status === "completed" || state?.status === "attention" || state?.status === "skipped";
}

function isStepActive(state: ProductionFlowNodeState | undefined): boolean {
  return state?.status === "running" || state?.status === "waiting_gate";
}

function resolveEdgeAppearance(
  sourceState: ProductionFlowNodeState | undefined,
  targetState: ProductionFlowNodeState | undefined,
  branch: boolean,
): { className: string; animated: boolean; markerColor: string } {
  if (isStepActive(targetState)) {
    return {
      className: targetState?.status === "waiting_gate" ? "pf-edge pf-edge-gate" : "pf-edge pf-edge-active",
      animated: true,
      markerColor: targetState?.status === "waiting_gate" ? "var(--pf-gate)" : "var(--pf-active)",
    };
  }
  if (isStepDone(sourceState) && isStepDone(targetState)) {
    return {
      className: branch ? "pf-edge pf-edge-done pf-edge-branch" : "pf-edge pf-edge-done",
      animated: false,
      markerColor: "var(--pf-done)",
    };
  }
  if (isStepDone(sourceState) && !branch) {
    return {
      className: "pf-edge pf-edge-frontier",
      animated: false,
      markerColor: "var(--pf-active)",
    };
  }
  return {
    className: branch ? "pf-edge pf-edge-pending pf-edge-branch" : "pf-edge pf-edge-pending",
    animated: false,
    markerColor: "var(--pf-pending-stroke)",
  };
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
    // Horizontal stage-by-stage production tracks (left -> right progression per stage, top -> bottom stages).
    const stageBadgeWidth = 176;
    const stageBadgeGap = 28;
    const stepWidth = 216;
    const stepHeight = 86;
    const stepGapX = 42;
    const branchWidth = 198;
    const branchHeight = 72;
    const branchGapY = 26;
    const baseRowGapY = 44;
    const trackStartX = stageBadgeWidth + stageBadgeGap;

    let cursorY = 0;

    stages.forEach((stage, stageIndex) => {
      const stageId = stage.id as ProductionFlowStageId;
      const mainStates = stage.main.map(step => nodeMap[step.id] ?? fallbackNodeState(step.id, stageId));
      const doneCount = mainStates.filter(isStepDone).length;
      const hasActive = mainStates.some(s => s.status === "running");
      const hasWaitingGate = mainStates.some(s => s.status === "waiting_gate");
      const hasAttention = mainStates.some(s => s.status === "attention" || s.status === "paused");
      const allDone = doneCount === stage.main.length;

      nodes.push({
        id: `stage-header-${stage.id}`,
        type: "stageHeader",
        position: { x: 0, y: cursorY },
        width: stageBadgeWidth,
        height: stepHeight,
        selectable: false,
        draggable: false,
        focusable: false,
        data: {
          stage,
          order: stageIndex,
          doneCount,
          totalCount: stage.main.length,
          hasActive,
          hasWaitingGate,
          hasAttention,
          allDone,
          onFocusStage,
        },
      });

      const stepXById = new Map<string, number>();

      stage.main.forEach((step, idx) => {
        const x = trackStartX + idx * (stepWidth + stepGapX);
        stepXById.set(step.id, x);
        const state = mainStates[idx];
        nodes.push({
          id: step.id,
          type: "liveStep",
          position: { x, y: cursorY },
          width: stepWidth,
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
            onSelect: onSelectStep,
          },
        });
        if (idx > 0) {
          const prev = stage.main[idx - 1];
          const prevState = mainStates[idx - 1];
          const appearance = resolveEdgeAppearance(prevState, state, false);
          edges.push({
            id: `e-main-${prev.id}-${step.id}`,
            source: prev.id,
            target: step.id,
            sourceHandle: "right-out",
            targetHandle: "left-in",
            type: "straight",
            animated: appearance.animated,
            className: appearance.className,
            markerEnd: { type: MarkerType.ArrowClosed, width: 13, height: 13, color: appearance.markerColor },
          });
        }
      });

      // Vertical stage-to-stage spine link on the stage badges
      if (stageIndex > 0) {
        const prevStage = stages[stageIndex - 1];
        const prevLastState = nodeMap[prevStage.main[prevStage.main.length - 1].id];
        const firstState = mainStates[0];
        const appearance = resolveEdgeAppearance(prevLastState, firstState, false);
        edges.push({
          id: `e-stage-handoff-${prevStage.id}-${stage.id}`,
          source: `stage-header-${prevStage.id}`,
          target: `stage-header-${stage.id}`,
          sourceHandle: "stage-bottom",
          targetHandle: "stage-top",
          type: "straight",
          animated: appearance.animated,
          className: `${appearance.className} pf-edge-stage-rail`,
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: appearance.markerColor },
        });
      }

      let rowBottom = cursorY + stepHeight;

      if (showBranches && stage.branches?.length) {
        const laneBottomByX = new Map<number, number>();
        for (const branch of stage.branches) {
          const fromX = stepXById.get(branch.from) ?? trackStartX;
          const branchY = laneBottomByX.get(fromX) ?? (cursorY + stepHeight + branchGapY);
          const parentState = nodeMap[branch.from];
          branch.steps.forEach((step, idx) => {
            const x = fromX + idx * (branchWidth + 28);
            const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
            nodes.push({
              id: step.id,
              type: "liveStep",
              position: { x, y: branchY },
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
                onSelect: onSelectStep,
              },
            });
            if (idx === 0) {
              const appearance = resolveEdgeAppearance(parentState, state, true);
              edges.push({
                id: `e-branch-${branch.from}-${step.id}`,
                source: branch.from,
                target: step.id,
                sourceHandle: "bottom-out",
                targetHandle: "top-in",
                type: "smoothstep",
                animated: appearance.animated,
                className: appearance.className,
                markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10, color: appearance.markerColor },
              });
            } else {
              const prev = branch.steps[idx - 1];
              const appearance = resolveEdgeAppearance(nodeMap[prev.id], state, true);
              edges.push({
                id: `e-branch-${prev.id}-${step.id}`,
                source: prev.id,
                target: step.id,
                sourceHandle: "right-out",
                targetHandle: "left-in",
                type: "straight",
                animated: appearance.animated,
                className: appearance.className,
                markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10, color: appearance.markerColor },
              });
            }
            const nextY = branchY + branchHeight + 16;
            laneBottomByX.set(x, Math.max(laneBottomByX.get(x) ?? nextY, nextY));
            rowBottom = Math.max(rowBottom, branchY + branchHeight);
          });
          laneBottomByX.set(fromX, branchY + branchHeight + 16);
        }
      }

      cursorY = rowBottom + baseRowGapY;
    });

    return { nodes, edges };
  }

  // Focused single-stage view: spacious horizontal main production spine + branches directly below
  const stage = stages.find(item => item.id === scope) ?? stages[0];
  const stageId = stage.id as ProductionFlowStageId;
  const mainWidth = 236;
  const mainHeight = 96;
  const mainGapX = 54;
  const branchWidth = 220;
  const branchHeight = 80;
  const branchOffsetY = mainHeight + 60;
  const branchRowGap = 20;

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
        onSelect: onSelectStep,
      },
    });
    if (idx > 0) {
      const prev = stage.main[idx - 1];
      const appearance = resolveEdgeAppearance(nodeMap[prev.id], state, false);
      edges.push({
        id: `e-stage-main-${prev.id}-${step.id}`,
        source: prev.id,
        target: step.id,
        sourceHandle: "right-out",
        targetHandle: "left-in",
        type: "straight",
        animated: appearance.animated,
        className: appearance.className,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: appearance.markerColor },
      });
    }
  });

  const branches = stage.branches ?? [];
  const laneBottomByColumn = new Map<number, number>();

  branches.forEach(branch => {
    const fromX = mainXById.get(branch.from) ?? 0;
    const parentState = nodeMap[branch.from];
    const y = laneBottomByColumn.get(fromX) ?? branchOffsetY;
    branch.steps.forEach((step, idx) => {
      const state = nodeMap[step.id] ?? fallbackNodeState(step.id, stageId);
      const x = fromX + idx * (branchWidth + 36);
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
          onSelect: onSelectStep,
        },
      });
      if (idx === 0) {
        const appearance = resolveEdgeAppearance(parentState, state, true);
        edges.push({
          id: `e-stage-branch-${branch.from}-${step.id}`,
          source: branch.from,
          target: step.id,
          sourceHandle: "bottom-out",
          targetHandle: "top-in",
          type: "smoothstep",
          animated: appearance.animated,
          className: appearance.className,
          markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: appearance.markerColor },
        });
      } else {
        const prev = branch.steps[idx - 1];
        const appearance = resolveEdgeAppearance(nodeMap[prev.id], state, true);
        edges.push({
          id: `e-stage-branch-${prev.id}-${step.id}`,
          source: prev.id,
          target: step.id,
          sourceHandle: "right-out",
          targetHandle: "left-in",
          type: "straight",
          animated: appearance.animated,
          className: appearance.className,
          markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: appearance.markerColor },
        });
      }
      const nextLaneY = y + branchHeight + branchRowGap;
      laneBottomByColumn.set(x, Math.max(laneBottomByColumn.get(x) ?? branchOffsetY, nextLaneY));
    });
    if (branch.join && mainXById.has(branch.join)) {
      const last = branch.steps[branch.steps.length - 1];
      const appearance = resolveEdgeAppearance(nodeMap[last.id], nodeMap[branch.join], true);
      edges.push({
        id: `e-stage-join-${last.id}-${branch.join}`,
        source: last.id,
        target: branch.join,
        sourceHandle: "top-out",
        targetHandle: "bottom-in",
        type: "smoothstep",
        className: appearance.className,
        markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: appearance.markerColor },
      });
    }
    laneBottomByColumn.set(fromX, y + branchHeight + branchRowGap);
  });

  return { nodes, edges };
}
