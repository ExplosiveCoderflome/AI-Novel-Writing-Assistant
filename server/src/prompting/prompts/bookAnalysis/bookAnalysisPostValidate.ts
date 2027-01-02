import { BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS } from "@ai-novel/shared/types/bookAnalysis";
import type { z } from "zod";
import { getBookAnalysisPostValidateMode } from "../../../services/bookAnalysis/shared/bookAnalysis.config";
import { normalizeBookAnalysisStructuredDataWithWarnings } from "../../../services/bookAnalysis/shared/bookAnalysis.utils";
import type {
  bookAnalysisChapterMicroOutputSchema,
  bookAnalysisChapterSplitOutputSchema,
  bookAnalysisCharacterAppearanceConsolidateOutputSchema,
  bookAnalysisCharacterAppearanceMergeOutputSchema,
  bookAnalysisCharacterAppearanceSnapshotOutputSchema,
  bookAnalysisCharacterGenerateOutputSchema,
  bookAnalysisCharacterIdentifyOutputSchema,
  bookAnalysisCharacterProfileOutputSchema,
  bookAnalysisOptimizeDraftOutputSchema,
  bookAnalysisSectionOutputSchema,
  bookAnalysisSourceNoteOutputSchema,
} from "../../../services/bookAnalysis/shared/bookAnalysisSchemas";
import { recordPromptQualityEvent } from "../../core/promptQualityTelemetry";
import type {
  BookAnalysisOptimizeDraftPromptInput,
  BookAnalysisSectionPromptInput,
  BookAnalysisSourceNoteMergePromptInput,
  BookAnalysisSourceNotePromptInput,
} from "./bookAnalysis.prompts";
import type {
  BookAnalysisChapterMicroPromptInput,
  BookAnalysisChapterSplitPromptInput,
} from "./bookAnalysisChapter.prompts";
import type {
  BookAnalysisCharacterAppearanceConsolidatePromptInput,
  BookAnalysisCharacterAppearanceMergePromptInput,
  BookAnalysisCharacterAppearanceSnapshotPromptInput,
  BookAnalysisCharacterGeneratePromptInput,
  BookAnalysisCharacterIdentifyPromptInput,
  BookAnalysisCharacterProfilePromptInput,
} from "./bookAnalysisCharacter.prompts";

export const MIN_BOOK_ANALYSIS_SECTION_MARKDOWN_CHARS = 120;
export const MIN_BOOK_ANALYSIS_SHORT_NOTES_MARKDOWN_CHARS = 20;
const MIN_BOOK_ANALYSIS_MEANINGFUL_TEXT_CHARS = 4;
const ALLOWED_IMPORTANCE_VALUES = new Set(["high", "medium", "low"]);
const PLACEHOLDER_SUMMARIES = new Set(["无", "暂无", "n/a", "null", "none"]);
const CHAPTER_SNAPSHOT_HEADING_REGEX = /^第\s*\d+\s*章(?:\s.*)?$/;

const SOURCE_NOTE_CONTENT_KEYS = [
  "plotPoints",
  "timelineEvents",
  "characters",
  "worldbuilding",
  "themes",
  "styleTechniques",
  "marketHighlights",
  "readerSignals",
  "weaknessSignals",
  "properNouns",
  "openingHooks",
  "endingStates",
  "foreshadowingPlanted",
  "foreshadowingResolved",
] as const;

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function formatListPreview(items: string[], maxItems = 12): string {
  if (items.length <= maxItems) {
    return items.join("、");
  }
  return `${items.slice(0, maxItems).join("、")}...（共 ${items.length} 项）`;
}

function hasNonEmptyValue(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some((item) => {
      if (typeof item === "string") {
        return item.trim().length > 0;
      }
      if (item && typeof item === "object") {
        return Object.values(item as Record<string, unknown>).some(hasNonEmptyValue);
      }
      return item !== null && item !== undefined;
    });
  }
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(hasNonEmptyValue);
  }
  return value !== null && value !== undefined;
}

function hasAnyNonEmptyObjectField(obj: Record<string, unknown> | null | undefined): boolean {
  if (!obj || typeof obj !== "object") {
    return false;
  }
  return Object.values(obj).some(hasNonEmptyValue);
}

const NO_APPEARANCE_CAPTION_REGEX = /^(?:本章|本段|该章|本节|文中|当前章节|本回)?\s*(?:并)?(?:未提及|未描写|未出现|未涉及|没有提及|没有描写|没有出现|无|暂无|没有)\s*(?:任何|明确|具体|相关|明显)?\s*(?:外貌|形象|外型|外形|服饰|穿着|衣着|长相|外观|体貌|容貌|描写)/i;
const NO_APPEARANCE_SUBSTRING_REGEX = /(?:未提及|未描写|没有提及|没有描写|无明确|暂无)(?:任何|明确|具体|相关)?(?:外貌|形象|外型|外形|服饰|长相|外观)/i;

function isPlaceholderOrAbsenceSummary(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return true;
  if (PLACEHOLDER_SUMMARIES.has(normalized.toLowerCase())) return true;
  if (NO_APPEARANCE_CAPTION_REGEX.test(normalized)) return true;
  if (normalized.length <= 28 && NO_APPEARANCE_SUBSTRING_REGEX.test(normalized)) return true;
  return false;
}

function hasSubstantiveAppearanceSnapshots(snapshotsText: string): boolean {
  const trimmed = snapshotsText.trim();
  if (!trimmed || trimmed === "暂无章节快照。") {
    return false;
  }
  const lines = trimmed.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || CHAPTER_SNAPSHOT_HEADING_REGEX.test(line) || /^#+\s/.test(line)) {
      continue;
    }
    const summaryMatch = line.match(/^摘要[：:](.*)$/);
    if (summaryMatch) {
      const value = summaryMatch[1].trim();
      if (!isPlaceholderOrAbsenceSummary(value)) {
        return true;
      }
      continue;
    }
    const structureMatch = line.match(/^结构[：:](.*)$/);
    if (structureMatch) {
      const raw = structureMatch[1].trim();
      if (!raw || PLACEHOLDER_SUMMARIES.has(raw.toLowerCase())) {
        continue;
      }
      let parsedOk = false;
      let parsedValue: unknown;
      try {
        parsedValue = JSON.parse(raw);
        parsedOk = true;
      } catch {
        if (raw.startsWith("{") || raw.startsWith("[")) {
          let combined = raw;
          let j = i + 1;
          while (j < lines.length) {
            const nextLine = lines[j].trim();
            if (
              !nextLine
              || CHAPTER_SNAPSHOT_HEADING_REGEX.test(nextLine)
              || /^摘要[：:]/.test(nextLine)
              || /^结构[：:]/.test(nextLine)
            ) {
              break;
            }
            combined += `\n${nextLine}`;
            i = j;
            j += 1;
            try {
              parsedValue = JSON.parse(combined);
              parsedOk = true;
              break;
            } catch {
              // Keep collecting multi-line JSON block.
            }
          }
        }
      }
      if (parsedOk) {
        if (hasNonEmptyValue(parsedValue)) {
          return true;
        }
        continue;
      }
      return true;
    }
    if (!isPlaceholderOrAbsenceSummary(line)) {
      return true;
    }
  }
  return false;
}

export function extractSourceLabelsFromNotesText(notesText: string): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of notesText.split(/\r?\n/)) {
    const match = rawLine.match(/^##\s+(.+)$/);
    if (!match) {
      continue;
    }
    const label = normalizeWhitespace(match[1]);
    if (!label || seen.has(label)) {
      continue;
    }
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

export function warnBookAnalysisSoftIssue(meta: {
  promptId: string;
  promptVersion: string;
  reason: string;
}): void {
  console.warn(`[bookAnalysis][postValidate] ${meta.promptId}@${meta.promptVersion}: ${meta.reason}`);
  recordPromptQualityEvent({
    event: "post_validate_warn",
    promptId: meta.promptId,
    promptVersion: meta.promptVersion,
    taskType: "planner",
    mode: "structured",
    validationWarning: meta.reason,
  });
}

export function enforceOrWarnBookAnalysisValidation<T>(meta: {
  promptId: string;
  promptVersion: string;
  output: T;
  reason: string;
}): T {
  if (getBookAnalysisPostValidateMode() === "warn") {
    warnBookAnalysisSoftIssue(meta);
    return meta.output;
  }
  throw new Error(meta.reason);
}

const THIN_SOURCE_SEGMENT_CHAR_THRESHOLD = 200;

function collectSourceNoteIssues(
  output: z.infer<typeof bookAnalysisSourceNoteOutputSchema>,
  labelDesc: string,
): { hard: string | null; emptySignals: string | null } {
  const summary = typeof output.summary === "string" ? output.summary.trim() : "";
  if (summary.length < 4 || PLACEHOLDER_SUMMARIES.has(summary.toLowerCase())) {
    return {
      hard: `${labelDesc}的 summary 过短或为空占位符，请用 1-2 句具体中文概括本段内容。`,
      emptySignals: null,
    };
  }
  const evidence = Array.isArray(output.evidence) ? output.evidence : [];
  for (let i = 0; i < evidence.length; i += 1) {
    const item = evidence[i];
    if (!item?.excerpt?.trim()) {
      return {
        hard: `${labelDesc}的第 ${i + 1} 条 evidence 缺少非空 excerpt 摘录。`,
        emptySignals: null,
      };
    }
  }
  const hasAnySignal = SOURCE_NOTE_CONTENT_KEYS.some((key) => {
    const list = output[key];
    return Array.isArray(list) && list.some((item) => typeof item === "string" && item.trim().length > 0);
  });
  if (!hasAnySignal && evidence.length === 0) {
    return {
      hard: null,
      emptySignals: `${labelDesc}的提取字段和 evidence 不能全部为空，请至少提取有依据的要点或证据摘录。`,
    };
  }
  return { hard: null, emptySignals: null };
}

export function validateBookAnalysisSourceNote(
  output: z.infer<typeof bookAnalysisSourceNoteOutputSchema>,
  input: BookAnalysisSourceNotePromptInput,
): z.infer<typeof bookAnalysisSourceNoteOutputSchema> {
  const { hard, emptySignals } = collectSourceNoteIssues(output, `片段「${input.segmentLabel}」笔记`);
  if (hard) {
    return enforceOrWarnBookAnalysisValidation({
      promptId: "bookAnalysis.source.note",
      promptVersion: "v2",
      output,
      reason: hard,
    });
  }
  if (emptySignals) {
    const segmentChars = String(input.segmentContent ?? "").replace(/\s+/g, "").length;
    if (segmentChars < THIN_SOURCE_SEGMENT_CHAR_THRESHOLD) {
      warnBookAnalysisSoftIssue({
        promptId: "bookAnalysis.source.note",
        promptVersion: "v2",
        reason: `${emptySignals}（本段有效正文字数较少：${segmentChars} 字，已按提示词“不要硬编”规则保留为空并仅记录告警）`,
      });
      return output;
    }
    return enforceOrWarnBookAnalysisValidation({
      promptId: "bookAnalysis.source.note",
      promptVersion: "v2",
      output,
      reason: emptySignals,
    });
  }
  return output;
}

export function validateBookAnalysisSourceNoteMerge(
  output: z.infer<typeof bookAnalysisSourceNoteOutputSchema>,
  input: BookAnalysisSourceNoteMergePromptInput,
): z.infer<typeof bookAnalysisSourceNoteOutputSchema> {
  const { hard, emptySignals } = collectSourceNoteIssues(output, `阶段「${input.stageLabel}」汇总笔记`);
  const issue = hard ?? emptySignals;
  if (issue) {
    return enforceOrWarnBookAnalysisValidation({
      promptId: "bookAnalysis.source.merge",
      promptVersion: "v2",
      output,
      reason: issue,
    });
  }
  return output;
}

export function validateBookAnalysisSectionGenerate(
  output: z.infer<typeof bookAnalysisSectionOutputSchema>,
  input: BookAnalysisSectionPromptInput,
): z.infer<typeof bookAnalysisSectionOutputSchema> {
  const promptId = "bookAnalysis.section.generate";
  const promptVersion = "v1";
  const markdown = typeof output.markdown === "string" ? output.markdown.trim() : "";
  if (
    !markdown
    || markdown.length < MIN_BOOK_ANALYSIS_MEANINGFUL_TEXT_CHARS
    || PLACEHOLDER_SUMMARIES.has(markdown.toLowerCase())
  ) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: `拆书正文 markdown 不能为空、占位符或过短（当前 ${markdown.length} 字，至少需要 ${MIN_BOOK_ANALYSIS_MEANINGFUL_TEXT_CHARS} 字），请输出完整的《${input.sectionTitle}》分析稿。`,
    });
  }

  const minLength = input.notesText.trim().length >= 200
    ? MIN_BOOK_ANALYSIS_SECTION_MARKDOWN_CHARS
    : MIN_BOOK_ANALYSIS_SHORT_NOTES_MARKDOWN_CHARS;
  if (markdown.length < minLength) {
    warnBookAnalysisSoftIssue({
      promptId,
      promptVersion,
      reason: `拆书正文 markdown 偏短（当前 ${markdown.length} 字，建议至少 ${minLength} 字）；若因材料不足属合理输出可忽略。`,
    });
  }

  const specs = BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS[input.sectionKey] ?? [];
  const structuredData = output.structuredData && typeof output.structuredData === "object"
    ? output.structuredData
    : {};

  // Soft check only: truncated arrays warn and never throw even in enforce mode.
  const normalized = normalizeBookAnalysisStructuredDataWithWarnings(input.sectionKey, structuredData);
  if (normalized.normalizationWarnings.length > 0) {
    warnBookAnalysisSoftIssue({
      promptId,
      promptVersion,
      reason: `structuredData 数组超出长度上限已截断：${formatListPreview(normalized.normalizationWarnings)}`,
    });
  }

  if (specs.length > 0) {
    const hasAnyDeclaredField = specs.some((spec) => hasNonEmptyValue(structuredData[spec.key]));
    if (!hasAnyDeclaredField) {
      warnBookAnalysisSoftIssue({
        promptId,
        promptVersion,
        reason: `structuredData 约定字段全部为空：${formatListPreview(specs.map((spec) => spec.key))}；若因依据不足属合理输出可忽略。`,
      });
    }
  }

  const evidence = Array.isArray(output.evidence) ? output.evidence : [];
  for (let i = 0; i < evidence.length; i += 1) {
    if (!evidence[i]?.excerpt?.trim()) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `第 ${i + 1} 条 evidence 的 excerpt 不能为空。`,
      });
    }
  }

  const allowedLabels = extractSourceLabelsFromNotesText(input.notesText);
  if (allowedLabels.length > 0) {
    if (evidence.length === 0) {
      warnBookAnalysisSoftIssue({
        promptId,
        promptVersion,
        reason: "evidence 为空；若因可用 notes 依据不足属合理输出可忽略。",
      });
    } else {
      const allowedSet = new Set(allowedLabels);
      const invalidLabels = Array.from(new Set(
        evidence
          .map((item) => (typeof item.sourceLabel === "string" ? normalizeWhitespace(item.sourceLabel) : ""))
          .filter((label) => label.length > 0 && !allowedSet.has(label)),
      ));
      if (invalidLabels.length > 0) {
        warnBookAnalysisSoftIssue({
          promptId,
          promptVersion,
          reason: `evidence 中存在未精确匹配 notes 标题的 sourceLabel（${formatListPreview(invalidLabels)}）。参考标题：${formatListPreview(allowedLabels)}。`,
        });
      }
    }
  }

  if (specs.length > 0) {
    const allowedFieldKeys = new Set(specs.map((spec) => spec.key));
    const invalidFieldKeys = Array.from(new Set(
      evidence
        .map((item) => (typeof item.fieldKey === "string" ? item.fieldKey.trim() : ""))
        .filter((key) => key.length > 0 && !allowedFieldKeys.has(key)),
    ));
    if (invalidFieldKeys.length > 0) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `evidence 中存在无效的 fieldKey（${formatListPreview(invalidFieldKeys)}）。允许的 fieldKey 为：${formatListPreview(Array.from(allowedFieldKeys))}。`,
      });
    }
  }

  return output;
}

export function validateBookAnalysisSectionOptimize(
  output: z.infer<typeof bookAnalysisOptimizeDraftOutputSchema>,
  input: BookAnalysisOptimizeDraftPromptInput,
): z.infer<typeof bookAnalysisOptimizeDraftOutputSchema> {
  const draft = typeof output.optimizedDraft === "string" ? output.optimizedDraft.trim() : "";
  if (!draft || PLACEHOLDER_SUMMARIES.has(draft.toLowerCase())) {
    return enforceOrWarnBookAnalysisValidation({
      promptId: "bookAnalysis.section.optimize",
      promptVersion: "v1",
      output,
      reason: `optimizedDraft 不能为空或无效占位符，应为可用的《${input.sectionTitle}》Markdown 正文。`,
    });
  }
  return output;
}

export function validateBookAnalysisChapterSplit(
  output: z.infer<typeof bookAnalysisChapterSplitOutputSchema>,
  input: BookAnalysisChapterSplitPromptInput,
): z.infer<typeof bookAnalysisChapterSplitOutputSchema> {
  const chapters = Array.isArray(output.chapters) ? output.chapters : [];
  if (chapters.length === 0) {
    return output;
  }
  const normalized = input.content.replace(/\r\n?/g, "\n");
  const maxOffset = normalized.length;
  let previousEnd = 0;
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    if (!ch.title?.trim()) {
      return enforceOrWarnBookAnalysisValidation({
        promptId: "bookAnalysis.chapter.split",
        promptVersion: "v1",
        output,
        reason: `第 ${i + 1} 个切分章节缺少非空 title。`,
      });
    }
    if (
      !Number.isInteger(ch.startOffset)
      || !Number.isInteger(ch.endOffset)
      || ch.startOffset < 0
      || ch.endOffset <= ch.startOffset
      || ch.endOffset > maxOffset
    ) {
      return enforceOrWarnBookAnalysisValidation({
        promptId: "bookAnalysis.chapter.split",
        promptVersion: "v1",
        output,
        reason: `第 ${i + 1} 个切分章节「${ch.title}」的偏移区间 [${ch.startOffset}, ${ch.endOffset}) 非法，合法范围为 0 <= startOffset < endOffset <= ${maxOffset}。`,
      });
    }
    if (i > 0 && ch.startOffset < previousEnd) {
      return enforceOrWarnBookAnalysisValidation({
        promptId: "bookAnalysis.chapter.split",
        promptVersion: "v1",
        output,
        reason: `第 ${i + 1} 个切分章节「${ch.title}」与上一章重叠（startOffset=${ch.startOffset} < 上一章 endOffset=${previousEnd}）。`,
      });
    }
    if (normalized.slice(previousEnd, ch.startOffset).trim().length > 0) {
      return enforceOrWarnBookAnalysisValidation({
        promptId: "bookAnalysis.chapter.split",
        promptVersion: "v1",
        output,
        reason: i === 0
          ? `开头存在未覆盖的非空白内容（偏移 [0, ${ch.startOffset})），请从原文开头完整覆盖到结尾。`
          : `第 ${i} 章与第 ${i + 1} 章「${ch.title}」之间存在未覆盖的非空白内容（偏移 [${previousEnd}, ${ch.startOffset})），请确保章节连续覆盖所有非空白正文。`,
      });
    }
    previousEnd = ch.endOffset;
  }
  if (normalized.slice(previousEnd).trim().length > 0) {
    return enforceOrWarnBookAnalysisValidation({
      promptId: "bookAnalysis.chapter.split",
      promptVersion: "v1",
      output,
      reason: `末章「${chapters[chapters.length - 1].title}」之后存在未覆盖的非空白内容（偏移 [${previousEnd}, ${maxOffset})），请确保末章 endOffset 覆盖到原文结尾。`,
    });
  }
  return output;
}

export function validateBookAnalysisChapterMicro(
  output: z.infer<typeof bookAnalysisChapterMicroOutputSchema>,
  input: BookAnalysisChapterMicroPromptInput,
): z.infer<typeof bookAnalysisChapterMicroOutputSchema> {
  const promptId = "bookAnalysis.chapter.micro";
  const promptVersion = "v1";
  const chapterDesc = `第 ${input.chapterIndex + 1} 章「${input.chapterTitle}」`;
  if ((output.openingHook300?.trim().length ?? 0) < 10) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: `${chapterDesc}的 openingHook300 过短（至少 10 字），请具体拆解前 300 字开场钩子。`,
    });
  }
  if ((output.endingHookFormula?.trim().length ?? 0) < 10) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: `${chapterDesc}的 endingHookFormula 过短（至少 10 字），请具体拆解章末断章留钩公式。`,
    });
  }
  if (!output.conflictCycle?.length || !output.scenes?.length || !output.reusableTakeaways?.length) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: `${chapterDesc}的 conflictCycle、scenes、reusableTakeaways 均不能为空。`,
    });
  }
  for (let i = 0; i < output.scenes.length; i += 1) {
    const scene = output.scenes[i];
    if (!scene.sceneLabel?.trim() || !scene.goal?.trim() || !scene.conflict?.trim() || !scene.turnOrPayoff?.trim() || !scene.technique?.trim()) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `${chapterDesc}的第 ${i + 1} 个场景缺少必填字段（sceneLabel/goal/conflict/turnOrPayoff/technique）。`,
      });
    }
  }
  return output;
}

export function validateBookAnalysisCharacterIdentify(
  output: z.infer<typeof bookAnalysisCharacterIdentifyOutputSchema>,
  _input: BookAnalysisCharacterIdentifyPromptInput,
): z.infer<typeof bookAnalysisCharacterIdentifyOutputSchema> {
  const promptId = "bookAnalysis.character.identify";
  const promptVersion = "v1";
  const seenNames = new Set<string>();
  const duplicates: string[] = [];
  for (let i = 0; i < output.candidates.length; i += 1) {
    const candidate = output.candidates[i];
    const name = candidate.name?.trim() ?? "";
    const roleHint = candidate.roleHint?.trim() ?? "";
    if (!name || !roleHint) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `第 ${i + 1} 个角色候选缺少非空 name 或 roleHint。`,
      });
    }
    const importance = candidate.importance?.trim();
    if (importance && !ALLOWED_IMPORTANCE_VALUES.has(importance)) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `角色候选「${name}」的 importance 值「${importance}」无效，只允许 high、medium、low。`,
      });
    }
    const normalizedName = normalizeWhitespace(name).toLowerCase();
    if (seenNames.has(normalizedName)) {
      duplicates.push(name);
    } else {
      seenNames.add(normalizedName);
    }
  }
  if (duplicates.length > 0) {
    warnBookAnalysisSoftIssue({
      promptId,
      promptVersion,
      reason: `角色候选存在重复姓名（下游已按规范化名称去重）：${formatListPreview(Array.from(new Set(duplicates)))}。`,
    });
  }
  return output;
}

function collectCharacterProfileContentIssue(
  character: z.infer<typeof bookAnalysisCharacterProfileOutputSchema>["character"],
): string | null {
  const name = character.name?.trim() ?? "";
  const role = character.role?.trim() ?? "";
  if (!name || !role) {
    return "角色档案的 name 和 role 不能为空。";
  }
  const hasContent = hasAnyNonEmptyObjectField(character.profile)
    || character.profileSections.length > 0
    || character.arcs.length > 0
    || character.scenes.length > 0;
  if (!hasContent) {
    return `角色「${name}」档案为空，profile、profileSections、arcs、scenes 不能全部为空。`;
  }
  const evidenceGroups: Array<[string, Array<{ excerpt?: string; quote?: string }>]> = [
    ["evidence", character.evidence],
    ...character.profileSections.map((section, idx): [string, Array<{ excerpt?: string; quote?: string }>] => [
      `profileSections[${idx}].evidence`,
      section.evidence,
    ]),
    ...character.arcs.map((arc, idx): [string, Array<{ excerpt?: string; quote?: string }>] => [
      `arcs[${idx}].evidence`,
      arc.evidence,
    ]),
    ...character.scenes.map((scene, idx): [string, Array<{ excerpt?: string; quote?: string }>] => [
      `scenes[${idx}].evidence`,
      scene.evidence,
    ]),
  ];
  for (const [groupName, items] of evidenceGroups) {
    for (let i = 0; i < items.length; i += 1) {
      if (!items[i]?.excerpt?.trim() && !items[i]?.quote?.trim()) {
        return `角色「${name}」的 ${groupName}[${i}] 缺少非空 excerpt 或 quote。`;
      }
    }
  }
  return null;
}

type GeneratedCharacter = z.infer<typeof bookAnalysisCharacterProfileOutputSchema>["character"];

function groundCharacterRelations(
  character: GeneratedCharacter,
  input: BookAnalysisCharacterProfilePromptInput | BookAnalysisCharacterGeneratePromptInput,
): GeneratedCharacter {
  const name = "character" in input ? input.character.name.trim() : character.name;
  const excerpts = input.selectedDimensions.includes("relations") ? input.relationExcerpts ?? [] : [];
  // The model judges the assertion. We only check identity and exact provenance within one window.
  const keyRelations = (character.profile.keyRelations ?? []).filter(({ targetName, support, quote }) =>
    support === "explicit" && character.name === name && targetName !== name
    && quote && quote.includes(name) && quote.includes(targetName)
    && excerpts.some(text => text.includes(quote)),
  );
  const references = keyRelations.map(({ targetName, quote }, fieldIndex) => ({
    label: targetName, fieldKey: "keyRelations", fieldIndex, dimension: "relations",
    sourceType: "chapter_chunk" as const, excerpt: quote, quote,
  }));
  // Freeform sections must not reintroduce a discarded assertion. If no other sections
  // exist, the service builds all selected sections from the validated profile fields.
  const profileSections = character.profileSections.filter(section => section.dimension !== "relations");
  if (keyRelations.length && profileSections.length) {
    profileSections.push({
      dimension: "relations", title: "relations", depth: input.generationDepth,
      content: keyRelations.map(item => [item.targetName, item.relationType, item.description].filter(Boolean).join(" · ")).join("\n"),
      evidence: references,
    });
  }
  return {
    ...character,
    profile: { ...character.profile, keyRelations },
    profileSections,
    evidence: [
      ...character.evidence.filter(item => item.dimension !== "relations" && item.fieldKey !== "keyRelations"),
      ...references,
    ],
  };
}

export function validateBookAnalysisCharacterProfile(
  output: z.infer<typeof bookAnalysisCharacterProfileOutputSchema>,
  input: BookAnalysisCharacterProfilePromptInput,
): z.infer<typeof bookAnalysisCharacterProfileOutputSchema> {
  output = { ...output, character: groundCharacterRelations(output.character, input) };
  const issue = collectCharacterProfileContentIssue(output.character);
  if (issue) {
    return enforceOrWarnBookAnalysisValidation({
      promptId: "bookAnalysis.character.profile",
      promptVersion: "v2",
      output,
      reason: issue,
    });
  }
  return output;
}

export function validateBookAnalysisCharacterGenerate(
  output: z.infer<typeof bookAnalysisCharacterGenerateOutputSchema>,
  input: BookAnalysisCharacterGeneratePromptInput,
): z.infer<typeof bookAnalysisCharacterGenerateOutputSchema> {
  const promptId = "bookAnalysis.character.generate";
  const promptVersion = "v2";
  if (!output.characters?.length) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: "characters 不能为空，请至少生成 1 个有效角色档案。",
    });
  }
  const seenNames = new Set<string>();
  const duplicates: string[] = [];
  output = { ...output, characters: output.characters.map(character => groundCharacterRelations(character, input)) };
  for (const character of output.characters) {
    const issue = collectCharacterProfileContentIssue(character);
    if (issue) {
      return enforceOrWarnBookAnalysisValidation({ promptId, promptVersion, output, reason: issue });
    }
    const normalizedName = normalizeWhitespace(character.name).toLowerCase();
    if (seenNames.has(normalizedName)) {
      duplicates.push(character.name);
    } else {
      seenNames.add(normalizedName);
    }
  }
  if (duplicates.length > 0) {
    warnBookAnalysisSoftIssue({
      promptId,
      promptVersion,
      reason: `characters 存在重复姓名：${formatListPreview(Array.from(new Set(duplicates)))}。`,
    });
  }
  return output;
}

export function validateBookAnalysisCharacterAppearanceSnapshot(
  output: z.infer<typeof bookAnalysisCharacterAppearanceSnapshotOutputSchema>,
  _input: BookAnalysisCharacterAppearanceSnapshotPromptInput,
): z.infer<typeof bookAnalysisCharacterAppearanceSnapshotOutputSchema> {
  const promptId = "bookAnalysis.character.appearance.snapshot";
  const promptVersion = "v1";
  for (let i = 0; i < output.evidence.length; i += 1) {
    const item = output.evidence[i];
    if (!item?.excerpt?.trim() && !item?.label?.trim()) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `第 ${i + 1} 条形象 evidence 缺少非空 excerpt 或 label。`,
      });
    }
  }
  const seenTerms = new Set<string>();
  const duplicateTerms: string[] = [];
  for (let i = 0; i < output.candidateTerms.length; i += 1) {
    const text = output.candidateTerms[i]?.text?.trim() ?? "";
    if (!text) {
      return enforceOrWarnBookAnalysisValidation({
        promptId,
        promptVersion,
        output,
        reason: `第 ${i + 1} 个 candidateTerms 词条的 text 不能为空。`,
      });
    }
    const key = normalizeWhitespace(text).toLowerCase();
    if (seenTerms.has(key)) {
      duplicateTerms.push(text);
    } else {
      seenTerms.add(key);
    }
  }
  if (duplicateTerms.length > 0) {
    warnBookAnalysisSoftIssue({
      promptId,
      promptVersion,
      reason: `candidateTerms 存在重复词条（下游已去重）：${formatListPreview(Array.from(new Set(duplicateTerms)))}。`,
    });
  }
  return output;
}

export function validateBookAnalysisCharacterAppearanceConsolidate(
  output: z.infer<typeof bookAnalysisCharacterAppearanceConsolidateOutputSchema>,
  input: BookAnalysisCharacterAppearanceConsolidatePromptInput,
): z.infer<typeof bookAnalysisCharacterAppearanceConsolidateOutputSchema> {
  const snapshotsText = input.snapshotsText?.trim() ?? "";
  if (hasSubstantiveAppearanceSnapshots(snapshotsText)) {
    if (!hasAnyNonEmptyObjectField(output.consolidatedAppearance) && !hasAnyNonEmptyObjectField(output.variantPolicy)) {
      return enforceOrWarnBookAnalysisValidation({
        promptId: "bookAnalysis.character.appearance.consolidate",
        promptVersion: "v1",
        output,
        reason: "已有包含有效形象信息的章节快照时，consolidatedAppearance 与 variantPolicy 不能全部为空。",
      });
    }
  }
  return output;
}

export function validateBookAnalysisCharacterAppearanceMerge(
  output: z.infer<typeof bookAnalysisCharacterAppearanceMergeOutputSchema>,
  input: BookAnalysisCharacterAppearanceMergePromptInput,
): z.infer<typeof bookAnalysisCharacterAppearanceMergeOutputSchema> {
  const promptId = "bookAnalysis.character.appearance.merge";
  const promptVersion = "v1";
  if (!output.mergedAppearance?.trim()) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: "mergedAppearance 不能为空。",
    });
  }
  const allowedIds = new Set(input.selectedTerms.map((term) => term.id));
  const accepted = Array.isArray(output.acceptedTermIds) ? output.acceptedTermIds : [];
  const ignored = Array.isArray(output.ignoredTermIds) ? output.ignoredTermIds : [];
  const unknownIds = Array.from(new Set([...accepted, ...ignored].filter((id) => !allowedIds.has(id))));
  if (unknownIds.length > 0) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: `acceptedTermIds/ignoredTermIds 包含不存在的词条 ID（${formatListPreview(unknownIds)}）。允许的 ID 为：${formatListPreview(Array.from(allowedIds))}。`,
    });
  }
  const acceptedSet = new Set(accepted);
  const conflictingIds = Array.from(new Set(ignored.filter((id) => acceptedSet.has(id))));
  if (conflictingIds.length > 0) {
    return enforceOrWarnBookAnalysisValidation({
      promptId,
      promptVersion,
      output,
      reason: `以下词条 ID 同时出现在 acceptedTermIds 和 ignoredTermIds 中：${formatListPreview(conflictingIds)}。`,
    });
  }
  return output;
}
