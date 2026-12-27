import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import type { StyleBindingService } from "../../styleEngine/StyleBindingService";
import {
  groupAdjustmentsByCharacter,
  readCharacterKnowledge,
  readStoryFacts,
  resolveHistoricalCharacterName,
} from "../context";
import { buildCharacterVoiceContextBlock, type AttributedCharacterDialogueSample } from "./voiceContext";

function compact(value: string | null | undefined, fallback = ""): string {
  return String(value ?? "").replace(/\s+/g, " ").trim() || fallback;
}

function parseStringArray(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value ?? "[]");
    return Array.isArray(parsed)
      ? parsed.map((item) => compact(String(item))).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

/**
 * Historical perspective-safe prompt context loader for character dialogue (D2 / F4).
 *
 * Strictly bounds ALL data (character name/aliases, mind snapshot, state snapshot,
 * relation stages, resources, and recent chapters) to `<= asOfChapter`.
 * NEVER falls back to live mutable `Character.currentGoal` / `currentState` / `secret`
 * or live profile fields (`identityLabel` / `factionLabel` / `stanceLabel` / `personality`)
 * when historical records are absent. Relation names are restored from historical aliases.
 */
export async function loadHistoricalDialoguePromptContext(input: {
  novelId: string;
  characterId: string;
  asOfChapter: number;
  turns: readonly { id?: string; role: string; content: string; createdAt?: Date | string }[];
  styleBindingService: StyleBindingService;
  loadVerifiedVoiceSamples: (
    novelId: string,
    characterId: string,
    characterName: string,
    asOfChapter?: number,
  ) => Promise<AttributedCharacterDialogueSample[]>;
  formatRecentDialogueHistory: (
    turns: readonly { id?: string; role: string; content: string; createdAt?: Date | string }[],
    characterName: string,
  ) => string;
}) {
  const cutoff = Math.max(0, Math.floor(input.asOfChapter));

  const [
    character,
    charKnowledgeRes,
    storyFactsRes,
    mindSnapshot,
    latestState,
    relations,
    recentChapters,
    novel,
    styleContext,
    forwardAdjustments,
  ] = await Promise.all([
    prisma.character.findFirst({
      where: { id: input.characterId, novelId: input.novelId },
      select: {
        id: true,
        name: true,
        role: true,
        storyFunction: true,
        voiceTexture: true,
        signatureDetail: true,
      },
    }),
    readCharacterKnowledge({
      novelId: input.novelId,
      characterId: input.characterId,
      asOfChapter: cutoff,
    }),
    readStoryFacts({
      novelId: input.novelId,
      asOfChapter: cutoff,
    }),
    prisma.characterMindSnapshot.findFirst({
      where: {
        novelId: input.novelId,
        characterId: input.characterId,
        sourceChapter: { order: { lte: cutoff } },
      },
      orderBy: [{ sourceChapter: { order: "desc" } }, { updatedAt: "desc" }],
    }),
    prisma.storyStateSnapshot.findFirst({
      where: {
        novelId: input.novelId,
        sourceChapter: { order: { lte: cutoff } },
      },
      orderBy: [{ sourceChapter: { order: "desc" } }, { updatedAt: "desc" }],
      select: {
        summary: true,
        characterStates: {
          where: { characterId: input.characterId },
          select: { currentGoal: true, emotion: true, summary: true, knownFactsJson: true, misbeliefsJson: true },
        },
        informationStates: {
          where: { holderType: "character", holderRefId: input.characterId },
          select: { holderType: true, fact: true, status: true, summary: true },
          take: 12,
        },
      },
    }),
    typeof prisma.characterRelationStage?.findMany === "function"
      ? prisma.characterRelationStage.findMany({
        where: {
          novelId: input.novelId,
          OR: [{ sourceCharacterId: input.characterId }, { targetCharacterId: input.characterId }],
          AND: [{ OR: [{ chapterOrder: { lte: cutoff } }, { chapter: { order: { lte: cutoff } } }] }],
        },
        orderBy: [{ chapterOrder: "desc" }, { updatedAt: "desc" }],
        take: 10,
        include: {
          sourceCharacter: { select: { id: true, name: true } },
          targetCharacter: { select: { id: true, name: true } },
        },
      })
      : Promise.resolve([]),
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        order: { lte: cutoff },
        content: { not: "" },
      },
      orderBy: { order: "desc" },
      take: 2,
      select: { id: true, order: true, title: true, content: true },
    }),
    prisma.novel.findUnique({
      where: { id: input.novelId },
      select: {
        title: true,
        genre: { select: { name: true } },
        bible: { select: { coreSetting: true, mainPromise: true } },
        bookContract: { select: { coreSellingPoint: true, relationshipMainline: true } },
      },
    }),
    input.styleBindingService.resolveForGeneration({ novelId: input.novelId }).catch(() => null),
    typeof prisma.characterForwardAdjustment?.findMany === "function"
      ? prisma.characterForwardAdjustment.findMany({
        where: { novelId: input.novelId },
        select: {
          characterId: true,
          revision: true,
          effectiveFromChapterOrder: true,
          beforeJson: true,
          afterJson: true,
          createdAt: true,
        },
      })
      : Promise.resolve([]),
  ]);

  if (!character || !novel) {
    throw new AppError("当前小说中没有找到这个角色。", 404, { uiMessage: { key: "serviceErrors:characterNotFoundInThisBook" } });
  }

  const charEntry = charKnowledgeRes.data.characters[0];
  const adjustmentsByChar = groupAdjustmentsByCharacter(forwardAdjustments);
  const historicalName = charEntry?.name ?? resolveHistoricalCharacterName({
    characterId: character.id,
    canonicalName: character.name,
    cutoff,
    adjustmentsByChar,
  });
  const state = latestState?.characterStates[0];
  const profileGap = `截至第 ${cutoff} 章缺少历史档案记录，不得使用最新角色卡`;

  const mind = mindSnapshot
    ? [
      `你截至第 ${cutoff} 章对局面的理解：${mindSnapshot.currentInterpretation}`,
      `私下打算：${compact(mindSnapshot.privateIntent, "未明确")}`,
      `正在做的事：${compact(mindSnapshot.activePlan, "未明确")}`,
      `眼下情绪与习惯反应：${compact(mindSnapshot.emotionalStance, "未明确")}｜${compact(mindSnapshot.actionTendency, "未明确")}`,
      `可能误判：${parseStringArray(mindSnapshot.misbeliefsJson).join("；") || "未明确"}`,
    ].join("\n")
    : [
      `截至第 ${cutoff} 章暂无独立思路快照；请严格基于该时间点已发生的正史与本人已知状态回应，禁止剧透未来章节。`,
      charEntry?.currentGoal ? `当时目标：${charEntry.currentGoal}` : "当时目标：暂无历史记录（缺历史，不得猜测未来目标）",
      charEntry?.currentState ? `当时处境：${charEntry.currentState}` : "当时处境：暂无历史记录（缺历史）",
    ].join("\n");

  const attributedSamples = await input.loadVerifiedVoiceSamples(
    input.novelId,
    character.id,
    historicalName,
    cutoff,
  );
  const voice = buildCharacterVoiceContextBlock({
    characterId: character.id,
    characterName: historicalName,
    role: character.role,
    identityLabel: null,
    personality: null,
    stanceLabel: null,
    emotionalStance: mindSnapshot?.emotionalStance ?? state?.emotion ?? null,
    voiceTexture: character.voiceTexture ?? null,
    signatureDetail: character.signatureDetail ?? null,
    genreName: novel.genre?.name ?? null,
    worldSettingSummary: novel.bible?.coreSetting ?? null,
    attributedSamples,
    styleContext,
  });

  const historicalResources = storyFactsRes.data.resources.filter(
    (item) => !item.historicalGap && (!item.holderName || item.holderName === historicalName),
  );

  const facts = [
    `小说：《${novel.title}》`,
    `时间边界：仅允许使用截至第 ${cutoff} 章的已知信息，严禁提及未来章节事实`,
    `角色：${historicalName}（${character.role}）`,
    `身份/阵营/立场：${profileGap}`,
    `性格与底线：${profileGap}`,
    charEntry?.currentGoal || charEntry?.currentState
      ? `当时目标与处境：${compact(charEntry.currentGoal, "缺历史")}｜${compact(charEntry.currentState, "缺历史")}`
      : `当时目标与处境：截至第 ${cutoff} 章缺少历史状态快照，不得使用最新角色卡冒充`,
    novel.bible?.coreSetting ? `世界背景：${compact(novel.bible.coreSetting).slice(0, 260)}` : "",
    latestState?.summary ? `截至第 ${cutoff} 章正史局面：${compact(latestState.summary)}` : "",
    state ? `角色当时状态：目标=${compact(state.currentGoal, "未更新")}｜情绪=${compact(state.emotion, "未更新")}｜摘要=${compact(state.summary, "未更新")}` : "",
    ...parseStringArray(state?.knownFactsJson).map((fact) => `角色已知：${fact}`),
    ...parseStringArray(state?.misbeliefsJson).map((fact) => `角色既有误判：${fact}`),
    ...(latestState?.informationStates.map((item) => `角色信息边界：${item.status}｜${item.fact}${item.summary ? `（${item.summary}）` : ""}`) ?? []),
    ...(charEntry?.knownEvents ?? []).map((ev) => `第${ev.chapterOrder}章已知经历：${ev.summary}`),
    ...historicalResources.map((item) => `${item.holderName || historicalName}关联${item.name}（${item.status}）：${compact(item.summary)}`),
  ].filter(Boolean).join("\n");

  const resolveRelationName = (characterId: string, canonicalName: string) => resolveHistoricalCharacterName({
    characterId,
    canonicalName,
    cutoff,
    adjustmentsByChar,
  });
  const historicalRelationLines = (charEntry?.relations?.length
    ? charEntry.relations.map((r) => `${historicalName} -> ${r.targetName}：${r.relationType}${r.summary ? `；${r.summary}` : ""}`)
    : relations.length > 0
      ? relations.map((r) => {
        const sourceName = resolveRelationName(r.sourceCharacterId, r.sourceCharacter.name);
        const targetName = resolveRelationName(r.targetCharacterId, r.targetCharacter.name);
        return `${sourceName} -> ${targetName}：${r.stageLabel}；${r.stageSummary}`;
      })
      : [`截至第 ${cutoff} 章缺少历史关系记录，不得使用最新角色名或关系阶段`])
    .filter(Boolean)
    .join("\n");

  return {
    characterName: historicalName,
    mindSnapshot,
    target: `角色：${historicalName}（${character.role}）`,
    mind,
    voice,
    facts,
    directorBoundaries: facts,
    relations: historicalRelationLines,
    recentEvents: recentChapters
      .filter((ch) => Boolean(ch.content?.trim()))
      .map((ch) => `第${ch.order}章《${ch.title}》：${compact(ch.content).slice(0, 900)}`)
      .join("\n\n"),
    history: input.formatRecentDialogueHistory(input.turns, historicalName),
  };
}
