import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Panel, ViewportPortal } from "@xyflow/react";
import {
  RELATION_STYLES,
  type GraphLayout,
  type RegionLabelAnchor,
  type TerritoryHalo,
} from "./worldGraphLayout";

interface WorldMapBackdropProps {
  width: number;
  height: number;
  territoryHalos: TerritoryHalo[];
  regionAnchors: RegionLabelAnchor[];
  showTerritories: boolean;
  activeForceIds?: Set<string>;
}

/** Cartographic overlay rendered in flow coordinate space so graticule ticks, territory halos, and region labels pan and zoom with landmarks. */
export function WorldMapBackdrop({
  width,
  height,
  territoryHalos,
  regionAnchors,
  showTerritories,
  activeForceIds,
}: WorldMapBackdropProps) {
  const pad = 26;
  const xTicks = [0.2, 0.35, 0.5, 0.65, 0.8];
  const yTicks = [0.25, 0.5, 0.75];

  return (
    <ViewportPortal>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="pointer-events-none absolute left-0 top-0 overflow-visible"
        aria-hidden="true"
      >
        {/* Fine cartographic frame, ticks, and graticule */}
        <g stroke="hsl(var(--foreground))" fill="none">
          <rect
            x={pad}
            y={pad}
            width={width - pad * 2}
            height={height - pad * 2}
            rx={14}
            strokeOpacity={0.14}
            strokeWidth={1}
          />
          <rect
            x={pad + 5}
            y={pad + 5}
            width={width - (pad + 5) * 2}
            height={height - (pad + 5) * 2}
            rx={10}
            strokeOpacity={0.07}
            strokeWidth={0.8}
            strokeDasharray="4 6"
          />
          {xTicks.map((ratio) => {
            const x = width * ratio;
            return (
              <g key={`xt-${ratio}`}>
                <line x1={x} y1={pad} x2={x} y2={pad + 7} strokeOpacity={0.22} strokeWidth={0.9} />
                <line x1={x} y1={height - pad - 7} x2={x} y2={height - pad} strokeOpacity={0.22} strokeWidth={0.9} />
                <line x1={x} y1={pad + 12} x2={x} y2={height - pad - 12} strokeOpacity={0.055} strokeWidth={0.7} strokeDasharray="2 9" />
              </g>
            );
          })}
          {yTicks.map((ratio) => {
            const y = height * ratio;
            return (
              <g key={`yt-${ratio}`}>
                <line x1={pad} y1={y} x2={pad + 7} y2={y} strokeOpacity={0.22} strokeWidth={0.9} />
                <line x1={width - pad - 7} y1={y} x2={width - pad} y2={y} strokeOpacity={0.22} strokeWidth={0.9} />
                <line x1={pad + 12} y1={y} x2={width - pad - 12} y2={y} strokeOpacity={0.055} strokeWidth={0.7} strokeDasharray="2 9" />
              </g>
            );
          })}
        </g>

        {/* Territory control halos */}
        {showTerritories && territoryHalos.map((halo) => {
          const highlighted = !activeForceIds?.size || activeForceIds.has(halo.forceId);
          return (
            <g key={halo.forceId} style={{ transition: "opacity 180ms ease" }} opacity={highlighted ? 1 : 0.22}>
              <ellipse
                cx={halo.cx}
                cy={halo.cy}
                rx={halo.rx}
                ry={halo.ry}
                fill={halo.color}
                fillOpacity={0.08}
                stroke={halo.color}
                strokeOpacity={0.32}
                strokeWidth={1.3}
                strokeDasharray="6 5"
              />
              <ellipse
                cx={halo.cx}
                cy={halo.cy}
                rx={Math.max(40, halo.rx - 7)}
                ry={Math.max(30, halo.ry - 7)}
                fill="none"
                stroke={halo.color}
                strokeOpacity={0.14}
                strokeWidth={0.9}
              />
              {halo.forceLabel ? (
                <text
                  x={halo.cx}
                  y={halo.cy + halo.ry - 11}
                  textAnchor="middle"
                  fill={halo.color}
                  fillOpacity={0.78}
                  fontSize={11}
                  fontWeight={600}
                  letterSpacing="0.08em"
                >
                  {halo.forceLabel}
                </text>
              ) : null}
            </g>
          );
        })}

        {/* Region watermarks */}
        {regionAnchors.map((anchor) => (
          <text
            key={anchor.region}
            x={anchor.x}
            y={anchor.y}
            textAnchor="middle"
            fill="hsl(var(--foreground))"
            fillOpacity={0.44}
            fontSize={11.5}
            fontWeight={600}
            letterSpacing="0.18em"
          >
            {anchor.region}
          </text>
        ))}
      </svg>
    </ViewportPortal>
  );
}

export function WorldMapCompass() {
  useUiTranslation("worlds");
  return (
    <Panel position="top-right" className="pointer-events-none m-3 sm:m-4">
      <div className="relative grid h-14 w-14 place-items-center rounded-full border border-border/55 bg-background/80 text-[10px] font-semibold text-muted-foreground shadow-sm backdrop-blur-sm sm:h-16 sm:w-16">
        <svg viewBox="0 0 40 40" className="h-8 w-8 text-muted-foreground/75 sm:h-9 sm:w-9" aria-hidden="true">
          <circle cx="20" cy="20" r="15" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
          <circle cx="20" cy="20" r="11.5" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="2 3" strokeWidth="0.8" />
          <polygon points="20,5 23,20 20,17 17,20" fill="hsl(var(--primary))" />
          <polygon points="20,35 23,20 20,23 17,20" fill="currentColor" fillOpacity="0.45" />
          <line x1="7" y1="20" x2="33" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1" />
        </svg>
        <span className="absolute top-0.5 text-[9px] text-primary">{uiI18n.t("north", { ns: "worlds" })}</span>
        <span className="absolute bottom-0.5 text-[9px]">{uiI18n.t("south", { ns: "worlds" })}</span>
        <span className="absolute left-1 text-[9px]">{uiI18n.t("west", { ns: "worlds" })}</span>
        <span className="absolute right-1 text-[9px]">{uiI18n.t("east", { ns: "worlds" })}</span>
      </div>
    </Panel>
  );
}

export function WorldGraphLegend({ layout, hasInspector }: { layout: GraphLayout; hasInspector: boolean }) {
  useUiTranslation("worlds");
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-border/25 px-4 py-2 text-xs text-muted-foreground sm:px-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {layout === "map" ? (
          <>
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#0284c7]" />{uiI18n.t("mapLegendLowRisk", { ns: "worlds" })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#d97706]" />{uiI18n.t("mapLegendMediumRisk", { ns: "worlds" })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#dc2626]" />{uiI18n.t("mapLegendHighRisk", { ns: "worlds" })}</span>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded-full" style={{ backgroundColor: RELATION_STYLES.alliance.stroke }} />{uiI18n.t("mapLegendAlliance", { ns: "worlds" })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded-full" style={{ backgroundColor: RELATION_STYLES.hostile.stroke }} />{uiI18n.t("mapLegendHostile", { ns: "worlds" })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded-full" style={{ backgroundColor: RELATION_STYLES.tension.stroke }} />{uiI18n.t("mapLegendTension", { ns: "worlds" })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded-full" style={{ backgroundColor: RELATION_STYLES.affiliation.stroke }} />{uiI18n.t("mapLegendAffiliation", { ns: "worlds" })}</span>
          </>
        )}
      </div>
      <span className="hidden sm:inline">{hasInspector ? uiI18n.t("dragTheCanvasToPanAndNodesToArrange", { ns: "worlds" }) : uiI18n.t("mapInspectorClickHint", { ns: "worlds" })}</span>
    </div>
  );
}


