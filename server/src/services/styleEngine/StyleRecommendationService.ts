import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  StyleProfile,
  StyleRecommendationCandidate,
  StyleRecommendationResult,
  StyleRuleSet,
} from "@ai-novel/shared/types/styleEngine";
import { prisma } from "../../db/prisma";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { styleRecommendationPrompt } from "../../prompting/prompts/style/style.prompts";
import { buildBookFramingSummary } from "../novel/bookFraming";
import { ensureStyleEngineSeedData } from "./StyleEngineSeedService";
import { clamp, mapStyleProfileRow } from "./helpers";
import { SPECIAL_LANGUAGE_KEYS } from "./ruleFieldCatalog";
import { ruleText } from "./ruleText";

interface RecommendForNovelInput {
  novelId: string;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
}

type RecommendationCandidateRecord = {
  styleProfileId: string;
  fitScore: number;
  recommendationReason: string;
  caution?: string | null;
};

function truncateText(value: string | null | undefined, maxLength = 220): string {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!text) {
    return "";
  }
  const chars = Array.from(text);
  if (chars.length <= maxLength) {
    return text;
  }
  return `${chars.slice(0, maxLength).join("")}...`;
}

export function collectRuleHighlights(
  profile: Pick<StyleProfile, "narrativeRules" | "characterRules" | "languageRules" | "rhythmRules">,
): string[] {
  const sections: Array<[keyof StyleRuleSet, Record<string, unknown>]> = [
    ["narrativeRules", profile.narrativeRules],
    ["characterRules", profile.characterRules],
    ["languageRules", profile.languageRules],
    ["rhythmRules", profile.rhythmRules],
  ];
  const highlights: string[] = [];
  for (const [sectionKey, block] of sections) {
    if (!block || typeof block !== "object" || Array.isArray(block)) {
      continue;
    }
    for (const [key, value] of Object.entries(block)) {
      if (value == null || (sectionKey === "languageRules" && SPECIAL_LANGUAGE_KEYS.has(key))) {
        continue;
      }
      const text = truncateText(ruleText(value), 120);
      if (!text) {
        continue;
      }
      highlights.push(`${key}: ${text}`);
      if (highlights.length >= 6) {
        return highlights;
      }
    }
  }
  return highlights;
}

function buildProfileSummary(profile: StyleProfile): string {
  const parts = [
    profile.category?.trim() ? `分类：${profile.category.trim()}` : "",
    profile.tags.length > 0 ? `标签：${profile.tags.slice(0, 5).join("、")}` : "",
    profile.applicableGenres.length > 0 ? `适配题材：${profile.applicableGenres.slice(0, 4).join("、")}` : "",
    truncateText(profile.description, 120),
    truncateText(profile.analysisMarkdown, 160),
    collectRuleHighlights(profile).join("；"),
  ].filter(Boolean);
  return parts.join(" | ");
}

function buildNovelSummary(novel: {
  title: string;
  description: string | null;
  targetAudience: string | null;
  bookSellingPoint: string | null;
  competingFeel: string | null;
  first30ChapterPromise: string | null;
  commercialTagsJson: string | null;
  styleTone: string | null;
  narrativePov: string | null;
  pacePreference: string | null;
  emotionIntensity: string | null;
  aiFreedom: string | null;
  estimatedChapterCount: number | null;
  outline: string | null;
  structuredOutline: string | null;
  genre?: { name: string } | null;
  world?: { name: string; worldType: string | null } | null;
}, chapterCount: number): string {
  const bookFramingSummary = buildBookFramingSummary(novel);
  return [
    `标题：${novel.title}`,
    novel.genre?.name ? `题材：${novel.genre.name}` : "",
    novel.description?.trim() ? `简介：${truncateText(novel.description, 220)}` : "",
    bookFramingSummary ? `书级 framing：\n${bookFramingSummary}` : "",
    novel.styleTone?.trim() ? `文风关键词：${novel.styleTone.trim()}` : "",
    novel.narrativePov ? `叙事视角：${novel.narrativePov}` : "",
    novel.pacePreference ? `节奏偏好：${novel.pacePreference}` : "",
    novel.emotionIntensity ? `情绪强度：${novel.emotionIntensity}` : "",
    novel.aiFreedom ? `AI 自由度：${novel.aiFreedom}` : "",
    novel.estimatedChapterCount ? `预计章节数：${novel.estimatedChapterCount}` : "",
    chapterCount > 0 ? `当前章节数：${chapterCount}` : "",
    novel.world?.name ? `世界观：${novel.world.name}${novel.world.worldType ? `（${novel.world.worldType}）` : ""}` : "",
    novel.outline?.trim() ? `发展走向：${truncateText(novel.outline, 260)}` : "",
    novel.structuredOutline?.trim() ? `结构化大纲摘录：${truncateText(novel.structuredOutline, 260)}` : "",
  ].filter(Boolean).join("\n");
}

function mapRecommendationCandidate(
  candidate: RecommendationCandidateRecord,
  profile: StyleProfile,
): StyleRecommendationCandidate {
  return {
    styleProfileId: profile.id,
    styleProfileName: profile.name,
    styleProfileDescription: profile.description ?? null,
    fitScore: clamp(candidate.fitScore, 0, 100),
    recommendationReason: candidate.recommendationReason.trim(),
    caution: candidate.caution?.trim() || null,
  };
}

function dedupeCandidates(
  parsed: { candidates: RecommendationCandidateRecord[] },
  profilesById: Map<string, StyleProfile>,
): StyleRecommendationResult["candidates"] {
  const seen = new Set<string>();
  const candidates: StyleRecommendationCandidate[] = [];
  for (const item of parsed.candidates) {
    const profile = profilesById.get(item.styleProfileId);
    if (!profile || seen.has(profile.id)) {
      continue;
    }
    seen.add(profile.id);
    candidates.push(mapRecommendationCandidate(item, profile));
  }
  return candidates.sort((left, right) => right.fitScore - left.fitScore);
}

export class StyleRecommendationService {
  async recommendForNovel(input: RecommendForNovelInput): Promise<StyleRecommendationResult> {
    await ensureStyleEngineSeedData();

    const [novel, chapterCount, profileRows] = await Promise.all([
      prisma.novel.findUnique({
        where: { id: input.novelId },
        include: {
          genre: { select: { name: true } },
          world: { select: { name: true, worldType: true } },
        },
      }),
      prisma.chapter.count({ where: { novelId: input.novelId } }),
      prisma.styleProfile.findMany({
        where: { status: "active" },
        include: {
          antiAiBindings: {
            where: { enabled: true },
            include: { antiAiRule: true },
          },
        },
        orderBy: { updatedAt: "desc" },
        take: 12,
      }),
    ]);

    if (!novel) {
      throw new Error("小说不存在。");
    }

    const profiles = profileRows.map((row) => mapStyleProfileRow(row));
    if (profiles.length === 0) {
      return {
        novelId: input.novelId,
        summary: "当前还没有可推荐的写法资产。建议先去写法引擎创建或沉淀 1-2 套写法资产，再回来让系统推荐。",
        candidates: [],
        recommendedAt: new Date().toISOString(),
      };
    }

    const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
    const targetCount = profiles.length === 1 ? 1 : 2;
    const catalogText = profiles
      .map((profile, index) => (
        `${index + 1}. ID=${profile.id}\n名称：${profile.name}\n摘要：${buildProfileSummary(profile)}`
      ))
      .join("\n\n");
    const novelSummary = buildNovelSummary(novel, chapterCount);

    const result = await runStructuredPrompt({
      asset: styleRecommendationPrompt,
      promptInput: {
        targetCount,
        novelSummary,
        catalogText,
        allowedProfileIds: profiles.map((profile) => profile.id),
      },
      options: {
        provider: input.provider,
        model: input.model,
        temperature: Math.min(input.temperature ?? 0.3, 0.5),
      },
    });
    const parsed = result.output;

    return {
      novelId: input.novelId,
      summary: parsed.summary,
      candidates: dedupeCandidates(parsed, profilesById),
      recommendedAt: new Date().toISOString(),
    };
  }
}

export const styleRecommendationService = new StyleRecommendationService();
