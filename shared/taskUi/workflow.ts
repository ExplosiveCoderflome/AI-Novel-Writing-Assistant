import type {UiMessage} from "../types/api.js";
import type {NovelWorkflowCheckpoint,NovelWorkflowStage} from "../types/novelWorkflow.js";
import type {TaskDisplayPair} from "./catalog.js";

const stages={
  project_setup:["项目设定","Project setup"],
  creation_intent:["理解创作想法","Understanding the writing idea"],
  short_story_plan:["规划短篇","Short story planning"],
  short_story_draft:["生成完整作品","Writing the complete story"],
  short_story_review:["全篇审校","Full story review"],
  auto_director:["AI 自动导演","AI Director"],
  story_macro:["故事宏观规划","Overall story planning"],
  world_setup:["世界观准备","World preparation"],
  character_setup:["角色准备","Character preparation"],
  volume_strategy:["卷战略 / 卷骨架","Volume strategy and structure"],
  structured_outline:["节奏 / 拆章","Pacing and chapter planning"],
  chapter_execution:["章节执行","Chapter writing"],
  quality_repair:["质量修复","Quality revision"],
} as const satisfies Record<NovelWorkflowStage,TaskDisplayPair>;

const checkpointStatus={
  candidate_selection_required:["等待确认书级方向","Waiting for book direction confirmation"],
  book_contract_ready:["Book Contract 已就绪","Book Contract ready"],
  character_setup_required:["角色准备待审核","Character preparation awaiting review"],
  volume_strategy_ready:["卷战略待审核","Volume strategy awaiting review"],
  production_experience_required:["已可开写，等待选择生产方式","Ready to write; choose a writing workspace"],
  chapter_batch_ready:["已准备章节可进入执行","Prepared chapters ready for writing"],
  step_review_required:["当前步骤待检查","Current step awaiting review"],
  replan_required:["等待处理重规划","Waiting for replanning"],
  workflow_completed:["自动导演已完成","AI Director completed"],
} as const satisfies Record<NovelWorkflowCheckpoint,TaskDisplayPair>;

const checkpointReason={
  candidate_selection_required:["需要先确认书级方向，自动导演才能继续推进后续主链。","Confirm the book direction on the source page so AI Director can continue planning."],
  book_contract_ready:["Book Contract 已生成，需先确认核心承诺后再继续后续规划。","Review the Book Contract and confirm its core promises on the source page to continue planning."],
  character_setup_required:["角色准备已生成，需先审核角色阵容后再继续推进。","Review the prepared cast on the source page to continue."],
  volume_strategy_ready:["卷战略与卷骨架已就绪，需先确认卷级推进方案后再继续。","Review the volume strategy and structure on the source page to continue."],
  production_experience_required:["自动导演已完成正文生产前的准备，需要选择简易创作或专业创作。","Choose Simple Writing or Professional Writing on the source page to begin writing chapters."],
  chapter_batch_ready:["章节范围的拆章与执行资源已经准备好，可以进入章节执行或继续自动执行当前范围。","The chapter plan and writing resources are ready. Open chapter writing or continue automatic writing on the source page."],
  step_review_required:["当前导演步骤已生成，检查或确认后才能继续下一个步骤。","Review or confirm this director step on the source page to continue to the next step."],
  replan_required:["审计结果要求先处理重规划，后续章节才能继续推进。","Review the required replanning on the source page before continuing with later chapters."],
  workflow_completed:["默认主流程已跑通，你可以直接进入章节执行继续写作。","The main planning workflow is complete. Open chapter writing to continue your novel."],
} as const satisfies Record<NovelWorkflowCheckpoint,TaskDisplayPair>;

const copy={
  "status.manual":["等待手动恢复","Waiting for manual recovery"],
  "status.recovering":["自动导演恢复中","AI Director recovering"],
  "status.waiting":["等待继续小说主流程","Waiting to continue the novel workflow"],
  "status.running":["自动导演进行中","AI Director in progress"],
  "status.queued":["自动导演排队中","AI Director queued"],
  "status.failed":["自动导演执行失败","AI Director failed"],
  "status.cancelled":["自动导演已取消","AI Director cancelled"],
  "status.completed":["自动导演已完成","AI Director completed"],
  "status.workflowCompleted":["小说主流程已完成","Novel workflow completed"],
  "status.running.custom":["{{stage}}进行中","{{stage}} in progress"],
  "status.recovering.custom":["{{stage}}恢复中","{{stage}} recovering"],
  "reason.manual":["服务重启后任务已暂停，等待手动恢复。","The task paused after a service restart. Return to the source page to resume it."],
  "reason.recovering":["自动导演任务正在从服务重启中恢复。","AI Director is recovering after a service restart."],
  "reason.queued":["任务已进入队列，正在等待工作线程和模型资源可用。","The task is queued, waiting for processing and model resources."],
  "reason.waiting":["当前流程已停在安全检查点，处理完当前阶段后才能继续。","The workflow is at a safe checkpoint. Review the current stage on its source page to continue."],
  "reason.failed":["当前阶段执行失败，建议从最近检查点恢复。","This stage failed. Return to the source page to resume from the latest checkpoint."],
  "reason.cancelled":["任务已取消，如仍需继续，可从最近检查点恢复。","The task was cancelled. Resume from the latest checkpoint on its source page when needed."],
  "action.direction":["继续确认书级方向","Continue confirming the book direction"],
  "action.contract":["查看 Book Contract","View Book Contract"],
  "action.characters":["去审核角色准备","Review character preparation"],
  "action.volume":["查看卷战略","View volume strategy"],
  "action.replan":["处理重规划","Review replanning"],
  "action.chapters":["进入章节执行","Open chapter writing"],
  "action.workflow":["继续小说主流程","Continue the novel workflow"],
  "action.recover":["从最近检查点恢复","Resume from the latest checkpoint"],
  "action.progress":["查看当前进度","View current progress"],
  "action.prepared":["进入已准备章节","Open prepared chapters"],
  "action.director":["打开小说导演台","Open the novel director workspace"],
  "opening.stage":["开书准备","Book setup"],
  "opening.confirmed":["开书方向已确认","Book direction confirmed"],
  "badge.failed":["自动导演失败","AI Director failed"],
  "label.director":["自动导演","AI Director"],
  "checkpoint.replan":["等待重规划","Waiting for replanning"],
  "description.resume":["推荐继续：{{action}}","Suggested next step: {{action}}"],
  "description.next":["下一步：{{action}}","Next step: {{action}}"],
} as const satisfies Record<string,TaskDisplayPair>;

// A saved custom scope label is opaque content. Only the explicit default is translated here.
const scopedCopy={
  "status.prepared":["{{scope}}已可进入章节执行","{{scope}} ready for chapter writing","Chapters 1–10 ready for chapter writing"],
  "status.running":["{{scope}}自动执行中","Automatic writing in progress: {{scope}}","Automatic writing in progress: chapters 1–10"],
  "status.paused":["{{scope}}自动执行已暂停","Automatic writing paused: {{scope}}","Automatic writing paused: chapters 1–10"],
  "status.cancelled":["{{scope}}自动执行已取消","Automatic writing cancelled: {{scope}}","Automatic writing cancelled: chapters 1–10"],
  "action.continue":["继续自动执行{{scope}}","Continue automatic writing: {{scope}}","Continue automatic writing: chapters 1–10"],
  "reason.prepared":["{{scope}}细化已准备完成，你可以进入章节执行，或继续让系统自动执行{{scope}}。","The plan for {{scope}} is ready. Open chapter writing or continue automatic writing for {{scope}} on the source page.","The plan for chapters 1–10 is ready. Open chapter writing or continue automatic writing on the source page."],
  "reason.interrupted":["{{scope}}自动执行在批量阶段中断了，建议从最近健康阶段继续恢复。","Automatic writing for {{scope}} was interrupted. Resume from the latest healthy stage on the source page.","Automatic writing for chapters 1–10 was interrupted. Resume from the latest healthy stage on the source page."],
  "reason.cancelled":["{{scope}}自动执行已取消，如需继续可从最近健康阶段恢复。","Automatic writing for {{scope}} was cancelled. Resume from the latest healthy stage on the source page when needed.","Automatic writing for chapters 1–10 was cancelled. Resume from the latest healthy stage on the source page when needed."],
  "description.running":["AI 正在后台继续执行{{scope}}，当前进度 {{progress, number}}%。","AI is writing {{scope}} in the background. Progress: {{progress, number}}%.","AI is writing chapters 1–10 in the background. Progress: {{progress, number}}%."],
  "description.paused":["{{scope}}自动执行在批量阶段暂停了，建议先查看任务，再决定是否继续自动执行。","Automatic writing for {{scope}} paused. Review the record, then return to the source page to continue when ready.","Automatic writing for chapters 1–10 paused. Review the record, then return to the source page to continue when ready."],
} as const;

export type WorkflowCopyKey=keyof typeof copy;
export type WorkflowScopeCopyKey=keyof typeof scopedCopy;

export function getWorkflowUiMessage(key:WorkflowCopyKey,params?:UiMessage["params"]):UiMessage {
  return {key:`taskMetadata:workflow.${key}`,...(params?{params}:{})};
}

export function getWorkflowCheckpointUiMessage(field:"displayStatus"|"blockingReason",checkpoint:string):UiMessage|undefined {
  return Object.hasOwn(checkpointStatus,checkpoint)?{key:`taskMetadata:workflow.checkpoint.${field}.${checkpoint}`}:undefined;
}

export function getWorkflowStageUiMessage(stage:string|null|undefined):UiMessage|undefined {
  return stage&&Object.hasOwn(stages,stage)?{key:`taskMetadata:workflow.stage.${stage}`}:undefined;
}

export function getWorkflowStageStatusUiMessage(phase:"running"|"recovering",label:string,stage?:UiMessage):UiMessage {
  const identity=stage?.key.replace(/^taskMetadata:workflow\.stage\./,"");
  return identity&&Object.hasOwn(stages,identity)
    ?{key:`taskMetadata:workflow.status.${phase}.${identity}`}
    :{key:`taskMetadata:workflow.status.${phase}.custom`,params:{stage:label}};
}

export function getWorkflowScopeUiMessage(key:WorkflowScopeCopyKey,scopeLabel?:string|null,params?:UiMessage["params"]):UiMessage {
  const scope=scopeLabel?.trim();
  return {key:`taskMetadata:workflow.scope.${key}.${scope?"custom":"default"}`,...(scope||params?{params:{...params,...(scope?{scope}:{})}}:{})};
}

function resources(locale:0|1):Record<string,string> {
  const result:Record<string,string>={};
  for(const [key,pair]of Object.entries(copy))result[`workflow.${key}`]=pair[locale];
  for(const [field,entries]of [["displayStatus",checkpointStatus],["blockingReason",checkpointReason]] as const)
    for(const [key,pair]of Object.entries(entries))result[`workflow.checkpoint.${field}.${key}`]=pair[locale];
  for(const [key,pair]of Object.entries(stages)){
    result[`workflow.stage.${key}`]=pair[locale];
    result[`workflow.status.running.${key}`]=locale===0?`${pair[0]}进行中`:`${pair[1]} in progress`;
    result[`workflow.status.recovering.${key}`]=locale===0?`${pair[0]}恢复中`:`${pair[1]} recovering`;
  }
  for(const [key,[zh,en,defaultEn]]of Object.entries(scopedCopy)){
    result[`workflow.scope.${key}.custom`]=locale===0?zh:en;
    result[`workflow.scope.${key}.default`]=locale===0?zh.replaceAll("{{scope}}","第 1-10 章"):defaultEn;
  }
  return result;
}

export const workflowMetadataResources={"zh-CN":resources(0),en:resources(1)};
