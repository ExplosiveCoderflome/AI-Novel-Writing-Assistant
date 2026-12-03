import type { CharacterRenameOccurrence, CharacterRenameSelection } from "@ai-novel/shared/types/characters/rename";

const identityKeys = /(?:^id$|Ids?$|^version$|hash$|fingerprint$|requestKey$|^evidence|^sourceRefs)/i;
const commonNameRisk = new Set(["白露", "江南", "明月", "清风", "春雨", "秋水", "白雪", "朝阳", "平安", "希望", "未来", "无名", "长生", "山河"]);

export interface ReplacementInput {
  oldName: string;
  newName: string;
  otherNames: string[];
  ambiguousName: boolean;
  newNameExists: boolean;
}

export function nameOccurrences(value: string, input: ReplacementInput, json = false): CharacterRenameOccurrence[] {
  const result: CharacterRenameOccurrence[] = [];
  function scan(text: string, path?: Array<string | number>) {
    let start = text.indexOf(input.oldName);
    while (start >= 0) {
      const end = start + input.oldName.length;
      const longerName = input.otherNames.some(name => {
        if (name === input.oldName || !name.includes(input.oldName)) return false;
        let at = text.indexOf(name);
        while (at >= 0) {
          if (at <= start && at + name.length >= end) return true;
          at = text.indexOf(name, at + name.length);
        }
        return false;
      });
      const reason = longerName ? "旧名位于另一位角色的完整姓名中。"
        : input.ambiguousName || commonNameRisk.has(input.oldName) ? "旧名可能同时用作普通词，请核对上下文。"
        : input.newNameExists ? "新名在本书已有文本中出现，请核对是否指向其他对象。" : undefined;
      const reasonUiMessage = reason ? {key: longerName ? "characterRename:reasonLongerName"
        : input.ambiguousName || commonNameRisk.has(input.oldName) ? "characterRename:reasonCommonWord"
        : "characterRename:reasonExistingName", fallback: reason} : undefined;
      result.push({id: String(result.length), start, end, path,
        context: text.slice(Math.max(0, start - 45), Math.min(text.length, end + 45)), ambiguous: !!reason, reason, reasonUiMessage});
      start = text.indexOf(input.oldName, end);
    }
  }
  function visit(node: unknown, path: Array<string | number>) {
    if (typeof node === "string") scan(node, path);
    else if (Array.isArray(node)) node.forEach((item, index) => visit(item, [...path, index]));
    else if (node && typeof node === "object") {
      for (const [key, item] of Object.entries(node)) if (!identityKeys.test(key)) visit(item, [...path, key]);
    }
  }
  if (json) {
    try { visit(JSON.parse(value), []); } catch { return []; }
  } else scan(value);
  return result;
}

export function selectedOccurrences(item: {id: string; category: string; chapterId: string | null; occurrencesJson: string},
  selection: CharacterRenameSelection): CharacterRenameOccurrence[] {
  if (selection.excludedCategories.includes(item.category) || selection.excludedItemIds.includes(item.id)
    || (item.chapterId && selection.excludedChapterIds.includes(item.chapterId))) return [];
  const included = new Set(selection.includedAmbiguousIds);
  return (JSON.parse(item.occurrencesJson) as CharacterRenameOccurrence[])
    .filter(match => !match.ambiguous || included.has(`${item.id}:${match.id}`));
}

export function replaceOccurrences(before: string, newName: string, matches: CharacterRenameOccurrence[]): string {
  if (!matches.length) return before;
  function replace(text: string, occurrences: CharacterRenameOccurrence[]) {
    return [...occurrences].sort((a, b) => b.start - a.start).reduce((current, item) =>
      current.slice(0, item.start) + newName + current.slice(item.end), text);
  }
  if (matches[0].path === undefined) return replace(before, matches);
  const document = JSON.parse(before);
  const groups = new Map<string, CharacterRenameOccurrence[]>();
  for (const match of matches) {
    const key = JSON.stringify(match.path);
    groups.set(key, [...(groups.get(key) ?? []), match]);
  }
  let result = document;
  for (const occurrences of groups.values()) {
    const path = occurrences[0].path!;
    if (!path.length) { result = replace(result, occurrences); continue; }
    let parent = result;
    for (const key of path.slice(0, -1)) parent = parent[key];
    const key = path.at(-1)!;
    parent[key] = replace(parent[key], occurrences);
  }
  return JSON.stringify(result);
}
