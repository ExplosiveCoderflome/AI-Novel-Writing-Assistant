import { formatCreativeCarryoverForChapterPlanning } from "@ai-novel/shared/types/creativeCarryoverContract";
import { createContextBlock } from "../../../core/contextBudget";
import type { PromptContextBlock } from "../../../core/promptTypes";
import { buildBookGoalContextBlock } from "../bookGoalContext";
import {
  buildAuthorLockedPeakAnchorsContext,
  buildBeatCard,
  buildBeatChapterRangeContext,
  buildBeatChapterSummary,
  buildBeatContextWindow,
  buildBeatSheetContext,
  buildChapterDetailDraft,
  buildChapterNeighborContext,
  buildCommonNovelContext,
  buildConflictLevelCurveContext,
  buildCompactVolumeCard,
  buildRecentChapterExecutionContext,
  buildVolumeCountGuidanceContext,
  buildSoftFutureVolumeSummary,
  buildStoryMacroContext,
  buildStrategyContext,
  buildTargetVolumePeakContext,
  buildWholeBookDirectionContext,
  buildWindowedVolumeContext,
  type VolumeBeatSheetPromptInput,
  type VolumeChapterDetailPromptInput,
  type VolumeChapterListPromptInput,
  type VolumeRebalancePromptInput,
  type VolumeSkeletonPromptInput,
  type VolumeStrategyCritiquePromptInput,
  type VolumeStrategyPromptInput,
} from "./shared";

function chapterCarryoverBlock(
  novel: VolumeChapterListPromptInput["novel"],
  from: number,
  to = from,
): PromptContextBlock | null {
  const contract = novel.creativeCarryoverContract;
  const content = contract ? formatCreativeCarryoverForChapterPlanning(
    contract, from, [novel.title, ...novel.characters.map((character) => character.name)], to,
  ) : "";
  return content ? createContextBlock({
    id: "adaptation_carryover",
    group: "adaptation_carryover",
    priority: 95,
    reuseScope: "request",
    required: true,
    allowSummary: false,
    content,
  }) : null;
}

function guidanceBlock(guidance?: string): PromptContextBlock | null {
  if (!guidance?.trim()) {
    return null;
  }
  return createContextBlock({
    id: "guidance",
    group: "guidance",
    priority: 99,
    required: true,
    allowSummary: false,
    content: `User guidance:\n${guidance.trim()}`,
  });
}

function bookGoalBlock(
  novel: VolumeStrategyPromptInput["novel"],
  purposeHint: string,
): PromptContextBlock | null {
  return buildBookGoalContextBlock(novel.bookGoal, {
    writingLanguage: novel.writingLanguage,
    purposeHint,
    priority: 99,
  });
}

function wholeBookDirectionBlock(storyMacroPlan: VolumeStrategyPromptInput["storyMacroPlan"]): PromptContextBlock | null {
  const content = buildWholeBookDirectionContext(storyMacroPlan);
  return content ? createContextBlock({
    id: "whole_book_direction",
    group: "whole_book_direction",
    priority: 97,
    required: true,
    content: `Whole-book direction (the final volumes must reach the last roadmap stage):\n${content}`,
  }) : null;
}

export function buildVolumeStrategyContextBlocks(input: VolumeStrategyPromptInput): PromptContextBlock[] {
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel)}`,
    }),
    bookGoalBlock(
      input.novel,
      input.novel.writingLanguage === "en"
        ? "The final 1-2 volumes must carry [author_locked] ending goals and avoid locked exclusions."
        : "最后 1-2 卷必须承担 [author_locked] 终局目标与核心对决，整套分卷不得触碰已锁定的 avoid 方向。",
    ),
    wholeBookDirectionBlock(input.storyMacroPlan),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan, { omitWholeBookDirection: true })}`,
    }),
    createContextBlock({
      id: "existing_volume_window",
      group: "existing_volume_window",
      priority: 88,
      content: [
        `Existing volume window:\n${buildWindowedVolumeContext(input.workspace.volumes)}`,
        buildAuthorLockedPeakAnchorsContext(input.workspace.strategyPlan),
      ].filter(Boolean).join("\n\n"),
    }),
    createContextBlock({
      id: "volume_count_guidance",
      group: "volume_count_guidance",
      priority: 96,
      required: true,
      content: `Volume count guidance:\n${buildVolumeCountGuidanceContext(input.volumeCountGuidance)}`,
    }),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

export function buildVolumeStrategyCritiqueContextBlocks(
  input: VolumeStrategyCritiquePromptInput,
  currentPlan?: { writtenEvidence: string; source: "saved_strategy" | "derived_from_volumes" },
): PromptContextBlock[] {
  const volumes = currentPlan ? [...input.workspace.volumes].sort((a, b) => a.sortOrder - b.sortOrder) : [];
  const currentEvidence = currentPlan ? [
    "当前实际分卷为检查对象，策略仅供对照。冲突时指出现行分卷的偏差，区分已写事实和未写计划。未提供的内容标明无法核实。",
    `Strategy source: ${currentPlan.source}`,
    ...volumes.map((volume, i) => i >= volumes.length - 2
      ? buildCompactVolumeCard(volume)
      : `#${volume.sortOrder} ${volume.title} | ${volume.summary?.slice(0, 160) ?? ""} | 高潮：${volume.climax?.slice(0, 120) ?? ""}`),
    currentPlan.writtenEvidence,
  ].filter(Boolean).join("\n") : "";
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel)}`,
    }),
    bookGoalBlock(
      input.novel,
      input.novel.writingLanguage === "en"
        ? "Check whether the final 1-2 volumes deliver [author_locked] ending goals and respect locked avoid exclusions."
        : "重点核查最后 1-2 卷是否承担 [author_locked] 终局目标、是否触碰已锁定的 avoid 方向，仅对已锁定项按硬约束审查。",
    ),
    wholeBookDirectionBlock(input.storyMacroPlan),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan, { omitWholeBookDirection: true })}`,
    }),
    createContextBlock({
      id: "strategy_context",
      group: "strategy_context",
      priority: 98,
      required: true,
      content: `Strategy plan:\n${buildStrategyContext(input.strategyPlan)}`,
    }),
    currentPlan ? createContextBlock({
      id: "current_plan_evidence",
      group: "existing_volume_window",
      priority: 98,
      required: true,
      allowSummary: false,
      content: currentEvidence,
    }) : createContextBlock({
      id: "existing_volume_window",
      group: "existing_volume_window",
      priority: 84,
      content: `Existing volume window:\n${buildWindowedVolumeContext(input.workspace.volumes)}`,
    }),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

export function buildVolumeSkeletonContextBlocks(input: VolumeSkeletonPromptInput): PromptContextBlock[] {
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel)}`,
    }),
    bookGoalBlock(
      input.novel,
      input.novel.writingLanguage === "en"
        ? "Ensure the final 1-2 volume skeletons concretely deliver [author_locked] ending goals and avoid locked exclusions."
        : "最后 1-2 卷的主承诺、主角成长与卷高潮必须落实 [author_locked] 终局目标与必兑现看点，不得落入 avoid 方向。",
    ),
    wholeBookDirectionBlock(input.storyMacroPlan),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan, { omitWholeBookDirection: true })}`,
    }),
    createContextBlock({
      id: "strategy_context",
      group: "strategy_context",
      priority: 98,
      required: true,
      content: `Strategy plan:\n${buildStrategyContext(input.strategyPlan)}`,
    }),
    createContextBlock({
      id: "existing_volume_window",
      group: "existing_volume_window",
      priority: 84,
      content: `Existing volume window:\n${buildWindowedVolumeContext(input.workspace.volumes)}`,
    }),
    createContextBlock({
      id: "volume_count_guidance",
      group: "volume_count_guidance",
      priority: 96,
      required: true,
      content: `Volume count guidance:\n${buildVolumeCountGuidanceContext(input.volumeCountGuidance)}`,
    }),
    createContextBlock({
      id: "chapter_budget",
      group: "chapter_budget",
      priority: 94,
      required: true,
      content: `Chapter budget: ${input.chapterBudget}`,
    }),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

export function buildVolumeBeatSheetContextBlocks(input: VolumeBeatSheetPromptInput): PromptContextBlock[] {
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      reuseScope: "book",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel)}`,
    }),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      reuseScope: "book",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan)}`,
    }),
    createContextBlock({
      id: "strategy_context",
      group: "strategy_context",
      reuseScope: "book",
      priority: 82,
      content: `Strategy plan:\n${buildStrategyContext(input.strategyPlan)}`,
    }),
    createContextBlock({
      id: "target_volume",
      group: "target_volume",
      reuseScope: "volume",
      priority: 100,
      required: true,
      content: [
        `Target volume:\n${buildCompactVolumeCard(input.targetVolume)}`,
        buildTargetVolumePeakContext(input.strategyPlan, input.targetVolume),
      ].filter(Boolean).join("\n\n"),
    }),
    createContextBlock({
      id: "target_chapter_count",
      group: "target_chapter_count",
      priority: 96,
      required: true,
      content: `Target chapter count: ${input.targetChapterCount}`,
    }),
    createContextBlock({
      id: "volume_window",
      group: "volume_window",
      priority: 88,
      content: `Adjacent volume window:\n${buildWindowedVolumeContext(input.workspace.volumes, input.targetVolume.id)}`,
    }),
    createContextBlock({
      id: "soft_future_summary",
      group: "soft_future_summary",
      priority: 74,
      content: `Future soft summary:\n${buildSoftFutureVolumeSummary(input.workspace.volumes, input.targetVolume.id)}`,
    }),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

export function buildVolumeChapterListContextBlocks(input: VolumeChapterListPromptInput): PromptContextBlock[] {
  const offset = input.chapterOrderOffset ?? 0;
  const firstOrder = input.chapterSlots?.[0]?.chapterOrder ?? input.targetChapterStartOrder + offset;
  const lastOrder = input.chapterSlots?.at(-1)?.chapterOrder ?? input.targetChapterEndOrder + offset;
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      reuseScope: "book",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel, "chapter")}`,
    }),
    chapterCarryoverBlock(input.novel, firstOrder, lastOrder),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      reuseScope: "book",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan)}`,
    }),
    createContextBlock({
      id: "strategy_context",
      group: "strategy_context",
      reuseScope: "book",
      priority: 94,
      content: `Strategy plan:\n${buildStrategyContext(input.strategyPlan)}`,
    }),
    createContextBlock({
      id: "target_volume",
      group: "target_volume",
      reuseScope: "volume",
      priority: 100,
      required: true,
      content: [
        `Target volume:\n${buildCompactVolumeCard(input.targetVolume)}`,
        buildTargetVolumePeakContext(input.strategyPlan, input.targetVolume),
      ].filter(Boolean).join("\n\n"),
    }),
    createContextBlock({
      id: "target_beat_contract",
      group: "target_beat_contract",
      priority: 98,
      required: true,
      content: [
        `Target beat:\n${buildBeatCard(input.targetBeat)}`,
        `Beat chapter contract:\n${buildBeatChapterRangeContext({
          targetBeat: input.targetBeat,
          targetBeatChapterCount: input.targetBeatChapterCount,
          targetChapterStartOrder: input.targetChapterStartOrder,
          targetChapterEndOrder: input.targetChapterEndOrder,
          nextAvailableChapterOrder: input.nextAvailableChapterOrder,
        })}`,
      ].join("\n\n"),
    }),
    createContextBlock({
      id: "beat_context_window",
      group: "beat_context_window",
      priority: 90,
      content: `Adjacent beat window:\n${buildBeatContextWindow({
        previousBeat: input.previousBeat,
        nextBeat: input.nextBeat,
      })}`,
    }),
    createContextBlock({
      id: "previous_beat_chapters",
      group: "previous_beat_chapters",
      priority: 95,
      content: `Previous generated chapters (established facts & progression; subsequent chapters MUST remain consistent with these facts):\n${buildBeatChapterSummary(input.previousBeatChapterSummary)}`,
    }),
    createContextBlock({
      id: "preserved_beat_chapters",
      group: "preserved_beat_chapters",
      priority: 84,
      content: `Locked existing beat summary:\n${buildBeatChapterSummary(input.preservedBeatChapterSummary)}`,
    }),
    createContextBlock({
      id: "conflict_level_curve",
      group: "conflict_level_curve",
      priority: 96,
      required: true,
      content: `Conflict level anchors and curve:\n${buildConflictLevelCurveContext(input.targetVolume, undefined, { includeChapterTitles: false })}`,
    }),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

function compactPreviousChapterResultForPrompt(
  previous: NonNullable<VolumeChapterDetailPromptInput["previousChapterResult"]>,
) {
  const content = previous.content?.trim();
  const tail = previous.tail?.trim();
  if (content && tail && content.endsWith(tail)) {
    const { tail: _redundantTail, ...rest } = previous;
    return rest;
  }
  return previous;
}

export function buildVolumeChapterDetailContextBlocks(input: VolumeChapterDetailPromptInput): PromptContextBlock[] {
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      reuseScope: "book",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel, "chapter")}`,
    }),
    chapterCarryoverBlock(input.novel, input.targetChapter.chapterOrder),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      reuseScope: "book",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan)}`,
    }),
    createContextBlock({
      id: "target_volume",
      group: "target_volume",
      reuseScope: "volume",
      priority: 100,
      required: true,
      content: [
        `Target volume:\n${buildCompactVolumeCard(input.targetVolume)}`,
        buildTargetVolumePeakContext(input.strategyPlan, input.targetVolume),
      ].filter(Boolean).join("\n\n"),
    }),
    createContextBlock({
      id: "target_beat_sheet",
      group: "target_beat_sheet",
      reuseScope: "volume",
      priority: 96,
      content: `Target beat sheet:\n${buildBeatSheetContext(input.targetBeatSheet)}`,
    }),
    createContextBlock({
      id: "volume_window",
      group: "volume_window",
      reuseScope: "volume",
      priority: 82,
      content: `Adjacent volume window:\n${buildWindowedVolumeContext(input.workspace.volumes, input.targetVolume.id)}`,
    }),
    ...(input.previousChapterResult ? [createContextBlock({
      id: "previous_chapter_result", group: "previous_chapter_result", priority: 100, required: true, allowSummary: false,
      content: `上一章已保存的实际结果（优先于未执行规划；核对物品来源、形态、持有人及人物位置；冲突时调整本章计划，不得改写前文。仅未提及不表示明确不存在）：\n${JSON.stringify(compactPreviousChapterResultForPrompt(input.previousChapterResult))}`,
    })] : []),
    createContextBlock({
      id: "chapter_neighbors",
      group: "chapter_neighbors",
      priority: 98,
      required: true,
      content: `Chapter neighbors:\n${buildChapterNeighborContext(input.targetVolume, input.targetChapter.id)}`,
    }),
    createContextBlock({
      id: "conflict_level_curve",
      group: "conflict_level_curve",
      priority: 99,
      required: true,
      content: `Conflict level anchors and curve:\n${buildConflictLevelCurveContext(input.targetVolume, input.targetChapter.id)}`,
    }),
    createContextBlock({
      id: "recent_execution_contracts",
      group: "recent_execution_contracts",
      priority: 97,
      content: `Recent execution contracts:\n${buildRecentChapterExecutionContext(input.targetVolume, input.targetChapter.id)}`,
    }),
    createContextBlock({
      id: "chapter_detail_draft",
      group: "chapter_detail_draft",
      priority: 96,
      required: true,
      content: `Existing draft:\n${buildChapterDetailDraft(input.targetChapter, input.detailMode, input.novel.defaultChapterLength)}`,
    }),
    ...(input.targetChapter.plannedCharacterIds !== undefined ? [createContextBlock({
      id:"character_initial_schedule",group:"character_initial_schedule",priority:98,required:true,
      content:`本章角色现场出场初排（用于细化任务，可依剧情调整；仅提及、回忆或梦境不算现场出场）：\n${JSON.stringify(
        input.novel.characters.filter(character=>character.id && input.targetChapter.plannedCharacterIds!.includes(character.id))
          .map(character=>({id:character.id,name:character.name,role:character.role})))}`,
    })] : []),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

export function buildVolumeRebalanceContextBlocks(input: VolumeRebalancePromptInput): PromptContextBlock[] {
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      priority: 100,
      required: true,
      content: `Novel contract:\n${buildCommonNovelContext(input.novel)}`,
    }),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      priority: 92,
      content: `Story macro:\n${buildStoryMacroContext(input.storyMacroPlan)}`,
    }),
    createContextBlock({
      id: "strategy_context",
      group: "strategy_context",
      priority: 94,
      content: `Strategy plan:\n${buildStrategyContext(input.strategyPlan)}`,
    }),
    createContextBlock({
      id: "anchor_volume",
      group: "anchor_volume",
      priority: 100,
      required: true,
      content: `Anchor volume:\n${buildCompactVolumeCard(input.anchorVolume)}`,
    }),
    createContextBlock({
      id: "adjacent_volumes",
      group: "adjacent_volumes",
      priority: 90,
      content: [
        input.previousVolume ? `Previous volume:\n${buildCompactVolumeCard(input.previousVolume)}` : "",
        input.nextVolume ? `Next volume:\n${buildCompactVolumeCard(input.nextVolume)}` : "",
      ].filter(Boolean).join("\n\n") || "Adjacent volumes: none",
    }),
    createContextBlock({
      id: "volume_window",
      group: "volume_window",
      priority: 84,
      content: `Adjacent volume window:\n${buildWindowedVolumeContext(input.workspace.volumes, input.anchorVolume.id)}`,
    }),
    guidanceBlock(input.guidance),
  ].filter((block): block is PromptContextBlock => Boolean(block));
}
