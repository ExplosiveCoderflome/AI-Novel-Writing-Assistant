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
  direction: "ltr" | "rtl";
  onFocusStage: (stageId: ProductionFlowStageId) => void;
}

export interface LiveStepNodeData extends Record<string, unknown> {
  step: Step;
  stage: FlowStage;
  order: number;
  branchLabel?: string;
  isBranch: boolean;
  illustrated: boolean;
  state: ProductionFlowNodeState;
  selected: boolean;
  onSelect: (stepId: string) => void;
}

export interface SerpentineEdgeData extends Record<string, unknown> {
  turn?: "right" | "left";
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

const STAGE_MARKER_HEX: Record<string, string> = {
  opening: "#265e62",
  foundation: "#765064",
  volumes: "#855931",
  preparation: "#44617f",
  writing: "#516742",
};

function resolveEdgeAppearance(
  stageId: string,
  sourceState: ProductionFlowNodeState | undefined,
  targetState: ProductionFlowNodeState | undefined,
  branch: boolean,
): { className: string; animated: boolean; markerColor: string } {
  const stageClass = `pf-stage-${stageId}`;
  const stageHex = STAGE_MARKER_HEX[stageId] ?? "#265e62";
  if (targetState?.status === "running") {
    return {
      className: `pf-edge pf-edge-active ${stageClass}`,
      animated: true,
      markerColor: "#c0442a",
    };
  }
  if (targetState?.status === "waiting_gate") {
    return {
      className: `pf-edge pf-edge-gate ${stageClass}`,
      animated: true,
      markerColor: "#c47a16",
    };
  }
  if (targetState?.status === "attention") {
    return {
      className: `pf-edge pf-edge-attention ${stageClass}`,
      animated: false,
      markerColor: "#c0442a",
    };
  }
  if (isStepDone(sourceState) && isStepDone(targetState)) {
    return {
      className: branch ? `pf-edge pf-edge-done pf-edge-branch ${stageClass}` : `pf-edge pf-edge-done ${stageClass}`,
      animated: false,
      markerColor: stageHex,
    };
  }
  if (isStepDone(sourceState) && !branch) {
    return {
      className: `pf-edge pf-edge-frontier ${stageClass}`,
      animated: false,
      markerColor: stageHex,
    };
  }
  return {
    className: branch ? `pf-edge pf-edge-pending pf-edge-branch ${stageClass}` : `pf-edge pf-edge-pending ${stageClass}`,
    animated: false,
    markerColor: "#9ca3af",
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
    // True continuous serpentine river: 5 alternating LTR / RTL stage tracks with sweeping semicircular U-turns.
    const coverWidth = 176;
    const coverHeight = 92;
    const stationWidth = 176;
    const stationHeight = 96;
    const branchWidth = 172;
    const branchHeight = 76;
    const totalRowSpan = 1140; // Right edge of rightmost node across all 5 rows
    const baseRowPitch = 154;

    let cursorY = 12;
    let prevRowEndId: string | null = null;
    let prevRowEndState: ProductionFlowNodeState | undefined;
    let prevRowDirection: "ltr" | "rtl" = "ltr";

    stages.forEach((stage, stageIndex) => {
      const stageId = stage.id as ProductionFlowStageId;
      const direction: "ltr" | "rtl" = stageIndex % 2 === 0 ? "ltr" : "rtl";
      const mainStates = stage.main.map(step => nodeMap[step.id] ?? fallbackNodeState(step.id, stageId));
      const doneCount = mainStates.filter(isStepDone).length;
      const hasActive = mainStates.some(s => s.status === "running");
      const hasWaitingGate = mainStates.some(s => s.status === "waiting_gate");
      const hasAttention = mainStates.some(s => s.status === "attention" || s.status === "paused");
      const allDone = doneCount === stage.main.length;

      // Distribute cover + main steps evenly across totalRowSpan so 4-step and 5-step rows stagger organically.
      const slotCount = stage.main.length + 1;
      const maxStart = totalRowSpan - stationWidth;
      const stepPitch = slotCount > 1 ? maxStart / (slotCount - 1) : 0;
      const slotX = (slotIndex: number) =>
        direction === "ltr"
          ? Math.round(slotIndex * stepPitch)
          : Math.round(maxStart - slotIndex * stepPitch);

      const coverId = `stage-cover-${stage.id}`;
      const coverY = cursorY + Math.round((stationHeight - coverHeight) / 2);

      nodes.push({
        id: coverId,
        type: "stageHeader",
        position: { x: slotX(0), y: coverY },
        width: coverWidth,
        height: coverHeight,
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
          direction,
          onFocusStage,
        },
      });

      // Sweeping semicircular U-turn from previous row's last step into this row's stage cover
      if (prevRowEndId) {
        const turn: "right" | "left" = prevRowDirection === "ltr" ? "right" : "left";
        const appearance = resolveEdgeAppearance(stage.id, prevRowEndState, mainStates[0], false);
        edges.push({
          id: `e-uturn-${prevRowEndId}-${coverId}`,
          source: prevRowEndId,
          target: coverId,
          sourceHandle: turn === "right" ? "right-out" : "left-out",
          targetHandle: turn === "right" ? "right-in" : "left-in",
          type: "serpentine",
          animated: appearance.animated,
          className: `${appearance.className} pf-edge-uturn`,
          data: { turn } satisfies SerpentineEdgeData,
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: appearance.markerColor },
        });
      }

      const stepXById = new Map<string, number>();

      stage.main.forEach((step, idx) => {
        const x = slotX(idx + 1);
        stepXById.set(step.id, x);
        const state = mainStates[idx];
        nodes.push({
          id: step.id,
          type: "liveStep",
          position: { x, y: cursorY },
          width: stationWidth,
          height: stationHeight,
          draggable: false,
          focusable: false,
          data: {
            step,
            stage,
            order: idx,
            isBranch: false,
            illustrated: false,
            state,
            selected: selectedStepId === step.id,
            onSelect: onSelectStep,
          },
        });

        const sourceId = idx === 0 ? coverId : stage.main[idx - 1].id;
        const sourceState = idx === 0
          ? (allDone || doneCount > 0 || isStepActive(state) ? state : prevRowEndState)
          : mainStates[idx - 1];
        const appearance = resolveEdgeAppearance(stage.id, sourceState, state, false);
        edges.push({
          id: `e-main-${sourceId}-${step.id}`,
          source: sourceId,
          target: step.id,
          sourceHandle: direction === "ltr" ? "right-out" : "left-out",
          targetHandle: direction === "ltr" ? "left-in" : "right-in",
          type: "straight",
          animated: appearance.animated,
          className: appearance.className,
          markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: appearance.markerColor },
        });
      });

      let rowBottom = cursorY + stationHeight;

      if (showBranches && stage.branches?.length) {
        const laneBottomByX = new Map<number, number>();
        for (const branch of stage.branches) {
          const fromX = stepXById.get(branch.from) ?? slotX(1);
          const branchY = laneBottomByX.get(fromX) ?? (cursorY + stationHeight + 24);
          const parentState = nodeMap[branch.from];
          branch.steps.forEach((step, idx) => {
            const delta = idx * (branchWidth + 24) * (direction === "ltr" ? 1 : -1);
            const x = Math.max(0, Math.min(totalRowSpan - branchWidth, fromX + delta));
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
                illustrated: false,
                state,
                selected: selectedStepId === step.id,
                onSelect: onSelectStep,
              },
            });
            if (idx === 0) {
              const appearance = resolveEdgeAppearance(stage.id, parentState, state, true);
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
              const appearance = resolveEdgeAppearance(stage.id, nodeMap[prev.id], state, true);
              edges.push({
                id: `e-branch-${prev.id}-${step.id}`,
                source: prev.id,
                target: step.id,
                sourceHandle: direction === "ltr" ? "right-out" : "left-out",
                targetHandle: direction === "ltr" ? "left-in" : "right-in",
                type: "straight",
                animated: appearance.animated,
                className: appearance.className,
                markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10, color: appearance.markerColor },
              });
            }
            const nextY = branchY + branchHeight + 14;
            laneBottomByX.set(x, Math.max(laneBottomByX.get(x) ?? nextY, nextY));
            rowBottom = Math.max(rowBottom, branchY + branchHeight);
          });
          laneBottomByX.set(fromX, branchY + branchHeight + 14);
        }
      }

      prevRowEndId = stage.main[stage.main.length - 1].id;
      prevRowEndState = mainStates[mainStates.length - 1];
      prevRowDirection = direction;
      cursorY = Math.max(cursorY + baseRowPitch, rowBottom + 56);
    });

    return { nodes, edges };
  }

  // Focused single-stage illustrated craft board: bespoke ManuscriptFigure cards + graceful branch arcs
  const stage = stages.find(item => item.id === scope) ?? stages[0];
  const stageId = stage.id as ProductionFlowStageId;
  const mainWidth = 204;
  const mainHeight = 176;
  const mainGapX = 48;
  const branchWidth = 200;
  const branchHeight = 76;
  const branchOffsetY = mainHeight + 58;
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
        illustrated: true,
        state,
        selected: selectedStepId === step.id,
        onSelect: onSelectStep,
      },
    });
    if (idx > 0) {
      const prev = stage.main[idx - 1];
      const appearance = resolveEdgeAppearance(stage.id, nodeMap[prev.id], state, false);
      edges.push({
        id: `e-stage-main-${prev.id}-${step.id}`,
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
          illustrated: false,
          state,
          selected: selectedStepId === step.id,
          onSelect: onSelectStep,
        },
      });
      if (idx === 0) {
        const appearance = resolveEdgeAppearance(stage.id, parentState, state, true);
        edges.push({
          id: `e-stage-branch-${branch.from}-${step.id}`,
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
        const appearance = resolveEdgeAppearance(stage.id, nodeMap[prev.id], state, true);
        edges.push({
          id: `e-stage-branch-${prev.id}-${step.id}`,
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
      const nextLaneY = y + branchHeight + branchRowGap;
      laneBottomByColumn.set(x, Math.max(laneBottomByColumn.get(x) ?? nextLaneY, nextLaneY));
    });
    if (branch.join && mainXById.has(branch.join)) {
      const last = branch.steps[branch.steps.length - 1];
      const appearance = resolveEdgeAppearance(stage.id, nodeMap[last.id], nodeMap[branch.join], true);
      edges.push({
        id: `e-stage-join-${last.id}-${branch.join}`,
        source: last.id,
        target: branch.join,
        sourceHandle: "top-out",
        targetHandle: "bottom-in",
        type: "smoothstep",
        className: appearance.className,
        markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10, color: appearance.markerColor },
      });
    }
    laneBottomByColumn.set(fromX, y + branchHeight + branchRowGap);
  });

  return { nodes, edges };
}
