import type { ConfirmedAuthorPreferenceRule } from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../db/prisma";
import {
  AUTHOR_PREFERENCE_DECISION_CATEGORY,
  formatAuthorPreferenceRuleForPrompt,
  resolveEffectiveAuthorPreferencesFromRows,
} from "./AuthorPersonalizationService";
import { deriveChapterSceneTags } from "./chapterSceneTags";

const SCOPE_PRIORITY: Record<ConfirmedAuthorPreferenceRule["scope"], number> = {
  once: 5,
  scene: 4,
  character: 3,
  book: 2,
  author_long_term: 1,
};

function parseCharacterAliases(aliasesJson: string | null | undefined): string[] {
  if (!aliasesJson?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(aliasesJson);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim())
      : [];
  } catch {
    return [];
  }
}

/** Characters named in this chapter's saved prose. Absent characters stay out of the preference match. */
function characterIdsMentionedInProse(
  content: string,
  characters: ReadonlyArray<{ id: string; name: string; aliasesJson: string | null }>,
): string[] {
  const text = content.toLocaleLowerCase("zh-Hans-CN");
  return characters
    .filter((character) => {
      const names = [character.name, ...parseCharacterAliases(character.aliasesJson)]
        .map((name) => name.trim().toLocaleLowerCase("zh-Hans-CN"))
        .filter((name) => name.length > 0);
      return names.some((name) => text.includes(name));
    })
    .map((character) => character.id);
}

/**
 * Resolves author preferences for a second-draft plan.
 * Each readable chapter contributes only the rules that match its order, scene cards,
 * and characters named in that chapter's prose. Narrow rules keep their scope label
 * so a multi-chapter plan does not treat them as book-wide.
 */
export async function resolveSecondDraftAuthorPreferenceLines(input: {
  novelId: string;
  chapters: ReadonlyArray<{
    order: number;
    content: string | null;
    sceneCards?: string | null;
    targetWordCount?: number | null;
  }>;
}): Promise<string[]> {
  if (input.chapters.length === 0) return [];

  const [rows, characters] = await Promise.all([
    prisma.creativeDecision.findMany({
      where: { novelId: input.novelId, category: AUTHOR_PREFERENCE_DECISION_CATEGORY },
      orderBy: { createdAt: "desc" },
    }),
    prisma.character.findMany({
      where: { novelId: input.novelId },
      select: { id: true, name: true, aliasesJson: true },
    }),
  ]);
  const characterNames = new Map(characters.map((character) => [character.id, character.name]));
  const matched = new Map<string, ConfirmedAuthorPreferenceRule>();

  for (const chapter of input.chapters) {
    const resolved = resolveEffectiveAuthorPreferencesFromRows(rows, {
      novelId: input.novelId,
      chapterOrder: chapter.order,
      characterIds: characterIdsMentionedInProse(chapter.content ?? "", characters),
      sceneTags: deriveChapterSceneTags(chapter.sceneCards, chapter.targetWordCount),
    });
    for (const rule of resolved.effectiveRules) matched.set(rule.id, rule);
  }

  return [...matched.values()]
    .sort((left, right) => SCOPE_PRIORITY[right.scope] - SCOPE_PRIORITY[left.scope])
    .map((rule) => {
      const line = formatAuthorPreferenceRuleForPrompt(rule, { characterNames });
      return rule.scope === "once" && rule.chapterOrder != null
        ? `${line}（仅限第 ${rule.chapterOrder} 章）`
        : line;
    });
}
