import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import { parseJsonStringArray } from "../../novelP0Utils";

function normalizeRuntimeName(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function resolveChapterResourceCharacterIds(input: {
  plan: { participantsJson?: string | null } | null | undefined;
  characters: Array<{ id: string; name: string; aliasesJson?: string }>;
}): string[] {
  const participantNames = new Set(
    parseJsonStringArray(input.plan?.participantsJson ?? null).map(normalizeRuntimeName).filter(Boolean),
  );
  if (participantNames.size === 0) {
    return [];
  }
  const index = createCharacterNameIndex(input.characters);
  return [...new Set([...participantNames].flatMap(name => {
    const character = index.get(name);
    return character ? [character.id] : [];
  }))];
}
