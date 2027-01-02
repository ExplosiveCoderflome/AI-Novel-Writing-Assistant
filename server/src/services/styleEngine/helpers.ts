import {
  buildStyleExtractionPresets,
  buildStyleRuleSetFromFeatures,
  hasStyleRulePatchContent,
  resolveStyleFeatureRulePatch,
  type AntiAiRule,
  type LanguageRules,
  type StyleProfile,
  type StyleProfileFeature,
  type StyleTemplate,
  type StyleRuleSet,
} from "@ai-novel/shared/types/styleEngine";
import {
  DEFAULT_STARTER_STYLE_PROFILES,
  DEFAULT_STYLE_TEMPLATES,
} from "./defaults";

const STARTER_STYLE_PROFILE_SOURCE_PREFIX = "starter-style-profile:";

function hydrateTemplateLanguageExtras(
  templateKey: string | null | undefined,
  languageRules: LanguageRules,
): LanguageRules {
  if (!templateKey) {
    return languageRules;
  }
  if (languageRules.voiceExemplars !== undefined && languageRules.contrastPairs !== undefined) {
    return languageRules;
  }
  const template = DEFAULT_STYLE_TEMPLATES.find((item) => item.key === templateKey);
  if (!template) {
    return languageRules;
  }
  return {
    ...languageRules,
    ...(languageRules.voiceExemplars === undefined && template.languageRules.voiceExemplars
      ? { voiceExemplars: template.languageRules.voiceExemplars }
      : {}),
    ...(languageRules.contrastPairs === undefined && template.languageRules.contrastPairs
      ? { contrastPairs: template.languageRules.contrastPairs }
      : {}),
  };
}

function resolveStarterTemplateKey(sourceRefId: string | null | undefined): string | null {
  if (!sourceRefId?.startsWith(STARTER_STYLE_PROFILE_SOURCE_PREFIX)) {
    return null;
  }
  const starterKey = sourceRefId.slice(STARTER_STYLE_PROFILE_SOURCE_PREFIX.length);
  return DEFAULT_STARTER_STYLE_PROFILES.find((item) => item.key === starterKey)?.templateKey ?? null;
}

export function parseJsonObject<T extends Record<string, unknown>>(value?: string | null, fallback?: T): T {
  if (!value) {
    return (fallback ?? {}) as T;
  }
  try {
    const parsed = JSON.parse(value) as T;
    return parsed && typeof parsed === "object" ? parsed : ((fallback ?? {}) as T);
  } catch {
    return (fallback ?? {}) as T;
  }
}

export function parseJsonArray(value?: string | null): string[] {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function parseJsonValue<T>(value: string | null | undefined, fallback: T): T {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function serializeJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function toLlmText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((item) => {
      if (typeof item === "string") {
        return item;
      }
      if (item && typeof item === "object" && "text" in item && typeof (item as { text?: unknown }).text === "string") {
        return (item as { text: string }).text;
      }
      return "";
    }).join("");
  }
  return JSON.stringify(content ?? "");
}

export function extractJsonObject<T>(content: string): T {
  const cleaned = content.replace(/```json|```/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < 0 || end <= start) {
    throw new Error("未解析到有效 JSON 对象。");
  }
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function mergeRuleObjects<T extends Record<string, unknown>>(base: T, override: T): T {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) {
      continue;
    }
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      result[key] &&
      typeof result[key] === "object" &&
      !Array.isArray(result[key])
    ) {
      result[key] = mergeRuleObjects(
        result[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
      continue;
    }
    result[key] = value;
  }
  return result as T;
}

export function buildEmptyRuleSet(): StyleRuleSet {
  return {
    narrativeRules: {},
    characterRules: {},
    languageRules: {},
    rhythmRules: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function normalizeProfileFeaturesForRead(value: string | null | undefined): StyleProfileFeature[] {
  const parsed = parseJsonValue<unknown>(value, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item, index): StyleProfileFeature | null => {
      if (!isRecord(item)) {
        return null;
      }
      const id = typeof item.id === "string" && item.id.trim()
        ? item.id.trim()
        : `feature-${index + 1}`;
      const group = item.group;
      const label = typeof item.label === "string" ? item.label.trim() : "";
      const description = typeof item.description === "string" ? item.description.trim() : "";
      if (!label || !description) {
        return null;
      }
      const keepRulePatch = isRecord(item.keepRulePatch)
        ? item.keepRulePatch as StyleProfileFeature["keepRulePatch"]
        : {};
      const weakenRulePatch = isRecord(item.weakenRulePatch)
        ? item.weakenRulePatch as NonNullable<StyleProfileFeature["weakenRulePatch"]>
        : undefined;

      return {
        ...item,
        id,
        group: (group === "narrative" || group === "language" || group === "dialogue" || group === "rhythm" || group === "fingerprint")
          ? group
          : "fingerprint",
        label,
        description,
        evidence: typeof item.evidence === "string" && item.evidence.trim()
          ? item.evidence.trim()
          : "未提供证据片段。",
        importance: typeof item.importance === "number" ? item.importance : 0.5,
        imitationValue: typeof item.imitationValue === "number" ? item.imitationValue : 0.5,
        transferability: typeof item.transferability === "number" ? item.transferability : 0.5,
        fingerprintRisk: typeof item.fingerprintRisk === "number" ? item.fingerprintRisk : 0.5,
        enabled: typeof item.enabled === "boolean" ? item.enabled : true,
        selectedDecision: item.selectedDecision === "keep"
          || item.selectedDecision === "weaken"
          || item.selectedDecision === "remove"
          ? item.selectedDecision
          : undefined,
        keepRulePatch: hasStyleRulePatchContent(keepRulePatch)
          ? keepRulePatch
          : resolveStyleFeatureRulePatch({
            group: (group === "narrative" || group === "language" || group === "dialogue" || group === "rhythm" || group === "fingerprint")
              ? group
              : "fingerprint",
            label,
            description,
            keepRulePatch,
            weakenRulePatch,
        }),
        weakenRulePatch,
      };
    })
    .filter((item): item is StyleProfileFeature => item !== null);
}

function buildDerivedRuleSetFromProfile(row: {
  extractedFeaturesJson: string | null;
  narrativeRulesJson: string | null;
  characterRulesJson: string | null;
  languageRulesJson: string | null;
  rhythmRulesJson: string | null;
}): {
  extractedFeatures: StyleProfileFeature[];
  ruleSet: StyleRuleSet;
} {
  const extractedFeatures = normalizeProfileFeaturesForRead(row.extractedFeaturesJson);
  const derivedRuleSet = buildStyleRuleSetFromFeatures(extractedFeatures);
  const storedRuleSet = {
    narrativeRules: parseJsonObject(row.narrativeRulesJson),
    characterRules: parseJsonObject(row.characterRulesJson),
    languageRules: parseJsonObject(row.languageRulesJson),
    rhythmRules: parseJsonObject(row.rhythmRulesJson),
  };

  return {
    extractedFeatures,
    ruleSet: {
      narrativeRules: Object.keys(storedRuleSet.narrativeRules).length > 0
        ? storedRuleSet.narrativeRules
        : derivedRuleSet.narrativeRules,
      characterRules: Object.keys(storedRuleSet.characterRules).length > 0
        ? storedRuleSet.characterRules
        : derivedRuleSet.characterRules,
      languageRules: Object.keys(storedRuleSet.languageRules).length > 0
        ? storedRuleSet.languageRules
        : derivedRuleSet.languageRules,
      rhythmRules: Object.keys(storedRuleSet.rhythmRules).length > 0
        ? storedRuleSet.rhythmRules
        : derivedRuleSet.rhythmRules,
    },
  };
}

export function mapStyleProfileRow(row: {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  tagsJson: string | null;
  applicableGenresJson: string | null;
  sourceType: string;
  sourceRefId: string | null;
  sourceContent: string | null;
  extractedFeaturesJson: string | null;
  extractionPresetsJson?: string | null;
  extractionAntiAiRuleKeysJson?: string | null;
  selectedExtractionPresetKey?: string | null;
  analysisMarkdown: string | null;
  status: string;
  narrativeRulesJson: string | null;
  characterRulesJson: string | null;
  languageRulesJson: string | null;
  rhythmRulesJson: string | null;
  antiAiBindings?: Array<{
    antiAiRule: {
      id: string;
      key: string;
      name: string;
      type: "forbidden" | "risk" | "encourage";
      severity: "low" | "medium" | "high";
      description: string;
      detectPatternsJson: string | null;
      rewriteSuggestion: string | null;
      promptInstruction: string | null;
      autoRewrite: boolean;
      enabled: boolean;
      globalBaselineEnabled: boolean;
      createdAt: Date;
      updatedAt: Date;
    };
  }>;
  createdAt: Date;
  updatedAt: Date;
}): StyleProfile {
  const derived = buildDerivedRuleSetFromProfile(row);
  const rawExtractionPresets = parseJsonValue<StyleProfile["extractionPresets"]>(
    row.extractionPresetsJson,
    [],
  );
  const extractionPresets = rawExtractionPresets.length > 0
    ? rawExtractionPresets
    : buildStyleExtractionPresets(derived.extractedFeatures);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    tags: parseJsonArray(row.tagsJson),
    applicableGenres: parseJsonArray(row.applicableGenresJson),
    sourceType: row.sourceType as StyleProfile["sourceType"],
    sourceRefId: row.sourceRefId,
    sourceContent: row.sourceContent,
    extractedFeatures: derived.extractedFeatures,
    extractionPresets,
    extractionAntiAiRuleKeys: parseJsonArray(row.extractionAntiAiRuleKeysJson),
    selectedExtractionPresetKey: row.selectedExtractionPresetKey as StyleProfile["selectedExtractionPresetKey"],
    analysisMarkdown: row.analysisMarkdown,
    status: row.status as StyleProfile["status"],
    narrativeRules: derived.ruleSet.narrativeRules,
    characterRules: derived.ruleSet.characterRules,
    languageRules: hydrateTemplateLanguageExtras(
      resolveStarterTemplateKey(row.sourceRefId),
      derived.ruleSet.languageRules,
    ),
    rhythmRules: derived.ruleSet.rhythmRules,
    antiAiRules: (row.antiAiBindings ?? []).map((binding) => mapAntiAiRuleRow(binding.antiAiRule)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapStyleTemplateRow(row: {
  id: string;
  key: string;
  name: string;
  description: string;
  category: string;
  tagsJson: string | null;
  applicableGenresJson: string | null;
  analysisMarkdown: string | null;
  narrativeRulesJson: string | null;
  characterRulesJson: string | null;
  languageRulesJson: string | null;
  rhythmRulesJson: string | null;
  defaultAntiAiRuleKeysJson: string | null;
  createdAt: Date;
  updatedAt: Date;
}): StyleTemplate {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    category: row.category,
    tags: parseJsonArray(row.tagsJson),
    applicableGenres: parseJsonArray(row.applicableGenresJson),
    analysisMarkdown: row.analysisMarkdown,
    narrativeRules: parseJsonObject(row.narrativeRulesJson),
    characterRules: parseJsonObject(row.characterRulesJson),
    languageRules: hydrateTemplateLanguageExtras(row.key, parseJsonObject(row.languageRulesJson)),
    rhythmRules: parseJsonObject(row.rhythmRulesJson),
    defaultAntiAiRuleKeys: parseJsonArray(row.defaultAntiAiRuleKeysJson),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapAntiAiRuleRow(row: {
  id: string;
  key: string;
  name: string;
  type: "forbidden" | "risk" | "encourage";
  severity: "low" | "medium" | "high";
  description: string;
  detectPatternsJson: string | null;
  rewriteSuggestion: string | null;
  promptInstruction: string | null;
  autoRewrite: boolean;
  enabled: boolean;
  globalBaselineEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}): AntiAiRule {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    type: row.type,
    severity: row.severity,
    description: row.description,
    detectPatterns: parseJsonArray(row.detectPatternsJson).map(pattern => pattern.trim()).filter(Boolean),
    rewriteSuggestion: row.rewriteSuggestion,
    promptInstruction: row.promptInstruction,
    autoRewrite: row.autoRewrite,
    enabled: row.enabled,
    globalBaselineEnabled: row.globalBaselineEnabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
