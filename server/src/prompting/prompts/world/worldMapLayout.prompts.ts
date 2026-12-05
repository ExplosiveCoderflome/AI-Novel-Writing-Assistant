import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type {
  WorldGeographyDirection,
  WorldGeographyRouteType,
} from "@ai-novel/shared/types/world";
import type { PromptAsset } from "../../core/promptTypes";

const GEO_DIRECTIONS = [
  "north",
  "south",
  "east",
  "west",
  "center",
  "northeast",
  "northwest",
  "southeast",
  "southwest",
] as const satisfies readonly WorldGeographyDirection[];

const ROUTE_TYPES = [
  "road",
  "river",
  "sea",
  "portal",
  "trade",
  "military",
  "border",
  "other",
] as const satisfies readonly WorldGeographyRouteType[];

const LANDMARK_KINDS = [
  "city",
  "port",
  "fortress",
  "wilderness",
  "sanctuary",
  "institution",
  "landmark",
  "border",
  "other",
] as const;

export const worldMapLayoutEnrichmentSchema = z.object({
  locations: z.array(z.object({
    id: z.string().trim().min(1),
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
    directionHint: z.enum(GEO_DIRECTIONS),
    region: z.string().trim().optional(),
    landmarkKind: z.enum(LANDMARK_KINDS).optional(),
  })),
  connections: z.array(z.object({
    sourceLocationId: z.string().trim().min(1),
    targetLocationId: z.string().trim().min(1),
    connectionType: z.string().trim().min(1),
    routeType: z.enum(ROUTE_TYPES).optional(),
    distanceHint: z.string().trim().optional(),
    narrativeUse: z.string().trim().optional(),
  })).default([]),
  forceRelations: z.array(z.object({
    sourceForceId: z.string().trim().min(1),
    targetForceId: z.string().trim().min(1),
    relation: z.string().trim().min(1),
    tension: z.string().trim().optional(),
    detail: z.string().trim().optional(),
  })).default([]),
});

export type WorldMapLayoutEnrichmentOutput = z.infer<typeof worldMapLayoutEnrichmentSchema>;

export interface WorldMapLayoutPromptInput {
  worldName: string;
  worldSummary: string;
  locations: Array<{
    id: string;
    name: string;
    region?: string | null;
    terrain?: string;
    summary?: string;
    narrativeFunction?: string;
    x?: number;
    y?: number;
    directionHint?: WorldGeographyDirection;
    controllingForces: string[];
  }>;
  existingConnections: Array<{
    sourceLocationId: string;
    targetLocationId: string;
    connectionType: string;
  }>;
  forces: Array<{
    id: string;
    name: string;
    type: string;
    summary?: string;
    currentObjective?: string;
    pressure?: string;
  }>;
  hasExistingForceRelations: boolean;
}

export const worldMapLayoutPrompt: PromptAsset<
  WorldMapLayoutPromptInput,
  WorldMapLayoutEnrichmentOutput
> = {
  id: "world.map.layout",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  outputSchema: worldMapLayoutEnrichmentSchema,
  render: (input) => [
    new SystemMessage([
      "你是小说世界地图与势力沙盘布局规划师。",
      "你的任务是基于已保存的世界地点与势力清单，为地图规划合理的相对空间坐标、区域归属、地标类型与连通路线，只补全缺失的地理格局，不新增或删改任何已有地点与势力。",
      "",
      "只输出严格合法的 JSON 对象，不要包含 Markdown、解释或多余字段。",
      "输出结构：",
      "{",
      '  "locations": [{"id":"<已有地点id>","x":12..88,"y":12..88,"directionHint":"north|south|east|west|center|northeast|northwest|southeast|southwest","region":"可选区域名","landmarkKind":"city|port|fortress|wilderness|sanctuary|institution|landmark|border|other"}],',
      '  "connections": [{"sourceLocationId":"<已有地点id>","targetLocationId":"<已有地点id>","connectionType":"路线说明(2-8字)","routeType":"road|river|sea|portal|trade|military|border|other","distanceHint":"行程耗时或距离","narrativeUse":"这条路线对剧情或行动的作用"}],',
      '  "forceRelations": [{"sourceForceId":"<已有势力id>","targetForceId":"<已有势力id>","relation":"同盟|合作|对抗|敌对|统属|压制|贸易|竞争|博弈|中立","tension":"核心张力简述","detail":"关系细节"}]',
      "}",
      "",
      "硬性规则：",
      "1. locations 必须覆盖输入里的全部已有地点 id，且不得编造输入中不存在的 id。",
      "2. 坐标 x、y 落在 12 到 88 之间，合理分散，避免所有地点挤在一起；同区域地点彼此靠近，方位与地名/地形描述一致（例如北门偏北、码头靠水路、核心城池居中）。",
      "3. connections 只能连接已有地点 id，优先补齐尚未连通的关键路线，不重复输出已有路线，数量以清晰可读为准（通常 N 个地点对应 N-1 到 2N 条路线）。",
      "4. 仅当 hasExistingForceRelations 为 false 且存在至少 2 个势力时，才根据势力简介与目标补充少量真实可信的 forceRelations；若已有势力关系则输出空数组 []。",
      "5. 可读描述遵循作品选定的创作语言；无指定作品语言时与输入世界资料保持一致。",
    ].join("\n")),
    new HumanMessage(JSON.stringify(input, null, 2)),
  ],
};
