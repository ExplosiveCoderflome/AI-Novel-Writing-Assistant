import type { StoryPerspective, StoryReadBoundary } from "./storyReadScope.js";

export type EpistemicEvidenceOrigin = "prose" | "confirmed_archive" | "inferred";
export type EpistemicAwarenessStatus = "knows_truth" | "suspects" | "believes_false" | "unaware";

export interface EpistemicKnowledgeUpdate {
  perspective: StoryPerspective;
  characterId?: string;
  characterName?: string;
  effectiveChapter: number;
  status: EpistemicAwarenessStatus;
  beliefSummary: string;
  evidenceOrigin: EpistemicEvidenceOrigin;
  sourceChapterOrder?: number;
  sourceQuote?: string;
}

export interface EpistemicFactDefinition {
  factId: string;
  subject: string;
  worldTruthSummary: string;
  authorMotivation?: string;
  establishedAtChapter: number;
  updates: EpistemicKnowledgeUpdate[];
}

export interface CharacterAliasHistory {
  characterId: string;
  canonicalName: string;
  historicalNames: Array<{
    name: string;
    fromChapter: number;
    toChapter?: number | null;
  }>;
}

export interface ScopedEpistemicFactView {
  factId: string;
  subject: string;
  status: EpistemicAwarenessStatus;
  visibleSummary: string;
  evidenceOrigin: EpistemicEvidenceOrigin;
  sourceChapterOrder?: number;
  sourceQuote?: string;
}

export interface EpistemicPerspectiveView {
  novelId: string;
  asOfChapter: number;
  boundary: StoryReadBoundary;
  effectiveMaxChapterOrder: number;
  perspective: StoryPerspective;
  characterId?: string;
  characterDisplayName?: string;
  visibleFacts: ScopedEpistemicFactView[];
  blockedSecretFactIds: string[];
  aliasResolvedNames: Record<string, string>;
}

export interface ConfirmedBookUnderstanding {
  novelId: string;
  title: string;
  whatAuthorWantsToExpress: string | null;
  desiredReaderExperience: string | null;
  absoluteForbiddenRedLines: string[];
  stageScopedRedLines?: Array<{
    stageId: string;
    text: string;
  }>;
  currentStoryPosition: {
    latestWrittenChapterOrder: number;
    openConflictCount: number;
    pendingPayoffCount: number;
  };
  intentVersion: string;
  provenanceSources: string[];
  missingReasons: string[];
}
