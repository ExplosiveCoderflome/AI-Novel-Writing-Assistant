import type { BookEditOperation, BookEditWorldField } from "@ai-novel/shared/types/director/bookEditAgent";
import {
  extractBookMechanicsFromConstraintEngineJson,
  extractBookRoadmapFromConstraintEngineJson,
  formatBookRoadmapSummary,
} from "../../../../services/novel/storyMacro/storyMacroPlanSchema";
import { inferSliceScopeFromGenerationPolicy } from "../../../../services/novel/storyWorldSlice/storyWorldSlicePersistence";

type BookEditWorldOp = Extract<BookEditOperation, { targetType: "world" }>;

export interface BookEditCrossStageContext {
  worldSliceScope: string | null;
  worldSliceBoundary: string | null;
  macroEndingFlavor: string | null;
  macroMechanicsSummary: string | null;
  macroRoadmapSummary: string | null;
}

const SLICE_INVALIDATING_WORLD_FIELDS = new Set<BookEditWorldField>([
  "summary",
  "identity",
  "coreConflict",
  "rulesSummary",
]);

export function shouldInvalidateWorldSliceOnEdit(worldOps: BookEditWorldOp[]): boolean {
  return worldOps.some(op => SLICE_INVALIDATING_WORLD_FIELDS.has(op.field));
}

export function extractBookEditCrossStageContext(input: {
  storySliceJson?: string | null;
  generationPolicyJson?: string | null;
  storyMacroPlan?: {
    decompositionJson?: string | null;
    constraintEngineJson?: string | null;
  } | null;
}): BookEditCrossStageContext {
  let worldSliceScope: string | null = null;
  let worldSliceBoundary: string | null = null;
  if (input.storySliceJson?.trim()) {
    try {
      const parsed = JSON.parse(input.storySliceJson) as {
        storyScopeBoundary?: unknown;
        metadata?: { sliceScope?: unknown };
      };
      if (typeof parsed.metadata?.sliceScope === "string" && parsed.metadata.sliceScope.trim()) {
        worldSliceScope = parsed.metadata.sliceScope.trim();
      } else {
        const inferredScope = inferSliceScopeFromGenerationPolicy(input.generationPolicyJson);
        if (inferredScope !== "book") {
          worldSliceScope = inferredScope;
        }
      }
      if (typeof parsed.storyScopeBoundary === "string" && parsed.storyScopeBoundary.trim()) {
        worldSliceBoundary = parsed.storyScopeBoundary.trim();
      }
    } catch {
      // Ignore malformed slice JSON
    }
  }

  let macroEndingFlavor: string | null = null;
  if (input.storyMacroPlan?.decompositionJson?.trim()) {
    try {
      const parsed = JSON.parse(input.storyMacroPlan.decompositionJson) as { ending_flavor?: unknown };
      if (typeof parsed.ending_flavor === "string" && parsed.ending_flavor.trim()) {
        macroEndingFlavor = parsed.ending_flavor.trim();
      }
    } catch {
      // Ignore malformed decomposition JSON
    }
  }

  const macroMechanicsSummary = extractBookMechanicsFromConstraintEngineJson(
    input.storyMacroPlan?.constraintEngineJson,
  );
  const roadmap = extractBookRoadmapFromConstraintEngineJson(
    input.storyMacroPlan?.constraintEngineJson,
  );
  const macroRoadmapSummary = roadmap ? formatBookRoadmapSummary(roadmap) : null;

  return {
    worldSliceScope,
    worldSliceBoundary,
    macroEndingFlavor,
    macroMechanicsSummary,
    macroRoadmapSummary,
  };
}

export function formatBookEditCrossStageLines(
  ctx: BookEditCrossStageContext | null | undefined,
  isEn: boolean,
): string[] {
  if (!ctx) return [];
  const lines: string[] = [];
  if (ctx.worldSliceBoundary) {
    const scopeHint = ctx.worldSliceScope ? ` (${ctx.worldSliceScope})` : "";
    lines.push(
      isEn
        ? `Active World Slice Boundary${scopeHint}: ${ctx.worldSliceBoundary.slice(0, 260)}`
        : `当前世界切片生效范围${scopeHint}：${ctx.worldSliceBoundary.slice(0, 260)}`,
    );
  }
  if (ctx.macroMechanicsSummary) {
    lines.push(
      isEn
        ? `Unified Book Mechanics:\n${ctx.macroMechanicsSummary.slice(0, 420)}`
        : `全书统一运行机制：\n${ctx.macroMechanicsSummary.slice(0, 420)}`,
    );
  }
  if (ctx.macroRoadmapSummary) {
    lines.push(
      isEn
        ? `Full-Book Stage Roadmap:\n${ctx.macroRoadmapSummary.slice(0, 720)}`
        : `全书发展路线与阶段边界：\n${ctx.macroRoadmapSummary.slice(0, 720)}`,
    );
  }
  if (ctx.macroEndingFlavor) {
    lines.push(
      isEn
        ? `Macro Ending Direction: ${ctx.macroEndingFlavor.slice(0, 220)}`
        : `全书终局方向：${ctx.macroEndingFlavor.slice(0, 220)}`,
    );
  }
  return lines;
}
