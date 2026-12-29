import type { UiMessage } from "../api.js";
import type {
  CharacterKnowledgeSnapshot,
  CreativeIntentSnapshot,
  StoryFactsSnapshot,
  WorldFactsSnapshot,
} from "./contextReader.js";

export type StoryReadCompleteness = "complete" | "partial" | "incomplete";

export type StoryPerspective = "author" | "world" | "character" | "reader";
export type StoryReadBoundary = "before" | "after";

export interface StoryReadScope {
  novelId: string;
  chapterId?: string;
  asOfChapter: number;
  boundary: StoryReadBoundary;
  revisionId?: string;
  branchId?: string;
  perspective: StoryPerspective;
  characterId?: string;
  purpose?: string;
}

export interface ScopedProseChapter {
  chapterId: string;
  chapterOrder: number;
  title: string;
  content: string;
  contentHash: string;
  source: "current_manuscript" | "historical_snapshot";
  revisionId?: string;
  branchId: string;
}

export interface StaleProjectionNotice {
  kind: "chapter_summary" | "character_mind_snapshot" | "character_timeline" | "reader_memory" | "rag_chunk";
  chapterOrder?: number;
  chapterId?: string;
  reason: string;
  reasonUiMessage?: UiMessage;
  persisted?: boolean;
}

export interface StoryStateReadResult {
  scope: StoryReadScope;
  effectiveMaxChapterOrder: number;
  branchId: string;
  completeness: StoryReadCompleteness;
  missingReasons: string[];
  missingReasonUiMessages?: UiMessage[];
  blockedCategories: string[];
  sourceChapterHashes: Record<number, string>;
  staleProjections: StaleProjectionNotice[];
  proseChapters: ScopedProseChapter[];
  /** Populated ONLY for `author` perspective. Strictly undefined for `reader`, `character`, and `world`. */
  authorIntent?: CreativeIntentSnapshot;
  /** Populated ONLY for `author` and `world` perspectives. Strictly undefined for `reader`. */
  worldFacts?: WorldFactsSnapshot;
  /** Populated ONLY for `author` and `world` perspectives. Strictly undefined for `reader`. */
  storyFacts?: StoryFactsSnapshot;
  /** Populated ONLY for `author` and `character` perspectives (and isolated to `characterId` for `character`). */
  characterKnowledge?: CharacterKnowledgeSnapshot;
}

export interface ProseEvidenceLookupQuery {
  scope: StoryReadScope;
  /** Number of most-recent chapters in scope to include as full prose (budget permitting). Defaults to 2. */
  recentFullChapterCount?: number;
  /** Target search terms, entity names, or scene clues to look up in distant earlier chapters. */
  distantSceneQueries?: string[];
  /** Approximate token budget for returned prose excerpts. Defaults to 6000. */
  maxTokenBudget?: number;
  /** Whether to include confirmed structural world hard rules (ignored for `reader` perspective). */
  includeHardWorldRules?: boolean;
  /** Maximum distinct matched windows extracted per distant chapter per query. Defaults to 3. */
  maxMatchesPerChapter?: number;
  /** Optional AI-assisted semantic clue expansion using registered PromptAsset `novel.context.prose_query_expand@v1`. */
  enableSemanticExpansion?: boolean;
  provider?: string;
  model?: string;
}

export interface ProseEvidenceExcerpt {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  mode: "recent_full" | "distant_excerpt";
  matchedQuery?: string;
  matchSource?: "literal" | "semantic_expansion";
  startOffset: number;
  endOffset: number;
  text: string;
  sourceContentHash: string;
  truncated: boolean;
  truncationReason?: string;
  estimatedTokens: number;
}

export interface ProseEvidenceLookupResult {
  scope: StoryReadScope;
  effectiveMaxChapterOrder: number;
  completeness: StoryReadCompleteness;
  missingReasons: string[];
  missingReasonUiMessages?: UiMessage[];
  totalEstimatedTokens: number;
  excerpts: ProseEvidenceExcerpt[];
  confirmedHardWorldRules: string[];
  blockedCategories: string[];
  expandedQueries?: string[];
}

export type ImpactCertainty = "high" | "medium" | "low";

export interface ChangeImpactInvalidationItem {
  artifactKind: "chapter_summary" | "character_mind_snapshot" | "character_timeline" | "reader_memory" | "rag_chunk";
  chapterOrder: number;
  chapterId?: string;
  reason: string;
  reasonUiMessage?: UiMessage;
}

export interface ChangeImpactFactualConflict {
  chapterOrder: number;
  chapterId: string;
  chapterTitle: string;
  matchedTerm: string;
  sourceQuote: string;
  startOffset: number;
  endOffset: number;
  reason: string;
  reasonUiMessage?: UiMessage;
  certainty: ImpactCertainty;
  suggestedAction: string;
  suggestedActionUiMessage?: UiMessage;
}

export interface ChangeImpactMotivationCandidate {
  chapterOrder: number;
  chapterId: string;
  chapterTitle: string;
  relatedCharacters: string[];
  reason: string;
  reasonUiMessage?: UiMessage;
  certainty: ImpactCertainty;
  assessmentSource?: "literal_candidate" | "ai_causal_review";
  suggestedAction?: string;
  status: "needs_review";
  authorDecisionRequired: true;
}

export interface ThreeLayerChapterChangeImpactReport {
  novelId: string;
  sourceChapterId: string;
  sourceChapterOrder: number;
  previousContentHash: string;
  nextContentHash: string;
  changeKind: "edit" | "delete" | "reorder" | "rename" | "undo";
  scannedDownstreamChapterCount: number;
  unchangedDownstreamChapterCount: number;
  layer1Invalidation: ChangeImpactInvalidationItem[];
  layer2FactualConflicts: ChangeImpactFactualConflict[];
  layer3MotivationReview: ChangeImpactMotivationCandidate[];
  notes: string[];
  noteUiMessages?: UiMessage[];
  persistedInvalidationCount?: number;
}
