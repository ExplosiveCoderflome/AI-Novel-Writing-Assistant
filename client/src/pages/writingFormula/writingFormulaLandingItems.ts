import { i18n as uiI18n, formatDateTime } from "../../i18n/index.ts";
import {
  buildStyleIntentSummary,
  type StyleBinding,
  type StyleProfile,
} from "@ai-novel/shared/types/styleEngine";
import { buildReadableRuleSummary, type RuleSection } from "./writingFormulaRulePresentation";
import { getStyleProfileOriginLabel, isStarterStyleProfile } from "./writingFormulaV2.shared";

export interface LandingProfileItem {
  id: string;
  name: string;
  originLabel: string;
  summaryLine: string;
  description: string;
  recentNovelTitle?: string | null;
  category?: string | null;
  tags: string[];
  applicableGenres: string[];
  rules: Pick<StyleProfile, RuleSection>;
  narrativeSummary: string;
  characterSummary: string;
  languageSummary: string;
  rhythmSummary: string;
  antiAiFocus: string[];
  antiAiRuleNames: string[];
  sourceTypeLabel: string;
  sourceContentPreview?: string | null;
  extractedFeatureCount: number;
  highRiskFeatureCount: number;
  selectedPresetLabel?: string | null;
  presetLabels: string[];
  extractionAntiAiRecommendationCount: number;
  bindingCount: number;
  updatedAtLabel: string;
  isStarter: boolean;
}

interface BuildLandingProfileItemsParams {
  profiles: StyleProfile[];
  allBindings: StyleBinding[];
  novelTitleMap: Record<string, string>;
}

function compactText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim();
}

function firstNonEmptyText(...values: unknown[]): string {
  for (const value of values) {
    const normalized = compactText(value);
    if (normalized) {
      return normalized;
    }
  }

  return "";
}

function formatSourceTypeLabel(sourceType: StyleProfile["sourceType"]): string {
  switch (sourceType) {
    case "manual":
      return uiI18n.t("presentation.organizedManually", {ns: "writingFormula"});
    case "from_text":
      return uiI18n.t("presentation.extractedFromSourceText", {ns: "writingFormula"});
    case "from_book_analysis":
      return uiI18n.t("presentation.generatedFromBookAnalysis", {ns: "writingFormula"});
    case "from_knowledge_document":
      return uiI18n.t("presentation.knowledgeBaseSource", {ns: "writingFormula"});
    case "from_current_work":
      return uiI18n.t("presentation.extractedFromCurrentWork", {ns: "writingFormula"});
    default:
      return uiI18n.t("presentation.otherSource", {ns: "writingFormula"});
  }
}

function formatUpdatedAtLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value.slice(0, 10);
  }

  return formatDateTime(date, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function buildNarrativeSummary(profile: StyleProfile): string {
  return buildReadableRuleSummary("narrativeRules", profile.narrativeRules, uiI18n.t("presentation.noPlotProgressionSummaryYet", {ns: "writingFormula"}));
}

function buildCharacterSummary(profile: StyleProfile): string {
  return buildReadableRuleSummary("characterRules", profile.characterRules, uiI18n.t("presentation.noCharacterExpressionSummaryYet", {ns: "writingFormula"}));
}

function buildLanguageSummary(profile: StyleProfile): string {
  return buildReadableRuleSummary("languageRules", profile.languageRules, uiI18n.t("presentation.noLanguageTextureSummaryYet", {ns: "writingFormula"}));
}

function buildRhythmSummary(profile: StyleProfile): string {
  return buildReadableRuleSummary("rhythmRules", profile.rhythmRules, uiI18n.t("presentation.noPacingSummaryYet", {ns: "writingFormula"}));
}

function buildSourceContentPreview(sourceContent?: string | null): string | null {
  const normalized = compactText(sourceContent);
  if (!normalized) {
    return null;
  }

  return normalized.length > 180 ? `${normalized.slice(0, 180)}...` : normalized;
}

export function buildLandingProfileItems(params: BuildLandingProfileItemsParams): LandingProfileItem[] {
  const { profiles, allBindings, novelTitleMap } = params;
  const recentNovelBindingsByProfileId = allBindings
    .filter((binding) => binding.targetType === "novel")
    .reduce<Map<string, StyleBinding>>((result, binding) => {
      const current = result.get(binding.styleProfileId);
      const bindingTimestamp = new Date(binding.updatedAt).getTime();
      const currentTimestamp = current ? new Date(current.updatedAt).getTime() : Number.NEGATIVE_INFINITY;

      if (!current || bindingTimestamp >= currentTimestamp) {
        result.set(binding.styleProfileId, binding);
      }

      return result;
    }, new Map<string, StyleBinding>());
  const bindingCountByProfileId = allBindings.reduce<Record<string, number>>((result, binding) => {
    result[binding.styleProfileId] = (result[binding.styleProfileId] ?? 0) + 1;
    return result;
  }, {});

  return [...profiles]
    .sort((left, right) => {
      const starterDelta = Number(isStarterStyleProfile(left)) - Number(isStarterStyleProfile(right));
      if (starterDelta !== 0) {
        return starterDelta;
      }
      return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
    })
    .map((profile) => {
      const profileSummary = buildStyleIntentSummary({ styleProfile: profile });
      const description = firstNonEmptyText(
        profile.description,
        profileSummary?.readingFeel,
        uiI18n.t("presentation.addTheIntendedReadingExperienceInTheStyleSettings", {ns: "writingFormula"}),
      );
      const recentNovelBinding = recentNovelBindingsByProfileId.get(profile.id);
      const selectedPresetLabel = profile.selectedExtractionPresetKey
        ? (
          profile.extractionPresets.find((preset) => preset.key === profile.selectedExtractionPresetKey)?.label
          ?? profile.selectedExtractionPresetKey
        )
        : null;

      return {
        id: profile.id,
        name: profile.name,
        originLabel: getStyleProfileOriginLabel(profile),
        summaryLine: description,
        description,
        recentNovelTitle: recentNovelBinding
          ? (novelTitleMap[recentNovelBinding.targetId] ?? recentNovelBinding.targetId)
          : null,
        category: profile.category,
        tags: Array.from(new Set([...profile.tags, ...profile.applicableGenres].filter(Boolean))).slice(0, 6),
        applicableGenres: profile.applicableGenres.filter(Boolean),
        rules: {
          narrativeRules: profile.narrativeRules,
          characterRules: profile.characterRules,
          languageRules: profile.languageRules,
          rhythmRules: profile.rhythmRules,
        },
        narrativeSummary: buildNarrativeSummary(profile),
        characterSummary: buildCharacterSummary(profile),
        languageSummary: buildLanguageSummary(profile),
        rhythmSummary: buildRhythmSummary(profile),
        antiAiFocus: profileSummary?.antiAiFocus ?? [],
        antiAiRuleNames: profile.antiAiRules.map((rule) => rule.name).slice(0, 6),
        sourceTypeLabel: formatSourceTypeLabel(profile.sourceType),
        sourceContentPreview: buildSourceContentPreview(profile.sourceContent),
        extractedFeatureCount: profile.extractedFeatures.filter((feature) => feature.enabled).length,
        highRiskFeatureCount: profile.extractedFeatures.filter((feature) => feature.fingerprintRisk >= 0.7).length,
        selectedPresetLabel,
        presetLabels: profile.extractionPresets.map((preset) => preset.label).slice(0, 3),
        extractionAntiAiRecommendationCount: profile.extractionAntiAiRuleKeys.length,
        bindingCount: bindingCountByProfileId[profile.id] ?? 0,
        updatedAtLabel: formatUpdatedAtLabel(profile.updatedAt),
        isStarter: isStarterStyleProfile(profile),
      };
    });
}
