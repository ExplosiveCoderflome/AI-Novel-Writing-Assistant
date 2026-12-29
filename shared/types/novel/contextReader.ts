import type { UiMessage } from "../api.js";

export type NovelContextDomain =
  | "creative_intent"
  | "world_facts"
  | "story_facts"
  | "character_knowledge"
  | "narrative_state"
  | "author_preferences";

export type NovelContextCompleteness = "complete" | "partial" | "missing";

export type CreativeConstraintTier = "hard" | "mission" | "optional";

export interface TieredCreativeConstraint {
  id: string;
  tier: CreativeConstraintTier;
  source: string;
  text: string;
  scope?: "book" | "volume" | "chapter" | "scene" | "character";
  authority?: "author_confirmed" | "prose_occurred" | "planned" | "default_template" | "model_inferred";
  confirmed?: boolean;
  expiresAtChapter?: number | null;
}

export interface NovelContextSourceRef {
  table: string;
  id: string;
  version?: string | number | null;
  chapterOrder?: number | null;
  authority: "author_confirmed" | "prose_occurred" | "planned" | "model_inferred";
}

export interface NovelContextReadResult<T> {
  novelId: string;
  domain: NovelContextDomain;
  version: string;
  effectiveScope: {
    asOfChapter: number | null;
    volumeOrder?: number | null;
    characterId?: string | null;
    perspective?: "author" | "world" | "character" | "reader";
    crossBookAuthorized?: boolean;
  };
  completeness: NovelContextCompleteness;
  missingReasons: string[];
  missingReasonUiMessages?: UiMessage[];
  sources: NovelContextSourceRef[];
  data: T;
}

export interface CreativeIntentQuery {
  novelId: string;
  volumeOrder?: number | null;
  chapterOrder?: number | null;
  chapterOrders?: number[] | null;
}

export interface CreativeIntentSnapshot {
  title: string;
  description: string | null;
  writingLanguage: string;
  genreName: string | null;
  genreDescription: string | null;
  styleTone: string | null;
  competingFeel: string | null;
  sellingPoint: string | null;
  first30ChapterPromise: string | null;
  readingPromise: string | null;
  coreConflict: string | null;
  endingDirection: string | null;
  narrativePov: string | null;
  platformLabel: string | null;
  forbiddenRules: string[];
  stageScopedRedLines?: Array<{
    stageId: string;
    text: string;
  }>;
  steeringDirectives: string[];
  volumeScopedRules: string[];
  tieredConstraints: TieredCreativeConstraint[];
  allowQuietScenes: boolean;
}

export interface WorldFactsQuery {
  novelId: string;
}

export interface WorldProhibitionEntry {
  source: "book_goal" | "world_taboo" | "world_forbidden_combination";
  text: string;
}

export interface WorldFactsSnapshot {
  worldId: string | null;
  name: string | null;
  worldType: string | null;
  geography: string | null;
  factions: string | null;
  powerSystem: string | null;
  rules: string[];
  forbiddenDirections: string[];
  structuredProhibitions?: WorldProhibitionEntry[];
}

export interface StoryFactsQuery {
  novelId: string;
  asOfChapter?: number | null;
  includePlannedExpectations?: boolean;
}

export interface StoryFactRecord {
  id: string;
  chapterOrder: number | null;
  category: string;
  text: string;
  authority: "prose_occurred" | "author_confirmed";
}

export interface StoryResourceRecord {
  id: string;
  name: string;
  status: string;
  holderName: string | null;
  summary: string;
  introducedChapterOrder?: number | null;
  lastTouchedChapterOrder: number | null;
  historicalGap?: boolean;
  mutatedAfterCutoff?: boolean;
  historicalStateSource?: "live" | "unchanged_since_cutoff" | "reconstructed_from_events" | "historical_gap";
  historicalGapReason?: string;
  historicalGapUiMessage?: UiMessage;
}

export interface StoryFactsSnapshot {
  asOfChapter: number | null;
  occurredFacts: StoryFactRecord[];
  confirmedSummaries: Array<{
    chapterId: string;
    chapterOrder: number;
    summary: string;
  }>;
  resources: StoryResourceRecord[];
  timelineEvents: Array<{
    id: string;
    chapterOrder: number;
    summary: string;
  }>;
}

export interface CharacterKnowledgeQuery {
  novelId: string;
  characterId?: string | null;
  asOfChapter?: number | null;
  includeOtherCharacterSecrets?: false;
}

export interface CharacterKnowledgeEntry {
  characterId: string;
  name: string;
  aliases: string[];
  role: string;
  currentState: string | null;
  currentGoal: string | null;
  knownEvents: Array<{
    chapterOrder: number;
    summary: string;
  }>;
  mindBeliefs: Array<{
    chapterOrder: number;
    summary: string;
  }>;
  relations: Array<{
    targetCharacterId: string;
    targetName: string;
    relationType: string;
    summary: string | null;
  }>;
  prohibitions: string[];
  historicalGap?: boolean;
  historicalGapFields?: Array<"currentState" | "currentGoal" | "relations" | "mindBeliefs">;
  historicalGapUiMessages?: UiMessage[];
}

export interface CharacterKnowledgeSnapshot {
  asOfChapter: number | null;
  scopedCharacterId: string | null;
  characters: CharacterKnowledgeEntry[];
  isolatedOtherSecrets: boolean;
}

export interface NarrativeStateQuery {
  novelId: string;
  asOfChapter?: number | null;
}

export interface NarrativeStateSnapshot {
  asOfChapter: number | null;
  openConflicts: Array<{
    id: string;
    title: string;
    summary: string;
    severity: string;
    status: string;
    introducedChapterOrder?: number | null;
    resolvedChapterOrder?: number | null;
    resolvedAfterCutoff?: boolean;
  }>;
  payoffs: {
    planned: Array<{ id: string; title: string; ledgerKey: string; setupChapterOrder: number | null; historicalGap?: boolean }>;
    surfaced: Array<{ id: string; title: string; ledgerKey: string; setupChapterOrder: number | null; historicalGap?: boolean }>;
    paidOff: Array<{ id: string; title: string; ledgerKey: string; payoffChapterOrder: number | null; historicalGap?: boolean }>;
    overdue: Array<{ id: string; title: string; ledgerKey: string; setupChapterOrder: number | null; historicalGap?: boolean }>;
  };
  timelineHooks: Array<{
    id: string;
    summary: string;
    status: string;
    introducedChapterOrder: number | null;
  }>;
  qualityDebts: Array<{
    id: string;
    chapterOrder: number;
    code: string;
    action: string;
  }>;
}

export interface AuthorPreferencesQuery {
  novelId: string;
  chapterOrder?: number | null;
  /** Scene-scoped preferences apply only when one of these names their scene. */
  sceneTag?: string;
  sceneTags?: string[];
  allowCrossBook?: boolean;
}

export interface AuthorPreferencesSnapshot {
  bookScopedOnly: boolean;
  styleFeedbackPairs: Array<{
    aiPattern: string;
    preferred: string;
    note: string | null;
    scope: "book";
  }>;
  confirmedDecisions: Array<{
    id: string;
    category: string;
    content: string;
    importance: string;
    scope: "book" | "chapter";
  }>;
  activeStyleProfileNames: string[];
}

export interface NovelContextReader {
  readCreativeIntent(query: CreativeIntentQuery): Promise<NovelContextReadResult<CreativeIntentSnapshot>>;
  readWorldFacts(query: WorldFactsQuery): Promise<NovelContextReadResult<WorldFactsSnapshot>>;
  readStoryFacts(query: StoryFactsQuery): Promise<NovelContextReadResult<StoryFactsSnapshot>>;
  readCharacterKnowledge(query: CharacterKnowledgeQuery): Promise<NovelContextReadResult<CharacterKnowledgeSnapshot>>;
  readNarrativeState(query: NarrativeStateQuery): Promise<NovelContextReadResult<NarrativeStateSnapshot>>;
  readAuthorPreferences(query: AuthorPreferencesQuery): Promise<NovelContextReadResult<AuthorPreferencesSnapshot>>;
}
