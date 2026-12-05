import type {TaskPresentation,TaskTextField} from "@ai-novel/shared/types/task";
import {localizeMessage} from "../../i18n/index.ts";

type TaskDisplayRecord=TaskPresentation&Partial<Record<TaskTextField,string|null>>;

/** Resolve explicit display metadata; never use the result for workflow decisions. */
export function presentTaskField(task:TaskDisplayRecord,field:TaskTextField):string|null|undefined {
  const value=task[field];
  return typeof value==="string"?localizeMessage(task.uiMessages?.[field],value):value;
}
