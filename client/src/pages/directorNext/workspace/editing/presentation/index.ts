import {i18n, localizeMessage} from "@/i18n";
import type {ZodIssue} from "zod";
import {validationIssueUiMessage} from "@ai-novel/shared/types/validation/index";
import {sceneFields,sceneFieldKey,type chapterReviewForm,type SceneField} from "@ai-novel/shared/types/director/chapterReview/discussion";
const chapterKeys={
  "taskSheet": "chapterTaskLabel",
  "targetWordCount": "targetWordCountLabel",
  "mustAvoid": "avoidLabel"
} as const;
const sceneKeys={
  "title": "sceneTitleLabel",
  "purpose": "sceneGoalLabel",
  "entryState": "entryStateLabel",
  "exitState": "exitStateLabel",
  "resistance": "resistanceLabel",
  "turn": "turnLabel",
  "emotionalShift": "emotionalShift",
  "readerValue": "readerTakeaway",
  "targetWordCount": "sceneWordCountLabel"
} as const;
const assetKeys={
  "personality": "discussionPersonality",
  "storyFunction": "discussionStoryFunction",
  "currentGoal": "discussionCurrentGoal",
  "summary": "discussionVolumeSummary",
  "mainPromise": "discussionReaderPromise",
  "climax": "discussionVolumeClimax",
  "nextVolumeHook": "discussionNextVolumeHook"
} as const;
export function chapterFieldLabel(field:keyof typeof chapterKeys): string {return i18n.t(chapterKeys[field],{ns:"directorNext"});}
export const sceneFieldLabels={} as Record<SceneField,string>;
for(const field of sceneFields)Object.defineProperty(sceneFieldLabels,field,{enumerable:true,get:()=>i18n.t(sceneKeys[field],{ns:"directorNext"})});
export const reviewFieldLabels:Record<string,string>={};
for(const [field,key]of Object.entries(assetKeys))Object.defineProperty(reviewFieldLabels,field,{enumerable:true,get:()=>i18n.t(key,{ns:"directorNext"})});
/** Rebuild only display labels; the frozen form fields and base revision stay intact. */
export function chapterReviewLabels(form:ReturnType<typeof chapterReviewForm>):Record<string,string>{
 const labels={...form.labels};
 for(const field of Object.keys(chapterKeys) as (keyof typeof chapterKeys)[])labels[field]=chapterFieldLabel(field);
 for(const[index,scene]of(form.scenePlan?.scenes??[]).entries())for(const field of sceneFields)labels[sceneFieldKey(scene.key,field)]=i18n.t("proseScene",{ns:"directorNext",value1:index+1,value2:sceneFieldLabels[field]});
 return labels;
}

export function chapterDraftError(order: number, issue?: ZodIssue): Error {
 const detail = issue && validationIssueUiMessage(issue);
 const error = new Error();
 Object.defineProperty(error, "message", {configurable: true, get: () => i18n.t("proseChapter", {
  ns: "directorNext", order, detail: detail ? localizeMessage(detail) : i18n.t("proseCheckTheTaskScenesAndCharacterCounts", {ns: "directorNext"}),
 })});
 return error;
}
