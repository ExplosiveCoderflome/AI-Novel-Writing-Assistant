import type {
  AuthorPreferencesQuery,
  CharacterKnowledgeQuery,
  CreativeIntentQuery,
  CreativeIntentSnapshot,
  NarrativeStateQuery,
  NovelContextReader,
  StoryFactsQuery,
  WorldFactsQuery,
  WorldFactsSnapshot,
} from "@ai-novel/shared/types/novel/contextReader";
import { readCreativeIntent } from "./creativeIntentReader";
import { readStoryFacts, readWorldFacts } from "./worldAndStoryFactsReader";
import { readCharacterKnowledge, readNarrativeState } from "./characterAndNarrativeReader";
import { readAuthorPreferences } from "./authorPreferencesReader";

/**
 * Lightweight, strictly read-only unified context facade for a single novel.
 * - Zero LLM calls
 * - Zero mutable shadow copies
 * - On-demand per-domain queries (never eagerly loads the entire book)
 */
export class DefaultNovelContextReader implements NovelContextReader {
  readCreativeIntent(query: CreativeIntentQuery) {
    return readCreativeIntent(query);
  }

  readWorldFacts(query: WorldFactsQuery) {
    return readWorldFacts(query);
  }

  readStoryFacts(query: StoryFactsQuery) {
    return readStoryFacts(query);
  }

  readCharacterKnowledge(query: CharacterKnowledgeQuery) {
    return readCharacterKnowledge(query);
  }

  readNarrativeState(query: NarrativeStateQuery) {
    return readNarrativeState(query);
  }

  readAuthorPreferences(query: AuthorPreferencesQuery) {
    return readAuthorPreferences(query);
  }
}

export const novelContextReader = new DefaultNovelContextReader();

/**
 * Formats unified hard forbidden rules & world boundaries into a concise avoid
 * directive string suitable for downstream consumers (title, world, planner, writer).
 */
export function buildUnifiedAvoidanceDirective(
  intent: CreativeIntentSnapshot,
  worldFacts?: WorldFactsSnapshot | null,
  extraAvoid?: string | null,
): string {
  const parts = Array.from(new Set([
    ...intent.forbiddenRules,
    ...intent.steeringDirectives,
    ...(worldFacts?.forbiddenDirections ?? []),
    ...(worldFacts?.hasSupernaturalProhibition ? ["严禁出现超自然力量、灵异或修仙设定"] : []),
    ...(extraAvoid?.trim() ? [extraAvoid.trim()] : []),
  ]));
  return parts.join("；");
}
