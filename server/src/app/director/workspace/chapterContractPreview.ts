import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { buildChapterPromptContract } from "../../../prompting/prompts/novel/chapterLayeredContext";
import { plannerService } from "../../../services/planner/PlannerService";
import { contextAssemblyService } from "../../../services/novel/production/ContextAssemblyService";
import { createHash } from "node:crypto";
import { resolveNovelWritingLanguage } from "../../../prompting/execution/writingLanguage";
import { presentSavedTaskSheet } from "../../../services/novel/runtime/chapterContract";
import { mapRuntimePlan } from "../../../services/novel/runtime/chapterContract";
import { readPageChapterSource, assertPageContractSynchronized } from "../../../services/novel/volume/pageContract";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import type { ChapterContractPreview } from "@ai-novel/shared/types/director/chapterContract/preview";

/** On-demand, saved inputs only: no planning writes, generation, RAG or LLM calls. */
export async function readChapterContractPreview(novelId: string, chapterId: string): Promise<ChapterContractPreview> {
  const chapter = await prisma.chapter.findFirst({where: {novelId, id: chapterId}});
  if (!chapter) throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
  const active = await readActiveManuscriptChapters(prisma, novelId);
  if (active && !active.some(item => item.id === chapterId)) throw new AppError("本章已停用。", 409, { uiMessage: { key: "serviceErrors:thisChapterIsDisabled" } });
  const [source, plan, state, language, issues, conflicts] = await Promise.all([
    readPageChapterSource(prisma, novelId, chapterId),
    plannerService.getChapterPlan(novelId, chapterId),
    contextAssemblyService.build({novelId, chapterId, chapterOrder: chapter.order, includeCurrentChapterState: false}),
    resolveNovelWritingLanguage({novelId}),
    prisma.auditIssue.findMany({where:{report:{novelId}},select:{auditType:true,code:true,description:true},orderBy:{createdAt:"desc"},take:100}),
    prisma.openConflict.findMany({where:{novelId},select:{title:true,summary:true,conflictType:true,sourceType:true},orderBy:{updatedAt:"desc"},take:100}),
  ]);
  const confirmedChapterContract = source?.confirmed ? source.plan : null;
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
  const current = await prisma.volumePlanVersion.findFirst({where:{novelId,status:"active"},orderBy:{version:"desc"},select:{id:true,contentJson:true}});
  if (source && (current?.id !== source.versionId || current.contentJson !== source.versionContent)) throw new AppError("章节规划已变化，请重新打开本章查看。",409, { uiMessage: { key: "serviceErrors:theChapterPlanChangedReopenTheChapter" } });
  const contractRevision = createHash("sha256").update(JSON.stringify([source?.versionId,source?.versionContent,chapter.updatedAt,plan?.updatedAt])).digest("hex");
  const taskSheetPresentation = presentSavedTaskSheet(source?.plan.taskSheet ?? chapter.taskSheet ?? "", {language:language ?? "zh-CN",issues,conflicts,sceneCards:source?.plan.sceneCards ?? chapter.sceneCards});
  return {chapterId, confirmed: Boolean(confirmedChapterContract), needsSync, chapterMission, chapterBoundary, contractRevision, taskSheetPresentation};
}
