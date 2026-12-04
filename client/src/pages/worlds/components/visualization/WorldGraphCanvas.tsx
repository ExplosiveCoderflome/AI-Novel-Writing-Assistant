import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  MarkerType,
  ReactFlow,
  applyNodeChanges,
  type EdgeMouseHandler,
  type EdgeTypes,
  type NodeChange,
  type NodeMouseHandler,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Layers, Minus, Plus, RotateCcw } from "lucide-react";
import FullscreenView from "@/components/common/FullscreenView";
import { Button } from "@/components/ui/button";
import { WorldGraphLegend, WorldMapBackdrop, WorldMapCompass } from "./WorldMapBackdrop";
import { WorldGraphInspector } from "./WorldGraphInspector";
import {
  WorldGraphEdge,
  WorldGraphNode,
  type WorldFlowEdge,
  type WorldFlowNode,
} from "./WorldGraphElements";
import {
  GRAPH_NODE_SIZE,
  buildGraphLayout,
  buildRegionAnchors,
  buildTerritoryHalos,
  computeCurveOffsets,
  edgeHandles,
  getRelationStyle,
  getRiskTone,
  getRouteStyle,
  getShortRelation,
  getTerritoryColor,
  getVisibleEdgeLabelIds,
  type GraphEdge,
  type GraphLayout,
  type GraphNode,
  type Point,
} from "./worldGraphLayout";

interface WorldGraphCanvasProps {
  title: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  colorByType?: (type?: string) => string;
  layout?: GraphLayout;
  forceNameById?: Map<string, string>;
  locationNameById?: Map<string, string>;
  focusNodeId?: string | null;
  onFocusHandled?: () => void;
  onJumpToCrossGraph?: (target: { mode: "faction" | "geography"; nodeId: string }) => void;
}

const nodeTypes: NodeTypes = { worldNode: WorldGraphNode };
const edgeTypes: EdgeTypes = { worldEdge: WorldGraphEdge };
const MAP_TEXTURE_URL = `${import.meta.env.BASE_URL || "/"}world-map-parchment.png`;

function centerPositions(nodes: WorldFlowNode[], layout: GraphLayout): Map<string, Point> {
  const size = GRAPH_NODE_SIZE[layout];
  const anchorYOffset = layout === "map" ? 26 : size.height / 2;
  return new Map(nodes.map((node) => [node.id, { x: node.position.x + size.width / 2, y: node.position.y + anchorYOffset }]));
}

export default function WorldGraphCanvas({
  title,
  nodes,
  edges,
  colorByType,
  layout = "graph",
  forceNameById,
  locationNameById,
  focusNodeId,
  onFocusHandled,
  onJumpToCrossGraph,
}: WorldGraphCanvasProps) {
  useUiTranslation("worlds");
  const [flowInstance, setFlowInstance] = useState<ReactFlowInstance<WorldFlowNode, WorldFlowEdge> | null>(null);
  const [interactiveNodes, setInteractiveNodes] = useState<WorldFlowNode[]>([]);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTerritories, setShowTerritories] = useState(true);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const edgeHoverTimerRef = useRef<number | null>(null);
  const canvasWidth = layout === "map" ? 1180 : 1080;
  const canvasHeight = layout === "map" ? 660 : 580;
  const size = GRAPH_NODE_SIZE[layout];

  const edgesWithIds = useMemo(() => edges.map((edge, index) => ({
    ...edge,
    id: `${edge.source}::${edge.target}::${index}`,
  })), [edges]);

  const curveOffsets = useMemo(() => computeCurveOffsets(edgesWithIds), [edgesWithIds]);

  const initialNodes = useMemo<WorldFlowNode[]>(() => {
    const positions = buildGraphLayout(nodes, edges, canvasWidth, canvasHeight, layout);
    return nodes.flatMap((node) => {
      const point = positions.get(node.id);
      if (!point) return [];
      const controllingForceNames = layout === "map"
        ? (node.controllingForceIds ?? []).map((id) => ({
          id,
          name: forceNameById?.get(id) ?? id,
          color: getTerritoryColor(id),
        }))
        : undefined;
      return [{
        id: node.id,
        type: "worldNode" as const,
        position: { x: point.x - size.width / 2, y: point.y - size.height / 2 },
        data: {
          graphNode: node,
          layout,
          tone: layout === "map" ? getRiskTone(node.risk, node.riskLevel) : colorByType?.(node.type) ?? "hsl(var(--primary))",
          active: false,
          selected: false,
          dimmed: false,
          controllingForceNames,
          territoryCount: node.controlledLocationIds?.length ?? 0,
        },
        draggable: true,
        selectable: true,
        focusable: false,
        style: { width: size.width, height: size.height },
        zIndex: 10,
      }];
    });
  }, [canvasHeight, canvasWidth, colorByType, edges, forceNameById, layout, nodes, size.height, size.width]);

  const fitGraph = useCallback((duration = 240) => {
    window.requestAnimationFrame(() => {
      void flowInstance?.fitView({ padding: 0.18, duration });
    });
  }, [flowInstance]);

  useEffect(() => {
    setInteractiveNodes(initialNodes);
    setHoveredNodeId(null);
    setSelectedNodeId(null);
    setHoveredEdgeId(null);
    setSelectedEdgeId(null);
    fitGraph(220);
  }, [fitGraph, initialNodes]);

  const positions = useMemo(() => centerPositions(interactiveNodes, layout), [interactiveNodes, layout]);
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);

  const focusNode = useCallback((nodeId: string) => {
    if (!nodeById.has(nodeId)) return;
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    const point = positions.get(nodeId);
    if (point && flowInstance) {
      void flowInstance.setCenter(point.x, point.y, { zoom: Math.max(zoom, 1.05), duration: 260 });
    }
  }, [flowInstance, nodeById, positions, zoom]);

  useEffect(() => {
    if (!focusNodeId || !nodeById.has(focusNodeId)) return;
    setSelectedNodeId(focusNodeId);
    setSelectedEdgeId(null);
    const point = positions.get(focusNodeId);
    if (point && flowInstance) {
      window.requestAnimationFrame(() => {
        void flowInstance.setCenter(point.x, point.y, { zoom: 1.08, duration: 280 });
      });
    }
    onFocusHandled?.();
  }, [flowInstance, focusNodeId, nodeById, onFocusHandled, positions]);

  const activeEdgeId = hoveredEdgeId ?? selectedEdgeId;
  const activeNodeFocusId = hoveredNodeId ?? selectedNodeId;
  const activeEdge = activeEdgeId ? edgesWithIds.find((edge) => edge.id === activeEdgeId) ?? null : null;

  const { highlightedNodeIds, highlightedEdgeIds, hasHighlight } = useMemo(() => {
    const nSet = new Set<string>();
    const eSet = new Set<string>();
    if (activeEdge) {
      eSet.add(activeEdge.id);
      nSet.add(activeEdge.source);
      nSet.add(activeEdge.target);
    } else if (activeNodeFocusId) {
      nSet.add(activeNodeFocusId);
      for (const edge of edgesWithIds) {
        if (edge.source === activeNodeFocusId || edge.target === activeNodeFocusId) {
          eSet.add(edge.id);
          nSet.add(edge.source);
          nSet.add(edge.target);
        }
      }
    }
    return {
      highlightedNodeIds: nSet,
      highlightedEdgeIds: eSet,
      hasHighlight: nSet.size > 0 || eSet.size > 0,
    };
  }, [activeEdge, activeNodeFocusId, edgesWithIds]);

  const visibleLabelIds = useMemo(
    () => getVisibleEdgeLabelIds(edgesWithIds, positions, layout),
    [edgesWithIds, layout, positions],
  );

  const territoryHalos = useMemo(
    () => layout === "map" ? buildTerritoryHalos(nodes, positions, forceNameById ?? new Map()) : [],
    [forceNameById, layout, nodes, positions],
  );
  const regionAnchors = useMemo(
    () => layout === "map" ? buildRegionAnchors(nodes, positions) : [],
    [layout, nodes, positions],
  );

  const activeForceIds = useMemo(() => {
    if (!hasHighlight || layout !== "map") return undefined;
    const set = new Set<string>();
    for (const id of highlightedNodeIds) {
      for (const forceId of nodeById.get(id)?.controllingForceIds ?? []) {
        set.add(forceId);
      }
    }
    return set.size ? set : undefined;
  }, [hasHighlight, highlightedNodeIds, layout, nodeById]);

  const handleEdgeHoverChange = useCallback((edgeId: string | null) => {
    if (edgeHoverTimerRef.current != null) {
      window.clearTimeout(edgeHoverTimerRef.current);
      edgeHoverTimerRef.current = null;
    }
    if (edgeId) {
      setHoveredEdgeId(edgeId);
      return;
    }
    edgeHoverTimerRef.current = window.setTimeout(() => {
      setHoveredEdgeId(null);
      edgeHoverTimerRef.current = null;
    }, 140);
  }, []);

  useEffect(() => () => {
    if (edgeHoverTimerRef.current != null) {
      window.clearTimeout(edgeHoverTimerRef.current);
    }
  }, []);

  const handleEdgeSelect = useCallback((edgeId: string) => {
    setSelectedNodeId(null);
    setSelectedEdgeId((current) => current === edgeId ? null : edgeId);
  }, []);

  const displayNodes = useMemo<WorldFlowNode[]>(() => interactiveNodes.map((node) => {
    const active = highlightedNodeIds.has(node.id);
    const selected = node.id === selectedNodeId;
    return {
      ...node,
      data: {
        ...node.data,
        active,
        selected,
        dimmed: hasHighlight && !active,
      },
      zIndex: selected ? 35 : active ? 30 : 10,
    };
  }), [hasHighlight, highlightedNodeIds, interactiveNodes, selectedNodeId, uiI18n.resolvedLanguage]);

  const displayEdges = useMemo<WorldFlowEdge[]>(() => edgesWithIds.flatMap((edge) => {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) return [];
    const active = highlightedEdgeIds.has(edge.id);
    const handles = edgeHandles(source, target);
    const routeStyle = getRouteStyle(edge.routeType, edge.relation);
    const relationStyle = getRelationStyle(edge);
    const stroke = layout === "map" ? routeStyle.stroke : relationStyle.stroke;
    return [{
      id: edge.id,
      type: "worldEdge" as const,
      source: edge.source,
      target: edge.target,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle,
      markerEnd: layout === "graph"
        ? { type: MarkerType.ArrowClosed, width: 14, height: 14, color: stroke }
        : undefined,
      selectable: true,
      focusable: true,
      selected: edge.id === selectedEdgeId,
      ariaLabel: uiI18n.t("and", {ns: "worlds", sourceLabel: nodeById.get(edge.source)?.label ?? edge.source, targetLabel: nodeById.get(edge.target)?.label ?? edge.target, relation: edge.relation}),
      data: {
        graphEdge: edge,
        layout,
        sourceLabel: nodeById.get(edge.source)?.label ?? edge.source,
        targetLabel: nodeById.get(edge.target)?.label ?? edge.target,
        shortLabel: getShortRelation(edge),
        labelVisible: visibleLabelIds.has(edge.id),
        active,
        dimmed: hasHighlight && !active,
        detailOpen: edge.id === activeEdgeId,
        detailPinned: edge.id === selectedEdgeId,
        curveOffset: curveOffsets.get(edge.id) ?? 0,
        onHoverChange: handleEdgeHoverChange,
        onSelect: handleEdgeSelect,
      },
      zIndex: active ? 25 : 5,
    }];
  }), [
    activeEdgeId,
    curveOffsets,
    edgesWithIds,
    handleEdgeHoverChange,
    handleEdgeSelect,
    hasHighlight,
    highlightedEdgeIds,
    layout,
    nodeById,
    positions,
    selectedEdgeId,
    visibleLabelIds,
    uiI18n.resolvedLanguage,
  ]);

  const handleNodesChange = useCallback((changes: NodeChange<WorldFlowNode>[]) => {
    setInteractiveNodes((current) => applyNodeChanges(changes, current));
  }, []);

  const handleNodeEnter: NodeMouseHandler<WorldFlowNode> = (_, node) => setHoveredNodeId(node.id);
  const handleNodeLeave: NodeMouseHandler<WorldFlowNode> = () => setHoveredNodeId(null);
  const handleNodeClick: NodeMouseHandler<WorldFlowNode> = (_, node) => {
    setSelectedEdgeId(null);
    setSelectedNodeId((current) => current === node.id ? null : node.id);
  };
  const handleEdgeEnter: EdgeMouseHandler<WorldFlowEdge> = (_, edge) => handleEdgeHoverChange(edge.id);
  const handleEdgeLeave: EdgeMouseHandler<WorldFlowEdge> = () => handleEdgeHoverChange(null);
  const handleEdgeClick: EdgeMouseHandler<WorldFlowEdge> = (event, edge) => {
    event.stopPropagation();
    handleEdgeSelect(edge.id);
  };

  const resetGraph = () => {
    setInteractiveNodes(initialNodes);
    setHoveredNodeId(null);
    setSelectedNodeId(null);
    setHoveredEdgeId(null);
    setSelectedEdgeId(null);
    fitGraph();
  };

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const selectedEdge = selectedEdgeId ? edgesWithIds.find((edge) => edge.id === selectedEdgeId) ?? null : null;
  const hasInspector = Boolean(selectedNode || selectedEdge);

  return (
    <FullscreenView
      title={title}
      description={layout === "map"
        ? uiI18n.t("dragLocationsToArrangeTheMapHoverOverRoutes", {ns: "worlds"})
        : uiI18n.t("dragOrganizationsToArrangeTheGraphHoverOverA", {ns: "worlds"})}
      fullscreen={isFullscreen}
      onFullscreenChange={setIsFullscreen}
      toggleLabel={uiI18n.t("presentation.viewGraphFullscreen", {ns: "worlds"})}
      exitLabel={uiI18n.t("presentation.exitGraphFullscreen", {ns: "worlds"})}
      className="overflow-hidden rounded-3xl border-border/35 shadow-none"
      headerClassName="bg-none px-4 py-3 sm:px-5"
      bodyClassName="flex min-h-0 flex-col"
      fullscreenBodyClassName="h-full"
      actions={(
        <div className="flex flex-wrap items-center gap-2">
          {layout === "map" && territoryHalos.length > 0 ? (
            <Button type="button" variant={showTerritories ? "secondary" : "ghost"} size="sm" className="h-8 gap-1.5 rounded-full px-3 text-xs" onClick={() => setShowTerritories((prev) => !prev)}>
              <Layers className="h-3.5 w-3.5" />
              <span>{showTerritories ? uiI18n.t("mapHideTerritories", { ns: "worlds" }) : uiI18n.t("mapShowTerritories", { ns: "worlds" })}</span>
            </Button>
          ) : null}
          <div className="flex items-center gap-1 rounded-full bg-muted/35 p-1">
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 rounded-full" onClick={() => void flowInstance?.zoomOut({ duration: 160 })} aria-label={uiI18n.t("zoomOut", {ns: "worlds"})}><Minus className="h-3.5 w-3.5" /></Button>
            <span className="w-11 text-center text-xs tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 rounded-full" onClick={() => void flowInstance?.zoomIn({ duration: 160 })} aria-label={uiI18n.t("zoomIn", {ns: "worlds"})}><Plus className="h-3.5 w-3.5" /></Button>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 rounded-full" onClick={resetGraph} aria-label={uiI18n.t("resetGraphLayout", {ns: "worlds"})}><RotateCcw className="h-3.5 w-3.5" /></Button>
          </div>
        </div>
      )}
    >
      <div className={isFullscreen ? "flex min-h-0 flex-1 flex-col lg:flex-row" : "flex flex-col lg:flex-row"}>
        <div
          className={isFullscreen
            ? layout === "map"
              ? "relative min-h-[360px] flex-1 overflow-hidden bg-[#f5efe3] dark:bg-slate-950"
              : "relative min-h-[360px] flex-1 overflow-hidden bg-[radial-gradient(circle_at_50%_50%,hsl(var(--background))_0%,hsl(var(--muted)/0.3)_100%)]"
            : layout === "map"
              ? "relative h-[clamp(380px,calc(100dvh-18.5rem),820px)] flex-1 overflow-hidden bg-[#f5efe3] dark:bg-slate-950"
              : "relative h-[clamp(380px,calc(100dvh-20rem),780px)] flex-1 overflow-hidden bg-[radial-gradient(circle_at_50%_50%,hsl(var(--background))_0%,hsl(var(--muted)/0.3)_100%)]"}
        >
          {layout === "map" ? (
            <div
              className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-95 dark:opacity-[0.16] dark:invert dark:hue-rotate-180 dark:contrast-125"
              style={{ backgroundImage: `url("${MAP_TEXTURE_URL}")` }}
              aria-hidden="true"
            />
          ) : null}
          <ReactFlow<WorldFlowNode, WorldFlowEdge>
            nodes={displayNodes}
            edges={displayEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onInit={(instance) => {
              setFlowInstance(instance);
              window.requestAnimationFrame(() => void instance.fitView({ padding: 0.18, duration: 220 }));
            }}
            onNodesChange={handleNodesChange}
            onNodeMouseEnter={handleNodeEnter}
            onNodeMouseLeave={handleNodeLeave}
            onNodeClick={handleNodeClick}
            onEdgeMouseEnter={handleEdgeEnter}
            onEdgeMouseLeave={handleEdgeLeave}
            onEdgeClick={handleEdgeClick}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
              handleEdgeHoverChange(null);
            }}
            onMove={(_, viewport) => setZoom(viewport.zoom)}
            nodesDraggable
            nodesConnectable={false}
            nodesFocusable
            edgesFocusable
            elementsSelectable
            panOnDrag
            panOnScroll
            zoomOnScroll
            zoomOnPinch
            zoomOnDoubleClick={false}
            preventScrolling
            minZoom={0.4}
            maxZoom={2.2}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
            fitView
            fitViewOptions={{ padding: 0.18 }}
          >
            {layout === "graph" ? (
              <Background variant={BackgroundVariant.Dots} gap={26} size={1.1} color="hsl(var(--border))" />
            ) : null}
            {layout === "map" ? (
              <WorldMapBackdrop
                width={canvasWidth}
                height={canvasHeight}
                territoryHalos={territoryHalos}
                regionAnchors={regionAnchors}
                showTerritories={showTerritories}
                activeForceIds={activeForceIds}
              />
            ) : null}
            {layout === "map" ? <WorldMapCompass /> : null}
          </ReactFlow>
          {displayNodes.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">{uiI18n.t("noGraphContentAvailable", {ns: "worlds"})}</div>
          ) : null}
        </div>

        {hasInspector ? (
          <WorldGraphInspector
            layout={layout}
            selectedNode={selectedNode}
            selectedEdge={selectedEdge}
            allNodes={nodes}
            allEdges={edgesWithIds}
            forceNameById={forceNameById}
            locationNameById={locationNameById}
            onFocusNode={focusNode}
            onJumpToCrossGraph={onJumpToCrossGraph}
            onClose={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }}
          />
        ) : null}
      </div>

      <WorldGraphLegend layout={layout} hasInspector={hasInspector} />
    </FullscreenView>
  );
}

