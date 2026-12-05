export interface World {
  id: string;
  name: string;
  description?: string | null;
  worldType?: string | null;
  templateKey?: string | null;
  axioms?: string | null;
  background?: string | null;
  geography?: string | null;
  cultures?: string | null;
  magicSystem?: string | null;
  politics?: string | null;
  races?: string | null;
  religions?: string | null;
  technology?: string | null;
  conflicts?: string | null;
  history?: string | null;
  economy?: string | null;
  factions?: string | null;
  status: string;
  version: number;
  selectedDimensions?: string | null;
  selectedElements?: string | null;
  layerStates?: string | null;
  consistencyReport?: string | null;
  overviewSummary?: string | null;
  structureJson?: string | null;
  bindingSupportJson?: string | null;
  structureSchemaVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export type WorldStructureSectionKey =
  | "profile"
  | "rules"
  | "factions"
  | "locations"
  | "relations";

export interface WorldProfile {
  summary: string;
  identity: string;
  tone: string;
  themes: string[];
  coreConflict: string;
}

export interface WorldRule {
  id: string;
  name: string;
  summary: string;
  cost: string;
  boundary: string;
  enforcement: string;
}

export interface WorldRules {
  summary: string;
  axioms: WorldRule[];
  taboo: string[];
  sharedConsequences: string[];
}

export interface WorldFaction {
  id: string;
  name: string;
  position: string;
  doctrine: string;
  goals: string[];
  methods: string[];
  representativeForceIds: string[];
}

export interface WorldForce {
  id: string;
  name: string;
  type: string;
  factionId?: string | null;
  role?: string | null;
  resources?: string[];
  controlledLocationIds?: string[];
  summary: string;
  baseOfPower: string;
  currentObjective: string;
  pressure: string;
  leader?: string | null;
  narrativeRole: string;
}

export interface WorldLocation {
  id: string;
  name: string;
  type?: string | null;
  region?: string | null;
  x?: number;
  y?: number;
  directionHint?: WorldGeographyDirection;
  terrain: string;
  summary: string;
  narrativeFunction: string;
  risk: string;
  riskLevel?: number;
  storyRelevance?: string;
  entryConstraint: string;
  exitCost: string;
  controllingForceIds: string[];
}

export type WorldGeographyDirection =
  | "north"
  | "south"
  | "east"
  | "west"
  | "center"
  | "northeast"
  | "northwest"
  | "southeast"
  | "southwest";

export type WorldGeographyRegionType =
  | "continent"
  | "country"
  | "region"
  | "city"
  | "landmark"
  | "border"
  | "route"
  | "other";

export type WorldGeographyRouteType =
  | "road"
  | "river"
  | "sea"
  | "portal"
  | "trade"
  | "military"
  | "border"
  | "other";

export interface WorldGeographyMapNode {
  id: string;
  label: string;
  x?: number;
  y?: number;
  directionHint?: WorldGeographyDirection;
  region?: string;
  regionType?: WorldGeographyRegionType;
  landmarkKind?: string;
  terrain?: string;
  summary?: string;
  parentId?: string | null;
  controllingForceIds?: string[];
  risk?: string;
  riskLevel?: number;
  entryConstraint?: string;
  exitCost?: string;
  storyRelevance?: string;
}

export interface WorldGeographyMapEdge {
  source: string;
  target: string;
  relation: string;
  routeType?: WorldGeographyRouteType;
  distanceHint?: string;
  direction?: WorldGeographyDirection;
  risk?: string;
}

export interface WorldForceRelation {
  id: string;
  sourceForceId: string;
  targetForceId: string;
  relation: string;
  tension: string;
  detail: string;
}

export interface WorldLocationControlRelation {
  id: string;
  forceId: string;
  locationId: string;
  relation: string;
  detail: string;
}

export interface WorldLocationConnectionRelation {
  id: string;
  sourceLocationId: string;
  targetLocationId: string;
  connectionType: string;
  routeType?: WorldGeographyRouteType;
  distanceHint: string;
  narrativeUse: string;
}

export interface WorldRelations {
  forceRelations: WorldForceRelation[];
  locationControls: WorldLocationControlRelation[];
  locationConnections?: WorldLocationConnectionRelation[];
}

export interface WorldBindingLocationCluster {
  id: string;
  label: string;
  locationIds: string[];
  reason: string;
}

export interface WorldBindingSupport {
  recommendedEntryPoints: string[];
  highPressureForces: string[];
  suggestedLocationClusters: WorldBindingLocationCluster[];
  compatibleConflicts: string[];
  forbiddenCombinations: string[];
}

export interface WorldStructureMeta {
  schemaVersion: number;
  seededFrom?: string | null;
  lastBackfilledAt?: string | null;
  lastGeneratedAt?: string | null;
  lastSectionGenerated?: WorldStructureSectionKey | null;
}

export interface WorldAnswerIntegrationReceipt { version: 1; summary: string; answerHash: string }
/** Versioned persistence receipt; legacy Q/A text is not proof of structured integration. */
export function readWorldAnswerIntegration(value?: string | null): WorldAnswerIntegrationReceipt | null {
  try {
    const receipt = JSON.parse(value ?? "null");
    return receipt?.version === 1 && typeof receipt.summary === "string" && receipt.summary.trim()
      && typeof receipt.answerHash === "string" && receipt.answerHash.length === 64 ? receipt : null;
  } catch { return null; }
}

export interface WorldStructuredData {
  profile: WorldProfile;
  rules: WorldRules;
  factions: WorldFaction[];
  forces: WorldForce[];
  locations: WorldLocation[];
  relations: WorldRelations;
  metadata: WorldStructureMeta;
}

export interface WorldPropertyLibrary {
  id: string;
  name: string;
  description?: string | null;
  category: string;
  worldType?: string | null;
  usageCount: number;
  sourceWorldId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WorldLayerKey =
  | "foundation"
  | "power"
  | "society"
  | "culture"
  | "history"
  | "conflict";

export interface WorldLayerState {
  key: WorldLayerKey;
  status: "pending" | "generated" | "confirmed" | "stale";
  updatedAt?: string;
}

export interface WorldAxiom {
  text: string;
  source?: "user" | "ai";
}

export interface WorldTemplate {
  key: string;
  name: string;
  description: string;
  worldType: string;
  requiredLayers: WorldLayerKey[];
  optionalLayers: WorldLayerKey[];
  classicElements: string[];
  pitfalls: string[];
}

export interface WorldDeepeningQuestion {
  id: string;
  worldId: string;
  priority: "required" | "recommended" | "optional";
  question: string;
  quickOptions?: string[];
  targetLayer?: WorldLayerKey;
  targetField?: string;
  answer?: string | null;
  integratedSummary?: string | null;
  status: "pending" | "answered" | "integrated";
  createdAt: string;
  updatedAt: string;
}

export interface WorldConsistencyIssue {
  id: string;
  worldId: string;
  severity: "pass" | "warn" | "error";
  code: string;
  message: string;
  detail?: string | null;
  source: "rule" | "llm";
  status: "open" | "resolved" | "ignored";
  targetField?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorldConsistencyReport {
  worldId: string;
  score: number;
  summary: string;
  status: "pass" | "warn" | "error";
  generatedAt?: string;
  issues: WorldConsistencyIssue[];
}

export interface WorldSnapshot {
  id: string;
  worldId: string;
  label?: string | null;
  data: string;
  createdAt: string;
}

export interface WorldFactionGraphNode {
  id: string;
  label: string;
  type: string;
  summary?: string;
  objective?: string;
  pressure?: string;
  leader?: string;
  baseOfPower?: string;
  position?: string;
  doctrine?: string;
  narrativeRole?: string;
  factionId?: string;
  controlledLocationIds?: string[];
}

export interface WorldFactionGraphEdge {
  source: string;
  target: string;
  relation: string;
  tension?: string;
  detail?: string;
  relationKind?: "affiliation" | "alliance" | "hostile" | "tension" | "neutral";
}

export interface WorldVisualizationPayload {
  worldId: string;
  factionGraph: {
    nodes: WorldFactionGraphNode[];
    edges: WorldFactionGraphEdge[];
  };
  powerTree: Array<{ level: string; description: string }>;
  geographyMap: {
    nodes: WorldGeographyMapNode[];
    edges: WorldGeographyMapEdge[];
  };
  timeline: Array<{ year: string; event: string }>;
}
