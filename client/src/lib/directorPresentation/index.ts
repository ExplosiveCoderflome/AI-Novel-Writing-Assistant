import type {UiMessage} from "@ai-novel/shared/types/api";
import type {DirectorPresentation,DirectorDisplayTextField} from "@ai-novel/shared/types/directorRuntime";
import {localizeMessage} from "../../i18n/index.ts";
export { presentDirectorIssueEntry, presentDirectorIssuePreset, presentDirectorIssueAction, presentDirectorIssueCategory } from "./policyLabels.ts";

type DirectorTextRecord=DirectorPresentation&Partial<Record<DirectorDisplayTextField,string|null>>;

export function presentDirectorField(record:DirectorTextRecord|null|undefined,field:DirectorDisplayTextField):string|null|undefined {
  const value=record?.[field];
  return typeof value==="string"?localizeMessage(record?.uiMessages?.[field],value):value;
}

export function presentDirectorLabel(record:{label:string;labelUiMessage?:UiMessage}):string {
  return localizeMessage(record.labelUiMessage,record.label);
}

export {ideaConstellationCategoryLabels,candidateFieldLabels,candidateProposalStatusLabels,correctionPresetLabel} from "./openingLabels.ts";
