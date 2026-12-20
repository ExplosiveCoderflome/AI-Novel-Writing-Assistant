import { localizeMessage, formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { castRoleLabel } from "./presentation/labels.ts";
import UiText from "@/components/i18n/LocalizedText";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BaseEdge,
  ControlButton,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  getBezierPath,
  getSmoothStepPath,
  useStoreApi,
  type Edge,
  type EdgeMouseHandler,
  type NodeChange,
  type EdgeProps,
  type NodeOrigin,
  type NodeMouseHandler,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { AlertTriangle, GitBranch, ListRestart, Network, RadioTower, Search, Sparkles } from "lucide-react";
import FullscreenView from "@/components/common/FullscreenView";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { isProtagonistCharacter } from "./domain/identity";
import type {
  RelationshipGraphEdge,
  RelationshipGraphCharacter,
  RelationshipGraphMode,
  RelationshipGraphModel,
} from "./characterRelationshipGraphModel";
import { CARD_WIDTH, CARD_HEIGHT } from "./relationshipGraph/orderedLayout";
import { isSettledMove, syncCanvasNodes, type RelationshipFlowNode } from "./relationshipGraph/canvasNodes";
import { useRelationshipLayout } from "./relationshipGraph/useRelationshipLayout";
import { gutterPath, relationshipRoute, type EdgeRoute } from "./relationshipGraph/edgeRouting";
import { RelationshipDetailPanel } from "./relationshipGraph/RelationshipDetailPanel";
import { CharacterSketchAvatar } from "./relationshipGraph/CharacterSketchAvatar";

interface CharacterRelationshipGraphPanelProps {
  novelId: string | null;
  model: RelationshipGraphModel;
  mode: RelationshipGraphMode;
  onModeChange: (mode: RelationshipGraphMode) => void;
  selectedCharacterId: string;
  onSelectedCharacterChange: (id: string) => void;
  onOpenCharacter?: (id: string) => void;
  compactHeader?: boolean;
  isLoading?: boolean;
}

interface RelationshipEdgeData extends Record<string, unknown> {
  graphEdge: RelationshipGraphEdge;
  route: EdgeRoute;
  highlighted: boolean;
  dimmed: boolean;
  labelVisible: boolean;
  onSelect: (id: string) => void;
}

type RelationshipFlowEdge = Edge<RelationshipEdgeData, "relationshipEdge">;
type Selection =
  | { type: "node"; id: string }
  | { type: "edge"; id: string };

const nodeTypes = {
  characterNode: CharacterRelationshipNode,
};

const edgeTypes = {
  relationshipEdge: CharacterRelationshipEdge,
};

const nodeOrigin: NodeOrigin = [0.5, 0.5];
const fitViewOptions = { padding: 0.18 };

function CanvasNodeSync({ projected }: { projected: RelationshipFlowNode[] }) {
  const store = useStoreApi<RelationshipFlowNode, RelationshipFlowEdge>();
  useLayoutEffect(() => {
    const { nodes, setNodes } = store.getState();
    const next = syncCanvasNodes(nodes, projected);
    if (next !== nodes) setNodes(next);
  }, [projected, store]);
  return null;
}

const MODE_OPTIONS: Array<{
  value: RelationshipGraphMode;
  label: string;
  icon: typeof Network;
}> = [
  { value: "all", get label(){return uiI18n.t("presentation.allRelationships", {ns: "novelCharacterWorkspace"});}, icon: Network },
  { value: "current", get label(){return uiI18n.t("presentation.selectedCharacter", {ns: "novelCharacterWorkspace"});}, icon: RadioTower },
  { value: "tension", get label(){return uiI18n.t("presentation.highTension", {ns: "novelCharacterWorkspace"});}, icon: AlertTriangle },
  { value: "dynamic", get label(){return uiI18n.t("presentation.dynamicStages", {ns: "novelCharacterWorkspace"});}, icon: GitBranch },
];

type Rect = { x: number; y: number; width: number; height: number };

function rectOverlaps(a: Rect, b: Rect, gap = 6): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

function computeVisibleEdgeLabels(
  edges: RelationshipGraphEdge[],
  positions: Map<string, { x: number; y: number }>,
): Set<string> {
  const obstacles: Rect[] = [...positions.values()].map((pt) => ({
    x: pt.x - CARD_WIDTH / 2,
    y: pt.y - CARD_HEIGHT / 2,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
  }));
  const visible = new Set<string>();
  for (const edge of edges) {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) continue;
    const width = Math.max(52, Math.min(126, (edge.label?.length ?? 2) * 11 + 26));
    const rect: Rect = {
      x: (source.x + target.x) / 2 - width / 2,
      y: (source.y + target.y) / 2 - 12,
      width,
      height: 24,
    };
    if (obstacles.some((box) => rectOverlaps(rect, box, 8))) continue;
    visible.add(edge.id);
    obstacles.push(rect);
  }
  return visible;
}

export default function CharacterRelationshipGraphPanel(props: CharacterRelationshipGraphPanelProps) {
  const { t } = useUiTranslation("novelCharacterWorkspace");
  const {
    novelId,
    model,
    mode,
    onModeChange,
    selectedCharacterId,
    onSelectedCharacterChange,
    onOpenCharacter,
    compactHeader = false,
    isLoading = false,
  } = props;
  const [selection, setSelection] = useState<Selection | null>(null);
  const [userFocused, setUserFocused] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const scope = mode === "current" ? `current:${selectedCharacterId}` : mode;
  const { positions, move, reset } = useRelationshipLayout(novelId, scope);
  const previousCharacter = useRef(selectedCharacterId);
  const canvas = useRef<ReactFlowInstance<RelationshipFlowNode, RelationshipFlowEdge> | null>(null);

  useEffect(() => {
    const changedCharacter = previousCharacter.current !== selectedCharacterId;
    previousCharacter.current = selectedCharacterId;
    setSelection((current) => {
      if (changedCharacter) {
        if (selectedCharacterId && model.nodes.some((node) => node.id === selectedCharacterId)) {
          return { type: "node", id: selectedCharacterId };
        }
        return null;
      }
      if (!current) return null;
      return (current.type === "node" ? model.nodes : model.edges).some((item) => item.id === current.id)
        ? current
        : null;
    });
  }, [model.edges, model.nodes, selectedCharacterId]);

  const restingPositions = useMemo(() => new Map(model.nodes.map((item) => [
    item.id, positions.get(item.id) ?? { x: item.x, y: item.y },
  ])), [model.nodes, positions]);

  useEffect(() => {
    setHoveredEdge(null);
    setHoveredNodeId(null);
  }, [novelId, scope]);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const matchedNodeIds = useMemo(() => {
    if (!trimmedQuery) return null;
    return new Set(
      model.nodes
        .filter((node) => node.character.name.toLowerCase().includes(trimmedQuery)
          || (node.character.role ?? "").toLowerCase().includes(trimmedQuery))
        .map((node) => node.id),
    );
  }, [model.nodes, trimmedQuery]);

  const focusNodeId = hoveredNodeId ?? (userFocused && selection?.type === "node" ? selection.id : null);
  const focusEdgeId = hoveredEdge ?? (userFocused && selection?.type === "edge" ? selection.id : null);

  const { highlightedNodeIds, highlightedEdgeIds, hasHighlight } = useMemo(() => {
    const nSet = new Set<string>();
    const eSet = new Set<string>();
    if (matchedNodeIds) {
      for (const id of matchedNodeIds) nSet.add(id);
      for (const edge of model.edges) {
        if (matchedNodeIds.has(edge.source) || matchedNodeIds.has(edge.target)) {
          eSet.add(edge.id);
        }
      }
      return { highlightedNodeIds: nSet, highlightedEdgeIds: eSet, hasHighlight: true };
    }
    if (focusEdgeId) {
      const edge = model.edges.find((item) => item.id === focusEdgeId);
      if (edge) {
        eSet.add(edge.id);
        nSet.add(edge.source);
        nSet.add(edge.target);
        return { highlightedNodeIds: nSet, highlightedEdgeIds: eSet, hasHighlight: true };
      }
    }
    if (focusNodeId) {
      nSet.add(focusNodeId);
      for (const edge of model.edges) {
        if (edge.source === focusNodeId || edge.target === focusNodeId) {
          eSet.add(edge.id);
          nSet.add(edge.source);
          nSet.add(edge.target);
        }
      }
      return { highlightedNodeIds: nSet, highlightedEdgeIds: eSet, hasHighlight: true };
    }
    return { highlightedNodeIds: nSet, highlightedEdgeIds: eSet, hasHighlight: false };
  }, [focusEdgeId, focusNodeId, matchedNodeIds, model.edges]);

  const visibleLabelIds = useMemo(
    () => computeVisibleEdgeLabels(model.edges, restingPositions),
    [model.edges, restingPositions],
  );

  const selectEdgeById = useCallback((id: string) => {
    setSelection({ type: "edge", id });
    setUserFocused(true);
  }, []);

  const flowNodes = useMemo<RelationshipFlowNode[]>(
    () => model.nodes.map((item) => {
      const highlighted = highlightedNodeIds.has(item.id);
      const dimmed = hasHighlight && !highlighted;
      return {
        id: item.id,
        type: "characterNode",
        position: restingPositions.get(item.id)!,
        data: { graphNode: item, highlighted, dimmed },
        draggable: true,
        selectable: true,
        selected: selection?.type === "node" && selection.id === item.id,
        focusable: true,
        zIndex: highlighted || item.isSelected ? 20 : 10,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
      };
    }),
    [hasHighlight, highlightedNodeIds, model.nodes, restingPositions, selection],
  );

  const routedEdges = useMemo(() => {
    return model.edges.map((item) => {
      const route = relationshipRoute(restingPositions.get(item.source)!, restingPositions.get(item.target)!, mode === "current" && Boolean(selectedCharacterId));
      const highlighted = highlightedEdgeIds.has(item.id) || (selection?.type === "edge" && selection.id === item.id);
      const dimmed = hasHighlight && !highlightedEdgeIds.has(item.id);
      return {
        id: item.id,
        type: "relationshipEdge",
        source: item.source,
        target: item.target,
        sourceHandle: `source-${route.source}`,
        targetHandle: `target-${route.target}`,
        data: {
          graphEdge: item,
          route,
          highlighted,
          dimmed,
          labelVisible: visibleLabelIds.has(item.id),
          onSelect: selectEdgeById,
        },
        animated: item.isDynamic,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: getEdgeTone(item).stroke,
          width: 16,
          height: 16,
        },
        selectable: true,
        focusable: true,
        zIndex: highlighted ? 12 : 1,
      } satisfies RelationshipFlowEdge;
    });
  }, [hasHighlight, highlightedEdgeIds, model.edges, restingPositions, mode, selectEdgeById, selectedCharacterId, selection, visibleLabelIds]);

  const flowEdges = useMemo(() => routedEdges.map((edge) => {
    const item = edge.data.graphEdge;
    return {
      ...edge,
      ariaLabel: t("presentation.graphConnection", {
        source: localizeMessage(item.uiMessages?.sourceName, item.sourceName),
        target: localizeMessage(item.uiMessages?.targetName, item.targetName),
        label: localizeMessage(item.uiMessages?.label, item.label),
      }),
    };
  }), [routedEdges, t]);

  const selectedNode = selection?.type === "node"
    ? model.nodes.find((node) => node.id === selection.id) ?? null
    : null;
  const selectedEdge = selection?.type === "edge"
    ? model.edges.find((edge) => edge.id === selection.id) ?? null
    : null;
  const hasDetailSelection = Boolean(selectedNode || selectedEdge);

  const clearSelection = useCallback(() => {
    setSelection(null);
    setUserFocused(false);
  }, []);

  const focusNodeAndPan = useCallback((id: string) => {
    setSelection({ type: "node", id });
    setUserFocused(true);
    onSelectedCharacterChange(id);
    const point = restingPositions.get(id);
    if (point && canvas.current) {
      void canvas.current.setCenter(point.x, point.y, { zoom: Math.max(canvas.current.getZoom(), 0.9), duration: 240 });
    }
  }, [onSelectedCharacterChange, restingPositions]);

  const handleNodeClick: NodeMouseHandler<RelationshipFlowNode> = (_, node) => {
    setSelection({ type: "node", id: node.id });
    setUserFocused(true);
    onSelectedCharacterChange(node.id);
  };

  const handleNodesChange = useCallback((changes: NodeChange<RelationshipFlowNode>[]) => {
    for (const change of changes) {
      if (change.type === "select" && change.selected) {
        setSelection({ type: "node", id: change.id });
        setUserFocused(true);
      }
    }
    const moves = changes.filter(isSettledMove);
    if (moves.length) move(moves);
  }, [move]);

  const handleEdgeClick: EdgeMouseHandler<RelationshipFlowEdge> = (_, edge) => {
    selectEdgeById(edge.id);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && matchedNodeIds && matchedNodeIds.size > 0) {
      const firstId = [...matchedNodeIds][0];
      focusNodeAndPan(firstId);
    } else if (event.key === "Escape") {
      setSearchQuery("");
    }
  };

  return (
    <FullscreenView
      title={compactHeader ? "" : uiI18n.t("characterRelationshipGraph", {ns: "novelCharacterWorkspace"})}
      description={positions.size
        ? t("presentation.graphMovedHint")
        : t(mode === "current" && selectedCharacterId ? "presentation.graphCurrentHint" : "presentation.graphOrderedHint")}
      meta={(
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded-full bg-muted/55 px-2.5 py-0.5 text-xs font-medium text-foreground/85"><UiText namespace="novelCharacterWorkspace" messageKey="charactersLengthNumber" values={{length: (model.nodes.length)}} /></span>
          <span className="inline-flex items-center rounded-full bg-muted/55 px-2.5 py-0.5 text-xs font-medium text-foreground/85"><UiText namespace="novelCharacterWorkspace" messageKey="relationshipsTotaledgecountNumber" values={{totalEdgeCount: (model.totalEdgeCount)}} /></span>
          {model.dynamicEdgeCount > 0 ? <span className="inline-flex items-center rounded-full bg-sky-500/12 px-2.5 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300"><UiText namespace="novelCharacterWorkspace" messageKey="dynamicStagesDynamicedgecountNumber" values={{dynamicEdgeCount: (model.dynamicEdgeCount)}} /></span> : null}
        </div>
      )}
      actions={(
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={uiI18n.t("graphSearchPlaceholder", { ns: "novelCharacterWorkspace" })}
              className="h-8 w-36 rounded-full pl-8 pr-3 text-xs sm:w-44"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-full bg-muted/40 p-1">
            {MODE_OPTIONS.map((option) => {
              const Icon = option.icon;
              return (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={mode === option.value ? "default" : "ghost"}
                  onClick={() => onModeChange(option.value)}
                  className="h-7 gap-1 rounded-full px-2.5 text-xs"
                >
                  <Icon className="h-3.5 w-3.5" />
                  {option.label}
                </Button>
              );
            })}
          </div>
        </div>
      )}
      toggleLabel={uiI18n.t("presentation.viewFullScreen", {ns: "novelCharacterWorkspace"})}
      exitLabel={uiI18n.t("presentation.exitFullScreen", {ns: "novelCharacterWorkspace"})}
      className="overflow-hidden rounded-3xl border border-border/35 shadow-none"
      headerClassName="bg-none px-4 py-3 sm:px-5"
      columns={{
        layoutId: "character-graph",
        gap: 0,
        right: hasDetailSelection
          ? { label: t("presentation.resizeGraphDetails"), initial: "var(--graph-details-width, 320px)", min: 200 }
          : undefined,
      }}
      bodyClassName="grid h-auto min-h-[420px] gap-0 xl:h-[clamp(440px,calc(100dvh-16.5rem),820px)] xl:workspace-split"
      fullscreenBodyClassName="h-full min-h-0 workspace-split [--graph-details-width:340px]"
    >
      <div className={cn(
        "flex h-full min-h-[380px] min-w-0 flex-col bg-[radial-gradient(circle_at_35%_30%,hsl(var(--background))_0%,hsl(var(--muted)/0.32)_100%)]",
        hasDetailSelection && "border-b border-border/40 xl:border-b-0 xl:border-r",
      )}>
        <div className="relative min-h-[340px] flex-1">
          {isLoading ? (
            <div className="flex h-full min-h-[340px] items-center justify-center text-sm text-muted-foreground">{uiI18n.t("loadingCharacterRelationships", {ns: "novelCharacterWorkspace"})}</div>
          ) : flowNodes.length > 0 ? (
            <ReactFlow<RelationshipFlowNode, RelationshipFlowEdge>
              key={JSON.stringify([novelId, scope])}
              defaultNodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodeClick={handleNodeClick}
              onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
              onNodeMouseLeave={() => setHoveredNodeId(null)}
              onNodesChange={handleNodesChange}
              onPaneClick={clearSelection}
              onKeyDown={(event) => { if (event.key === "Escape") clearSelection(); }}
              onEdgeClick={handleEdgeClick}
              onEdgeMouseEnter={(_, edge) => setHoveredEdge(edge.id)}
              onEdgeMouseLeave={() => setHoveredEdge(null)}
              onEdgesChange={(changes) => {
                for (const change of changes) {
                  if (change.type === "select" && change.selected) selectEdgeById(change.id);
                }
              }}
              onInit={(instance) => { canvas.current = instance; }}
              elevateEdgesOnSelect={false}
              nodesDraggable
              selectNodesOnDrag={false}
              autoPanOnNodeDrag={false}
              nodeDragThreshold={3}
              nodeClickDistance={3}
              deleteKeyCode={null}
              nodesConnectable={false}
              elementsSelectable
              fitView
              fitViewOptions={fitViewOptions}
              nodeOrigin={nodeOrigin}
              minZoom={0.35}
              maxZoom={1.35}
              panOnDrag
              panOnScroll
              zoomOnScroll
              zoomOnPinch
              zoomOnDoubleClick={false}
              proOptions={{ hideAttribution: true }}
              ariaLabelConfig={{
                "node.a11yDescription.keyboardDisabled": t("presentation.selectGraphNode"),
                "edge.a11yDescription.default": t("presentation.selectGraphEdge"),
                "node.a11yDescription.ariaLiveMessage": ({ x, y }) => t("presentation.graphNodeMoved", { x: formatNumber(x), y: formatNumber(y) }),
                "controls.ariaLabel": t("presentation.graphControls"),
                "controls.zoomIn.ariaLabel": t("presentation.zoomIn"),
                "controls.zoomOut.ariaLabel": t("presentation.zoomOut"),
                "controls.fitView.ariaLabel": t("presentation.fitGraph"),
              }}
            >
              <CanvasNodeSync projected={flowNodes} />
              <Background color="hsl(var(--border))" gap={28} size={1} />
              {mode === "current" && selectedCharacterId && !positions.size ? (
                <Panel position="bottom-left" className="rounded-xl border border-border/50 bg-background/90 px-3 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur-sm">
                  {uiI18n.t("theSelectedCharacterAppearsOnTheLeftWithDirect", {ns: "novelCharacterWorkspace"})}
                </Panel>
              ) : null}
              <Controls showInteractive={false} position="bottom-right">
                <ControlButton title={t("presentation.resetGraphLayout")} aria-label={t("presentation.resetGraphLayout")} disabled={!positions.size}
                  onClick={() => {
                    reset();
                    requestAnimationFrame(() => { void canvas.current?.fitView(fitViewOptions); });
                  }}>
                  <ListRestart aria-hidden="true" />
                </ControlButton>
              </Controls>
            </ReactFlow>
          ) : (
            <EmptyGraphState />
          )}
        </div>

        {/* Bottom legend strip */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/30 bg-background/80 px-4 py-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full bg-slate-500" />{uiI18n.t("standardRelationship", {ns: "novelCharacterWorkspace"})}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full bg-orange-500" />{uiI18n.t("highTension", {ns: "novelCharacterWorkspace"})}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed border-sky-500" />{uiI18n.t("dynamicStages", {ns: "novelCharacterWorkspace"})}</span>
          </div>
          <span className="hidden sm:inline">{uiI18n.t("graphClickHint", { ns: "novelCharacterWorkspace" })}</span>
        </div>
      </div>

      {hasDetailSelection ? (
        <RelationshipDetailPanel
          selectedNode={selectedNode}
          selectedEdge={selectedEdge}
          allEdges={model.edges}
          onFocusNode={focusNodeAndPan}
          onFocusEdge={selectEdgeById}
          onOpenCharacter={onOpenCharacter}
          onClose={clearSelection}
        />
      ) : null}
    </FullscreenView>
  );
}

function CharacterRelationshipNode(props: NodeProps<RelationshipFlowNode>) {
  useUiTranslation("novelCharacterWorkspace");
  const { graphNode, highlighted, dimmed } = props.data;
  const character = graphNode.character;
  const isProtagonist = isProtagonistCharacter(character);
  const tone = getNodeTone(character);

  return (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden rounded-2xl border px-3.5 pb-9 pt-3 shadow-sm transition-[opacity,box-shadow,border-color] duration-150",
        isProtagonist
          ? "border-emerald-500/35 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.11]"
          : "border-border/60 bg-background/95",
        (props.selected || highlighted) && (isProtagonist
          ? "border-emerald-500/60 shadow-md ring-2 ring-emerald-500/20"
          : "border-primary/60 shadow-md ring-2 ring-primary/15"),
        dimmed && "opacity-30",
      )}
    >
      <div aria-hidden className={isProtagonist ? "absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 to-sky-500" : cn("absolute inset-y-2.5 left-0 w-1 rounded-r-full", tone.bar)} />
      {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((position) =>
        (["target", "source"] as const).map((type) =>
          <Handle key={`${type}-${position}`} id={`${type}-${position}`} type={type} position={position}
            isConnectable={false} className="!h-2 !w-2 !border-0 !bg-transparent" />
        )
      )}
      <div className="flex items-start gap-2.5 pl-1">
        <div className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
          tone.avatar,
        )}>
          <CharacterSketchAvatar seed={character.id || character.name} gender={character.gender} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <div className="truncate text-sm font-semibold text-foreground">{character.name}</div>
            {isProtagonist ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                <Sparkles className="h-2.5 w-2.5" />
                {uiI18n.t("core", {ns: "novelCharacterWorkspace"})}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{character.role || castRoleLabel(character.castRole)}</div>
        </div>
      </div>
      <div className="mt-2.5 line-clamp-2 min-h-[34px] pl-1 text-xs leading-[17px] text-muted-foreground">
        {character.currentGoal || character.storyFunction || character.relationToProtagonist || uiI18n.t("characterGoalToBeCompleted", {ns: "novelCharacterWorkspace"})}
      </div>
      <div className="absolute inset-x-3.5 bottom-2.5 flex flex-wrap gap-1.5 pl-1">
        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", tone.badge)}>
          {isProtagonist ? uiI18n.t("protagonistCore", {ns: "novelCharacterWorkspace"}) : castRoleLabel(character.castRole)}
        </span>
        <span className="rounded-full bg-muted/70 px-2 py-0.5 text-[10px] text-muted-foreground"><UiText namespace="novelCharacterWorkspace" messageKey="relationshipsRelationcountNumber" values={{relationCount: (graphNode.relationCount)}} /></span>
        {graphNode.dynamicCount > 0 ? (
          <span className="rounded-full bg-sky-500/12 px-2 py-0.5 text-[10px] text-sky-700 dark:text-sky-300"><UiText namespace="novelCharacterWorkspace" messageKey="stagesDynamiccountNumber" values={{dynamicCount: (graphNode.dynamicCount)}} /></span>
        ) : null}
      </div>
    </div>
  );
}

function CharacterRelationshipEdge(props: EdgeProps) {
  useUiTranslation("novelCharacterWorkspace");
  const data = props.data as RelationshipEdgeData | undefined;
  const graphEdge = data?.graphEdge;
  const route = data?.route;
  const [edgePath, labelX, labelY] = route?.path === "gutter"
    ? gutterPath({x: props.sourceX, y: props.sourceY}, {x: props.targetX, y: props.targetY}, route)
    : route?.path === "step" ? getSmoothStepPath({ ...props, offset: 30 }) : getBezierPath(props);
  const tone = getEdgeTone(graphEdge);
  const showLabel = Boolean(graphEdge && (data?.highlighted || data?.labelVisible));

  return (
    <>
      <BaseEdge
        path={edgePath}
        markerEnd={props.markerEnd}
        interactionWidth={24}
        style={{
          stroke: tone.stroke,
          strokeWidth: data?.highlighted ? 2.8 : 1.7,
          strokeDasharray: graphEdge?.isDynamic ? "7 5" : undefined,
          opacity: data?.dimmed ? 0.16 : data?.highlighted ? 1 : 0.68,
          transition: "opacity 150ms ease, stroke-width 150ms ease",
        }}
      />
      {showLabel && graphEdge ? (
        <EdgeLabelRenderer>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              data?.onSelect(graphEdge.id);
            }}
            className={cn(
              "nodrag nopan absolute inline-flex max-w-[136px] items-center gap-1.5 truncate rounded-full border bg-background/95 px-2.5 py-0.5 text-[11px] font-medium text-foreground/85 shadow-sm backdrop-blur-sm transition-all",
              data?.highlighted ? "z-30 border-primary/40 text-foreground shadow" : "z-20 border-border/55 hover:border-primary/35",
              data?.dimmed && "opacity-25",
            )}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
          >
            <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: tone.stroke }} />
            <span className="truncate">{localizeMessage(graphEdge.uiMessages?.label, graphEdge.label)}</span>
          </button>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

function EmptyGraphState() {
  useUiTranslation("novelCharacterWorkspace");
  return (
    <div className="flex h-full min-h-[360px] items-center justify-center p-6">
      <div className="max-w-md rounded-2xl bg-muted/25 p-6 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-background/80 text-muted-foreground">
          <Network className="h-5 w-5" />
        </div>
        <div className="mt-4 text-sm font-medium">{uiI18n.t("noRelationshipsToDisplayYet", {ns: "novelCharacterWorkspace"})}</div>
        <div className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("applyACastOrSyncCharacterDevelopmentsAfterWriting", {ns: "novelCharacterWorkspace"})}</div>
      </div>
    </div>
  );
}

function getNodeTone(character: RelationshipGraphCharacter) {
  if (isProtagonistCharacter(character)) {
    return {
      bar: "bg-emerald-500",
      avatar: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      badge: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    };
  }
  if (character.castRole === "antagonist" || character.castRole === "pressure_source") {
    return {
      bar: "bg-orange-500",
      avatar: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
      badge: "bg-orange-500/12 text-orange-700 dark:text-orange-300",
    };
  }
  if (character.castRole === "ally" || character.castRole === "mentor") {
    return {
      bar: "bg-sky-500",
      avatar: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
      badge: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
    };
  }
  if (character.castRole === "love_interest") {
    return {
      bar: "bg-rose-500",
      avatar: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
      badge: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
    };
  }
  return {
    bar: "bg-slate-400",
    avatar: "bg-muted text-foreground/80",
    badge: "bg-muted/80 text-muted-foreground",
  };
}

function getEdgeTone(edge?: RelationshipGraphEdge) {
  if (edge?.isHighTension) {
    return { stroke: "#f97316" };
  }
  if (edge?.isDynamic) {
    return { stroke: "#0284c7" };
  }
  return { stroke: "#64748b" };
}

