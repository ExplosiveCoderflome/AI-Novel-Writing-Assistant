import type { PipelineRuntimeInput } from "../chapterRuntimePipeline";
import type {
  BuiltinChapterRouteId,
  ChapterPipelineRouteId,
  ChapterRouteProfile,
} from "./types";

const STANDARD_STAGES = [
  "prepare",
  "draft",
  "review_and_repair",
  "commit",
  "reconcile",
] as const;

export const BUILTIN_CHAPTER_ROUTE_PROFILES: Record<BuiltinChapterRouteId, ChapterRouteProfile> = {
  standard: {
    id: "standard",
    description: "默认长篇单章生成路线：准备 → 写作 → 验收与单次修文 → 提交 → 资产回填。",
    stages: STANDARD_STAGES,
  },
  fast_draft: {
    id: "fast_draft",
    description: "省用量快速成稿路线：收紧自动修文门槛，优先完成推进。",
    stages: STANDARD_STAGES,
    defaults: {
      executionCostMode: "fast",
    },
  },
  imitation: {
    id: "imitation",
    description: "参考仿写长篇路线：保留承接方案与专名查验，支持挂载仿写扩展阶段。",
    stages: STANDARD_STAGES,
  },
  manual_write: {
    id: "manual_write",
    description: "手动写章路线：与自动生成共用写作、验收与回填阶段。",
    stages: STANDARD_STAGES,
  },
  manual_repair: {
    id: "manual_repair",
    description: "手动修章路线：基于已保存正文跳过初稿，执行验收、修文、提交与回填。",
    stages: ["prepare", "review_and_repair", "commit", "reconcile"],
  },
  manual_review: {
    id: "manual_review",
    description: "手动重审路线：保留现有正文，只执行验收评估、提交报告与回填。",
    stages: ["prepare", "review_and_repair", "commit", "reconcile"],
    defaults: {
      autoReview: true,
      autoRepair: false,
      maxRetries: 0,
      repairMode: "detect_only",
    },
  },
};

export function resolveChapterRouteProfile(
  options: Pick<PipelineRuntimeInput, "routeId" | "routeProfile" | "executionCostMode">,
  customProfiles?: ReadonlyMap<string, ChapterRouteProfile>,
): ChapterRouteProfile {
  if (options.routeProfile) {
    return options.routeProfile;
  }
  const requestedId: ChapterPipelineRouteId = options.routeId
    ?? (options.executionCostMode === "fast" ? "fast_draft" : "standard");
  const custom = customProfiles?.get(requestedId);
  if (custom) {
    return custom;
  }
  if (Object.hasOwn(BUILTIN_CHAPTER_ROUTE_PROFILES, requestedId)) {
    return BUILTIN_CHAPTER_ROUTE_PROFILES[requestedId as BuiltinChapterRouteId];
  }
  throw new Error(`Unknown chapter pipeline route profile: ${requestedId}`);
}

/** Expand route stages with declarative before/after extension hooks. */
export function expandRouteStages(profile: ChapterRouteProfile): string[] {
  const beforeMap = profile.extensions?.before ?? {};
  const afterMap = profile.extensions?.after ?? {};
  const expanded: string[] = [];
  for (const stageId of profile.stages) {
    const beforeStages = beforeMap[stageId];
    if (beforeStages?.length) {
      expanded.push(...beforeStages);
    }
    expanded.push(stageId);
    const afterStages = afterMap[stageId];
    if (afterStages?.length) {
      expanded.push(...afterStages);
    }
  }
  return expanded;
}
