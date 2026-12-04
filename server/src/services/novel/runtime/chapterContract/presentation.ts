import { parseChapterScenePlan } from "@ai-novel/shared/types/chapterLengthControl";

interface Issue {auditType:string;code:string;description:string}
interface Conflict {title:string;summary:string;conflictType:string;sourceType:string}
/** Read-only projection of known metadata. The saved text, approval hash and prompt remain untouched. */
export function presentSavedTaskSheet(originalText: string, input: {
  language: "zh-CN" | "en"; issues: Issue[]; conflicts: Conflict[]; sceneCards?:string|null;
}) {
  const replacements = new Map<string,string>();
  const candidates = new Map<string, Set<string>>();
  const add = (key:string, value:string) => { if (!key || !value.trim()) return; const values=candidates.get(key) ?? new Set<string>(); values.add(value.trim()); candidates.set(key, values); };
  for (const issue of input.issues) {
    if (issue.code.trim() && issue.description.trim()) add(`${issue.auditType}/${issue.code}`, issue.description.trim());
  }
  const zh = input.language !== "en";
  for (const conflict of input.conflicts) {
    if (zh && conflict.sourceType === "state_diff" && conflict.conflictType === "character_goal_shift" && conflict.title.endsWith(" goal changed")) {
      replacements.set(conflict.title, `${conflict.title.slice(0,-13)}的目标变化需交代原因`);
    }
  }
  // A reused code may describe different chapters. Never guess which description applies.
  for (const [key, values] of candidates) if (values.size === 1) replacements.set(key, [...values][0]);
  if (zh) {
    for (const [key,label] of Object.entries({taskSheet:"任务说明",entryState:"入场状态",exitState:"离场状态",mustAdvance:"必须推进内容",mustAvoid:"禁止事项",doNotCross:"不可越界事项",endingState:"结尾状态",nextChapterEntryState:"下一章入口"})) replacements.set(key,label);
    const scenes = parseChapterScenePlan(input.sceneCards)?.scenes ?? [];
    for (const scene of scenes) if (scene.key && scene.title) replacements.set(scene.key,scene.title);
  }
  // Match known identifier boundaries; do not classify or discard arbitrary prose or English proper names.
  const keys=[...replacements.keys()].filter(key=>key && replacements.get(key)!==key).sort((a,b)=>b.length-a.length);
  if (!keys.length) return {originalText,text:originalText};
  const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const pattern=new RegExp(`(?<![\\p{L}\\p{N}_])(?:${keys.map(escape).join("|")})(?![\\p{L}\\p{N}_])`,"gu");
  return {originalText,text:originalText.replace(pattern,key=>replacements.get(key) ?? key)};
}
