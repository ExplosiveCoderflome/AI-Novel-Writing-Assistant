import { z } from "zod";
import type { BookAnalysisSectionKey } from "./bookAnalysis.js";

export const CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION = 1 as const;
export const ADAPTATION_SOURCE_PROPER_NOUN_LEAK = "adaptation_source_proper_noun_leak";
export const carryoverSourceProperNounsSchema = z.array(z.string().trim().min(2).max(24)).max(20);

const GENERIC_REFERENCE_TERMS = ["皇帝", "宗门", "系统", "客栈", "灵气", "主角", "配角", "反派", "男主", "女主"];

export const creativeCarryoverModeSchema = z.enum(["continuation", "adaptation"]);

export const CREATIVE_CARRYOVER_CLOSENESS_MODES = [
  "same_genre_skeleton",
  "structure_only",
] as const;

export const creativeCarryoverClosenessModeSchema = z.enum(CREATIVE_CARRYOVER_CLOSENESS_MODES);
export type CreativeCarryoverClosenessMode = z.infer<typeof creativeCarryoverClosenessModeSchema>;

export const creativeCarryoverSectionKeySchema = z.enum([
  "overview",
  "plot_structure",
  "timeline",
  "character_system",
  "worldbuilding",
  "themes",
  "style_technique",
  "market_highlights",
]);

export const creativeCarryoverBasisItemSchema = z.object({
  sectionKey: creativeCarryoverSectionKeySchema,
  fieldKeys: z.array(z.string().trim().min(1)).max(12).default([]),
  summary: z.string().trim().min(1).max(400),
});

export const creativeCarryoverOpeningChapterSchema = z.object({
  chapterNumber: z.number().int().min(1).max(3),
  direction: z.string().trim().min(1).max(600),
});

export const creativeCarryoverContinuationFocusSchema = z.object({
  finalCharacterStates: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  unfinishedThreads: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
});

export const creativeCarryoverAdaptationFocusSchema = z.object({
  hooks: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  conflictLoops: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  payoffRhythm: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  conversionPlan: z.string().trim().min(1).max(1500),
  targetGenreCue: z.string().trim().max(200).nullable().optional(),
  mainlineSkeleton: z.array(z.string().trim().min(1).max(400)).max(6).nullable().optional(),
  forbiddenSourceProperNouns: carryoverSourceProperNounsSchema.optional(),
});

/** LLM structured draft before source metadata is attached. */
export const creativeCarryoverContractDraftSchema = z.object({
  sourceTraits: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  bookRealization: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  openingChapters: z.array(creativeCarryoverOpeningChapterSchema).length(3),
  basis: z.array(creativeCarryoverBasisItemSchema).min(1).max(12),
  continuationFocus: creativeCarryoverContinuationFocusSchema.nullable().optional(),
  adaptationFocus: creativeCarryoverAdaptationFocusSchema.nullable().optional(),
});

export const creativeCarryoverContractSchema = creativeCarryoverContractDraftSchema.extend({
  schemaVersion: z.literal(CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION),
  mode: creativeCarryoverModeSchema,
  closenessMode: creativeCarryoverClosenessModeSchema.optional(),
  bookAnalysisId: z.string().trim().min(1),
  documentId: z.string().trim().min(1),
  documentVersionId: z.string().trim().min(1),
  documentVersionNumber: z.number().int().min(1),
  documentTitle: z.string().trim().min(1).max(200).optional(),
  usedSectionKeys: z.array(creativeCarryoverSectionKeySchema).min(1).max(8),
  generatedAt: z.string().trim().min(1),
  adopted: z.boolean().optional(),
});

export type CreativeCarryoverMode = z.infer<typeof creativeCarryoverModeSchema>;
export type CreativeCarryoverContractDraft = z.infer<typeof creativeCarryoverContractDraftSchema>;
export type CreativeCarryoverContract = z.infer<typeof creativeCarryoverContractSchema>;
export type CreativeCarryoverBasisItem = z.infer<typeof creativeCarryoverBasisItemSchema>;
export type CreativeCarryoverContinuationFocus = z.infer<typeof creativeCarryoverContinuationFocusSchema>;
export type CreativeCarryoverAdaptationFocus = z.infer<typeof creativeCarryoverAdaptationFocusSchema>;

export const REQUIRED_SECTIONS_BY_CARRYOVER_MODE: Readonly<Record<CreativeCarryoverMode, readonly BookAnalysisSectionKey[]>> = {
  continuation: ["character_system", "plot_structure"],
  adaptation: ["plot_structure", "style_technique", "market_highlights"],
};

export const OPTIONAL_SECTIONS_BY_CARRYOVER_MODE: Readonly<Record<CreativeCarryoverMode, readonly BookAnalysisSectionKey[]>> = {
  continuation: ["timeline", "overview", "worldbuilding", "themes", "style_technique", "market_highlights"],
  adaptation: ["overview", "themes", "timeline", "character_system", "worldbuilding"],
};

export function assertCreativeCarryoverFocusForMode(
  mode: CreativeCarryoverMode,
  draft: Pick<CreativeCarryoverContractDraft, "continuationFocus" | "adaptationFocus" | "openingChapters">,
): void {
  const chapterNumbers = draft.openingChapters.map((item) => item.chapterNumber).sort((a, b) => a - b);
  if (chapterNumbers.join(",") !== "1,2,3") {
    throw new Error("开篇方向必须覆盖第 1、2、3 章，且不能重复。");
  }

  if (mode === "continuation") {
    if (!draft.continuationFocus) {
      throw new Error("续写方案必须包含终局人物状态与未完线索。");
    }
    if (draft.adaptationFocus) {
      throw new Error("续写方案不应包含参考创作转换字段。");
    }
    return;
  }

  if (!draft.adaptationFocus) {
    throw new Error("参考创作方案必须包含钩子、冲突循环、爽点节奏与新书转换方案。");
  }
  if (draft.continuationFocus) {
    throw new Error("参考创作方案不应包含续写终局字段。");
  }
}

export function parseCreativeCarryoverContract(value: unknown): CreativeCarryoverContract | null {
  const parsed = creativeCarryoverContractSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function isAdoptedAdaptation(
  contract: CreativeCarryoverContract | null,
): contract is CreativeCarryoverContract & { adopted: true; mode: "adaptation" } {
  return contract?.adopted === true && contract.mode === "adaptation";
}

export function parseAdoptedAdaptationCarryoverContract(
  rawJson: string | null | undefined,
): CreativeCarryoverContract | null {
  if (!rawJson) return null;
  try {
    const contract = parseCreativeCarryoverContract(JSON.parse(rawJson));
    return isAdoptedAdaptation(contract) ? contract : null;
  } catch {
    return null;
  }
}

export function matchesCreativeCarryoverSource(
  contract: CreativeCarryoverContract | null | undefined,
  mode: CreativeCarryoverMode | "",
  bookAnalysisId: string | null | undefined,
  closenessMode?: CreativeCarryoverClosenessMode,
): boolean {
  return Boolean(
    contract
    && mode
    && bookAnalysisId?.trim()
    && contract.mode === mode
    && contract.bookAnalysisId === bookAnalysisId.trim()
    && (mode !== "adaptation" || !closenessMode || resolveCreativeCarryoverCloseness(contract) === closenessMode),
  );
}

export function requireAdoptedCreativeCarryoverContract(
  value: unknown,
  mode: CreativeCarryoverMode | "",
  bookAnalysisId: string | null | undefined,
  closenessMode?: CreativeCarryoverClosenessMode,
): CreativeCarryoverContract | null {
  const contract = parseCreativeCarryoverContract(value);
  if (mode && !contract?.adopted) {
    throw new Error("请先生成并采用当前参考作品的创作承接方案，再创建小说。");
  }
  if (contract?.adopted && !matchesCreativeCarryoverSource(contract, mode, bookAnalysisId, closenessMode)) {
    throw new Error("已采用的创作承接方案与当前创作模式、参考拆书或贴近方式不一致，请返回开书页重新生成并采用。");
  }
  if (contract?.adopted) {
    assertCreativeCarryoverFocusForMode(contract.mode, contract);
  }
  return contract?.adopted ? contract : null;
}

export function serializeCreativeCarryoverContract(contract: CreativeCarryoverContract): string {
  return JSON.stringify(contract);
}

export function buildOpeningIdeaFromCarryoverContract(contract: CreativeCarryoverContract): string {
  const opening = contract.openingChapters
    .slice()
    .sort((a, b) => a.chapterNumber - b.chapterNumber)
    .map((item) => `第${item.chapterNumber}章：${item.direction}`)
    .join("；");
  const realization = contract.bookRealization.slice(0, 2).join("；");
  if (contract.mode === "continuation") {
    return `续写开篇：${opening}。本书实现：${realization}`;
  }
  const genreCue = contract.adaptationFocus?.targetGenreCue?.trim();
  const skeleton = contract.adaptationFocus?.mainlineSkeleton?.slice(0, 3).join(" → ");
  const parts = [
    genreCue ? `目标题材赛道：${genreCue}` : "",
    skeleton ? `主线骨架：${skeleton}` : "",
    `参考创作开篇：${opening}`,
    `本书实现：${realization}`,
  ].filter(Boolean);
  return parts.join("。");
}

export function resolveCreativeCarryoverCloseness(
  contract: Pick<CreativeCarryoverContract, "mode" | "closenessMode"> | null | undefined,
): CreativeCarryoverClosenessMode {
  if (contract?.closenessMode === "structure_only") {
    return "structure_only";
  }
  return "same_genre_skeleton";
}

function formatAdaptationCloseness(contract: CreativeCarryoverContract): string {
  return resolveCreativeCarryoverCloseness(contract) === "structure_only"
    ? "贴近方式：结构借鉴，沿用叙事机制，题材和剧情可自由创新。"
    : "贴近方式：同题仿写，保留同题材的阅读体验，以新人物、新世界落地。";
}

function clipCarryoverText(value: string | null | undefined, limit: number): string {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  if (text.length <= limit) return text;
  return `${Array.from(text.slice(0, limit)).slice(0, -1).join("").trimEnd()}…`;
}

function carryoverLine(label: string, value: string): string {
  return value ? `${label}：${value}` : "";
}

function carryoverList(
  items: readonly string[] | null | undefined,
  maxItems: number,
  itemLimit: number,
  separator = "；",
): string {
  return items?.slice(0, maxItems).map((item) => clipCarryoverText(item, itemLimit)).join(separator) ?? "";
}

function formatAdaptationMechanics(contract: CreativeCarryoverContract, itemLimit: number): string[] {
  const focus = contract.adaptationFocus;
  return [
    carryoverLine("章节钩子", carryoverList(focus?.hooks, 2, itemLimit)),
    carryoverLine("冲突循环", carryoverList(focus?.conflictLoops, 2, itemLimit)),
    carryoverLine("爽点节奏", carryoverList(focus?.payoffRhythm, 2, itemLimit)),
  ];
}

function sourceProperNounKey(value: string): string {
  return value.trim().normalize("NFKC").toLowerCase();
}

export function getCarryoverSourceProperNouns(
  terms: readonly string[] | undefined,
  excludedTerms: readonly string[] = [],
): string[] {
  const seen = new Set([...GENERIC_REFERENCE_TERMS, ...excludedTerms.map(sourceProperNounKey)]);
  const result: string[] = [];
  for (const raw of terms ?? []) {
    const term = raw.trim();
    const key = sourceProperNounKey(term);
    if (term.length < 2 || term.length > 24 || seen.has(key)) continue;
    seen.add(key);
    result.push(term);
    if (result.length === 20) break;
  }
  return result;
}

function getPromptSourceProperNouns(terms: readonly string[] | undefined, ownedNames: readonly string[] = []): string[] {
  const ownedKeys = ownedNames.map(sourceProperNounKey);
  const promptTerms = terms?.filter((term) => {
    const key = sourceProperNounKey(term);
    return !ownedKeys.some((owned) => owned.includes(key));
  });
  return getCarryoverSourceProperNouns(promptTerms);
}

function appendProperNounGuidance(guidance: string, terms: readonly string[], maxLength: number): string {
  const label = "\n特别避开：";
  let termList = "";
  for (const term of terms.slice(0, 10)) {
    const next = termList ? `${termList}、${term}` : term;
    if (guidance.length + label.length + next.length + 1 <= maxLength) termList = next;
  }
  return termList ? `${guidance}${label}${termList}。` : guidance;
}

export function formatCreativeCarryoverForVolumePlanning(contract: CreativeCarryoverContract): string {
  if (!isAdoptedAdaptation(contract)) return "";
  const focus = contract.adaptationFocus;
  return [
    "【参考创作 · 分卷承接】",
    formatAdaptationCloseness(contract),
    carryoverLine("目标题材锚点", clipCarryoverText(focus?.targetGenreCue, 90)),
    carryoverLine("主线骨架", carryoverList(focus?.mainlineSkeleton, 6, 42, " → ")),
    carryoverLine("冲突循环", carryoverList(focus?.conflictLoops, 2, 49)),
    carryoverLine("爽点节奏", carryoverList(focus?.payoffRhythm, 2, 49)),
    carryoverLine("新书转换方案", clipCarryoverText(focus?.conversionPlan, 142)),
  ].filter(Boolean).join("\n");
}

/** Omit chapterOrder for an opening-wide plan. A beat can provide its inclusive book chapter range. */
export function formatCreativeCarryoverForChapterPlanning(
  contract: CreativeCarryoverContract,
  chapterOrder?: number,
  excludedTermsOrEndOrder?: readonly string[] | number,
  chapterEndOrder = typeof excludedTermsOrEndOrder === "number" ? excludedTermsOrEndOrder : chapterOrder,
): string {
  if (!isAdoptedAdaptation(contract)) return "";
  const opening = contract.openingChapters
    .filter(({ chapterNumber }) => chapterNumber >= (chapterOrder ?? 1) && chapterNumber <= (chapterEndOrder ?? 3))
    .sort((left, right) => left.chapterNumber - right.chapterNumber)
    .map(({ chapterNumber, direction }) => `第${chapterNumber}章开篇方向：${clipCarryoverText(direction, 116)}`);
  const guidance = [
    "【参考创作 · 章纲承接】",
    ...opening,
    formatAdaptationCloseness(contract),
    ...formatAdaptationMechanics(contract, 49),
    "禁止沿用原作角色姓名、地名与专名。",
  ].filter(Boolean).join("\n");
  const excludedTerms = typeof excludedTermsOrEndOrder === "number" ? undefined : excludedTermsOrEndOrder;
  const terms = getPromptSourceProperNouns(contract.adaptationFocus?.forbiddenSourceProperNouns, excludedTerms);
  return appendProperNounGuidance(guidance, terms, guidance.length + 256);
}

export function formatCreativeCarryoverForChapterWriting(
  contract: CreativeCarryoverContract,
  chapterOrder: number,
  excludedTerms?: readonly string[],
): string {
  if (!isAdoptedAdaptation(contract)) return "";
  const opening = contract.openingChapters.find(({ chapterNumber }) => chapterNumber === chapterOrder);
  const terms = getPromptSourceProperNouns(contract.adaptationFocus?.forbiddenSourceProperNouns, excludedTerms);
  // Reserve room for complete names when the source supplied a list.
  const limits = terms.slice(0, 8).join("、").length > 150
    ? { opening: 55, mechanism: 19, realization: 18 }
    : terms.length > 0
      ? { opening: 65, mechanism: 22, realization: 21 }
      : { opening: 85, mechanism: 32, realization: 28 };
  const guidance = [
    "【参考创作 · 本章承接】",
    formatAdaptationCloseness(contract),
    opening ? `本章开篇方向：${clipCarryoverText(opening.direction, limits.opening)}` : "",
    ...formatAdaptationMechanics(contract, limits.mechanism),
    carryoverLine("本书落地", carryoverList(contract.bookRealization, 2, limits.realization)),
    "硬约束：禁止沿用原作人物姓名、地名、世界专名与原句。",
  ].filter(Boolean).join("\n");
  return appendProperNounGuidance(guidance, terms, 520);
}

export function formatCreativeCarryoverPromptBlock(contract: CreativeCarryoverContract): string {
  const lines: string[] = [];
  const title = contract.documentTitle?.trim() || contract.bookAnalysisId;
  if (contract.mode === "continuation") {
    lines.push(`【已确认创作承接合同 · 续写原作】参考作品：《${title}》`);
  } else {
    const closeness = resolveCreativeCarryoverCloseness(contract);
    const closenessLabel = closeness === "structure_only"
      ? "结构借鉴（学习节奏、钩子机制与叙事写法，题材和剧情可自由创新）"
      : "同题仿写（锁定同题材/同赛道，继承核心卖点、爽点节奏与主线阶段骨架，替换为全新人物、世界观与专名）";
    lines.push(`【已确认创作承接合同 · 参考创作】参考作品：《${title}》`);
    lines.push(`贴近方式：${closenessLabel}`);
  }

  if (contract.adaptationFocus?.targetGenreCue?.trim()) {
    lines.push(`参考题材/赛道锚点：${contract.adaptationFocus.targetGenreCue.trim()}`);
  }
  if (contract.sourceTraits.length > 0) {
    lines.push(`原书核心特点：\n${contract.sourceTraits.map((item) => `- ${item}`).join("\n")}`);
  }
  if (contract.bookRealization.length > 0) {
    lines.push(`本书落地要求：\n${contract.bookRealization.map((item) => `- ${item}`).join("\n")}`);
  }
  if (contract.adaptationFocus) {
    if (contract.adaptationFocus.mainlineSkeleton?.length) {
      lines.push(`主线骨架对照：\n${contract.adaptationFocus.mainlineSkeleton.map((item, idx) => `${idx + 1}. ${item}`).join("\n")}`);
    }
    lines.push(`新书转换方案：${contract.adaptationFocus.conversionPlan}`);
    if (contract.adaptationFocus.hooks.length > 0) {
      lines.push(`开篇与章节钩子：${contract.adaptationFocus.hooks.join("；")}`);
    }
    if (contract.adaptationFocus.conflictLoops.length > 0) {
      lines.push(`核心冲突循环：${contract.adaptationFocus.conflictLoops.join("；")}`);
    }
    if (contract.adaptationFocus.payoffRhythm.length > 0) {
      lines.push(`爽点与回报节奏：${contract.adaptationFocus.payoffRhythm.join("；")}`);
    }
  }
  if (contract.continuationFocus) {
    lines.push(`原作终局人物状态：${contract.continuationFocus.finalCharacterStates.join("；")}`);
    lines.push(`待承接未完线索：${contract.continuationFocus.unfinishedThreads.join("；")}`);
  }
  const sortedOpening = contract.openingChapters.slice().sort((a, b) => a.chapterNumber - b.chapterNumber);
  if (sortedOpening.length > 0) {
    lines.push(`前三章开篇方向：\n${sortedOpening.map((item) => `- 第${item.chapterNumber}章：${item.direction}`).join("\n")}`);
  }
  return lines.join("\n");
}
