import type {
  BookMechanicsDecision,
  BookMechanicsMode,
  BookRoadmap,
  BookStagePlanItem,
  BookStageScopeMode,
  StoryConflictLayers,
  StoryDecomposition,
  StoryExpansion,
  StoryMacroField,
  StoryMacroIssue,
  StoryMacroLocks,
  StoryMacroState,
} from "@ai-novel/shared/types/storyMacro";
import { z } from "zod";

const STORY_MACRO_FIELD_SET = new Set<string>([
  "expanded_premise",
  "protagonist_core",
  "conflict_engine",
  "conflict_layers",
  "mystery_box",
  "emotional_line",
  "setpiece_seeds",
  "tone_reference",
  "selling_point",
  "core_conflict",
  "main_hook",
  "progression_loop",
  "growth_path",
  "major_payoffs",
  "ending_flavor",
  "constraints",
  "global",
]);

export const STORY_MACRO_FIELDS = [
  "expanded_premise",
  "protagonist_core",
  "conflict_engine",
  "conflict_layers",
  "mystery_box",
  "emotional_line",
  "setpiece_seeds",
  "tone_reference",
  "selling_point",
  "core_conflict",
  "main_hook",
  "progression_loop",
  "growth_path",
  "major_payoffs",
  "ending_flavor",
  "constraints",
] as const satisfies StoryMacroField[];

export const EMPTY_STATE: StoryMacroState = {
  currentPhase: 0,
  progress: 0,
  protagonistState: "",
};

export const EMPTY_CONFLICT_LAYERS: StoryConflictLayers = {
  external: "",
  internal: "",
  relational: "",
};

export const EMPTY_EXPANSION: StoryExpansion = {
  expanded_premise: "",
  protagonist_core: "",
  conflict_engine: "",
  conflict_layers: EMPTY_CONFLICT_LAYERS,
  mystery_box: "",
  emotional_line: "",
  setpiece_seeds: [],
  tone_reference: "",
};

export const EMPTY_DECOMPOSITION: StoryDecomposition = {
  selling_point: "",
  core_conflict: "",
  main_hook: "",
  progression_loop: "",
  growth_path: "",
  major_payoffs: [],
  ending_flavor: "",
};

const conflictLayersSchema = z.object({
  external: z.string().trim().min(1).max(280),
  internal: z.string().trim().min(1).max(280),
  relational: z.string().trim().min(1).max(280),
});

export const bookMechanicsDecisionSchema = z.object({
  mode: z.enum(["none", "soft", "ranked", "custom"]),
  domain: z.string().trim().min(1).max(160),
  ruleSummary: z.string().trim().min(1).max(320),
  appliesTo: z.string().trim().max(240).optional(),
  rationale: z.string().trim().max(240).optional(),
});

export const bookStagePlanItemSchema = z.object({
  stageId: z.string().trim().min(1).max(40).optional(),
  name: z.string().trim().min(1).max(100),
  stageScope: z.string().trim().min(1).max(200),
  changeFocus: z.string().trim().min(1).max(220),
  triggerAndDecision: z.string().trim().min(1).max(240),
  costAndConsequence: z.string().trim().min(1).max(240),
  exitEvidence: z.string().trim().min(1).max(220),
});

export const bookRoadmapSchema = z.object({
  stageScopeMode: z.enum(["expanding", "fixed_stage", "episodic", "flexible"]),
  bookBounds: z.string().trim().min(1).max(320),
  openingScope: z.string().trim().min(1).max(240),
  futurePossibilities: z.array(z.string().trim().min(1).max(160)).max(6).default([]),
  changeAxes: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
  stages: z.array(bookStagePlanItemSchema).max(6).default([]),
});

export const STORY_MACRO_RESPONSE_SCHEMA = z.object({
  expansion: z.object({
    expanded_premise: z.string().trim().min(1).max(900),
    protagonist_core: z.string().trim().min(1).max(500),
    conflict_engine: z.string().trim().min(1).max(500),
    conflict_layers: conflictLayersSchema,
    mystery_box: z.string().trim().min(1).max(320),
    emotional_line: z.string().trim().min(1).max(400),
    setpiece_seeds: z.array(z.string().trim().min(1).max(260)).min(2).max(3),
    tone_reference: z.string().trim().min(1).max(320),
  }),
  decomposition: z.object({
    selling_point: z.string().trim().min(1).max(200),
    core_conflict: z.string().trim().min(1).max(320),
    main_hook: z.string().trim().min(1).max(320),
    progression_loop: z.string().trim().min(1).max(400),
    growth_path: z.string().trim().min(1).max(400),
    major_payoffs: z.array(z.string().trim().min(1).max(220)).min(2).max(5),
    ending_flavor: z.string().trim().min(1).max(220),
  }),
  constraints: z.array(z.string().trim().min(1).max(240)).min(2).max(8),
  mechanics: bookMechanicsDecisionSchema.nullable().optional(),
  roadmap: bookRoadmapSchema.nullable().optional(),
  issues: z.array(z.object({
    type: z.string().trim().min(1).max(40),
    field: z.string().trim().min(1).max(60),
    message: z.string().trim().min(1).max(300),
  })).max(8).default([]),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStringArray(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
    .slice(0, maxItems);
}

function mergeUnique(items: string[], maxItems: number): string[] {
  return Array.from(new Set(items.map((item) => item.trim()).filter(Boolean))).slice(0, maxItems);
}

export function toText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((item) => {
      if (typeof item === "string") {
        return item;
      }
      if (item && typeof item === "object" && "text" in item && typeof item.text === "string") {
        return item.text;
      }
      return "";
    }).join("");
  }
  return JSON.stringify(content ?? "");
}

export function normalizeConflictLayers(value: unknown): StoryConflictLayers {
  if (isRecord(value)) {
    return {
      external: normalizeText(value.external),
      internal: normalizeText(value.internal),
      relational: normalizeText(value.relational),
    };
  }
  const legacy = normalizeStringArray(value, 3);
  return {
    external: legacy[0] ?? "",
    internal: legacy[1] ?? "",
    relational: legacy[2] ?? "",
  };
}

export function normalizeExpansion(
  value: (Partial<Omit<StoryExpansion, "conflict_layers">> & { conflict_layers?: unknown }) | null | undefined,
): StoryExpansion {
  const nextValue = value;
  return {
    expanded_premise: normalizeText(nextValue?.expanded_premise),
    protagonist_core: normalizeText(nextValue?.protagonist_core),
    conflict_engine: normalizeText(nextValue?.conflict_engine),
    conflict_layers: normalizeConflictLayers(nextValue?.conflict_layers),
    mystery_box: normalizeText(nextValue?.mystery_box),
    emotional_line: normalizeText(nextValue?.emotional_line),
    setpiece_seeds: normalizeStringArray(nextValue?.setpiece_seeds, 3),
    tone_reference: normalizeText(nextValue?.tone_reference),
  };
}

export function normalizeDecomposition(value: Partial<StoryDecomposition> | null | undefined): StoryDecomposition {
  return {
    selling_point: normalizeText(value?.selling_point),
    core_conflict: normalizeText(value?.core_conflict),
    main_hook: normalizeText(value?.main_hook),
    progression_loop: normalizeText(value?.progression_loop),
    growth_path: normalizeText(value?.growth_path),
    major_payoffs: normalizeStringArray(value?.major_payoffs, 5),
    ending_flavor: normalizeText(value?.ending_flavor),
  };
}

export function normalizeConstraints(value: unknown): string[] {
  if (Array.isArray(value)) {
    return mergeUnique(value.map((item) => (typeof item === "string" ? item : "")), 8);
  }
  if (isRecord(value)) {
    const forbidden = normalizeStringArray(value.forbidden, 4);
    const requiredTrends = normalizeStringArray(value.required_trends, 4);
    return mergeUnique([...requiredTrends, ...forbidden.map((item) => `避免：${item}`)], 8);
  }
  return [];
}

export function normalizeLockedFields(value: unknown): StoryMacroLocks {
  if (!isRecord(value)) {
    return {};
  }
  return STORY_MACRO_FIELDS.reduce<StoryMacroLocks>((acc, field) => {
    if (typeof value[field] === "boolean") {
      acc[field] = value[field] as boolean;
    }
    return acc;
  }, {});
}

export function hasMeaningfulExpansion(value: StoryExpansion | null | undefined): value is StoryExpansion {
  if (!value) {
    return false;
  }
  return Boolean(
    value.expanded_premise
    || value.protagonist_core
    || value.conflict_engine
    || value.conflict_layers.external
    || value.conflict_layers.internal
    || value.conflict_layers.relational
    || value.mystery_box
    || value.emotional_line
    || value.setpiece_seeds.length > 0
    || value.tone_reference,
  );
}

export function hasMeaningfulDecomposition(value: StoryDecomposition | null | undefined): value is StoryDecomposition {
  if (!value) {
    return false;
  }
  return Boolean(
    value.selling_point
    || value.core_conflict
    || value.main_hook
    || value.progression_loop
    || value.growth_path
    || value.major_payoffs.length > 0
    || value.ending_flavor,
  );
}

export function isDecompositionComplete(value: Partial<StoryDecomposition> | null | undefined): value is StoryDecomposition {
  return Boolean(
    value
    && typeof value.selling_point === "string"
    && value.selling_point.trim()
    && typeof value.core_conflict === "string"
    && value.core_conflict.trim()
    && typeof value.main_hook === "string"
    && value.main_hook.trim()
    && typeof value.progression_loop === "string"
    && value.progression_loop.trim()
    && typeof value.growth_path === "string"
    && value.growth_path.trim()
    && Array.isArray(value.major_payoffs)
    && value.major_payoffs.length > 0
    && value.major_payoffs.every((item) => typeof item === "string" && item.trim())
    && typeof value.ending_flavor === "string"
    && value.ending_flavor.trim(),
  );
}

export function normalizeIssues(value: Array<{ type: string; field: string; message: string }>): StoryMacroIssue[] {
  return value.slice(0, 8).map((item) => ({
    type: item.type === "conflict" ? "conflict" : "missing_info",
    field: STORY_MACRO_FIELD_SET.has(item.field) ? (item.field as StoryMacroIssue["field"]) : "global",
    message: item.message.trim(),
  }));
}

const VALID_MECHANICS_MODES = new Set<BookMechanicsMode>(["none", "soft", "ranked", "custom"]);
const VALID_STAGE_SCOPE_MODES = new Set<BookStageScopeMode>(["expanding", "fixed_stage", "episodic", "flexible"]);

export function normalizeBookMechanics(value: unknown): BookMechanicsDecision | null {
  if (!isRecord(value)) {
    return null;
  }
  const modeRaw = normalizeText(value.mode);
  const mode: BookMechanicsMode = VALID_MECHANICS_MODES.has(modeRaw as BookMechanicsMode)
    ? (modeRaw as BookMechanicsMode)
    : "custom";
  const domain = normalizeText(value.domain);
  const ruleSummary = normalizeText(value.ruleSummary);
  if (!domain && !ruleSummary) {
    return null;
  }
  const appliesTo = normalizeText(value.appliesTo);
  const rationale = normalizeText(value.rationale);
  return {
    mode,
    domain: domain || "全书运行规则",
    ruleSummary: ruleSummary || domain,
    ...(appliesTo ? { appliesTo } : {}),
    ...(rationale ? { rationale } : {}),
  };
}

export function normalizeBookRoadmap(value: unknown): BookRoadmap | null {
  if (!isRecord(value)) {
    return null;
  }
  const scopeRaw = normalizeText(value.stageScopeMode);
  const stageScopeMode: BookStageScopeMode = VALID_STAGE_SCOPE_MODES.has(scopeRaw as BookStageScopeMode)
    ? (scopeRaw as BookStageScopeMode)
    : "flexible";
  const bookBounds = normalizeText(value.bookBounds);
  const openingScope = normalizeText(value.openingScope);
  const futurePossibilities = normalizeStringArray(value.futurePossibilities, 6);
  const changeAxes = normalizeStringArray(value.changeAxes, 6);
  const stages: BookStagePlanItem[] = Array.isArray(value.stages)
    ? value.stages
      .map((item, index): BookStagePlanItem | null => {
        if (!isRecord(item)) {
          return null;
        }
        const name = normalizeText(item.name);
        const stageScope = normalizeText(item.stageScope);
        const changeFocus = normalizeText(item.changeFocus);
        const triggerAndDecision = normalizeText(item.triggerAndDecision);
        const costAndConsequence = normalizeText(item.costAndConsequence);
        const exitEvidence = normalizeText(item.exitEvidence);
        if (!name || (!changeFocus && !stageScope && !triggerAndDecision)) {
          return null;
        }
        return {
          stageId: normalizeText(item.stageId) || `stage-${index + 1}`,
          name,
          stageScope: stageScope || openingScope || bookBounds || "承接上一阶段舞台",
          changeFocus: changeFocus || name,
          triggerAndDecision: triggerAndDecision || "由上一阶段后果触发关键抉择",
          costAndConsequence: costAndConsequence || "付出明确代价并改变局势",
          exitEvidence: exitEvidence || "完成本阶段核心转折",
        };
      })
      .filter((item): item is BookStagePlanItem => Boolean(item))
      .slice(0, 6)
    : [];

  if (!bookBounds && !openingScope && stages.length === 0) {
    return null;
  }
  return {
    stageScopeMode,
    bookBounds: bookBounds || openingScope,
    openingScope: openingScope || bookBounds,
    futurePossibilities,
    changeAxes,
    stages,
  };
}

export function formatBookMechanicsSummary(mechanics: BookMechanicsDecision | null | undefined): string {
  if (!mechanics) {
    return "";
  }
  const modeLabel: Record<BookMechanicsMode, string> = {
    none: "none（不设战力等级，遵循现实/制度/关系/资源等规则）",
    soft: "soft（定性强弱、代价与克制，不命名等级）",
    ranked: "ranked（存在有序能力/职级/境界等级及跨级边界）",
    custom: "custom（按对象分设运行规则）",
  };
  return [
    `运行机制/战力体系决策：${modeLabel[mechanics.mode]}`,
    mechanics.domain ? `适用领域：${mechanics.domain}` : "",
    mechanics.ruleSummary ? `核心规则：${mechanics.ruleSummary}` : "",
    mechanics.appliesTo ? `适用对象边界：${mechanics.appliesTo}` : "",
    mechanics.rationale ? `判断依据：${mechanics.rationale}` : "",
  ].filter(Boolean).join("\n");
}

export function formatBookRoadmapSummary(roadmap: BookRoadmap | null | undefined): string {
  if (!roadmap) {
    return "";
  }
  const scopeLabel: Record<BookStageScopeMode, string> = {
    expanding: "开放递进舞台（开篇地点只是起点，随阶段逐步展开更大格局）",
    fixed_stage: "固定单舞台/密闭舞台（作者明确锁定的长期固定空间）",
    episodic: "单元循环舞台（核心身份/日常舞台可稳定，每阶段事件与情感递增）",
    flexible: "弹性舞台（按剧情因果自然延展，不预设扩图或禁出）",
  };
  const stageLines = roadmap.stages.map((stage, index) => (
    `  ${index + 1}. [${stage.stageId}] ${stage.name}｜舞台：${stage.stageScope}｜核心变化：${stage.changeFocus}｜触发与抉择：${stage.triggerAndDecision}｜代价与后果：${stage.costAndConsequence}｜完成依据：${stage.exitEvidence}`
  ));
  return [
    `全书发展路线与舞台边界：${scopeLabel[roadmap.stageScopeMode]}`,
    roadmap.bookBounds ? `全书长期舞台格局：${roadmap.bookBounds}` : "",
    roadmap.openingScope ? `开篇起点范围：${roadmap.openingScope}` : "",
    roadmap.futurePossibilities.length > 0 ? `远期可展开空间：${roadmap.futurePossibilities.join("；")}` : "",
    roadmap.changeAxes.length > 0 ? `主要变化维度：${roadmap.changeAxes.join("、")}` : "",
    stageLines.length > 0 ? `阶段路线：\n${stageLines.join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

export function extractBookMechanicsFromConstraintEngineJson(raw: string | null | undefined): string | null {
  if (!raw?.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { engine?: { mechanics?: unknown }; mechanics?: unknown };
    const mechanics = normalizeBookMechanics(parsed?.engine?.mechanics ?? parsed?.mechanics);
    const formatted = formatBookMechanicsSummary(mechanics);
    return formatted || null;
  } catch {
    return null;
  }
}

export function extractBookRoadmapFromConstraintEngineJson(raw: string | null | undefined): BookRoadmap | null {
  if (!raw?.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { engine?: { roadmap?: unknown }; roadmap?: unknown };
    return normalizeBookRoadmap(parsed?.engine?.roadmap ?? parsed?.roadmap);
  } catch {
    return null;
  }
}
