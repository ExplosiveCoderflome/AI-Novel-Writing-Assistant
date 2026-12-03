import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { buildChapterPromptContract } from "../../../prompting/prompts/novel/chapterLayeredContext";
import { plannerService } from "../../../services/planner/PlannerService";
import { contextAssemblyService } from "../../../services/novel/production/ContextAssemblyService";
import { mapRuntimePlan } from "../../../services/novel/runtime/chapterContract";
import { readConfirmedPageChapter, assertPageContractSynchronized } from "../../../services/novel/volume/pageContract";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import type { ChapterContractPreview } from "@ai-novel/shared/types/director/chapterContract/preview";

/** On-demand, saved inputs only: no planning writes, generation, RAG or LLM calls. */
export async function readChapterContractPreview(novelId: string, chapterId: string): Promise<ChapterContractPreview> {
  const chapter = await prisma.chapter.findFirst({where: {novelId, id: chapterId}});
  if (!chapter) throw new AppError("章节不存在。", 404);
  const active = await readActiveManuscriptChapters(prisma, novelId);
  if (active && !active.some(item => item.id === chapterId)) throw new AppError("本章已停用。", 409);
  const [confirmedChapterContract, plan, state] = await Promise.all([
    readConfirmedPageChapter(prisma, novelId, chapterId),
    plannerService.getChapterPlan(novelId, chapterId),
    contextAssemblyService.build({novelId, chapterId, chapterOrder: chapter.order, includeCurrentChapterState: false}),
  ]);
  let needsSync = false;
  try { await assertPageContractSynchronized(prisma, novelId, chapterId, confirmedChapterContract, chapter); }
  catch (error) {
    if (!(error instanceof AppError) || error.statusCode !== 409) throw error;
    needsSync = true;
  }
  const {chapterMission, chapterBoundary} = buildChapterPromptContract({
    chapter: {...chapter, supportingContextText: ""}, plan: mapRuntimePlan(plan), confirmedChapterContract,
    chapterStateGoal: state.chapterStateGoal, protectedSecrets: state.protectedSecrets,
  });
  return {chapterId, confirmed: Boolean(confirmedChapterContract), needsSync, chapterMission, chapterBoundary};
}
