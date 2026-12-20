import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import type {
  CharacterDialogueInfluenceConflict,
  CharacterDialogueInfluenceScopeCheck,
} from "@ai-novel/shared/types/characterDialogue";
import { prisma } from "../../../db/prisma";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import { readChapterAppearancePlans } from "../characters/appearances/planning/chapterParticipation";

export interface ChapterScheduleEntry {
  chapterOrder: number;
  scheduled: boolean | null;
}

export interface EvaluateInfluenceScopeInput {
  characterId: string;
  characterName: string;
  targetStartChapterOrder: number;
  targetEndChapterOrder: number;
  latestCompletedChapterOrder: number;
  nextUnwrittenChapterOrder: number;
  chapterSchedules: ChapterScheduleEntry[];
  conflictingInfluences: CharacterDialogueInfluenceConflict[];
  draftSummary?: string | null;
  behaviorGuidance?: string | null;
}

function buildBookEditPrompt(input: {
  characterName: string;
  targetStartChapterOrder: number;
  targetEndChapterOrder: number;
  draftSummary?: string | null;
  behaviorGuidance?: string | null;
}): string {
  const rangeLabel = input.targetStartChapterOrder === input.targetEndChapterOrder
    ? `第 ${input.targetStartChapterOrder} 章`
    : `第 ${input.targetStartChapterOrder}—${input.targetEndChapterOrder} 章`;
  const intention = (input.behaviorGuidance || input.draftSummary || "").trim();
  if (intention) {
    return `请在${rangeLabel}的章节规划中安排「${input.characterName}」出场或戏份衔接，体现这段角色行为倾向：${intention}`;
  }
  return `请在${rangeLabel}的章节规划中安排「${input.characterName}」出场，以便承接最新的角色对话调整。`;
}

export function evaluateDialogueInfluenceScope(
  input: EvaluateInfluenceScopeInput,
): CharacterDialogueInfluenceScopeCheck {
  const {
    characterId,
    characterName,
    targetStartChapterOrder,
    targetEndChapterOrder,
    latestCompletedChapterOrder,
    nextUnwrittenChapterOrder,
    chapterSchedules,
    conflictingInfluences,
  } = input;

  const scheduleByOrder = new Map<number, boolean | null>(
    chapterSchedules.map((entry) => [entry.chapterOrder, entry.scheduled]),
  );

  const scheduledChapters: number[] = [];
  const unscheduledChapters: number[] = [];
  const unknownScheduleChapters: number[] = [];

  for (let order = targetStartChapterOrder; order <= targetEndChapterOrder; order += 1) {
    const scheduled = scheduleByOrder.get(order);
    if (scheduled === true) {
      scheduledChapters.push(order);
    } else if (scheduled === false) {
      unscheduledChapters.push(order);
    } else {
      unknownScheduleChapters.push(order);
    }
  }

  const nextScheduledChapterOrder = chapterSchedules
    .filter((entry) => entry.chapterOrder >= nextUnwrittenChapterOrder && entry.scheduled === true)
    .map((entry) => entry.chapterOrder)
    .sort((a, b) => a - b)[0] ?? null;

  const rangeSpan = Math.max(0, targetEndChapterOrder - targetStartChapterOrder);
  const windowPassed = targetEndChapterOrder < nextUnwrittenChapterOrder;

  let readiness: CharacterDialogueInfluenceScopeCheck["readiness"] = "ready";
  let suggestedWindow: { start: number; end: number } | null = null;
  let guidanceMessage = "";
  let bookEditPrompt: string | null = null;

  if (windowPassed) {
    readiness = "window_passed";
    const start = nextScheduledChapterOrder ?? nextUnwrittenChapterOrder;
    suggestedWindow = { start, end: start + Math.min(Math.max(rangeSpan, 2), 4) };
    guidanceMessage = `第 ${targetStartChapterOrder}—${targetEndChapterOrder} 章已完成写作，建议调整到第 ${suggestedWindow.start}—${suggestedWindow.end} 章生效。`;
  } else if (scheduledChapters.length === 0 && unscheduledChapters.length > 0 && unknownScheduleChapters.length === 0) {
    readiness = "character_not_scheduled";
    if (nextScheduledChapterOrder != null) {
      suggestedWindow = {
        start: nextScheduledChapterOrder,
        end: nextScheduledChapterOrder + Math.min(Math.max(rangeSpan, 2), 4),
      };
      guidanceMessage = `第 ${targetStartChapterOrder}—${targetEndChapterOrder} 章的章纲暂未安排「${characterName}」出场，直接生效可能无法写入正文。可改到第 ${nextScheduledChapterOrder} 章起生效，或转交 AI 改书助手调整章纲。`;
    } else {
      guidanceMessage = `第 ${targetStartChapterOrder}—${targetEndChapterOrder} 章的章纲暂未安排「${characterName}」出场，直接生效可能无法写入正文。建议转交 AI 改书助手将她安排进目标章纲。`;
    }
    bookEditPrompt = buildBookEditPrompt(input);
  } else if (unscheduledChapters.length > 0) {
    readiness = "partial_window";
    guidanceMessage = `目标范围中第 ${unscheduledChapters.join("、")} 章暂未安排「${characterName}」出场；已在规划中的章节会优先承接这条倾向，也可以先用 AI 改书助手补齐出场安排。`;
    bookEditPrompt = buildBookEditPrompt(input);
  } else if (conflictingInfluences.length > 0) {
    readiness = "ready";
    guidanceMessage = `确认后会替换当前重叠范围的 ${conflictingInfluences.length} 条已生效倾向，只影响后续未写章节，不改动已写正文。`;
  } else if (unknownScheduleChapters.length > 0 && scheduledChapters.length === 0) {
    readiness = "ready";
    guidanceMessage = `目标章节尚未细化出场名单，后续写作准备阶段会在「${characterName}」参与的章节中读取这条倾向。`;
  } else {
    readiness = "ready";
    guidanceMessage = `第 ${targetStartChapterOrder}—${targetEndChapterOrder} 章包含「${characterName}」的出场计划，确认后将作为软性行动倾向注入后续写作。`;
  }

  return {
    characterId,
    characterName,
    targetStartChapterOrder,
    targetEndChapterOrder,
    latestCompletedChapterOrder,
    nextUnwrittenChapterOrder,
    scheduledChapters,
    unscheduledChapters,
    unknownScheduleChapters,
    nextScheduledChapterOrder,
    suggestedWindow,
    conflictingInfluences,
    readiness,
    guidanceMessage,
    bookEditPrompt,
  };
}

export async function readInfluenceProgress(novelId: string) {
  const active = await readActiveManuscriptChapters(prisma, novelId);
  const chapters = active ?? await prisma.chapter.findMany({
    where: { novelId },
    select: { id: true, order: true, chapterStatus: true, generationState: true, content: true },
  });
  let latestWrittenOrder = 0;
  for (const chapter of chapters) {
    if (chapter.chapterStatus === "completed" || chapter.generationState === "approved"
      || chapter.generationState === "published" || chapter.content?.trim()) {
      latestWrittenOrder = Math.max(latestWrittenOrder, chapter.order);
    }
  }
  return { latestWrittenOrder, chapters: chapters.map(({ id, order }) => ({ id, order })) };
}

export async function checkCharacterDialogueInfluenceScope(input: {
  progress: Awaited<ReturnType<typeof readInfluenceProgress>>;
  novelId: string;
  characterId: string;
  targetStartChapterOrder: number;
  targetEndChapterOrder: number;
  excludeInfluenceId?: string | null;
  draftSummary?: string | null;
  behaviorGuidance?: string | null;
}): Promise<CharacterDialogueInfluenceScopeCheck> {
  const { novelId, characterId, targetStartChapterOrder, targetEndChapterOrder } = input;
  const { chapters, latestWrittenOrder: latestCompletedChapterOrder } = input.progress;
  const [character, allCharacters, appearancePlans, overlappingActive] = await Promise.all([
    prisma.character.findFirst({
      where: { id: characterId, novelId },
      select: { id: true, name: true, aliasesJson: true },
    }),
    prisma.character.findMany({
      where: { novelId },
      select: { id: true, name: true, aliasesJson: true },
    }),
    readChapterAppearancePlans(novelId, prisma),
    prisma.characterDialogueInfluence.findMany({
      where: {
        novelId,
        characterId,
        status: "active",
        ...(input.excludeInfluenceId ? { id: { not: input.excludeInfluenceId } } : {}),
        targetStartChapterOrder: { lte: targetEndChapterOrder },
        targetEndChapterOrder: { gte: targetStartChapterOrder },
      },
      orderBy: [{ activatedAt: "desc" }, { updatedAt: "desc" }],
      select: {
        id: true,
        summary: true,
        targetStartChapterOrder: true,
        targetEndChapterOrder: true,
      },
    }),
  ]);

  if (!character) {
    throw new Error("当前小说中没有找到这个角色。");
  }

  const nextUnwrittenChapterOrder = Math.max(latestCompletedChapterOrder + 1, 1);

  const nameIndex = createCharacterNameIndex(allCharacters);
  const chapterByOrder = new Map(chapters.map((chapter) => [chapter.order, chapter]));
  const maxOrder = Math.max(
    targetEndChapterOrder,
    nextUnwrittenChapterOrder + 15,
    ...chapters.map((chapter) => chapter.order),
    ...appearancePlans.initialPlans.keys(),
  );

  const chapterSchedules: ChapterScheduleEntry[] = [];
  for (let order = 1; order <= maxOrder; order += 1) {
    const chapter = chapterByOrder.get(order);
    if (chapter && appearancePlans.participants.has(chapter.id)) {
      const names = appearancePlans.participants.get(chapter.id)?.names ?? [];
      const participantIds = new Set(
        names.flatMap((name) => {
          const resolved = nameIndex.get(name);
          return resolved ? [resolved.id] : [];
        }),
      );
      chapterSchedules.push({ chapterOrder: order, scheduled: participantIds.has(characterId) });
      continue;
    }
    if (appearancePlans.initialPlans.has(order)) {
      const plannedIds = appearancePlans.initialPlans.get(order) ?? [];
      chapterSchedules.push({ chapterOrder: order, scheduled: plannedIds.includes(characterId) });
      continue;
    }
    chapterSchedules.push({ chapterOrder: order, scheduled: null });
  }

  return evaluateDialogueInfluenceScope({
    characterId: character.id,
    characterName: character.name,
    targetStartChapterOrder,
    targetEndChapterOrder,
    latestCompletedChapterOrder,
    nextUnwrittenChapterOrder,
    chapterSchedules,
    conflictingInfluences: overlappingActive,
    draftSummary: input.draftSummary,
    behaviorGuidance: input.behaviorGuidance,
  });
}
