import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { CSSProperties } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Network, Route, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getRelationStyle,
  getRouteStyle,
  getTerritoryColor,
  type GraphEdge,
  type GraphLayout,
  type GraphNode,
} from "./worldGraphLayout";
import { buildCurvedEdgePath, resolveLandmarkIcon, resolveOrganizationIcon } from "./worldGraphVisuals";

export interface WorldGraphNodeData extends Record<string, unknown> {
  graphNode: GraphNode;
  layout: GraphLayout;
  tone: string;
  active: boolean;
  selected: boolean;
  dimmed: boolean;
  controllingForceNames?: Array<{ id: string; name: string; color: string }>;
  territoryCount?: number;
}

export interface WorldGraphEdgeData extends Record<string, unknown> {
  graphEdge: GraphEdge;
  layout: GraphLayout;
  sourceLabel: string;
  targetLabel: string;
  shortLabel: string;
  labelVisible: boolean;
  active: boolean;
  dimmed: boolean;
  detailOpen: boolean;
  detailPinned: boolean;
  curveOffset: number;
  onHoverChange: (edgeId: string | null) => void;
  onSelect: (edgeId: string) => void;
}

export type WorldFlowNode = Node<WorldGraphNodeData, "worldNode">;
export type WorldFlowEdge = Edge<WorldGraphEdgeData, "worldEdge">;

const HANDLE_POSITIONS = [Position.Top, Position.Right, Position.Bottom, Position.Left];
const NODE_TYPE_LABELS: Record<string, string> = {
  get state(){return uiI18n.t("presentation.regime", {ns: "worlds"});},
  get faction(){return uiI18n.t("presentation.faction", {ns: "worlds"});},
  get race(){return uiI18n.t("presentation.species", {ns: "worlds"});},
  get organization(){return uiI18n.t("presentation.organization", {ns: "worlds"});},
  get other(){return uiI18n.t("presentation.otherOrganization", {ns: "worlds"});},
};

function handleName(position: Position) {
  return String(position).toLowerCase();
}

const MAP_HANDLE_STYLE: Record<Position, CSSProperties> = {
  [Position.Top]: { top: 4, left: "50%", transform: "translate(-50%, -50%)" },
  [Position.Bottom]: { top: 48, left: "50%", transform: "translate(-50%, -50%)" },
  [Position.Left]: { top: 26, left: "calc(50% - 22px)", transform: "translate(-50%, -50%)" },
  [Position.Right]: { top: 26, left: "calc(50% + 22px)", transform: "translate(-50%, -50%)" },
};

function NodeHandles({ mapCentered = false }: { mapCentered?: boolean }) {
  return <>
    {HANDLE_POSITIONS.flatMap((position) => {
      const style = mapCentered ? MAP_HANDLE_STYLE[position] : undefined;
      return [
        <Handle key={`target-${position}`} id={`target-${handleName(position)}`} type="target" position={position} style={style} isConnectable={false} className="!h-2 !w-2 !border-0 !bg-transparent" />,
        <Handle key={`source-${position}`} id={`source-${handleName(position)}`} type="source" position={position} style={style} isConnectable={false} className="!h-2 !w-2 !border-0 !bg-transparent" />,
      ];
    })}
  </>;
}

function NodeTooltip({ id, label, items, selected }: { id: string; label: string; items: string[]; selected: boolean }) {
  return (
    <div className={cn("pointer-events-none absolute left-1/2 top-[calc(100%+8px)] z-50 hidden w-68 -translate-x-1/2 rounded-2xl border border-border/60 bg-popover p-3 text-left text-xs leading-5 text-popover-foreground shadow-lg", !selected && "group-hover:block group-focus-within:block")} role="tooltip">
      <div className="break-words text-sm font-semibold leading-5">{label}</div>
      <div className="mt-1 space-y-1 text-muted-foreground">
        {items.slice(0, 3).map((item, index) => <div key={`${id}-${index}`} className="line-clamp-2">{item}</div>)}
      </div>
    </div>
  );
}

export function WorldGraphNode(props: NodeProps<WorldFlowNode>) {
  useUiTranslation("worlds");
  const { graphNode, layout, tone, active, selected, dimmed, controllingForceNames, territoryCount } = props.data;
  const isMap = layout === "map";
  const isFaction = graphNode.type === "faction";
  const metaText = isMap
    ? graphNode.terrain || graphNode.region || uiI18n.t("presentation.keyLocations", {ns: "worlds"})
    : NODE_TYPE_LABELS[graphNode.type ?? "other"] ?? graphNode.type ?? uiI18n.t("presentation.worldOrganization", {ns: "worlds"});

  const detailItems = [
    uiI18n.t("presentation.typeValue", {ns: "worlds", value: metaText}),
    graphNode.summary,
    graphNode.objective,
    graphNode.storyRelevance ? uiI18n.t("presentation.storyRoleValue", {ns: "worlds", value: graphNode.storyRelevance}) : "",
    graphNode.risk ? uiI18n.t("presentation.riskValue", {ns: "worlds", value: graphNode.risk}) : "",
  ].filter((item): item is string => Boolean(item));

  if (isMap) {
    const LandmarkIcon = resolveLandmarkIcon(graphNode);
    const primaryForce = controllingForceNames?.[0];
    const ringColor = primaryForce?.color ?? tone;
    return (
      <div
        className={cn(
          "group relative flex h-full w-full cursor-pointer flex-col items-center justify-start pt-1 transition-[opacity,transform] duration-150 focus-visible:outline-none",
          active && "scale-[1.03]",
          dimmed && "opacity-30",
        )}
        tabIndex={0}
        aria-label={`${graphNode.label}，${metaText}`}
      >
        <NodeHandles mapCentered />
        <div className="relative flex items-center justify-center">
          <div className={cn("flex h-11 w-11 items-center justify-center rounded-full border-2 bg-background shadow-sm transition-shadow duration-150", (active || selected) && "ring-4 ring-primary/20 shadow-md")} style={{ borderColor: ringColor }}>
            <div className="flex h-8 w-8 items-center justify-center rounded-full text-white" style={{ backgroundColor: tone }}>
              <LandmarkIcon className="h-4 w-4" aria-hidden="true" />
            </div>
          </div>
          {controllingForceNames && controllingForceNames.length > 0 ? (
            <span className="absolute -bottom-0.5 -right-1 flex items-center gap-0.5 rounded-full bg-background px-1 py-0.5 shadow-sm" title={controllingForceNames.map((item) => item.name).join(" / ")}>
              {controllingForceNames.slice(0, 3).map((force) => <span key={force.id} className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: force.color }} />)}
            </span>
          ) : null}
        </div>
        <div className={cn("mt-1.5 max-w-[162px] rounded-xl bg-background/92 px-2.5 py-1 text-center shadow-sm backdrop-blur-sm transition-colors", selected && "bg-primary/10 ring-1 ring-primary/40")}>
          <div className="truncate text-[13px] font-semibold leading-4 text-foreground">{graphNode.label}</div>
          <div className="mt-0.5 truncate text-[10px] leading-3.5 text-muted-foreground">{metaText}</div>
        </div>
        <NodeTooltip id={graphNode.id} label={graphNode.label} items={detailItems} selected={selected} />
      </div>
    );
  }

  const OrgIcon = resolveOrganizationIcon(graphNode.type);
  const previewLine = graphNode.objective || graphNode.pressure || graphNode.position || graphNode.summary;
  const territoryAccent = getTerritoryColor(graphNode.id);

  return (
    <div
      className={cn(
        "group relative flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border bg-background/95 px-3.5 py-2.5 shadow-sm transition-[opacity,box-shadow,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
        isFaction ? "bg-muted/30" : "bg-background/95",
        (active || selected) && "shadow-md ring-2 ring-primary/20",
        dimmed && "opacity-30",
      )}
      style={{ borderColor: selected || active ? tone : "hsl(var(--border) / 0.65)" }}
      tabIndex={0}
      aria-label={`${graphNode.label}，${metaText}`}
    >
      <NodeHandles />
      <span className={isFaction ? "absolute inset-x-0 top-0 h-1" : "absolute inset-y-2.5 left-0 w-1 rounded-r-full"} style={{ backgroundColor: tone }} aria-hidden="true" />
      <div className="flex min-w-0 items-start gap-2.5 pl-1">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white" style={{ backgroundColor: tone }}>
          <OrgIcon className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <div className="truncate text-[14px] font-semibold leading-5 text-foreground">{graphNode.label}</div>
            <span className="shrink-0 rounded-full bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">{metaText}</span>
          </div>
          {previewLine ? <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">{previewLine}</p> : null}
        </div>
      </div>
      {territoryCount && territoryCount > 0 ? (
        <div className="mt-1 flex items-center justify-end gap-1.5 pl-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-foreground/80">
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: territoryAccent }} />
            {uiI18n.t("mapTerritoryCount", { ns: "worlds", count: territoryCount })}
          </span>
        </div>
      ) : null}
      <NodeTooltip id={graphNode.id} label={graphNode.label} items={detailItems} selected={selected} />
    </div>
  );
}

export function WorldGraphEdge(props: EdgeProps<WorldFlowEdge>) {
  useUiTranslation("worlds");
  const data = props.data;
  if (!data) return null;
  const [edgePath, labelX, labelY] = buildCurvedEdgePath(
    props.sourceX,
    props.sourceY,
    props.targetX,
    props.targetY,
    data.curveOffset,
  );
  const routeStyle = getRouteStyle(data.graphEdge.routeType, data.graphEdge.relation);
  const relationStyle = getRelationStyle(data.graphEdge);
  const stroke = data.layout === "map" ? routeStyle.stroke : relationStyle.stroke;
  const dash = data.layout === "map" ? routeStyle.dash : relationStyle.dash;
  const lineOpacity = data.dimmed ? 0.14 : data.active ? 0.96 : data.layout === "map" ? 0.72 : 0.62;
  const showShortLabel = data.labelVisible || data.detailOpen || data.active;

  return (
    <>
      <BaseEdge
        id={props.id}
        path={edgePath}
        markerEnd={props.markerEnd}
        interactionWidth={28}
        style={{
          stroke,
          strokeWidth: data.active ? 3.2 : data.layout === "map" ? 2.4 : 2,
          strokeDasharray: dash,
          opacity: lineOpacity,
          transition: "opacity 150ms ease, stroke-width 150ms ease",
        }}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan absolute z-20"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: "all",
          }}
          onMouseEnter={() => data.onHoverChange(props.id)}
          onMouseLeave={() => data.onHoverChange(null)}
        >
          {showShortLabel ? (
            <button
              type="button"
              className={cn(
                "inline-flex items-center gap-1 rounded-full border border-border/55 bg-background/95 px-2.5 py-0.5 text-[11px] font-medium text-foreground/80 shadow-sm backdrop-blur-sm transition-all",
                data.active && "border-primary/40 bg-background text-foreground shadow",
                data.dimmed && "opacity-30",
              )}
              onClick={(event) => {
                event.stopPropagation();
                data.onSelect(props.id);
              }}
              aria-label={uiI18n.t("and", {ns: "worlds", sourceLabel: uiTextValue((data.sourceLabel), "template"), targetLabel: uiTextValue((data.targetLabel), "template"), relation: uiTextValue((data.graphEdge.relation), "template")})}
            >
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: stroke }} />
              <span>{data.shortLabel}</span>
              {data.layout === "map" && data.graphEdge.distanceHint && data.active ? (
                <span className="text-[10px] text-muted-foreground">· {data.graphEdge.distanceHint}</span>
              ) : null}
            </button>
          ) : null}

          {data.detailOpen && !data.detailPinned ? (
            <div
              className="pointer-events-none absolute left-1/2 top-[calc(100%+8px)] z-30 w-64 -translate-x-1/2 rounded-2xl border border-border/60 bg-popover p-3 text-left text-xs text-popover-foreground shadow-lg"
              role="tooltip"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <Network className="h-3.5 w-3.5 text-primary" />
                <span className="truncate">{data.sourceLabel}</span>
                <span className="text-muted-foreground">→</span>
                <span className="truncate">{data.targetLabel}</span>
              </div>
              <div className="mt-1.5 leading-5 text-muted-foreground">{data.graphEdge.relation || uiI18n.t("related", {ns: "worlds"})}</div>
              {data.graphEdge.tension ? (
                <div className="mt-1 text-foreground/85">{data.graphEdge.tension}</div>
              ) : null}
              {data.layout === "map" ? (
                <div className="mt-2 space-y-1 border-t border-border/45 pt-2 text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <Route className="h-3.5 w-3.5" />
                    {routeStyle.label}{data.graphEdge.distanceHint ? ` · ${data.graphEdge.distanceHint}` : ""}
                  </div>
                  {data.graphEdge.risk ? (
                    <div className="flex items-start gap-1.5">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{data.graphEdge.risk}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {data.detailPinned ? <div className="mt-2 text-[10px] text-muted-foreground">{uiI18n.t("clickAnEmptyAreaOfTheCanvasToClose", {ns: "worlds"})}</div> : null}
            </div>
          ) : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

