import type {
  AntiAiRule,
  CompiledStylePromptBlocks,
  StyleBinding,
  StyleContrastPair,
  StyleContract,
  StyleContractMaturity,
  StyleContractSection,
  StyleContractSectionKey,
  StyleProfile,
  StyleRuleSet,
} from "@ai-novel/shared/types/styleEngine";
import { isStyleCompatibilityField } from "@ai-novel/shared/types/styleEngine";
import { clamp } from "./helpers";
import {
  SPECIAL_LANGUAGE_KEYS,
  STYLE_RULE_FIELD_LABELS,
  STYLE_RULE_FIELD_VALUE_LABELS,
} from "./ruleFieldCatalog";
import { ruleText } from "./ruleText";

type StyleSectionKey = keyof StyleRuleSet;

interface BindingSummary {
  styleProfileId: string;
  styleProfileName?: string | null;
  targetType: StyleBinding["targetType"];
  priority: number;
  weight: number;
}

interface CompileStyleInput {
  styleProfile: Pick<StyleProfile, "narrativeRules" | "characterRules" | "languageRules" | "rhythmRules">;
  antiAiRules: AntiAiRule[];
  weight?: number;
  appliedRuleIds?: string[];
  outputInstruction?: string;
  bindingSummaries?: BindingSummary[];
  sectionWeights?: Partial<Record<StyleSectionKey, Record<string, number>>>;
  antiAiRuleWeights?: Record<string, number>;
  effectiveStyleProfileId?: string | null;
  taskStyleProfileId?: string | null;
  activeSourceTargets?: StyleBinding["targetType"][];
  activeSourceLabels?: string[];
  writerIncludedSections?: StyleContractSectionKey[];
  plannerIncludedSections?: StyleContractSectionKey[];
  droppedSections?: StyleContractSectionKey[];
  usesGlobalAntiAiBaseline?: boolean;
  globalAntiAiRuleIds?: string[];
  styleAntiAiRuleIds?: string[];
}

const TARGET_TYPE_LABELS: Record<StyleBinding["targetType"], string> = {
  novel: "本书写法",
  chapter: "本章写法",
  task: "本次任务写法",
};

const SECTION_LABELS: Record<StyleContractSectionKey, string> = {
  narrative: "叙事推进",
  character: "人物表达",
  language: "语言质感",
  rhythm: "节奏控制",
  antiAi: "反 AI 表达约束",
  selfCheck: "输出前自检",
};

function formatRuleValue(key: string, value: unknown): string {
  if (value !== null && typeof value === "object") {
    return ruleText(value);
  }
  if (typeof value === "boolean") {
    return value ? "允许/开启" : "禁止/关闭";
  }
  if (typeof value === "number" && key === "roughness") {
    return `${Math.round(value * 100)}%（越高越口语粗粝）`;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "string") {
    const normalized = value.trim();
    if (!normalized) {
      return "";
    }
    return STYLE_RULE_FIELD_VALUE_LABELS[key]?.[normalized] ?? normalized;
  }
  return "";
}

function resolveDirective(weight: number): string {
  if (weight >= 0.85) {
    return "严格保持";
  }
  if (weight >= 0.65) {
    return "优先保持";
  }
  return "自然保持";
}

function resolveAntiAiVerb(weight: number, type: AntiAiRule["type"]): string {
  if (type === "encourage") {
    if (weight >= 0.85) {
      return "优先采用";
    }
    if (weight >= 0.65) {
      return "鼓励使用";
    }
    return "自然可用";
  }

  if (type === "forbidden") {
    if (weight >= 0.85) {
      return "严禁";
    }
    if (weight >= 0.65) {
      return "尽量避免";
    }
    return "注意规避";
  }

  if (weight >= 0.85) {
    return "重点排查";
  }
  if (weight >= 0.65) {
    return "留意规避";
  }
  return "关注";
}

function renderBindingContext(summaries: BindingSummary[] | undefined): string {
  if (!summaries?.length) {
    return "";
  }

  const lines = summaries.map((binding, index) => {
    const targetLabel = TARGET_TYPE_LABELS[binding.targetType];
    const profileLabel = binding.styleProfileName?.trim() || binding.styleProfileId;
    const suffix = index === summaries.length - 1 ? " <- 当前最高优先级" : "";
    return `${index + 1}. ${targetLabel}：${profileLabel}（强度 ${Math.round(binding.weight * 100)}%）${suffix}`;
  });

  return [
    "写法生效层级（后项覆盖前项同类要求）：",
    ...lines,
  ].join("\n");
}

function compactText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function hasStructuredRuleContent(sectionKey: StyleSectionKey, rules: Record<string, unknown>): boolean {
  const hasRegularRule = Object.entries(rules).some(([key, value]) => {
    if (key === "summary") {
      return false;
    }
    if (sectionKey === "languageRules" && SPECIAL_LANGUAGE_KEYS.has(key)) {
      return false;
    }
    return formatRuleValue(key, value) !== "";
  });
  if (hasRegularRule) {
    return true;
  }
  if (sectionKey === "languageRules") {
    return normalizeVoiceExemplars(rules.voiceExemplars).length > 0
      || normalizeContrastPairs(rules.contrastPairs).length > 0;
  }
  return false;
}

function renderObjectRules(
  sectionKey: StyleSectionKey,
  rules: Record<string, unknown>,
  defaultWeight: number,
  sectionWeightMap?: Record<string, number>,
): string[] {
  const entries = Object.entries(rules)
    .filter(([key, value]) => (
      !(sectionKey === "languageRules" && SPECIAL_LANGUAGE_KEYS.has(key))
      && value !== undefined
      && value !== null
      && value !== ""
      && (!Array.isArray(value) || value.length > 0)
    ))
    .map(([key, value]) => ({ key, value, text: formatRuleValue(key, value) }))
    .filter((entry) => entry.text !== "");
  if (entries.length === 0) {
    return [];
  }

  return entries.map(({ key, text }, index) => {
    const rawWeight = clamp(sectionWeightMap?.[key] ?? defaultWeight, 0.3, 1);
    const compatibilityField = isStyleCompatibilityField(sectionKey, key);
    const weight = compatibilityField ? clamp(rawWeight - 0.2, 0.3, 1) : rawWeight;
    const label = STYLE_RULE_FIELD_LABELS[sectionKey][key] ?? key;
    const prefix = compatibilityField ? "[参考结构] " : "";
    return `${index + 1}. ${label}：${prefix}${resolveDirective(weight)}「${text}」`;
  });
}

function normalizeVoiceExemplars(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 2);
}

function normalizeContrastPairs(raw: unknown): StyleContrastPair[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is StyleContrastPair => (
      Boolean(item)
      && typeof item === "object"
      && typeof (item as StyleContrastPair).aiPattern === "string"
      && typeof (item as StyleContrastPair).preferred === "string"
    ))
    .map((item) => ({
      aiPattern: item.aiPattern.trim(),
      preferred: item.preferred.trim(),
      note: typeof item.note === "string" && item.note.trim() ? item.note.trim() : null,
    }))
    .filter((item) => item.aiPattern.length > 0 && item.preferred.length > 0)
    .slice(0, 6);
}

function renderLanguageExtras(languageRules: Record<string, unknown>): string[] {
  const lines: string[] = [];
  const exemplars = normalizeVoiceExemplars(languageRules.voiceExemplars);
  if (exemplars.length > 0) {
    lines.push("语感示范样本（仅对齐句长起伏、停顿节奏与说话质感，严禁照抄其中人物、物件或剧情）：");
    for (const [index, sample] of exemplars.entries()) {
      lines.push(`示例${index + 1}：${sample}`);
    }
  }
  const pairs = normalizeContrastPairs(languageRules.contrastPairs);
  if (pairs.length > 0) {
    lines.push("去 AI 腔表达对比：");
    for (const pair of pairs) {
      const note = pair.note ? `（${pair.note}）` : "";
      lines.push(`- 避免：${pair.aiPattern} -> 改用：${pair.preferred}${note}`);
    }
  }
  return lines;
}

function compileAntiAiRuleLines(
  rules: AntiAiRule[],
  defaultWeight: number,
  ruleWeightMap?: Record<string, number>,
): string[] {
  if (rules.length === 0) {
    return [];
  }

  const grouped: Record<AntiAiRule["type"], string[]> = {
    forbidden: [],
    risk: [],
    encourage: [],
  };

  for (const rule of rules) {
    const weight = clamp(ruleWeightMap?.[rule.id] ?? defaultWeight, 0.3, 1);
    const instruction = rule.promptInstruction?.trim() || rule.description;
    grouped[rule.type].push(`- ${resolveAntiAiVerb(weight, rule.type)}：${instruction}`);
  }

  return [
    ...(grouped.forbidden.length > 0 ? ["严禁表达：", ...grouped.forbidden] : []),
    ...(grouped.risk.length > 0 ? ["风险关注：", ...grouped.risk] : []),
    ...(grouped.encourage.length > 0 ? ["鼓励手法：", ...grouped.encourage] : []),
  ];
}

function buildContractSection(input: {
  key: StyleContractSectionKey;
  summary?: string | null;
  lines: string[];
}): StyleContractSection {
  const title = SECTION_LABELS[input.key];
  const summary = compactText(input.summary);
  const text = input.lines.length > 0 ? [`【${title}】`, ...input.lines].join("\n") : "";
  return {
    key: input.key,
    title,
    summary,
    lines: input.lines,
    text,
    hasContent: Boolean(summary || input.lines.length > 0),
  };
}

function resolveContractMaturity(styleProfile: CompileStyleInput["styleProfile"]): StyleContractMaturity {
  const sections: Array<[StyleSectionKey, Record<string, unknown>]> = [
    ["narrativeRules", styleProfile.narrativeRules],
    ["characterRules", styleProfile.characterRules],
    ["languageRules", styleProfile.languageRules],
    ["rhythmRules", styleProfile.rhythmRules],
  ];
  return sections.some(([sectionKey, section]) => hasStructuredRuleContent(sectionKey, section))
    ? "structured"
    : "summary_only";
}

export class StyleCompiler {
  compile(input: CompileStyleInput): CompiledStylePromptBlocks {
    const weight = clamp(input.weight ?? 1, 0.3, 1);
    const bindingContext = renderBindingContext(input.bindingSummaries);

    const narrative = buildContractSection({
      key: "narrative",
      summary: input.styleProfile.narrativeRules.summary,
      lines: renderObjectRules(
        "narrativeRules",
        input.styleProfile.narrativeRules,
        weight,
        input.sectionWeights?.narrativeRules,
      ),
    });
    const character = buildContractSection({
      key: "character",
      summary: input.styleProfile.characterRules.summary,
      lines: renderObjectRules(
        "characterRules",
        input.styleProfile.characterRules,
        weight,
        input.sectionWeights?.characterRules,
      ),
    });
    const language = buildContractSection({
      key: "language",
      summary: input.styleProfile.languageRules.summary,
      lines: [
        ...renderObjectRules(
          "languageRules",
          input.styleProfile.languageRules,
          weight,
          input.sectionWeights?.languageRules,
        ),
        ...renderLanguageExtras(input.styleProfile.languageRules),
      ],
    });
    const rhythm = buildContractSection({
      key: "rhythm",
      summary: input.styleProfile.rhythmRules.summary,
      lines: renderObjectRules(
        "rhythmRules",
        input.styleProfile.rhythmRules,
        weight,
        input.sectionWeights?.rhythmRules,
      ),
    });
    const antiAi = buildContractSection({
      key: "antiAi",
      lines: compileAntiAiRuleLines(input.antiAiRules, weight, input.antiAiRuleWeights),
    });
    const selfCheck = buildContractSection({
      key: "selfCheck",
      lines: [
        "- 检查正文是否直接解释心理或替读者下结论，而不是通过动作、语气、停顿或局部细节表现。",
        "- 检查段尾是否出现总结意义、拔高主题或抒情感叹的模板收束句，若有则改回具体动作或悬而未决的处境。",
        "- 检查句式起句、比喻和身体反应是否反复雷同且没有带来新信息或新选择。",
        "- 删去不改变局势、信息或人物关系的原地打转动作，不靠重复铺垫凑字数。",
        "- 若仍感受到明显模型腔或总结感，落笔前先主动拆散句长并口语/写实化重写。",
      ],
    });

    const contract: StyleContract = {
      narrative,
      character,
      language,
      rhythm,
      antiAi,
      selfCheck,
      meta: {
        effectiveStyleProfileId: input.effectiveStyleProfileId ?? null,
        taskStyleProfileId: input.taskStyleProfileId ?? null,
        activeSourceTargets: input.activeSourceTargets ?? [],
        activeSourceLabels: input.activeSourceLabels ?? [],
        writerIncludedSections: input.writerIncludedSections ?? ["narrative", "character", "language", "rhythm", "antiAi", "selfCheck"],
        plannerIncludedSections: input.plannerIncludedSections ?? ["narrative", "character", "language", "antiAi"],
        droppedSections: input.droppedSections ?? [],
        maturity: resolveContractMaturity(input.styleProfile),
        usesGlobalAntiAiBaseline: input.usesGlobalAntiAiBaseline ?? false,
        globalAntiAiRuleIds: input.globalAntiAiRuleIds ?? [],
        styleAntiAiRuleIds: input.styleAntiAiRuleIds ?? [],
        antiAiRulePolicies: input.antiAiRules.filter(rule => rule.enabled).map(rule => ({
          id: rule.id, name: rule.name, type: rule.type, severity: rule.severity, autoRewrite: rule.autoRewrite,
          ...(rule.detectPatterns?.length ? { detectPatterns: [...rule.detectPatterns] } : {}),
        })),
      },
    };

    const style = [
      "写法要求：",
      narrative.text,
      language.text,
      rhythm.text,
    ].filter(Boolean).join("\n\n");

    const output = input.outputInstruction
      ?? [
        "输出要求：",
        "只输出最终小说正文，不要解释规则、不要输出提纲或元评论。",
        weight >= 0.85
          ? "规则冲突时，在不违背人物事实与剧情义务的前提下，优先服从当前写法合同与反 AI 约束。"
          : "自然融入当前写法质感，不要写成生硬复述规则的样子。",
      ].join("\n");

    return {
      context: bindingContext,
      style,
      character: character.text,
      antiAi: antiAi.text,
      output,
      selfCheck: selfCheck.text,
      contract,
      mergedRules: {
        narrativeRules: input.styleProfile.narrativeRules,
        characterRules: input.styleProfile.characterRules,
        languageRules: input.styleProfile.languageRules,
        rhythmRules: input.styleProfile.rhythmRules,
      } satisfies StyleRuleSet,
      appliedRuleIds: input.appliedRuleIds ?? input.antiAiRules.map((rule) => rule.id),
    };
  }
}
