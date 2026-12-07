import type { RunContract } from "../../../modules/director";
import { prisma } from "../../../db/prisma";
import { readOutlinePlanningState, assertOutlineReference } from "../../../modules/planning/outline/constraints";
import { OutlineOpenBookError } from "../../../modules/planning/outline/openBook";
import { MANUAL_CHAPTER_PLAN_VERSION } from "../productionKernel/manual/contract";
import { nextProseBatchRange } from "../revisions/proseReview";
import { outlineOpeningPlan } from "./plan";
export async function prepareOutlineHandoff(contract: RunContract) {
  const input = contract.launchInput!;
  const manual = contract.planVersion === MANUAL_CHAPTER_PLAN_VERSION;
  const state = await readOutlinePlanningState(prisma, contract.novelId, contract.chapterRange ?? {from: 1, to: 1});
  if (!state) {
    if (input.outlineBinding) throw new OutlineOpenBookError("OUTLINE_BINDING_INTEGRITY", "本书没有对应的大纲来源。");
    return false;
  }
  if (input.outlineBinding) await assertOutlineReference(prisma, contract.novelId, input.outlineBinding);
  if (contract.chapterRange && contract.chapterRange.from !== contract.chapterRange.to)
    throw new OutlineOpenBookError("OUTLINE_SINGLE_CHAPTER_REQUIRED", "按大纲写作每次只确认一章，请选择当前章。", 422);
  const novel = await prisma.novel.findUniqueOrThrow({where: {id: contract.novelId}, select: {estimatedChapterCount: true, worldId: true}});
  const total = novel.estimatedChapterCount ?? 0;
  if (contract.chapterRange && (contract.chapterRange.from < 1 || contract.chapterRange.to > total)) {
    throw new OutlineOpenBookError("OUTLINE_RANGE_INVALID", "章节超出确认的全书篇幅。", 422);
  }
  if (!manual && contract.chapterRange) {
    const rows = await prisma.chapter.findMany({
      where: {novelId: contract.novelId, order: {gte: 1, lte: total}},
      select: {order: true, content: true},
    });
    const next = nextProseBatchRange(rows, total, true);
    const order = contract.chapterRange.from;
    if (!next || order < next.from) {
      throw new OutlineOpenBookError("OUTLINE_CHAPTER_ALREADY_WRITTEN", "本章已有正文，请从目录打开后修改。", 422);
    }
    if (order > next.from) {
      throw new OutlineOpenBookError("OUTLINE_PREVIOUS_CHAPTER_REQUIRED", `请先完成第 ${next.from} 章并核对正文。`, 422);
    }
  }
  const targetSlot = [...state.mapping.volumes, ...(state.mapping.runtimeVolumes ?? [])].find(s => state.range.from >= s.from && state.range.from <= s.to);
  if (input.targetVolumeId && targetSlot && input.targetVolumeId !== targetSlot.volumeId) throw new OutlineOpenBookError("OUTLINE_RANGE_INVALID", "目标卷与确认的章节槽位不一致。", 422);
  input.outlineBinding = state.ref;
  const {synopsis, premise} = state.document.story;
  input.storyInput = synopsis.trim() ? synopsis : premise;
  input.estimatedChapterCount = novel.estimatedChapterCount!;
  input.worldMode = novel.worldId ? "reuse" : input.worldMode;
  if (targetSlot) input.targetVolumeId = targetSlot.volumeId;
  if (!manual) {
    contract.driver = "assisted";
    contract.planVersion = outlineOpeningPlan.version;
  }
  return true;
}
