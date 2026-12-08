import type {UiMessage} from "@ai-novel/shared/types/api";
import type {VolumeChapterPlan} from "@ai-novel/shared/types/novel";
import type {DashboardView} from "@/api/directorNext";
import type {WorkspaceBook, WorkspaceChapter} from "./model";

const labels: Record<string,string> = {story_macro:"故事规划",book_contract:"创作约定",world_skeleton:"世界设定",volume_beat_sheet:"本卷节奏",volume_chapter_list:"本卷章节路线",character_cast:"角色阵容",volume_strategy:"卷纲",chapter_task_sheet:"章节任务与场景",chapter_execution_contract:"正文执行计划",chapter_batch_closed:"本批次正文"};
const labelKeys:Record<string,string>={
  "story_macro": "directorNext:storyPlan",
  "book_contract": "directorNext:assetsWritingContract",
  "world_skeleton": "directorNext:storyWorldSetting",
  "volume_beat_sheet": "directorNext:assetsVolumeBeats",
  "volume_chapter_list": "directorNext:assetsVolumeChapterRoadmap",
  "character_cast": "directorNext:characterCast",
  "volume_strategy": "directorNext:navigationVolumeOutlines",
  "chapter_task_sheet": "directorNext:assetsChapterTasksAndScenes",
  "chapter_execution_contract": "directorNext:assetsManuscriptExecutionPlan",
  "chapter_batch_closed": "directorNext:assetsThisManuscriptBatch"
};
export interface SavedReview {
  labelUiMessage?:UiMessage; errorUiMessage?:UiMessage; noticeUiMessage?:UiMessage;
  type:string; label:string; ready:boolean; error?:string; notice?:string;
  canRegenerate?:boolean;
  runId?:string; controlVersion?:number;
  volumeId?:string;
  plan?:VolumeChapterPlan;
  plans?:VolumeChapterPlan[];
  executions?:WorkspaceBook["executionPlans"];
  chapters?:WorkspaceChapter[];
}

export function resolveReplanNavigation(view: DashboardView | null | undefined, chapterId: string | null) {
  const target = view?.replanTarget;
  return {
    target: target?.chapterId === chapterId ? target : undefined,
    clear: chapterId !== null && Boolean(view && view.mode !== "paused"),
  };
}

/** Navigation selects saved book assets, never derives a director state or authorization. */
export function resolveSavedReview(book:WorkspaceBook, params:URLSearchParams): SavedReview | null {
  const type=params.get("review");
  if (!type) return null;
  const result:SavedReview={type,label:labels[type] ?? "创作结果",ready:false, labelUiMessage:{key:Object.hasOwn(labelKeys,type)?labelKeys[type]:"directorNext:assetsWritingResult",fallback:labels[type] ?? "创作结果"}};
  const missing=()=>({...result,error:"无法定位完整的本阶段结果，请重新读取本书或返回导演台查看确认入口。",errorUiMessage:{key:"directorNext:assetsTheCompleteStageResultCouldNotBeLocated",fallback:"无法定位完整的本阶段结果，请重新读取本书或返回导演台查看确认入口。"}});
  if (book.reviewContextError) return {...result,error:book.reviewContextError};
  if (!labels[type]) return missing();
  const contexts=book.reviewContexts?.filter(row=>row.type===type) ?? [];
  if (!contexts.length) return {...result,notice:"本阶段没有待确认的结果。可从左侧目录查看已保存内容，并在导演台查看下一步。",noticeUiMessage:{key:"directorNext:assetsThisStageHasNoResultAwaitingConfirmationBrowse",fallback:"本阶段没有待确认的结果。可从左侧目录查看已保存内容，并在导演台查看下一步。"}};
  if (contexts.length!==1 || contexts[0].novelId!==book.novel.id) return missing();
  const context=contexts[0];
  result.runId=context.runId;result.controlVersion=context.controlVersion;
  if (type === "story_macro") return book.outlinePreparation?.storyMacro?.expansion && book.outlinePreparation.storyMacro.decomposition ? {...result,ready:true} : missing();
  if (type === "book_contract") return book.outlinePreparation?.hasBookContract ? {...result,ready:true} : missing();
  if (type === "world_skeleton") return book.materials.world || book.outlinePreparation?.worldMode==="skip" ? {...result,ready:true} : missing();
  if (type === "volume_beat_sheet" || type === "volume_chapter_list") {
    const volumes=book.planning?.volumes.filter(volume=>volume.id===context.volumeId) ?? [];
    if (volumes.length!==1) return missing();
    const saved=type==="volume_beat_sheet" ? book.planning?.beatSheets.some(sheet=>sheet.volumeId===context.volumeId && sheet.beats.length) : volumes[0].chapters.length;
    return saved ? {...result,ready:true,volumeId:context.volumeId} : missing();
  }
  if (type === "character_cast") return book.materials.characters.length ? {...result,ready:true} : missing();
  if (type === "volume_strategy") return book.planning?.volumes.length ? {...result,ready:true} : missing();
  const {from,to,chapterId:id,volumeId}=context;
  if (typeof from!=="number" || typeof to!=="number" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from<1 || to<from) return missing();
  if (type === "chapter_batch_closed") {
    const chapters=book.chapters.filter(row=>row.order>=from && row.order<=to).sort((a,b)=>a.order-b.order);
    if (chapters.length!==to-from+1 || chapters.some((row,index)=>row.order!==from+index || !hasText(row.content)) || chapters[0]?.id!==id) return missing();
    return {...result,ready:true,chapters};
  }
  const plans=book.planning?.volumes.filter(volume=>volume.id===volumeId).flatMap(volume=>volume.chapters.filter(plan=>plan.chapterOrder===from)) ?? [];
  if (plans.length!==1) return missing();
  if (type === "chapter_task_sheet") {
    const plan=plans[0];
    if (plan.id!==id) return missing();
    const selected:VolumeChapterPlan[] = [];
    const targets = context.chapterPlans ?? [{id:plan.id, volumeId, chapterOrder:from}];
    if (context.chapterPlans && (targets.length !== to-from+1 || targets[0]?.id !== id)) return missing();
    for (const [index,target] of targets.entries()) {
      const matches = book.planning!.volumes.filter(v => v.id === target.volumeId)
        .flatMap(v => v.chapters.filter(c => c.chapterOrder === target.chapterOrder));
      if (target.chapterOrder !== from + index || matches.length !== 1 || matches[0].id !== target.id) return missing();
      const chapter = matches[0];
      const missingFields = [!hasText(chapter.taskSheet) && "章节任务", !hasText(chapter.sceneCards) && "场景安排"].filter(Boolean);
      if (missingFields.length) return {...result,canRegenerate:true,error:`第 ${target.chapterOrder} 章缺少已保存的${missingFields.join("和")}，请在导演台处理当前阶段。`,errorUiMessage:{key:(!hasText(chapter.taskSheet) ? !hasText(chapter.sceneCards) ? "directorNext:assetsChapterIsMissingItsSavedTaskAndScene" : "directorNext:assetsChapterIsMissingItsSavedTaskHandleThe" : "directorNext:assetsChapterIsMissingItsSavedScenePlanHandle"),params:{chapterOrder:target.chapterOrder},fallback:`第 ${target.chapterOrder} 章缺少已保存的${missingFields.join("和")}，请在导演台处理当前阶段。`}};
      selected.push(chapter);
    }
    return {...result,ready:true,plan,plans:selected};
  }
  const executions = (book.executionPlans ?? []).filter(row => row.order >= from && row.order <= to).sort((a,b) => a.order-b.order);
  if (executions.length !== to-from+1 || executions[0]?.id !== id || executions.some((row,index) =>
    row.order !== from+index || !hasText(row.taskSheet) || !hasText(row.sceneCards))) return missing();
  return {...result, ready:true, executions};
}

function hasText(value:unknown):value is string {return typeof value==="string" && Boolean(value.trim());}
