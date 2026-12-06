import type {Prisma} from "@prisma/client";
import {normalizeWritingLanguage, type VolumePlan, type VolumePlanDocument} from "@ai-novel/shared/types/novel";
import type {StoryMacroPlanService} from "../../storyMacro/StoryMacroPlanService";
import type {VolumeGenerateOptions,VolumeGenerationNovel,VolumeWorkspace} from "../volumeModels";
import {getBeatSheet} from "../volumeGenerationHelpers";
import {formatActiveSteeringDirectivesForPrompt,readBookSteeringDirectives} from "../../steering/bookSteeringDirectives";
export async function prepareChapterDetailPrompt(params:{document:VolumePlanDocument;novel:VolumeGenerationNovel;workspace:VolumeWorkspace;
  storyMacroPlan:Awaited<ReturnType<StoryMacroPlanService["getPlan"]>>|null;options:VolumeGenerateOptions;
  targetVolume:VolumePlan;targetChapter:VolumePlan["chapters"][number];detailMode:"purpose"|"boundary"|"task_sheet";
  db:Pick<Prisma.TransactionClient,"chapter"|"chapterSummary">}) {
  const {document,novel,workspace,storyMacroPlan,options,targetVolume,targetChapter,detailMode,db}=params;
  const [previous, directives] = await Promise.all([
    detailMode === "task_sheet" && targetChapter.chapterOrder > 1 ? db.chapter.findFirst({
      where: {novelId: document.novelId, order: {lt: targetChapter.chapterOrder}, content: {not: null}},
      orderBy: {order: "desc"}, select: {id: true, order: true, title: true, content: true},
    }) : Promise.resolve(null),
    readBookSteeringDirectives(document.novelId),
  ]);
  const previousSummary = previous?.content?.trim() ? await db.chapterSummary.findFirst({
    where: {novelId: document.novelId, chapterId: previous.id}, orderBy: {updatedAt: "desc"}, select: {summary: true},
  }) : null;
  const previousChapterResult = previous?.content?.trim() ? {
    chapterOrder: previous.order, title: previous.title, summary: previousSummary?.summary ?? "",
    tail: previous.content.slice(-800), content: previous.content,
  } : null;
  const steeringBlock = formatActiveSteeringDirectivesForPrompt(
    directives,
    normalizeWritingLanguage(novel.writingLanguage),
  );
  const mergedGuidance = [options.guidance?.trim(), steeringBlock].filter(Boolean).join("\n\n") || undefined;
  return {
    novel,
    workspace,
    storyMacroPlan,
    strategyPlan: document.strategyPlan,
    targetVolume,
    targetBeatSheet: getBeatSheet(document, targetVolume.id),
    targetChapter,
    previousChapterResult,
    guidance: mergedGuidance,
    detailMode,
  };
}
