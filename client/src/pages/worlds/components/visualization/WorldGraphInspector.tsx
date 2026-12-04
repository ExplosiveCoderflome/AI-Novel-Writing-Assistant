import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { ArrowRight, Compass, MapPin, Network, Route, ShieldAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  getRelationStyle,
  getRouteStyle,
  getTerritoryColor,
  type GraphEdge,
  type GraphLayout,
  type GraphNode,
} from "./worldGraphLayout";

interface WorldGraphInspectorProps {
  layout: GraphLayout;
  selectedNode: GraphNode | null;
  selectedEdge: (GraphEdge & { id: string }) | null;
  allNodes: GraphNode[];
  allEdges: Array<GraphEdge & { id: string }>;
  forceNameById?: Map<string, string>;
  locationNameById?: Map<string, string>;
  onFocusNode: (nodeId: string) => void;
  onJumpToCrossGraph?: (target: { mode: "faction" | "geography"; nodeId: string }) => void;
  onClose: () => void;
}

function DetailRow({ label, value }: { label: string; value?: string | null }) {
  if (!value?.trim()) return null;
  return (
    <div className="space-y-0.5">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <p className="whitespace-pre-wrap break-words text-xs leading-5 text-foreground/90">{value}</p>
    </div>
  );
}

export function WorldGraphInspector({
  layout,
  selectedNode,
  selectedEdge,
  allNodes,
  allEdges,
  forceNameById,
  locationNameById,
  onFocusNode,
  onJumpToCrossGraph,
  onClose,
}: WorldGraphInspectorProps) {
  useUiTranslation("worlds");
  if (!selectedNode && !selectedEdge) return null;

  const nodeById = new Map(allNodes.map((item) => [item.id, item]));
  const isMap = layout === "map";

  if (selectedEdge) {
    const sourceNode = nodeById.get(selectedEdge.source);
    const targetNode = nodeById.get(selectedEdge.target);
    const routeStyle = getRouteStyle(selectedEdge.routeType, selectedEdge.relation);
    const relationStyle = getRelationStyle(selectedEdge);
    const stroke = isMap ? routeStyle.stroke : relationStyle.stroke;

    return (
      <aside className="flex max-h-[42dvh] w-full shrink-0 flex-col border-t border-border/40 bg-background/95 lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
        <div className="flex items-center justify-between gap-2 border-b border-border/35 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            {isMap ? <Route className="h-4 w-4 text-primary" /> : <Network className="h-4 w-4 text-primary" />}
            <span>{isMap ? uiI18n.t("mapInspectorRouteTitle", { ns: "worlds" }) : uiI18n.t("mapInspectorRelationTitle", { ns: "worlds" })}</span>
          </div>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 rounded-full" onClick={onClose} aria-label={uiI18n.t("mapInspectorClose", { ns: "worlds" })}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div className="rounded-xl bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground">
              <button type="button" className="hover:text-primary hover:underline" onClick={() => onFocusNode(selectedEdge.source)}>
                {sourceNode?.label ?? selectedEdge.source}
              </button>
              <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              <button type="button" className="hover:text-primary hover:underline" onClick={() => onFocusNode(selectedEdge.target)}>
                {targetNode?.label ?? selectedEdge.target}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-background/85 px-2.5 py-0.5 text-xs font-medium text-foreground">
                <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: stroke }} />
                {selectedEdge.relation || uiI18n.t("related", { ns: "worlds" })}
              </span>
              {isMap && selectedEdge.distanceHint ? (
                <span className="inline-flex items-center rounded-full bg-background/85 px-2.5 py-0.5 text-xs text-muted-foreground">
                  {selectedEdge.distanceHint}
                </span>
              ) : null}
            </div>
          </div>

          {isMap ? (
            <>
              <DetailRow label={uiI18n.t("mapInspectorStoryRole", { ns: "worlds" })} value={selectedEdge.risk} />
            </>
          ) : (
            <>
              <DetailRow label={uiI18n.t("mapInspectorTension", { ns: "worlds" })} value={selectedEdge.tension} />
              <DetailRow label={uiI18n.t("mapInspectorDetail", { ns: "worlds" })} value={selectedEdge.detail} />
            </>
          )}
        </div>
      </aside>
    );
  }

  if (!selectedNode) return null;

  const connectedEdges = allEdges.filter((edge) => edge.source === selectedNode.id || edge.target === selectedNode.id);

  return (
    <aside className="flex max-h-[42dvh] w-full shrink-0 flex-col border-t border-border/40 bg-background/95 lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between gap-2 border-b border-border/35 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
          {isMap ? <MapPin className="h-4 w-4 shrink-0 text-primary" /> : <Network className="h-4 w-4 shrink-0 text-primary" />}
          <span className="truncate">{isMap ? uiI18n.t("mapInspectorLocationTitle", { ns: "worlds" }) : uiI18n.t("mapInspectorForceTitle", { ns: "worlds" })}</span>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 rounded-full" onClick={onClose} aria-label={uiI18n.t("mapInspectorClose", { ns: "worlds" })}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="space-y-2">
          <h4 className="break-words text-base font-semibold leading-6 text-foreground">{selectedNode.label}</h4>
          <div className="flex flex-wrap gap-1.5">
            {selectedNode.region ? (
              <span className="inline-flex items-center rounded-full bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-foreground/85">
                {selectedNode.region}
              </span>
            ) : null}
            {selectedNode.terrain ? (
              <span className="inline-flex items-center rounded-full bg-muted/60 px-2.5 py-0.5 text-[11px] text-muted-foreground">
                {selectedNode.terrain}
              </span>
            ) : null}
            {!isMap && selectedNode.factionId && nodeById.has(selectedNode.factionId) ? (
              <button
                type="button"
                onClick={() => onFocusNode(selectedNode.factionId!)}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/15"
              >
                <span>{uiI18n.t("mapInspectorParentFaction", { ns: "worlds" })}：{nodeById.get(selectedNode.factionId)?.label}</span>
              </button>
            ) : null}
          </div>
        </div>

        <DetailRow label={uiI18n.t("mapInspectorSummary", { ns: "worlds" })} value={selectedNode.summary} />

        {isMap ? (
          <>
            <DetailRow label={uiI18n.t("mapInspectorStoryRole", { ns: "worlds" })} value={selectedNode.storyRelevance} />
            {selectedNode.risk ? (
              <div className="rounded-xl bg-warning/10 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-warning">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>{uiI18n.t("mapInspectorRisk", { ns: "worlds" })}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-foreground/90">{selectedNode.risk}</p>
              </div>
            ) : null}

            {(selectedNode.entryConstraint || selectedNode.exitCost) ? (
              <div className="space-y-2 rounded-xl bg-muted/30 p-3">
                <div className="text-[11px] font-semibold text-foreground">{uiI18n.t("mapInspectorAccessGuardrails", { ns: "worlds" })}</div>
                <DetailRow label={uiI18n.t("mapInspectorEntryConstraint", { ns: "worlds" })} value={selectedNode.entryConstraint} />
                <DetailRow label={uiI18n.t("mapInspectorExitCost", { ns: "worlds" })} value={selectedNode.exitCost} />
              </div>
            ) : null}

            {selectedNode.controllingForceIds?.length ? (
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground">{uiI18n.t("mapInspectorControllingForces", { ns: "worlds" })}</div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedNode.controllingForceIds.map((forceId) => {
                    const label = forceNameById?.get(forceId) ?? forceId;
                    const color = getTerritoryColor(forceId);
                    return onJumpToCrossGraph && forceNameById?.has(forceId) ? (
                      <button
                        key={forceId}
                        type="button"
                        onClick={() => onJumpToCrossGraph({ mode: "faction", nodeId: forceId })}
                        className="inline-flex items-center gap-1.5 rounded-full bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-primary/12 hover:text-primary"
                        title={uiI18n.t("mapInspectorJumpToFaction", { ns: "worlds" })}
                      >
                        <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                        <span>{label}</span>
                        <ArrowRight className="h-3 w-3 opacity-60" />
                      </button>
                    ) : (
                      <span key={forceId} className="inline-flex items-center gap-1.5 rounded-full bg-muted/50 px-2.5 py-1 text-xs text-foreground/85">
                        <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                        <span>{label}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <DetailRow label={uiI18n.t("mapInspectorPosition", { ns: "worlds" })} value={selectedNode.position} />
            <DetailRow label={uiI18n.t("mapInspectorDoctrine", { ns: "worlds" })} value={selectedNode.doctrine} />
            <DetailRow label={uiI18n.t("mapInspectorLeader", { ns: "worlds" })} value={selectedNode.leader} />
            <DetailRow label={uiI18n.t("mapInspectorPowerBase", { ns: "worlds" })} value={selectedNode.baseOfPower} />
            <DetailRow label={uiI18n.t("mapInspectorObjective", { ns: "worlds" })} value={selectedNode.objective} />
            <DetailRow label={uiI18n.t("mapInspectorPressure", { ns: "worlds" })} value={selectedNode.pressure} />
            <DetailRow label={uiI18n.t("mapInspectorStoryRole", { ns: "worlds" })} value={selectedNode.narrativeRole} />

            {selectedNode.controlledLocationIds?.length ? (
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground">{uiI18n.t("mapInspectorControlledLocations", { ns: "worlds" })}</div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedNode.controlledLocationIds.map((locId) => {
                    const label = locationNameById?.get(locId) ?? locId;
                    return onJumpToCrossGraph && locationNameById?.has(locId) ? (
                      <button
                        key={locId}
                        type="button"
                        onClick={() => onJumpToCrossGraph({ mode: "geography", nodeId: locId })}
                        className="inline-flex items-center gap-1.5 rounded-full bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-primary/12 hover:text-primary"
                        title={uiI18n.t("mapInspectorJumpToLocation", { ns: "worlds" })}
                      >
                        <Compass className="h-3 w-3 text-muted-foreground" />
                        <span>{label}</span>
                        <ArrowRight className="h-3 w-3 opacity-60" />
                      </button>
                    ) : (
                      <span key={locId} className="inline-flex items-center rounded-full bg-muted/50 px-2.5 py-1 text-xs text-foreground/85">
                        {label}
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </>
        )}

        <div className="space-y-2 border-t border-border/35 pt-3">
          <div className="text-[11px] font-medium text-muted-foreground">
            {isMap ? uiI18n.t("mapInspectorConnectedRoutes", { ns: "worlds" }) : uiI18n.t("mapInspectorRelatedForces", { ns: "worlds" })} ({connectedEdges.length})
          </div>
          {connectedEdges.length ? (
            <div className="space-y-1.5">
              {connectedEdges.map((edge) => {
                const peerId = edge.source === selectedNode.id ? edge.target : edge.source;
                const peer = nodeById.get(peerId);
                const stroke = isMap ? getRouteStyle(edge.routeType, edge.relation).stroke : getRelationStyle(edge).stroke;
                return (
                  <button
                    key={edge.id}
                    type="button"
                    onClick={() => onFocusNode(peerId)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/30 px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted/60"
                  >
                    <span className="min-w-0 truncate font-medium text-foreground">{peer?.label ?? peerId}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: stroke }} />
                      {edge.relation}{edge.distanceHint ? ` · ${edge.distanceHint}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{uiI18n.t("mapInspectorNoConnections", { ns: "worlds" })}</p>
          )}
        </div>
      </div>
    </aside>
  );
}
