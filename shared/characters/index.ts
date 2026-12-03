export interface CharacterIdentity {
  id: string;
  name: string;
  aliasesJson?: string | null;
  aliases?: readonly string[];
}

export function normalizeCharacterName(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, "").toLowerCase();
}

export function characterAliases(character: Pick<CharacterIdentity, "aliases" | "aliasesJson">): string[] {
  let stored: unknown = [];
  try { stored = JSON.parse(character.aliasesJson || "[]"); } catch { /* Older rows may have no aliases. */ }
  return [...new Set([...(character.aliases ?? []), ...(Array.isArray(stored) ? stored : [])]
    .filter((name): name is string => typeof name === "string" && !!name.trim()).map(name => name.trim()))];
}

export function createCharacterNameIndex<T extends CharacterIdentity>(characters: readonly T[]) {
  const byId = new Map(characters.map(character => [character.id, character]));
  const byName = new Map<string, Set<string>>();
  for (const character of characters) {
    for (const name of [character.name, ...characterAliases(character)]) {
      const key = normalizeCharacterName(name);
      if (!key) continue;
      const ids = byName.get(key) ?? new Set<string>();
      ids.add(character.id);
      byName.set(key, ids);
    }
  }
  function get(name: string | null | undefined): T | undefined {
    const matches = byName.get(normalizeCharacterName(name));
    return matches?.size === 1 ? byId.get(matches.values().next().value!) : undefined;
  }
  return {
    get,
    has: (name: string | null | undefined) => !!get(name),
    resolve(input: {id?: string | null; name?: string | null}): {character?: T; ambiguous: boolean} {
      const name = normalizeCharacterName(input.name);
      if (input.id?.trim()) {
        const character = byId.get(input.id.trim());
        return {character: character && (!name || byName.get(name)?.has(character.id)) ? character : undefined, ambiguous: false};
      }
      return {character: get(input.name), ambiguous: (byName.get(name)?.size ?? 0) > 1};
    },
  };
}

export interface ChapterNameChange {
  before: string;
  after: string;
  effectiveFromChapterOrder: number;
  revision: number;
}

/** Resolves the author's explicit chapter-bound name history, including rewrites of earlier chapters. */
export function characterNameAtChapter(currentName: string, chapterOrder: number, changes: readonly ChapterNameChange[]): string {
  const ordered = [...changes].sort((a, b) => a.effectiveFromChapterOrder - b.effectiveFromChapterOrder || a.revision - b.revision);
  if (!ordered.length) return currentName;
  return ordered.filter(change => change.effectiveFromChapterOrder <= chapterOrder).at(-1)?.after ?? ordered[0].before;
}
