import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { BookOpeningBrief } from "@ai-novel/shared/types/director/bookOpeningAgent";
import {
  assignBookEndingOptionId,
  BOOK_GOAL_ITEM_KEYS,
  isAuthoritativeBookGoalStatement,
  normalizeBookEndingStagePreviews,
  normalizeBookGoal,
  parseBookGoalJson,
  resolveSuppliedEndingIdea,
  serializeBookGoal,
  type BookEndingOption,
  type BookEndingOptionsResult,
  type BookGoal,
  type BookGoalItem,
  type BookGoalItemKey,
  type BookPlanningConsistencyReport,
  type CheckBookPlanningConsistencyInput,
  type OrganizeBookGoalInput,
  type SaveBookGoalInput,
  type SuggestBookEndingOptionsInput,
} from "@ai-novel/shared/types/director/bookGoal";
import type {
  SaveBookPeakMapInput,
  SaveBookPeakMapResult,
} from "@ai-novel/shared/types/director/bookPeakMap";
import { runBookPlanningConsistencyCheck } from "./planningCheck";
import { saveBookPeakMap as persistBookPeakMap } from "./peakMap";
import { prisma } from "../../../db/prisma";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { readEndingEvidence } from "./endingEvidence";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { bookGoalOrganizePrompt } from "../../../prompting/prompts/novel/director/bookGoalOrganize.prompt";
import { bookEndingOptionsPrompt } from "../../../prompting/prompts/novel/director/bookEndingOptions.prompt";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";
import { extractBookRoadmapFromConstraintEngineJson, normalizeDecomposition } from "../../../services/novel/storyMacro/storyMacroPlanUtils";

const ITEM_LABELS_ZH: Record<BookGoalItemKey, string> = {
  protagonist_end_state: "主角最终状态",
  final_conflict: "终局核心对决",
  world_reach: "全书舞台与世界边界",
  core_relationship_end: "核心关系归宿",
  must_deliver: "必须兑现的看点",
  avoid: "明确不要走的方向",
  final_emotion: "结局情绪余味",
};

const ITEM_LABELS_EN: Record<BookGoalItemKey, string> = {
  protagonist_end_state: "Protagonist End State",
  final_conflict: "Final Conflict",
  world_reach: "World / Stage Reach",
  core_relationship_end: "Core Relationship Resolution",
  must_deliver: "Must Deliver",
  avoid: "Must Avoid",
  final_emotion: "Final Emotional Resonance",
};

export function formatBookGoalForPrompt(
  goal: BookGoal | null | undefined,
  writingLanguage: WritingLanguage = "zh-CN",
): string {
  if (!goal) return "";
  const isEn = writingLanguage === "en";
  const labels = isEn ? ITEM_LABELS_EN : ITEM_LABELS_ZH;
  const lines = [
    goal.scaleLabel ? `${isEn ? "Scale" : "故事格局"}: ${goal.scaleLabel}` : null,
    goal.authorStatement
      ? `${isEn ? "Author Statement" : "作者原话"} [${goal.authorStatementSource ?? "author_locked"}]: ${goal.authorStatement}`
      : null,
    ...goal.items
      .filter((item) => item.value.trim().length > 0 || item.source !== "open")
      .map((item) => `- [${item.source}] ${labels[item.key]} (${item.key}): ${item.value || (isEn ? "(open)" : "（留白）")}`),
  ].filter(Boolean);
  return lines.join("\n");
}

export function buildOpeningBriefBookGoalContext(
  brief: BookOpeningBrief,
  options?: { estimatedChapterCount?: number; writingLanguage?: WritingLanguage },
): string {
  const lang = options?.writingLanguage ?? brief.writingLanguage ?? "zh-CN";
  const isEn = lang === "en";
  const chapters = options?.estimatedChapterCount ?? brief.estimatedChapterCount;
  const lines = [
    brief.workingTitle ? `${isEn ? "Working Title" : "暂定书名"}: ${brief.workingTitle}` : null,
    brief.genreName ? `${isEn ? "Genre" : "题材"}: ${brief.genreName}` : null,
    brief.primaryStoryModeName ? `${isEn ? "Story Mode" : "推进模式"}: ${brief.primaryStoryModeName}` : null,
    typeof chapters === "number" ? `${isEn ? "Planned Chapters" : "预计章数"}: ${chapters}` : null,
    typeof brief.defaultChapterLength === "number"
      ? `${isEn ? "Target Words per Chapter" : "每章目标字数"}: ${brief.defaultChapterLength}`
      : null,
    brief.targetAudience ? `${isEn ? "Target Audience" : "目标读者"}: ${brief.targetAudience}` : null,
    brief.logline ? `${isEn ? "Core Premise" : "一句话核心"}: ${brief.logline}` : null,
    brief.sellingPoint ? `${isEn ? "Core Selling Point" : "核心卖点"}: ${brief.sellingPoint}` : null,
    brief.coreConflict ? `${isEn ? "Core Conflict" : "核心冲突"}: ${brief.coreConflict}` : null,
    brief.protagonistPath ? `${isEn ? "Protagonist Arc" : "主角成长线"}: ${brief.protagonistPath}` : null,
    brief.hookStrategy ? `${isEn ? "Opening Hook" : "开篇钩子"}: ${brief.hookStrategy}` : null,
    brief.first30ChapterPromise ? `${isEn ? "First 30 Chapters Promise" : "前 30 章承诺"}: ${brief.first30ChapterPromise}` : null,
    brief.mechanicsSummary ? `${isEn ? "Operating Mechanics" : "适用运行机制"}: ${brief.mechanicsSummary}` : null,
    brief.toneKeywords.length > 0 ? `${isEn ? "Tone Keywords" : "气质关键词"}: ${brief.toneKeywords.join(isEn ? ", " : "、")}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

function priorLockedItems(goal: BookGoal | null | undefined): Map<BookGoalItemKey, BookGoalItem> {
  const locked = new Map<BookGoalItemKey, BookGoalItem>();
  for (const item of goal?.items ?? []) {
    if (item.source === "author_locked" && item.value.trim()) locked.set(item.key, item);
  }
  return locked;
}

export function enforceBookGoalSourceSafety(
  rawGoal: BookGoal,
  input: {
    authorStatement: string;
    authorStatementConfirmed?: boolean;
    existingBookGoal?: BookGoal | null;
  },
): BookGoal {
  const authoritative = isAuthoritativeBookGoalStatement(input);
  const locked = priorLockedItems(input.existingBookGoal);
  const byKey = new Map(rawGoal.items.map((item) => [item.key, item]));
  const items = BOOK_GOAL_ITEM_KEYS.map((key) => {
    const prior = locked.get(key);
    if (prior) {
      return { key, value: prior.value, source: "author_locked" as const };
    }
    const item = byKey.get(key) ?? { key, value: "", source: "open" as const };
    if (!authoritative && item.source === "author_locked") {
      return {
        ...item,
        source: item.value.trim() ? "ai_suggested" as const : "open" as const,
      };
    }
    return item;
  });
  return normalizeBookGoal({
    ...rawGoal,
    authorStatement: authoritative ? input.authorStatement : "",
    authorStatementSource: authoritative ? "author_locked" : (rawGoal.authorStatementSource === "ai_suggested" ? "ai_suggested" : "open"),
    items,
  }, rawGoal.updatedAt);
}

export function attachTentativeBookGoalStatement(goal: BookGoal, statement: string): BookGoal {
  const text = statement.trim();
  if (!text) return goal;
  return normalizeBookGoal({
    ...goal,
    authorStatement: text,
    authorStatementSource: "ai_suggested",
  }, goal.updatedAt);
}

export { resolveSuppliedEndingIdea };

export function buildFallbackBookGoalFromStatement(
  authorStatement: string,
  updatedAt = new Date().toISOString(),
): BookGoal | null {
  const cleaned = authorStatement.trim();
  if (!cleaned) return null;
  return normalizeBookGoal({
    schemaVersion: 1,
    authorStatement: cleaned,
    scaleLabel: "",
    scaleWarning: null,
    items: BOOK_GOAL_ITEM_KEYS.map((key) => ({
      key,
      value: "",
      source: "open",
    })),
    updatedAt,
  }, updatedAt);
}

async function resolveProviderAndModel(input?: { provider?: string; model?: string }): Promise<{
  provider: LLMProvider;
  model: string;
}> {
  const selection = input?.provider && input?.model ? null : await getLLMSelectionSettings();
  const provider = (input?.provider ?? selection?.provider) as LLMProvider | undefined;
  const model = input?.model ?? selection?.model;
  if (!provider || !model) {
    throw new AppError("请先在模型设置中选择可用模型，再使用 AI 推荐或整理全书目标。", 400, {
      uiMessage: { key: "errors:bookGoalModelRequired" },
    });
  }
  return { provider, model };
}

export async function organizeBookGoalFromInput(input: {
  authorStatement: string;
  authorStatementConfirmed?: boolean;
  bookContextText: string;
  tentativeAiEndingDirection?: string;
  aiAssumptions?: string[];
  existingBookGoal?: BookGoal | null;
  writingLanguage: WritingLanguage;
  novelId?: string;
  provider?: string;
  model?: string;
}): Promise<BookGoal> {
  const { provider, model } = await resolveProviderAndModel(input);
  const authoritative = isAuthoritativeBookGoalStatement(input);
  const authorStatement = authoritative ? input.authorStatement.trim() : "";
  const tentativeAiEndingDirection = input.tentativeAiEndingDirection?.trim()
    || (!authoritative ? input.authorStatement.trim() : "");
  const existingBookGoalText = formatBookGoalForPrompt(input.existingBookGoal, input.writingLanguage);

  const result = await runWithLlmUsageTracking(
    { stage: "book_goal_organize", ...(input.novelId ? { novelId: input.novelId } : {}) },
    () => runStructuredPrompt({
      asset: bookGoalOrganizePrompt,
      promptInput: {
        authorStatement,
        bookContextText: input.bookContextText,
        tentativeAiEndingDirection: tentativeAiEndingDirection || undefined,
        aiAssumptions: input.aiAssumptions?.filter((item) => item.trim().length > 0),
        existingBookGoalText: existingBookGoalText || undefined,
      },
      options: {
        ...(input.novelId ? { novelId: input.novelId } : { writingLanguage: input.writingLanguage }),
        provider,
        model,
        temperature: 0.35,
        stage: "book_goal_organize",
        scope: "director_book_goal",
        entrypoint: "director_next",
      },
    }),
  );

  const nowIso = new Date().toISOString();
  const normalized = normalizeBookGoal({
    schemaVersion: 1,
    authorStatement,
    scaleLabel: result.output.scaleLabel,
    scaleWarning: result.output.scaleWarning ?? null,
    items: result.output.items,
    updatedAt: nowIso,
  }, nowIso);

  return enforceBookGoalSourceSafety(normalized, {
    authorStatement,
    authorStatementConfirmed: authoritative,
    existingBookGoal: input.existingBookGoal,
  });
}

export async function suggestBookEndingOptionsFromContext(input: {
  bookContextText: string;
  currentEndingIdea?: string;
  writingLanguage: WritingLanguage;
  novelId?: string;
  provider?: string;
  model?: string;
}): Promise<BookEndingOptionsResult> {
  const { provider, model } = await resolveProviderAndModel(input);
  const result = await runWithLlmUsageTracking(
    { stage: "book_ending_options", ...(input.novelId ? { novelId: input.novelId } : {}) },
    () => runStructuredPrompt({
      asset: bookEndingOptionsPrompt,
      promptInput: {
        bookContextText: input.bookContextText,
        currentEndingIdea: input.currentEndingIdea?.trim() || undefined,
      },
      options: {
        ...(input.novelId ? { novelId: input.novelId } : { writingLanguage: input.writingLanguage }),
        provider,
        model,
        temperature: 0.6,
        stage: "book_ending_options",
        scope: "director_book_goal",
        entrypoint: "director_next",
      },
    }),
  );

  const seenIds = new Set<string>();
  const options: BookEndingOption[] = result.output.options.slice(0, 4).map((opt, index) => {
    const id = assignBookEndingOptionId(opt.id, index, seenIds);
    const stageRoadmapPreview = normalizeBookEndingStagePreviews(opt.stageRoadmapPreview);
    return {
      id,
      title: opt.title.trim(),
      scaleLabel: opt.scaleLabel.trim(),
      summary: opt.summary.trim(),
      protagonistEndState: opt.protagonistEndState.trim(),
      whyItFits: opt.whyItFits.trim(),
      pacingFitNote: opt.pacingFitNote?.trim() || null,
      routeDifferenceHighlight: opt.routeDifferenceHighlight?.trim() || null,
      ...(stageRoadmapPreview.length > 0 ? { stageRoadmapPreview } : {}),
    };
  });

  return {
    options,
    note: result.output.note?.trim() || null,
  };
}

export async function loadNovelContextForBookGoal(db: PrismaClient, novelId: string) {
  const novel = await db.novel.findUnique({
    where: { id: novelId },
    include: {
      genre: { select: { name: true } },
      primaryStoryMode: { select: { name: true } },
      secondaryStoryMode: { select: { name: true } },
      bookContract: {
        select: {
          coreSellingPoint: true,
          readingPromise: true,
          protagonistFantasy: true,
          escalationLadder: true,
          relationshipMainline: true,
        },
      },
      storyMacroPlan: {
        select: {
          storyInput: true,
          decompositionJson: true,
          constraintEngineJson: true,
        },
      },
      volumePlans: {
        select: { sortOrder: true, title: true, summary: true },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "errors:bookGoalNovelMissing" } });
  }

  const writingLanguage: WritingLanguage = novel.writingLanguage === "en" ? "en" : "zh-CN";
  const isEn = writingLanguage === "en";
  const roadmap = extractBookRoadmapFromConstraintEngineJson(novel.storyMacroPlan?.constraintEngineJson);
  const roadmapLines = roadmap
    ? [
      roadmap.bookBounds ? `${isEn ? "Current Roadmap Bounds" : "当前全书边界"}: ${roadmap.bookBounds}` : "",
      roadmap.stages.length > 0
        ? `${isEn ? "Current Roadmap Stages" : "当前发展阶段"}: ${roadmap.stages.map((s) => `${s.name}${s.stageScope ? `（${s.stageScope}）` : ""}`).join(" -> ")}`
        : "",
    ].filter(Boolean)
    : [];
  let macroSummaryLine = "";
  if (novel.storyMacroPlan?.decompositionJson) {
    try {
      const decomp = normalizeDecomposition(JSON.parse(novel.storyMacroPlan.decompositionJson));
      const parts = [
        decomp.core_conflict ? `${isEn ? "Core Conflict" : "核心冲突"}: ${decomp.core_conflict}` : "",
        decomp.growth_path ? `${isEn ? "Growth Path" : "主角成长路径"}: ${decomp.growth_path}` : "",
        decomp.ending_flavor ? `${isEn ? "Ending Tone" : "当前结局气质"}: ${decomp.ending_flavor}` : "",
      ].filter(Boolean);
      macroSummaryLine = parts.join("\n");
    } catch {
      macroSummaryLine = "";
    }
  }

  const contextLines = [
    `${isEn ? "Title" : "书名"}: ${novel.title}`,
    novel.genre?.name ? `${isEn ? "Genre" : "题材"}: ${novel.genre.name}` : null,
    novel.primaryStoryMode?.name ? `${isEn ? "Primary Story Mode" : "主推进模式"}: ${novel.primaryStoryMode.name}` : null,
    novel.secondaryStoryMode?.name ? `${isEn ? "Secondary Story Mode" : "副推进模式"}: ${novel.secondaryStoryMode.name}` : null,
    typeof novel.estimatedChapterCount === "number"
      ? `${isEn ? "Planned Chapters" : "预计章数"}: ${novel.estimatedChapterCount}`
      : null,
    typeof novel.defaultChapterLength === "number"
      ? `${isEn ? "Target Words per Chapter" : "每章目标字数"}: ${novel.defaultChapterLength}`
      : null,
    novel.targetAudience ? `${isEn ? "Target Audience" : "目标读者"}: ${novel.targetAudience}` : null,
    novel.description ? `${isEn ? "Synopsis" : "故事简介"}: ${novel.description}` : null,
    (novel.bookContract?.coreSellingPoint || novel.bookSellingPoint)
      ? `${isEn ? "Core Selling Point" : "核心卖点"}: ${novel.bookContract?.coreSellingPoint || novel.bookSellingPoint}`
      : null,
    novel.bookContract?.protagonistFantasy
      ? `${isEn ? "Protagonist Fantasy" : "主角体验"}: ${novel.bookContract.protagonistFantasy}`
      : null,
    novel.bookContract?.escalationLadder
      ? `${isEn ? "Current Escalation Ladder" : "当前冲突升级阶梯"}: ${novel.bookContract.escalationLadder}`
      : null,
    novel.bookContract?.relationshipMainline
      ? `${isEn ? "Relationship Mainline" : "核心关系主线"}: ${novel.bookContract.relationshipMainline}`
      : null,
    macroSummaryLine || null,
    ...roadmapLines,
    novel.volumePlans.length > 0
      ? `${isEn ? "Existing Volumes" : "现有分卷概览"}: ${novel.volumePlans.map((v, i) => `V${v.sortOrder} ${v.title}${i >= novel.volumePlans.length - 2 && v.summary ? ` — ${v.summary.slice(0, 360)}` : ""}`).join(" / ")}`
      : null,
  ].filter(Boolean);

  return {
    novel,
    writingLanguage,
    existingBookGoal: parseBookGoalJson(novel.bookGoalJson),
    bookContextText: contextLines.join("\n"),
  };
}

export class DirectorBookGoalService {
  constructor(private readonly db: PrismaClient = prisma) {}

  async getBookGoal(novelId: string): Promise<BookGoal | null> {
    const novel = await this.db.novel.findUnique({
      where: { id: novelId },
      select: { id: true, bookGoalJson: true },
    });
    if (!novel) {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "errors:bookGoalNovelMissing" } });
    }
    return parseBookGoalJson(novel.bookGoalJson);
  }

  async saveBookGoal(novelId: string, input: SaveBookGoalInput): Promise<BookGoal | null> {
    const existing = await this.db.novel.findUnique({
      where: { id: novelId },
      select: { bookGoalJson: true },
    });
    if (!existing) {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "errors:bookGoalNovelMissing" } });
    }
    const conflict = () => new AppError("全书目标已更新，请核对最新内容后再保存。", 409, {
      code: "BOOK_GOAL_CONFLICT",
      uiMessage: { key: "errors:bookGoalConflict" },
    });
    const current = parseBookGoalJson(existing.bookGoalJson);
    let goal: BookGoal | null;
    if ("expectedItem" in input) {
      const { expectedItem, source } = input;
      const item = current?.items.find((entry) => entry.key === expectedItem.key);
      if (!current || !item || item.source !== expectedItem.source || item.value !== expectedItem.value
        || item.reason !== expectedItem.reason) throw conflict();
      // Keep unrelated fields from the latest saved goal, even if another window changed them.
      goal = {
        ...current,
        items: current.items.map((entry) => entry.key === item.key
          ? { ...entry, source, value: source === "open" ? "" : entry.value }
          : entry),
      };
    } else {
      if (serializeBookGoal(current) !== serializeBookGoal(input.expectedBookGoal)) throw conflict();
      goal = input.bookGoal;
    }
    const serialized = goal ? serializeBookGoal({ ...goal, updatedAt: new Date().toISOString() }) : null;
    const result = await this.db.novel.updateMany({
      where: { id: novelId, bookGoalJson: existing.bookGoalJson },
      data: { bookGoalJson: serialized },
    });
    if (result.count !== 1) throw conflict();
    return parseBookGoalJson(serialized);
  }

  async organizeBookGoal(novelId: string, input: OrganizeBookGoalInput): Promise<BookGoal> {
    const context = await loadNovelContextForBookGoal(this.db, novelId);
    return organizeBookGoalFromInput({
      authorStatement: input.authorStatement,
      authorStatementConfirmed: input.authorStatementConfirmed,
      tentativeAiEndingDirection: input.tentativeAiEndingDirection,
      bookContextText: context.bookContextText,
      existingBookGoal: input.existingBookGoal ?? context.existingBookGoal,
      writingLanguage: input.writingLanguage ?? context.writingLanguage,
      novelId,
      provider: input.provider,
      model: input.model,
    });
  }

  async suggestEndingOptions(
    novelId: string,
    input: SuggestBookEndingOptionsInput,
  ): Promise<BookEndingOptionsResult> {
    const context = await loadNovelContextForBookGoal(this.db, novelId);
    const saved = context.existingBookGoal;
    const supplied = input.currentEndingIdea?.trim();
    const changed = supplied !== undefined && supplied !== saved?.authorStatement;
    // A draft can replace or explicitly clear the old statement. Item locks still apply.
    const goalContext = saved && changed ? { ...saved, authorStatement: "" } : saved;
    const currentEndingIdea = !changed && saved?.authorStatementSource === "ai_suggested"
      ? undefined
      : resolveSuppliedEndingIdea(supplied, saved?.authorStatement);
    const writingLanguage = input.writingLanguage ?? context.writingLanguage;
    const en = writingLanguage === "en";
    const evidence = await readEndingEvidence(this.db, novelId, context.novel.estimatedChapterCount, en);
    const goals = formatBookGoalForPrompt(goalContext, writingLanguage);
    return suggestBookEndingOptionsFromContext({
      bookContextText: [
        context.bookContextText,
        goals && (en ? "Saved goals (author_locked = mandatory, ai_suggested = tentative)" : "现有全书目标（author_locked 为作者锁定，ai_suggested 为暂定建议）"),
        goals,
        evidence,
      ].filter(Boolean).join("\n"),
      currentEndingIdea,
      writingLanguage,
      novelId,
      provider: input.provider,
      model: input.model,
    });
  }

  async checkPlanningConsistency(
    novelId: string,
    input: CheckBookPlanningConsistencyInput = {},
  ): Promise<BookPlanningConsistencyReport> {
    return runBookPlanningConsistencyCheck(novelId, input, this.db);
  }

  async saveBookPeakMap(
    novelId: string,
    input: SaveBookPeakMapInput,
  ): Promise<SaveBookPeakMapResult> {
    return persistBookPeakMap(novelId, input, this.db);
  }
}

export const directorBookGoalService = new DirectorBookGoalService();
