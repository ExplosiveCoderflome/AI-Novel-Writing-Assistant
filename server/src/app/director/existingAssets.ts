import {prisma} from "../../db/prisma";
import {assessChapterExecutionContractShape} from "@ai-novel/shared/types/chapterTaskSheetQuality";
import {isSavedVolumeChapterListComplete, savedExecutionContract, type ExistingNovelAsset, type RunContract} from "../../modules/director";
import {readPageContractSync} from "../../services/novel/volume/pageContract";
import {normalizeVolumeWorkspaceDocument} from "../../services/novel/volume/volumeWorkspaceDocument";
import {isDecompositionComplete} from "../../services/novel/storyMacro/storyMacroPlanUtils";
import {StoryMacroPlanService} from "../../services/novel/storyMacro/StoryMacroPlanService";
import {findTargetVolume} from "./productionInputs";

export async function readStaleChapterExecutionOrders(
  novelId: string, chapters: ReadonlyArray<{id: string; order: number; content: string | null}>,
): Promise<Set<number>> {
  const candidates = chapters.filter(chapter => !chapter.content?.trim());
  const receipts = await Promise.all(candidates.map(chapter => readPageContractSync(prisma, novelId, chapter.id)));
  return new Set(candidates.filter((_chapter, index) => receipts[index]?.status === "stale").map(chapter => chapter.order));
}

/** Read-only takeover inventory; getVolumes is intentionally avoided because it can persist compatibility state. */
export async function readExistingAssets(contract: RunContract): Promise<ExistingNovelAsset[]> {
  const novelId = contract.novelId;
  const [novel, macro, book, characters, version, chapters] = await Promise.all([
    prisma.novel.findUniqueOrThrow({where: {id: novelId}, select: {worldId: true}}),
    new StoryMacroPlanService().getPlan(novelId),
    prisma.bookContract.findUnique({where: {novelId}}),
    prisma.character.findMany({where: {novelId}, orderBy: {id: "asc"}}),
    prisma.volumePlanVersion.findFirst({where: {novelId, status: "active"}, orderBy: {version: "desc"}}),
    prisma.chapter.findMany({where: {novelId}, orderBy: {order: "asc"}}),
  ]);
  const assets: ExistingNovelAsset[] = [];
  const add = (type: string, content: unknown, usable = true, contentRef = `${type}:${novelId}`) => assets.push({type, contentRef, content, usable});
  if (macro?.decomposition) add("story_macro", macro, isDecompositionComplete(macro.decomposition));
  if (book) add("book_contract", book);
  if (novel.worldId) add("world_skeleton", {worldId: novel.worldId});
  else if (contract.launchInput?.worldMode === "skip") add("world_skeleton", {disabled: true}, true, `world_skeleton:${novelId}:disabled`);
  if (characters.length) add("character_cast", characters);
  const prose = chapters.filter(chapter => chapter.content?.trim());
  for (const chapter of prose) assets.push({type: "chapter_draft", scope: `chapter:${chapter.order}`, usable: true, contentRef: `chapter:${chapter.id}`, content: {id: chapter.id, order: chapter.order, content: chapter.content}});
  if (version) {
    const workspace = normalizeVolumeWorkspaceDocument(novelId, version.contentJson, {activeVersionId: version.id});
    if (!workspace) throw new Error("已保存的卷规划无法读取，请先在规划页核对。");
    if (workspace.volumes.length && workspace.strategyPlan) add("volume_strategy", workspace);
    const targetId = workspace.volumes.length ? findTargetVolume({contract},workspace) : undefined;
    const volume = workspace.volumes.find(item => item.id === targetId);
    const beats = workspace.beatSheets.find(item => item.volumeId === targetId);
    if (beats?.beats.length) add("volume_beat_sheet", beats, true, `volume_beat_sheet:${novelId}:${targetId}`);
    if (volume?.chapters.length) {
      const range = contract.chapterRange;
      if (!range && isSavedVolumeChapterListComplete(volume)) add("volume_chapter_list", volume.chapters, true, `volume_chapter_list:${novelId}:${targetId}`);
      else if (range && volume.chapters.some(chapter => chapter.chapterOrder === range.from)) {
        const minimum = Math.min(3, range.to-range.from+1);
        const target = Math.min(5, range.to-range.from+1);
        const planned = workspace.volumes.flatMap(item => item.chapters);
        const routes: typeof planned = [];
        let unique = true;
        for (let order = range.from; order < range.from+target; order++) {
          const matches = planned.filter(chapter => chapter.chapterOrder === order);
          if (matches.length > 1) {unique = false; break;}
          if (!matches.length) break;
          routes.push(matches[0]);
        }
        if (unique && routes.length >= minimum) add("volume_chapter_list", routes, true, `volume_chapter_list:${novelId}:${targetId}`);
      }
    }
    const range = contract.chapterRange;
    if (range) {
      const inRange = (order: number) => order >= range.from && order <= range.to;
      const planned = workspace.volumes.flatMap(item => item.chapters).filter(item => inRange(item.chapterOrder))
        .sort((a, b) => a.chapterOrder - b.chapterOrder);
      const complete = planned.length === range.to - range.from + 1 && planned.every((item, index) =>
        item.chapterOrder === range.from + index
        && (!contract.launchInput?.targetVolumeId || item.volumeId === contract.launchInput.targetVolumeId)
        && assessChapterExecutionContractShape({
          novelId,
          volumeId: item.volumeId,
          chapterId: item.id,
          chapterOrder: item.chapterOrder,
          title: item.title,
          summary: item.summary,
          purpose: item.purpose,
          exclusiveEvent: item.exclusiveEvent,
          endingState: item.endingState,
          nextChapterEntryState: item.nextChapterEntryState,
          conflictLevel: item.conflictLevel,
          revealLevel: item.revealLevel,
          targetWordCount: item.targetWordCount,
          mustAvoid: item.mustAvoid,
          payoffRefs: item.payoffRefs,
          taskSheet: item.taskSheet,
          sceneCards: item.sceneCards,
        }).canEnterExecution);
      const saved = chapters.filter(item => inRange(item.order));
      const stale = complete && (await readStaleChapterExecutionOrders(novelId, saved)).size > 0;
      if (complete && !stale) {
        add("chapter_task_sheet", planned);
        const contractFields = ["taskSheet", "sceneCards", "targetWordCount", "mustAvoid", "conflictLevel", "revealLevel"] as const;
        if (saved.length === planned.length && saved.every((item, i) => item.order === planned[i].chapterOrder
          && (!planned[i].chapterId || item.id === planned[i].chapterId)
          && contractFields.every(key => (item[key] ?? null) === (planned[i][key] ?? null)))) {
          add("chapter_execution_contract", saved.map(savedExecutionContract));
        }
      }
    }
  }
  return assets;
}
