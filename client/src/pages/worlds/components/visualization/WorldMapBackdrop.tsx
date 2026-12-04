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

/** Cartographic layer rendered in flow coordinate space so contours, territory halos, and region labels pan and zoom with landmarks. */
export function WorldMapBackdrop({
  width,
  height,
  territoryHalos,
  regionAnchors,
  showTerritories,
  activeForceIds,
}: WorldMapBackdropProps) {
  return (
    <ViewportPortal>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="pointer-events-none absolute left-0 top-0 overflow-visible"
        aria-hidden="true"
      >
        {/* Subtle cartographic contour rings & graticule */}
        <g opacity={0.14} stroke="hsl(var(--foreground))" fill="none">
          <ellipse cx={width * 0.5} cy={height * 0.5} rx={width * 0.44} ry={height * 0.43} strokeDasharray="3 7" strokeWidth={1} />
          <ellipse cx={width * 0.5} cy={height * 0.5} rx={width * 0.3} ry={height * 0.29} strokeDasharray="2 8" strokeWidth={0.9} />
          <path
            d={`M ${width * 0.08} ${height * 0.26} Q ${width * 0.32} ${height * 0.14}, ${width * 0.54} ${height * 0.22} T ${width * 0.92} ${height * 0.2}`}
            strokeWidth={0.9}
            strokeDasharray="6 6"
          />
          <path
            d={`M ${width * 0.06} ${height * 0.78} Q ${width * 0.36} ${height * 0.68}, ${width * 0.62} ${height * 0.76} T ${width * 0.94} ${height * 0.72}`}
            strokeWidth={0.9}
            strokeDasharray="6 6"
          />
          <line x1={width * 0.5} y1={24} x2={width * 0.5} y2={height - 24} strokeWidth={0.6} strokeDasharray="2 10" />
          <line x1={32} y1={height * 0.5} x2={width - 32} y2={height * 0.5} strokeWidth={0.6} strokeDasharray="2 10" />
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
                fillOpacity={0.075}
                stroke={halo.color}
                strokeOpacity={0.28}
                strokeWidth={1.3}
                strokeDasharray="6 5"
              />
              {halo.forceLabel ? (
                <text
                  x={halo.cx}
                  y={halo.cy + halo.ry - 10}
                  textAnchor="middle"
                  fill={halo.color}
                  fillOpacity={0.72}
                  fontSize={11}
                  fontWeight={600}
                  letterSpacing="0.06em"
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
            fill="hsl(var(--muted-foreground))"
            fillOpacity={0.65}
            fontSize={11}
            fontWeight={600}
            letterSpacing="0.14em"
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
    <Panel position="top-right" className="pointer-events-none m-4">
      <div className="relative grid h-16 w-16 place-items-center rounded-full border border-border/50 bg-background/80 text-[10px] font-semibold text-muted-foreground shadow-sm backdrop-blur">
        <svg viewBox="0 0 40 40" className="h-9 w-9 text-muted-foreground/70" aria-hidden="true">
          <circle cx="20" cy="20" r="15" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
          <polygon points="20,6 23,20 20,17 17,20" fill="hsl(var(--primary))" />
          <polygon points="20,34 23,20 20,23 17,20" fill="currentColor" fillOpacity="0.45" />
          <line x1="8" y1="20" x2="32" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1" />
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
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border/25 px-5 py-2.5 text-xs text-muted-foreground">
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
      <span>{hasInspector ? uiI18n.t("dragTheCanvasToPanAndNodesToArrange", { ns: "worlds" }) : uiI18n.t("mapInspectorClickHint", { ns: "worlds" })}</span>
    </div>
  );
}

