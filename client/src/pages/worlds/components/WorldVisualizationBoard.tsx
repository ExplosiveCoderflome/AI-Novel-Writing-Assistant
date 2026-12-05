import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useCallback, useMemo, useState } from "react";
import type { WorldVisualizationPayload } from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import WorldGraphCanvas from "./visualization/WorldGraphCanvas";
import WorldTimelinePanel from "./visualization/WorldTimelinePanel";

interface WorldVisualizationBoardProps {
  payload?: WorldVisualizationPayload;
  initialMode?: "faction" | "geography" | "power" | "timeline";
}

const FACTION_TYPE_LABELS: Record<string, string> = {
  get all(){return uiI18n.t("presentation.allTypes", {ns: "worlds"});},
  get state(){return uiI18n.t("presentation.regime", {ns: "worlds"});},
  get faction(){return uiI18n.t("presentation.faction", {ns: "worlds"});},
  get race(){return uiI18n.t("presentation.species", {ns: "worlds"});},
  get organization(){return uiI18n.t("presentation.organization", {ns: "worlds"});},
  get other(){return uiI18n.t("presentation.other", {ns: "worlds"});},
};

const FACTION_TYPE_COLORS: Record<string, string> = {
  state: "#2563eb",
  faction: "#0d9488",
  race: "#d97706",
  organization: "#7c3aed",
  other: "#64748b",
};

export default function WorldVisualizationBoard({ payload, initialMode = "faction" }: WorldVisualizationBoardProps) {
  useUiTranslation("worlds");
  const [mode, setMode] = useState(initialMode);
  const [keyword, setKeyword] = useState("");
  const [factionType, setFactionType] = useState("all");
  const [timelineLimit, setTimelineLimit] = useState(8);
  const [pendingFocus, setPendingFocus] = useState<{ mode: "faction" | "geography"; nodeId: string } | null>(null);

  const factionTypeOptions = useMemo(() => {
    const types = Array.from(
      new Set((payload?.factionGraph.nodes ?? []).map((node) => node.type?.trim()).filter(Boolean)),
    );
    return ["all", ...types];
  }, [payload?.factionGraph.nodes]);

  const forceNameById = useMemo(
    () => new Map((payload?.factionGraph.nodes ?? []).map((node) => [node.id, node.label])),
    [payload?.factionGraph.nodes],
  );
  const locationNameById = useMemo(
    () => new Map((payload?.geographyMap.nodes ?? []).map((node) => [node.id, node.label])),
    [payload?.geographyMap.nodes],
  );

  const factionNodes = useMemo(() => {
    const source = payload?.factionGraph.nodes ?? [];
    return source.filter((node) => {
      const matchType = factionType === "all" || node.type === factionType;
      const matchKeyword = keyword.trim()
        ? node.label.toLowerCase().includes(keyword.trim().toLowerCase())
        : true;
      return matchType && matchKeyword;
    });
  }, [factionType, keyword, payload?.factionGraph.nodes]);

  const factionNodeIds = useMemo(() => new Set(factionNodes.map((node) => node.id)), [factionNodes]);
  const factionEdges = useMemo(
    () => (payload?.factionGraph.edges ?? []).filter(
      (edge) => factionNodeIds.has(edge.source) && factionNodeIds.has(edge.target),
    ),
    [factionNodeIds, payload?.factionGraph.edges],
  );

  const geographyNodes = useMemo(() => {
    const source = payload?.geographyMap.nodes ?? [];
    return source.filter((node) => (
      keyword.trim() ? node.label.toLowerCase().includes(keyword.trim().toLowerCase()) : true
    ));
  }, [keyword, payload?.geographyMap.nodes]);
  const geographyNodeIds = useMemo(() => new Set(geographyNodes.map((node) => node.id)), [geographyNodes]);
  const geographyEdges = useMemo(
    () => (payload?.geographyMap.edges ?? []).filter(
      (edge) => geographyNodeIds.has(edge.source) && geographyNodeIds.has(edge.target),
    ),
    [geographyNodeIds, payload?.geographyMap.edges],
  );

  const filteredPower = useMemo(() => {
    const source = payload?.powerTree ?? [];
    if (!keyword.trim()) {
      return source;
    }
    const lower = keyword.trim().toLowerCase();
    return source.filter((item) => item.level.toLowerCase().includes(lower) || item.description.toLowerCase().includes(lower));
  }, [keyword, payload?.powerTree, uiI18n.resolvedLanguage]);

  const filteredTimeline = useMemo(() => {
    const source = payload?.timeline ?? [];
    const byKeyword = keyword.trim()
      ? source.filter((item) => `${item.year} ${item.event}`.toLowerCase().includes(keyword.trim().toLowerCase()))
      : source;
    return byKeyword.slice(0, timelineLimit);
  }, [keyword, payload?.timeline, timelineLimit]);

  const handleCrossGraphJump = useCallback((target: { mode: "faction" | "geography"; nodeId: string }) => {
    setKeyword("");
    if (target.mode === "faction") setFactionType("all");
    setMode(target.mode);
    setPendingFocus(target);
  }, []);

  const clearPendingFocus = useCallback(() => setPendingFocus(null), []);

  const factionColor = useCallback((type?: string) => FACTION_TYPE_COLORS[type ?? "other"] ?? FACTION_TYPE_COLORS.other, []);

  return (
    <section className="space-y-3 border-t border-border/30 pt-3.5" aria-label={uiI18n.t("worldGraphs", {ns: "worlds"})}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex gap-1 overflow-x-auto rounded-full bg-muted/35 p-1">
          {[
            { value: "faction", label: uiI18n.t("presentation.organizationGraph", {ns: "worlds"}) },
            { value: "geography", label: uiI18n.t("presentation.geographicMap", {ns: "worlds"}) },
            { value: "power", label: uiI18n.t("presentation.powerSystem", {ns: "worlds"}) },
            { value: "timeline", label: uiI18n.t("presentation.worldTimeline", {ns: "worlds"}) },
          ].map((item) => (
            <Button
              key={item.value}
              type="button"
              size="sm"
              variant={mode === item.value ? "default" : "ghost"}
              className="shrink-0 rounded-full"
              onClick={() => setMode(item.value as typeof mode)}
            >
              {item.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            className="w-full rounded-full sm:w-64"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={uiI18n.t("filterByNameOrKeyword", {ns: "worlds"})}
          />
          {mode === "timeline" ? (
            <label className="flex items-center gap-2 rounded-full bg-muted/30 px-4 text-xs text-muted-foreground">
              <span>{uiI18n.t("show", {ns: "worlds"})}</span>
              <input type="range" min={3} max={20} step={1} value={timelineLimit} onChange={(event) => setTimelineLimit(Number(event.target.value))} />
              <span className="tabular-nums">{timelineLimit}</span>
            </label>
          ) : null}
        </div>
      </div>

      {mode === "faction" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 px-1">
            {factionTypeOptions.map((type) => {
              const active = factionType === type;
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFactionType(type)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground" : "bg-muted/45 text-foreground/80 hover:bg-muted"}`}
                >
                  {type !== "all" ? (
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: active ? "currentColor" : FACTION_TYPE_COLORS[type] ?? FACTION_TYPE_COLORS.other }}
                    />
                  ) : null}
                  <span>{FACTION_TYPE_LABELS[type] ?? type}</span>
                </button>
              );
            })}
          </div>
          <WorldGraphCanvas
            title={uiI18n.t("organizationGraphNodesRelationships", {ns: "worlds", length: uiTextValue((factionNodes.length), "template"), length2: uiTextValue((factionEdges.length), "template")})}
            nodes={factionNodes}
            edges={factionEdges}
            colorByType={factionColor}
            forceNameById={forceNameById}
            locationNameById={locationNameById}
            focusNodeId={pendingFocus?.mode === "faction" ? pendingFocus.nodeId : null}
            onFocusHandled={clearPendingFocus}
            onJumpToCrossGraph={handleCrossGraphJump}
          />
        </div>
      ) : null}

      {mode === "geography" ? (
        <WorldGraphCanvas
          title={uiI18n.t("worldMapLocationsRoutes", {ns: "worlds", length: uiTextValue((geographyNodes.length), "template"), length2: uiTextValue((geographyEdges.length), "template")})}
          nodes={geographyNodes}
          edges={geographyEdges}
          layout="map"
          forceNameById={forceNameById}
          locationNameById={locationNameById}
          focusNodeId={pendingFocus?.mode === "geography" ? pendingFocus.nodeId : null}
          onFocusHandled={clearPendingFocus}
          onJumpToCrossGraph={handleCrossGraphJump}
        />
      ) : null}

      {mode === "power" ? (
        <div className="rounded-3xl bg-muted/20 p-5">
          <div className="mb-3 font-medium"><UiText namespace="worlds" messageKey="powerSystemItems" values={{length: (filteredPower.length)}} /></div>
          <div className="grid gap-3 md:grid-cols-2">
            {filteredPower.map((item) => (
              <div key={payload?.powerTree.indexOf(item) ?? item.level} className="rounded-2xl bg-muted/25 p-4">
                <div className="text-xs font-semibold text-primary">{item.level}</div>
                <div className="mt-1 text-sm leading-6">{item.description}</div>
              </div>
            ))}
            {filteredPower.length === 0 ? <div className="text-sm text-muted-foreground">{uiI18n.t("noMatchingContent", {ns: "worlds"})}</div> : null}
          </div>
        </div>
      ) : null}

      {mode === "timeline" ? (
        <WorldTimelinePanel items={filteredTimeline} />
      ) : null}
    </section>
  );
}

