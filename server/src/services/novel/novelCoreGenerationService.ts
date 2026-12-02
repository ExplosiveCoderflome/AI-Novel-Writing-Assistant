import type { BaseMessageChunk } from "@langchain/core/messages";
import { prisma } from "../../db/prisma";
import {
  runStructuredPrompt,
  runTextPrompt,
  streamStructuredPrompt,
  streamTextPrompt,
} from "../../prompting/core/promptRunner";
import {
  novelBeatPrompt,
  novelBiblePrompt,
  novelChapterHookPrompt,
  novelOutlinePrompt,
  novelStructuredOutlinePrompt,
  novelStructuredOutlineRepairPrompt,
} from "../../prompting/prompts/novel/coreGeneration.prompts";
import { novelReferenceService } from "./NovelReferenceService";
import {
  parseStrictStructuredOutline,
  stringifyStructuredOutline,
  toOutlineChapterRows,
} from "./structuredOutline";
import { titleGenerationService } from "../title/TitleGenerationService";
import { WorldContextGateway, type WorldContextPurpose } from "./worldContext/WorldContextGateway";
import { normalizeNovelBiblePayload } from "./novelBiblePersistence";
import {
  ChapterGenerateOptions,
  DEFAULT_ESTIMATED_CHAPTER_COUNT,
  GenerateBeatOptions,
  HookGenerateOptions,
  LLMGenerateOptions,
  normalizeBeatOrder,
  normalizeBeatStatus,
  OutlineGenerateOptions,
  StructuredOutlineGenerateOptions,
  TitleGenerateOptions,
  briefSummary,
} from "./novelCoreShared";
import { ensureNovelCharacters, queueRagUpsert } from "./novelCoreSupport";
import { rejectLegacyManuscriptWrite } from "../../modules/novel/manuscript/application/ManuscriptIsolation";

export interface ChapterStreamProductionPort {
  createChapterStream(
    novelId: string,
    chapterId: string,
    options?: ChapterGenerateOptions,
  ): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (fullContent: string) => Promise<void>;
  }>;
}

const sharedChapterStreamProductionPort: ChapterStreamProductionPort = {
  async createChapterStream(novelId, chapterId, options = {}) {
    const { getSharedNovelServices } = await import("./application/sharedNovelServices.js");
    return getSharedNovelServices().createChapterStream(novelId, chapterId, options);
  },
};

export class NovelCoreGenerationService {
  private readonly worldContextGateway = new WorldContextGateway();

  constructor(
    private readonly chapterProduction: ChapterStreamProductionPort = sharedChapterStreamProductionPort,
  ) {}

  private async getWorldContextText(
    novelId: string,
    input: {
      purpose: WorldContextPurpose;
      storyInput?: string;
      provider?: LLMGenerateOptions["provider"];
      model?: string;
      temperature?: number;
    },
  ): Promise<string> {
    const block = await this.worldContextGateway.getWorldContextBlock(novelId, {
      purpose: input.purpose,
      storyInput: input.storyInput,
      provider: input.provider,
      model: input.model,
      temperature: input.temperature,
    });
    return block?.promptBlock ?? "本书世界上下文：暂无。请根据小说基础信息推进，不要凭空新增复杂世界规则。";
  }

  async createOutlineStream(novelId: string, options: OutlineGenerateOptions = {}) {
    await rejectLegacyManuscriptWrite(prisma as never, novelId);
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      include: { world: true, characters: true },
    });
    if (!novel) {
      throw new Error("小说不存在");
    }

    const [worldContext, referenceContext] = await Promise.all([
      this.getWorldContextText(novelId, {
        purpose: "outline",
        storyInput: options.initialPrompt?.trim() || novel.description || "",
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
      }),
      novelReferenceService.buildReferenceForStage(novelId, "outline"),
    ]);

    const charactersText = novel.characters.length > 0
      ? novel.characters
        .map((character) => `- ${character.name}（${character.role}）${character.personality ? `：${character.personality.slice(0, 80)}` : ""}`)
        .join("\n")
      : "暂无";
    const initialPrompt = options.initialPrompt?.trim() ?? "";
    const streamed = await streamTextPrompt({
      asset: novelOutlinePrompt,
      promptInput: {
        title: novel.title,
        description: novel.description ?? "",
        charactersText,
        worldContext,
        referenceContext: referenceContext.trim() || undefined,
        initialPrompt: initialPrompt || undefined,
      },
      options: {
        novelId,
        provider: options.provider ?? "deepseek",
        model: options.model,
        temperature: options.temperature ?? 0.7,
      },
    });

    return {
      stream: streamed.stream as AsyncIterable<BaseMessageChunk>,
      onDone: async (fullContent: string) => {
        const completed = await streamed.complete;
        await prisma.novel.update({
          where: { id: novelId },
          data: { outline: completed.output.trim() || fullContent },
        });
        queueRagUpsert("novel", novelId);
      },
    };
  }

  async createStructuredOutlineStream(novelId: string, options: StructuredOutlineGenerateOptions = {}) {
    await rejectLegacyManuscriptWrite(prisma as never, novelId);
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      include: { world: true, characters: true },
    });
    if (!novel) {
      throw new Error("小说不存在");
    }

    await ensureNovelCharacters(novelId, "生成结构化大纲");
    if (!novel.outline) {
      throw new Error("请先生成小说发展走向");
    }

    const [worldContext, referenceContext] = await Promise.all([
      this.getWorldContextText(novelId, {
        purpose: "outline",
        storyInput: novel.outline ?? novel.description ?? "",
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
      }),
      novelReferenceService.buildReferenceForStage(novelId, "structured_outline"),
    ]);

    const charactersText = novel.characters.length > 0
      ? novel.characters
        .map((character) => `- ${character.name}（${character.role}）${character.personality ? `：${character.personality.slice(0, 80)}` : ""}`)
        .join("\n")
      : "暂无";
    const totalChapters = options.totalChapters
      ?? novel.estimatedChapterCount
      ?? DEFAULT_ESTIMATED_CHAPTER_COUNT;

    const streamed = await streamTextPrompt({
      asset: novelStructuredOutlinePrompt,
      promptInput: {
        charactersText,
        worldContext,
        outline: novel.outline,
        referenceContext: referenceContext.trim() || undefined,
        totalChapters,
      },
      options: {
        novelId,
        provider: options.provider ?? "deepseek",
        model: options.model,
        temperature: options.temperature ?? 0.2,
      },
    });

    return {
      stream: streamed.stream as AsyncIterable<BaseMessageChunk>,
      onDone: async (fullContent: string) => {
        const completed = await streamed.complete;
        const rawOutput = completed.output.trim() || fullContent;
        let normalized: ReturnType<typeof parseStrictStructuredOutline>;
        try {
          normalized = parseStrictStructuredOutline(rawOutput, totalChapters);
        } catch (error) {
          const repaired = await this.repairStructuredOutlineOutput(
            novelId,
            rawOutput,
            totalChapters,
            options,
            error instanceof Error ? error.message : "invalid structured outline",
          );
          normalized = parseStrictStructuredOutline(repaired, totalChapters);
        }
        const structuredOutline = stringifyStructuredOutline(normalized);
        await prisma.novel.update({ where: { id: novelId }, data: { structuredOutline } });

        const chapters = toOutlineChapterRows(normalized);
        if (chapters.length > 0) {
          await this.syncChaptersFromOutline(novelId, chapters);
        }
        queueRagUpsert("novel", novelId);
      },
    };
  }

  private async repairStructuredOutlineOutput(
    novelId: string,
    rawContent: string,
    totalChapters: number,
    options: StructuredOutlineGenerateOptions,
    reason: string,
  ): Promise<string> {
    const result = await runTextPrompt({
      asset: novelStructuredOutlineRepairPrompt,
      promptInput: {
        rawContent,
        totalChapters,
        reason,
      },
      options: {
        novelId,
        provider: options.provider ?? "deepseek",
        model: options.model,
        temperature: 0.1,
      },
    });
    return result.output;
  }

  private async syncChaptersFromOutline(
    novelId: string,
    chapters: Array<{ order: number; title: string; summary: string }>,
  ) {
    const existing = await prisma.chapter.findMany({
      where: { novelId },
      select: { id: true, order: true },
    });
    const existingByOrder = new Map(existing.map((chapter) => [chapter.order, chapter.id]));

    await Promise.all(
      chapters.map((chapter) => {
        const existingId = existingByOrder.get(chapter.order);
        if (existingId) {
          return prisma.chapter.update({
            where: { id: existingId },
            data: { title: chapter.title, expectation: chapter.summary },
          });
        }
        return prisma.chapter.create({
          data: {
            novelId,
            title: chapter.title,
            order: chapter.order,
            content: "",
            expectation: chapter.summary,
            generationState: "planned",
          },
        });
      }),
    );
  }

  async createChapterStream(novelId: string, chapterId: string, options: ChapterGenerateOptions = {}) {
    await rejectLegacyManuscriptWrite(prisma as never, novelId);
    return this.chapterProduction.createChapterStream(novelId, chapterId, options);
  }

  async generateTitles(novelId: string, options: TitleGenerateOptions = {}) {
    return titleGenerationService.generateNovelTitles(novelId, options);
  }

  async createBibleStream(novelId: string, options: LLMGenerateOptions = {}) {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      include: { characters: true, genre: true, world: true },
    });
    if (!novel) {
      throw new Error("小说不存在");
    }

    await ensureNovelCharacters(novelId, "生成作品圣经");
    const [worldContext, referenceContext] = await Promise.all([
      this.getWorldContextText(novelId, {
        purpose: "bible",
        storyInput: novel.outline ?? novel.description ?? "",
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
      }),
      novelReferenceService.buildReferenceForStage(novelId, "bible"),
    ]);

    const streamed = await streamStructuredPrompt({
      asset: novelBiblePrompt,
      promptInput: {
        title: novel.title,
        genreName: novel.genre?.name ?? "未分类",
        description: novel.description ?? "",
        charactersText: novel.characters.map((item) => `${item.name}（${item.role}）`).join("、") || "暂无",
        worldContext,
        referenceContext: referenceContext.trim() || undefined,
      },
      options: {
        novelId,
        provider: options.provider ?? "deepseek",
        model: options.model,
        temperature: options.temperature ?? 0.6,
      },
    });

    return {
      stream: streamed.stream as AsyncIterable<BaseMessageChunk>,
      onDone: async (_fullContent: string) => {
        const completed = await streamed.complete;
        const persisted = normalizeNovelBiblePayload(completed.output as Record<string, unknown>, novel.title);
        await prisma.novelBible.upsert({
          where: { novelId },
          update: {
            coreSetting: persisted.coreSetting,
            forbiddenRules: persisted.forbiddenRules,
            mainPromise: persisted.mainPromise,
            characterArcs: persisted.characterArcs,
            worldRules: persisted.worldRules,
            rawContent: persisted.rawContent,
          },
          create: {
            novelId,
            coreSetting: persisted.coreSetting,
            forbiddenRules: persisted.forbiddenRules,
            mainPromise: persisted.mainPromise,
            characterArcs: persisted.characterArcs,
            worldRules: persisted.worldRules,
            rawContent: persisted.rawContent,
          },
        });
        queueRagUpsert("bible", novelId);
      },
    };
  }

  async createBeatStream(novelId: string, options: GenerateBeatOptions = {}) {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      include: { bible: true, chapters: true, world: true },
    });
    if (!novel) {
      throw new Error("小说不存在");
    }

    await ensureNovelCharacters(novelId, "生成剧情拍点");
    const [worldContext, referenceContext] = await Promise.all([
      this.getWorldContextText(novelId, {
        purpose: "outline",
        storyInput: novel.outline ?? novel.description ?? "",
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
      }),
      novelReferenceService.buildReferenceForStage(novelId, "beats"),
    ]);

    const targetChapters = options.targetChapters
      ?? Math.max(
        novel.estimatedChapterCount ?? DEFAULT_ESTIMATED_CHAPTER_COUNT,
        novel.chapters.length || 0,
        1,
      );

    const streamed = await streamStructuredPrompt({
      asset: novelBeatPrompt,
      promptInput: {
        title: novel.title,
        description: novel.description ?? "",
        worldContext,
        bibleRawContent: novel.bible?.rawContent ?? "暂无",
        targetChapters,
        referenceContext: referenceContext.trim() || undefined,
      },
      options: {
        novelId,
        provider: options.provider ?? "deepseek",
        model: options.model,
        temperature: options.temperature ?? 0.7,
      },
    });

    return {
      stream: streamed.stream as AsyncIterable<BaseMessageChunk>,
      onDone: async (_fullContent: string) => {
        const completed = await streamed.complete;
        const normalizedBeats = completed.output.map((item, index) => ({
          novelId,
          chapterOrder: normalizeBeatOrder(item.chapterOrder, index + 1),
          beatType: String(item.beatType ?? "main").slice(0, 120),
          title: String(item.title ?? `拍点 ${index + 1}`).slice(0, 200),
          content: String(item.content ?? ""),
          status: normalizeBeatStatus(item.status),
        }));

        await prisma.$transaction(async (tx) => {
          await tx.plotBeat.deleteMany({ where: { novelId } });
          if (normalizedBeats.length > 0) {
            await tx.plotBeat.createMany({ data: normalizedBeats });
          }
        });
      },
    };
  }

  async generateChapterHook(novelId: string, options: HookGenerateOptions = {}) {
    const chapter = options.chapterId
      ? await prisma.chapter.findFirst({ where: { id: options.chapterId, novelId } })
      : await prisma.chapter.findFirst({ where: { novelId }, orderBy: { order: "desc" } });
    if (!chapter) {
      throw new Error("未找到可生成钩子的章节");
    }

    const result = await runStructuredPrompt({
      asset: novelChapterHookPrompt,
      promptInput: {
        title: chapter.title,
        content: (chapter.content ?? "").slice(-1800),
      },
      options: {
        novelId,
        provider: options.provider ?? "deepseek",
        model: options.model,
        temperature: options.temperature ?? 0.8,
      },
    });
    const payload = result.output;
    const hook = payload.hook ?? "";
    const expectation = payload.nextExpectation ?? "";

    await prisma.chapter.update({
      where: { id: chapter.id },
      data: { hook, expectation },
    });
    await prisma.chapterSummary.upsert({
      where: { chapterId: chapter.id },
      update: { hook },
      create: { novelId, chapterId: chapter.id, summary: briefSummary(chapter.content ?? ""), hook },
    });

    queueRagUpsert("chapter", chapter.id);
    queueRagUpsert("chapter_summary", chapter.id);
    return { chapterId: chapter.id, hook, nextExpectation: expectation };
  }
}
