import type { ZodIssue } from "zod";
import type { UiMessage } from "../api.js";

const messages = {
  "validation:characterRename.singleLine": "姓名须为单行文字。",
  "validation:characterProfile.name": "姓名须为 1–80 字的单行文字。",
  "validation:characterProfile.role": "请填写角色身份。",
  "validation:characterProfile.fieldLength": "每项角色资料最多 12000 字。",
  "validation:characterProfile.fieldChange": "请为每个字段提交一次实际修改。",
  "validation:chapterPlan.scenes": "请填写 3～8 个完整场景，每个场景都需要标题、目标、入场状态、离场状态和有效字数。",
  "validation:chapterPlan.sceneMinimum": "章节目标字数不能少于场景数量。",
  "validation:chapterPlan.minimumLength": "章节目标字数至少为 200 字。",
  "validation:chapterPlan.avoid": "请写明本章需要避免的内容。",
  "validation:chapterPlan.duplicateChapter": "每章只能提交一次修改。",
  "validation:chapterPlan.noChanges": "请选择要保存的章节修改。",
  "validation:chapterPlan.sceneTotal": "场景字数有修改，请核对各场景字数之和与章节目标字数。",
  "validation:manuscript.importSourceExclusive": "请选择 TXT 或 Markdown 原稿或粘贴全文，不能同时提交。",
} as const;

export function customValidationMessage(key: keyof typeof messages) {
  return {key, fallback: messages[key]};
}

export function customValidationRefinement(key: keyof typeof messages) {
  return {message: messages[key], params: {uiMessageKey: key}};
}

/** Only the issue identity supplied by a known refinement can enter the public message. */
export function customIssueUiMessage(issue: ZodIssue): UiMessage {
  const key: unknown = issue.code === "custom" ? issue.params?.uiMessageKey : undefined;
  return {key: typeof key === "string" && Object.hasOwn(messages, key) ? key : "", fallback: issue.message};
}
