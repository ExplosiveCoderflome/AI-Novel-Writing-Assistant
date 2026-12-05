import type {UiMessage} from "../types/api.js";
import type {TaskKind,TaskStatus,UnifiedTaskStep,TaskUiMessages} from "../types/task.js";
import {taskSteps,recoveryCopy,recoveryZhDisplayOverrides} from "./catalog.js";
import {workflowMetadataResources} from "./workflow.js";
export {getWorkflowUiMessage,getWorkflowCheckpointUiMessage,getWorkflowStageUiMessage,getWorkflowStageStatusUiMessage,getWorkflowScopeUiMessage} from "./workflow.js";
export type {WorkflowCopyKey,WorkflowScopeCopyKey} from "./workflow.js";

export type TaskStepDefinition=Pick<UnifiedTaskStep,"key"|"label"|"labelUiMessage">;

export function getTaskStepDefinitions(kind:keyof typeof taskSteps):ReadonlyArray<TaskStepDefinition> {
  return taskSteps[kind].map(([key,label])=>({key,label,labelUiMessage:{key:`taskMetadata:step.${kind}.${key}`}}));
}

function recoveryKey(kind:TaskKind,status:TaskStatus):keyof typeof recoveryCopy {
  if(status==="failed")return Object.hasOwn(recoveryCopy,"failed."+kind)?"failed."+kind as keyof typeof recoveryCopy:"failed.image_generation";
  if(status==="waiting_approval")return kind==="novel_workflow"?"approval.novel_workflow":"approval.general";
  if(status==="running")return "running";
  if(status==="queued")return kind==="knowledge_document"?"queued.knowledge_document":kind==="style_extraction"?"queued.style_extraction":"queued.general";
  if(status==="cancelled")return kind==="knowledge_document"?"cancelled.knowledge_document":kind==="novel_workflow"?"cancelled.novel_workflow":kind==="style_extraction"?"cancelled.style_extraction":"cancelled.general";
  return "none";
}

/** Legacy readable text is independent of the client's selected display language. */
export function buildTaskRecoveryHint(kind:TaskKind,status:TaskStatus):string {
  return recoveryCopy[recoveryKey(kind,status)][0];
}

export function getTaskRecoveryHintUiMessage(kind:TaskKind,status:TaskStatus):UiMessage {
  return {key:"taskMetadata:recovery."+recoveryKey(kind,status)};
}

export function getTaskRecordUiMessages(kind:TaskKind,status:TaskStatus,stage?:string|null):TaskUiMessages {
  const definitions=Object.hasOwn(taskSteps,kind)?taskSteps[kind as keyof typeof taskSteps]:undefined;
  const knownStage=definitions?.some(([key])=>key===stage);
  return {
    recoveryHint:getTaskRecoveryHintUiMessage(kind,status),
    ...(knownStage?{currentStage:{key:`taskMetadata:step.${kind}.${stage}`}}:{}),
  };
}

function resources(locale:0|1):Record<string,string> {
  const result:Record<string,string>={...workflowMetadataResources[locale===0?"zh-CN":"en"]};
  for(const [kind,steps]of Object.entries(taskSteps))for(const [key,zh,en]of steps)result[`step.${kind}.${key}`]=locale===0?zh:en;
  for(const [key,pair]of Object.entries(recoveryCopy))result["recovery."+key]=locale===0?(recoveryZhDisplayOverrides[key as keyof typeof recoveryCopy]??pair[0]):pair[1];
  return result;
}

export const taskMetadataResources={"zh-CN":resources(0),en:resources(1)};
