import {
  Anchor,
  Building2,
  Castle,
  Compass,
  Crown,
  Landmark,
  MapPin,
  Mountain,
  Shield,
  Sparkles,
  Swords,
  Trees,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { GraphNode } from "./worldGraphLayout";

export function resolveLandmarkIcon(node: GraphNode): LucideIcon {
  const kind = (node.landmarkKind || node.regionType || "").toLowerCase();
  if (kind === "port") return Anchor;
  if (kind === "fortress" || kind === "border") return Shield;
  if (kind === "city" || kind === "country" || kind === "continent") return Castle;
  if (kind === "institution") return Landmark;
  if (kind === "sanctuary") return Sparkles;
  if (kind === "wilderness") return Trees;
  if (kind === "route") return Compass;
  const terrain = `${node.terrain ?? ""} ${node.label}`.toLowerCase();
  if (/渡|港|码头|河|江|湖|海|水|port|harbor|river|dock/.test(terrain)) return Anchor;
  if (/山|峰|谷|林|荒|原|野|岭|mountain|forest|wild/.test(terrain)) return Mountain;
  if (/关|隘|营|军|堡|墙|刑场|牢|fort|gate|wall|camp/.test(terrain)) return Shield;
  if (/衙|府|院|堂|殿|宫|司|仓|库|hall|court|office|granary/.test(terrain)) return Landmark;
  if (/城|镇|市|坊|街|村|都|city|town|market/.test(terrain)) return Castle;
  return MapPin;
}

export function resolveOrganizationIcon(type?: string): LucideIcon {
  switch (type) {
    case "faction":
      return Crown;
    case "state":
      return Landmark;
    case "organization":
      return Building2;
    case "race":
      return Users;
    default:
      return Swords;
  }
}

export function buildCurvedEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  curveOffset: number,
): [path: string, labelX: number, labelY: number] {
  const midX = (sourceX + targetX) / 2;
  const midY = (sourceY + targetY) / 2;
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const dist = Math.hypot(dx, dy) || 1;
  const normalX = -dy / dist;
  const normalY = dx / dist;
  const bend = Math.min(54, Math.max(16, dist * 0.14)) * (curveOffset === 0 ? 0.55 : curveOffset);
  const ctrlX = midX + normalX * bend;
  const ctrlY = midY + normalY * bend;
  const labelX = 0.25 * sourceX + 0.5 * ctrlX + 0.25 * targetX;
  const labelY = 0.25 * sourceY + 0.5 * ctrlY + 0.25 * targetY;
  return [`M ${sourceX} ${sourceY} Q ${ctrlX} ${ctrlY} ${targetX} ${targetY}`, labelX, labelY];
}
