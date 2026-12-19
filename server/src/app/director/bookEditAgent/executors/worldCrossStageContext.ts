import type { BookEditOperation, BookEditWorldField } from "@ai-novel/shared/types/director/bookEditAgent";
import { parseBookGoalJson, type BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { BookRoadmap, BookStageScopeMode } from "@ai-novel/shared/types/storyMacro";
import { formatBookGoalForDownstream } from "../../../../prompting/prompts/novel/bookGoalContext";
import {
  extractBookMechanicsFromConstraintEngineJson,
  extractBookRoadmapFromConstraintEngineJson,
  formatBookRoadmapSummary,
} from "../../../../services/novel/storyMacro/storyMacroPlanSchema";
import { inferSliceScopeFromGenerationPolicy } from "../../../../services/novel/storyWorldSlice/storyWorldSlicePersistence";

type BookEditWorldOp = Extract<BookEditOperation, { targetType: "world" }>;

export interface BookEditCrossStageContext {
  bookGoal?: BookGoal | null;
  worldSliceScope: string | null;
  worldSliceBoundary: string | null;
  macroEndingFlavor: string | null;
  macroMechanicsSummary: string | null;
  macroRoadmapSummary: string | null;
  macroRoadmap?: BookRoadmap | null;
  currentPhaseIndex?: number | null;
}

function clipText(value: string | null | undefined, maxLength: number): string {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.length <= maxLength ? normalized : `${normalized.slice(0, Math.max(1, maxLength - 1))}…`;
}

function formatRoadmapScopeModeLabel(mode: BookStageScopeMode, isEn: boolean): string {
  if (isEn) {
    switch (mode) {
      case "expanding":
        return "expanding (opening locale is a starting stage, later stages widen scope)";
      case "fixed_stage":
        return "fixed_stage (author-locked single/enclosed stage across the book)";
      case "episodic":
        return "episodic (stable hub with escalating stage arcs)";
      default:
        return "flexible (expands naturally by plot causality)";
    }
  }
  switch (mode) {
    case "expanding":
      return "开放递进舞台（开篇为起点，后续逐步展开更大格局）";
    case "fixed_stage":
      return "固定单舞台（作者明确锁定的长期固定空间）";
    case "episodic":
      return "单元循环舞台（核心舞台稳定，事件与关系递增）";
    default:
      return "弹性舞台（按剧情因果自然延展）";
  }
}

export function formatBookRoadmapForBookEdit(
  roadmap: BookRoadmap,
  options: {
    isEn: boolean;
    currentPhaseIndex?: number | null;
  },
): string {
  const { isEn, currentPhaseIndex } = options;
  const stageCount = roadmap.stages.length;
  const lines: string[] = [
    isEn
      ? `Stage Scope Mode: ${formatRoadmapScopeModeLabel(roadmap.stageScopeMode, true)}`
      : `舞台演进模式：${formatRoadmapScopeModeLabel(roadmap.stageScopeMode, false)}`,
  ];
  if (roadmap.bookBounds) {
    lines.push(
      isEn
        ? `Book-Wide Bounds: ${clipText(roadmap.bookBounds, 120)}`
        : `全书长期格局：${clipText(roadmap.bookBounds, 110)}`,
    );
  }
  if (roadmap.openingScope) {
    lines.push(
      isEn
        ? `Opening Scope: ${clipText(roadmap.openingScope, 90)}`
        : `开篇起点：${clipText(roadmap.openingScope, 80)}`,
    );
  }
  if (roadmap.futurePossibilities.length > 0) {
    lines.push(
      isEn
        ? `Future Space: ${clipText(roadmap.futurePossibilities.join("; "), 96)}`
        : `远期可展开空间：${clipText(roadmap.futurePossibilities.join("；"), 88)}`,
    );
  }
  if (stageCount > 0) {
    // Allocate guaranteed per-stage budget so every stage (including the final stage of a 6-stage roadmap)
    // retains its name, core change, decision, cost, and exit evidence; expand details for the current stage.
    const compactFocusBudget = stageCount >= 5 ? 42 : 60;
    const compactDecisionBudget = stageCount >= 5 ? 40 : 56;
    const compactCostBudget = stageCount >= 5 ? 36 : 52;
    const compactExitBudget = stageCount >= 5 ? 42 : 60;
    const clampedPhaseIndex = currentPhaseIndex !== null && currentPhaseIndex !== undefined
      ? Math.max(0, Math.min(stageCount - 1, currentPhaseIndex))
      : null;
    const stageLines = roadmap.stages.map((stage, index) => {
      const isFocused = (clampedPhaseIndex !== null && index === clampedPhaseIndex)
        || stageCount <= 2;
      const name = clipText(stage.name, 28);
      const changeFocus = clipText(stage.changeFocus, isFocused ? 76 : compactFocusBudget);
      const decision = clipText(stage.triggerAndDecision, isFocused ? 68 : compactDecisionBudget);
      const cost = clipText(stage.costAndConsequence, isFocused ? 64 : compactCostBudget);
      const exitEvidence = clipText(stage.exitEvidence, isFocused ? 76 : compactExitBudget);
      if (isFocused) {
        const scope = clipText(stage.stageScope, 56);
        return isEn
          ? `  ${index + 1}. [${stage.stageId}] ${name} | Scope: ${scope} | Change: ${changeFocus} | Decision: ${decision} | Cost: ${cost} | Exit: ${exitEvidence}`
          : `  ${index + 1}. [${stage.stageId}] ${name}｜舞台：${scope}｜核心变化：${changeFocus}｜抉择：${decision}｜代价：${cost}｜完成依据：${exitEvidence}`;
      }
      const compactParts = [
        isEn ? `Change: ${changeFocus}` : `核心变化：${changeFocus}`,
        decision ? (isEn ? `Decision: ${decision}` : `抉择：${decision}`) : "",
        cost ? (isEn ? `Cost: ${cost}` : `代价：${cost}`) : "",
        isEn ? `Exit: ${exitEvidence}` : `完成依据：${exitEvidence}`,
      ].filter(Boolean);
      return isEn
        ? `  ${index + 1}. [${stage.stageId}] ${name} | ${compactParts.join(" | ")}`
        : `  ${index + 1}. [${stage.stageId}] ${name}｜${compactParts.join("｜")}`;
    });
    lines.push(
      isEn
        ? `Stages (${stageCount}):\n${stageLines.join("\n")}`
        : `阶段路线（共 ${stageCount} 阶段）：\n${stageLines.join("\n")}`,
    );
  }
  return lines.join("\n");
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
  bookGoalJson?: string | null;
  storySliceJson?: string | null;
  generationPolicyJson?: string | null;
  storyMacroPlan?: {
    decompositionJson?: string | null;
    constraintEngineJson?: string | null;
    stateJson?: string | null;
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
  let currentPhaseIndex: number | null = null;
  if (input.storyMacroPlan?.stateJson?.trim()) {
    try {
      const parsedState = JSON.parse(input.storyMacroPlan.stateJson) as { currentPhase?: unknown };
      if (typeof parsedState.currentPhase === "number" && Number.isInteger(parsedState.currentPhase) && parsedState.currentPhase >= 0) {
        currentPhaseIndex = parsedState.currentPhase;
      }
    } catch {
      // Ignore malformed state JSON
    }
  }

  const bookGoal = parseBookGoalJson(input.bookGoalJson);

  return {
    ...(bookGoal ? { bookGoal } : {}),
    worldSliceScope,
    worldSliceBoundary,
    macroEndingFlavor,
    macroMechanicsSummary,
    macroRoadmapSummary,
    macroRoadmap: roadmap,
    currentPhaseIndex,
  };
}

export function formatBookEditCrossStageLines(
  ctx: BookEditCrossStageContext | null | undefined,
  isEn: boolean,
): string[] {
  if (!ctx) return [];
  const lines: string[] = [];
  if (ctx.bookGoal) {
    const formattedGoal = formatBookGoalForDownstream(ctx.bookGoal, {
      writingLanguage: isEn ? "en" : "zh-CN",
      header: isEn
        ? "Whole-Book Goal (do NOT contradict [author_locked] goals unless the author explicitly asks to change them; [ai_suggested] may adapt; omitted open slots are not hard constraints):"
        : "全书目标（除非作者本次明确要求修改全书目标，否则不得违背 [author_locked] 条目；[ai_suggested] 可随剧情调整；未列出的留白维度不视为硬约束）：",
    });
    if (formattedGoal) {
      lines.push(formattedGoal);
    }
  }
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
  if (ctx.macroRoadmap) {
    const formattedRoadmap = formatBookRoadmapForBookEdit(ctx.macroRoadmap, {
      isEn,
      currentPhaseIndex: ctx.currentPhaseIndex,
    });
    if (formattedRoadmap) {
      lines.push(
        isEn
          ? `Full-Book Stage Roadmap:\n${formattedRoadmap}`
          : `全书发展路线与阶段边界：\n${formattedRoadmap}`,
      );
    }
  } else if (ctx.macroRoadmapSummary) {
    lines.push(
      isEn
        ? `Full-Book Stage Roadmap:\n${ctx.macroRoadmapSummary.slice(0, 720)}`
        : `全书发展路线与阶段边界：\n${ctx.macroRoadmapSummary.slice(0, 720)}`,
    );
  }
  if (ctx.macroEndingFlavor) {
    lines.push(
      isEn
        ? `Macro Ending Flavor: ${ctx.macroEndingFlavor.slice(0, 220)}`
        : `全书结局气质：${ctx.macroEndingFlavor.slice(0, 220)}`,
    );
  }
  return lines;
}
