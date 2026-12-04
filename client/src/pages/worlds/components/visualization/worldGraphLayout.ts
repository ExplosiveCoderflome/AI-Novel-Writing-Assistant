import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { WorldGeographyDirection } from "@ai-novel/shared/types/world";

export type GraphNode = {
  id: string;
  label: string;
  type?: string;
  x?: number;
  y?: number;
  directionHint?: WorldGeographyDirection;
  region?: string;
  regionType?: string;
  landmarkKind?: string;
  terrain?: string;
  summary?: string;
  objective?: string;
  pressure?: string;
  leader?: string;
  baseOfPower?: string;
  position?: string;
  doctrine?: string;
  narrativeRole?: string;
  factionId?: string;
  controllingForceIds?: string[];
  controlledLocationIds?: string[];
  risk?: string;
  riskLevel?: number;
  entryConstraint?: string;
  exitCost?: string;
  storyRelevance?: string;
};

export type GraphEdge = {
  source: string;
  target: string;
  relation: string;
  tension?: string;
  detail?: string;
  relationKind?: "affiliation" | "alliance" | "hostile" | "tension" | "neutral";
  routeType?: string;
  distanceHint?: string;
  direction?: WorldGeographyDirection;
  risk?: string;
};

export type Point = { x: number; y: number };
export type GraphLayout = "graph" | "map";

export const GRAPH_NODE_SIZE = {
  graph: { width: 224, height: 102 },
  map: { width: 168, height: 92 },
} as const;

export const TERRITORY_PALETTE = [
  "#2563eb",
  "#0f766e",
  "#b45309",
  "#7c3aed",
  "#be123c",
  "#0369a1",
  "#4d7c0f",
  "#9333ea",
] as const;

export const ROUTE_STYLES: Record<string, { stroke: string; dash?: string; label: string }> = {
  road: { stroke: "#64748b", label: "道路" },
  river: { stroke: "#0284c7", dash: "6 4", label: "水路" },
  sea: { stroke: "#2563eb", dash: "10 5", label: "海路" },
  portal: { stroke: "#7c3aed", dash: "3 4", label: "秘径" },
  trade: { stroke: "#0d9488", dash: "8 4", label: "商道" },
  military: { stroke: "#dc2626", dash: "5 3", label: "军道" },
  border: { stroke: "#d97706", dash: "4 4", label: "边界" },
  other: { stroke: "#78716c", label: "通道" },
};

export type RelationTone = "affiliation" | "alliance" | "hostile" | "tension" | "neutral";

export const RELATION_STYLES: Record<RelationTone, { stroke: string; dash?: string }> = {
  affiliation: { stroke: "#6366f1", dash: "4 4" },
  alliance: { stroke: "#0d9488" },
  hostile: { stroke: "#dc2626", dash: "6 4" },
  tension: { stroke: "#d97706", dash: "3 3" },
  neutral: { stroke: "#64748b" },
};

const DIRECTION_COORDINATES: Record<WorldGeographyDirection, Point> = {
  north: { x: 50, y: 15 },
  south: { x: 50, y: 85 },
  east: { x: 85, y: 50 },
  west: { x: 15, y: 50 },
  center: { x: 50, y: 50 },
  northeast: { x: 78, y: 22 },
  northwest: { x: 22, y: 22 },
  southeast: { x: 78, y: 78 },
  southwest: { x: 22, y: 78 },
};

interface ForceNode extends SimulationNodeDatum {
  id: string;
  anchorX: number;
  anchorY: number;
}

interface ForceEdge extends SimulationLinkDatum<ForceNode> {
  source: string | ForceNode;
  target: string | ForceNode;
}

type Rect = { x: number; y: number; width: number; height: number };

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getTerritoryColor(forceId: string): string {
  return TERRITORY_PALETTE[hashString(forceId) % TERRITORY_PALETTE.length];
}

function hashGraph(nodes: GraphNode[], edges: GraphEdge[], layout: GraphLayout): number {
  const input = `${layout}|${nodes.map((node) => node.id).sort().join("|")}|${edges
    .map((edge) => `${edge.source}>${edge.target}:${edge.relation}`)
    .sort()
    .join("|")}`;
  return hashString(input);
}

function seededRandom(seed: number) {
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function spreadAxis(values: Array<number | undefined>, padding: number): Array<number | undefined> {
  const finite = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (finite.length < 2) return values;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const range = max - min;
  if (range < 0.5) return values;
  if (range >= 36) {
    return values.map((value) => value == null ? undefined : Math.max(4, Math.min(96, value)));
  }
  return values.map((value) => value == null ? undefined : padding + ((value - min) / range) * (100 - padding * 2));
}

function clampPosition(point: Point, width: number, height: number, layout: GraphLayout): Point {
  const size = GRAPH_NODE_SIZE[layout];
  const halfWidth = size.width / 2;
  const halfHeight = size.height / 2;
  return {
    x: Math.max(halfWidth + 32, Math.min(width - halfWidth - 32, point.x)),
    y: Math.max(halfHeight + 28, Math.min(height - halfHeight - 28, point.y)),
  };
}

function createFactionForceNodes(nodes: GraphNode[], width: number, height: number): ForceNode[] {
  const centerX = width / 2;
  const centerY = height / 2;
  const factions = nodes.filter((node) => node.type === "faction");
  const others = nodes.filter((node) => node.type !== "faction");
  const positioned = new Map<string, Point>();

  if (factions.length > 0 && others.length > 0) {
    const innerRx = Math.min(width * 0.22, Math.max(120, factions.length * 42));
    const innerRy = Math.min(height * 0.22, Math.max(85, factions.length * 26));
    factions.forEach((node, index) => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / factions.length;
      positioned.set(node.id, {
        x: factions.length === 1 ? centerX : centerX + innerRx * Math.cos(angle),
        y: factions.length === 1 ? centerY : centerY + innerRy * Math.sin(angle),
      });
    });
    const outerRx = Math.min(width * 0.39, Math.max(250, others.length * 32));
    const outerRy = Math.min(height * 0.37, Math.max(170, others.length * 18));
    others.forEach((node, index) => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / others.length;
      positioned.set(node.id, {
        x: centerX + outerRx * Math.cos(angle),
        y: centerY + outerRy * Math.sin(angle),
      });
    });
  } else {
    const radiusX = Math.min(width * 0.36, Math.max(230, nodes.length * 30));
    const radiusY = Math.min(height * 0.35, Math.max(155, nodes.length * 17));
    nodes.forEach((node, index) => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / Math.max(nodes.length, 1);
      const ring = nodes.length > 10 && index % 2 === 1 ? 0.72 : 1;
      positioned.set(node.id, {
        x: centerX + radiusX * ring * Math.cos(angle),
        y: centerY + radiusY * ring * Math.sin(angle),
      });
    });
  }

  return nodes.map((node) => {
    const point = positioned.get(node.id) ?? { x: centerX, y: centerY };
    return { id: node.id, x: point.x, y: point.y, anchorX: point.x, anchorY: point.y };
  });
}

function createMapForceNodes(nodes: GraphNode[], width: number, height: number): ForceNode[] {
  const spreadX = spreadAxis(nodes.map((node) => node.x), 14);
  const spreadY = spreadAxis(nodes.map((node) => node.y), 14);
  const innerWidth = width - 220;
  const innerHeight = height - 168;
  return nodes.map((node, index) => {
    const fallback = node.directionHint ? DIRECTION_COORDINATES[node.directionHint] : {
      x: 16 + ((index * 31) % 68),
      y: 16 + ((index * 47) % 68),
    };
    const normalizedX = spreadX[index] ?? fallback.x;
    const normalizedY = spreadY[index] ?? fallback.y;
    const anchorX = 110 + (Math.max(4, Math.min(96, normalizedX)) / 100) * innerWidth;
    const anchorY = 84 + (Math.max(4, Math.min(96, normalizedY)) / 100) * innerHeight;
    return { id: node.id, x: anchorX, y: anchorY, anchorX, anchorY };
  });
}

export function buildGraphLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  width: number,
  height: number,
  layout: GraphLayout,
): Map<string, Point> {
  if (nodes.length === 0) return new Map();
  const forceNodes = layout === "map"
    ? createMapForceNodes(nodes, width, height)
    : createFactionForceNodes(nodes, width, height);
  const nodeIds = new Set(forceNodes.map((node) => node.id));
  const forceEdges: ForceEdge[] = edges
    .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
    .map((edge) => ({ source: edge.source, target: edge.target }));
  const simulation = forceSimulation<ForceNode>(forceNodes)
    .randomSource(seededRandom(hashGraph(nodes, edges, layout)))
    .force("collide", forceCollide<ForceNode>(layout === "map" ? 96 : 136).strength(0.96).iterations(3))
    .stop();

  if (layout === "map") {
    simulation
      .force("anchor-x", forceX<ForceNode>((node) => node.anchorX).strength(0.28))
      .force("anchor-y", forceY<ForceNode>((node) => node.anchorY).strength(0.28))
      .force("charge", forceManyBody<ForceNode>().strength(-85));
  } else {
    simulation
      .force("links", forceLink<ForceNode, ForceEdge>(forceEdges).id((node) => node.id).distance(235).strength(0.25))
      .force("charge", forceManyBody<ForceNode>().strength(-780))
      .force("center", forceCenter(width / 2, height / 2).strength(0.08))
      .force("canvas-x", forceX<ForceNode>(width / 2).strength(0.06))
      .force("canvas-y", forceY<ForceNode>(height / 2).strength(0.06));
  }
  simulation.tick(layout === "map" ? 180 : 220);

  return new Map(forceNodes.map((node) => [
    node.id,
    clampPosition({ x: node.x ?? node.anchorX, y: node.y ?? node.anchorY }, width, height, layout),
  ]));
}

export function truncateText(text: string, maxLength: number): string {
  const trimmed = text.trim();
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function getShortRelation(edge: GraphEdge): string {
  return truncateText(edge.relation || "关系", 6);
}

export function getNodeBadgeText(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "?";
  return trimmed.length <= 2 ? trimmed : trimmed.slice(0, 2);
}

export function getRouteStyle(routeType?: string, relation?: string) {
  if (routeType && ROUTE_STYLES[routeType]) return ROUTE_STYLES[routeType];
  const text = (relation ?? "").toLowerCase();
  if (text.includes("水") || text.includes("河") || text.includes("江") || text.includes("渡") || text.includes("river") || text.includes("canal")) {
    return ROUTE_STYLES.river;
  }
  if (text.includes("海") || text.includes("航") || text.includes("sea")) return ROUTE_STYLES.sea;
  if (text.includes("军") || text.includes("哨") || text.includes("封锁") || text.includes("military")) return ROUTE_STYLES.military;
  if (text.includes("商") || text.includes("贸") || text.includes("粮") || text.includes("trade")) return ROUTE_STYLES.trade;
  if (text.includes("传") || text.includes("密") || text.includes("暗") || text.includes("portal") || text.includes("secret")) return ROUTE_STYLES.portal;
  if (text.includes("边") || text.includes("界") || text.includes("border")) return ROUTE_STYLES.border;
  if (text.includes("路") || text.includes("道") || text.includes("街") || text.includes("road")) return ROUTE_STYLES.road;
  return ROUTE_STYLES.other;
}

export function getRelationTone(edge: GraphEdge): RelationTone {
  if (edge.relationKind) return edge.relationKind;
  const text = `${edge.relation ?? ""} ${edge.tension ?? ""}`.toLowerCase();
  if (text.includes("统属") || text.includes("隶属") || text.includes("下属") || text.includes("affiliation")) return "affiliation";
  if (text.includes("敌对") || text.includes("对抗") || text.includes("压制") || text.includes("仇") || text.includes("战") || text.includes("hostile") || text.includes("rival")) return "hostile";
  if (text.includes("同盟") || text.includes("合作") || text.includes("支援") || text.includes("盟") || text.includes("ally") || text.includes("alliance")) return "alliance";
  if (text.includes("竞争") || text.includes("博弈") || text.includes("制衡") || text.includes("猜忌") || text.includes("摩擦") || text.includes("tension")) return "tension";
  return "neutral";
}

export function getRelationStyle(edge: GraphEdge) {
  return RELATION_STYLES[getRelationTone(edge)];
}

function overlaps(first: Rect, second: Rect, gap = 8): boolean {
  return first.x < second.x + second.width + gap
    && first.x + first.width + gap > second.x
    && first.y < second.y + second.height + gap
    && first.y + first.height + gap > second.y;
}

export function getVisibleEdgeLabelIds(
  edges: Array<GraphEdge & { id: string }>,
  positions: Map<string, Point>,
  layout: GraphLayout,
): Set<string> {
  const size = GRAPH_NODE_SIZE[layout];
  const obstacles: Rect[] = [...positions.values()].map((point) => ({
    x: point.x - size.width / 2,
    y: point.y - size.height / 2,
    width: size.width,
    height: size.height,
  }));
  const visible = new Set<string>();
  edges.forEach((edge) => {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) return;
    const label = getShortRelation(edge);
    const width = Math.max(48, Math.min(104, label.length * 12 + 22));
    const rect: Rect = {
      x: (source.x + target.x) / 2 - width / 2,
      y: (source.y + target.y) / 2 - 12,
      width,
      height: 24,
    };
    if (obstacles.some((obstacle) => overlaps(rect, obstacle, 10))) return;
    visible.add(edge.id);
    obstacles.push(rect);
  });
  return visible;
}

export function getRiskTone(risk?: string, riskLevel?: number): string {
  if (typeof riskLevel === "number") {
    if (riskLevel >= 4) return "#dc2626";
    if (riskLevel >= 3) return "#d97706";
    return "#0284c7";
  }
  if (!risk) return "#0284c7";
  if (/高|危险|封锁|暗杀|战争|失控|禁区|崩溃|fatal|high/i.test(risk)) return "#dc2626";
  if (/中|紧张|巡防|冲突|代价|压力|warn|medium/i.test(risk)) return "#d97706";
  return "#0284c7";
}

export interface TerritoryHalo {
  forceId: string;
  forceLabel: string;
  color: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export function buildTerritoryHalos(
  nodes: GraphNode[],
  positions: Map<string, Point>,
  forceNameById: Map<string, string>,
): TerritoryHalo[] {
  const groups = new Map<string, Point[]>();
  for (const node of nodes) {
    const point = positions.get(node.id);
    if (!point || !node.controllingForceIds?.length) continue;
    const primaryForceId = node.controllingForceIds[0];
    const list = groups.get(primaryForceId) ?? [];
    list.push(point);
    groups.set(primaryForceId, list);
  }
  const halos: TerritoryHalo[] = [];
  for (const [forceId, pts] of groups.entries()) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    halos.push({
      forceId,
      forceLabel: forceNameById.get(forceId) ?? "",
      color: getTerritoryColor(forceId),
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      rx: Math.max(115, (maxX - minX) / 2 + 108),
      ry: Math.max(82, (maxY - minY) / 2 + 78),
    });
  }
  return halos;
}

export interface RegionLabelAnchor {
  region: string;
  x: number;
  y: number;
}

export function buildRegionAnchors(
  nodes: GraphNode[],
  positions: Map<string, Point>,
): RegionLabelAnchor[] {
  const groups = new Map<string, Point[]>();
  for (const node of nodes) {
    const region = node.region?.trim();
    const point = positions.get(node.id);
    if (!region || !point) continue;
    const list = groups.get(region) ?? [];
    list.push(point);
    groups.set(region, list);
  }
  return Array.from(groups.entries()).map(([region, pts]) => {
    const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
    const minY = Math.min(...pts.map((p) => p.y));
    return { region, x: cx, y: minY - 62 };
  });
}

export function edgeHandles(source: Point, target: Point) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { sourceHandle: "source-right", targetHandle: "target-left" }
      : { sourceHandle: "source-left", targetHandle: "target-right" };
  }
  return dy >= 0
    ? { sourceHandle: "source-bottom", targetHandle: "target-top" }
    : { sourceHandle: "source-top", targetHandle: "target-bottom" };
}

export function computeCurveOffsets(edges: Array<GraphEdge & { id: string }>): Map<string, number> {
  const groups = new Map<string, string[]>();
  for (const edge of edges) {
    const key = edge.source < edge.target ? `${edge.source}::${edge.target}` : `${edge.target}::${edge.source}`;
    const list = groups.get(key) ?? [];
    list.push(edge.id);
    groups.set(key, list);
  }
  const offsets = new Map<string, number>();
  for (const ids of groups.values()) {
    if (ids.length === 1) {
      offsets.set(ids[0], 0);
    } else {
      ids.forEach((id, index) => {
        const centered = index - (ids.length - 1) / 2;
        offsets.set(id, centered === 0 ? 0.5 : centered * 1.15);
      });
    }
  }
  return offsets;
}

