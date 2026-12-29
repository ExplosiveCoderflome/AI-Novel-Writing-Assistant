import type { UiMessage } from "../api.js";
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

export interface BookUnderstandingDomainAdoption {
  domain: "creative_intent" | "world_facts" | "narrative_state";
  completeness: "complete" | "partial" | "missing";
  asOfChapter: number | null;
  adoptedSummary: string | null;
  sourceTables: string[];
  missingReasons: string[];
  missingReasonUiMessages?: UiMessage[];
}

export interface ConfirmedBookUnderstanding {
  novelId: string;
  title: string;
  asOfChapter?: number | null;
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
  missingReasonUiMessages?: UiMessage[];
  adoptedDomains?: BookUnderstandingDomainAdoption[];
}

export interface BookGoalChangedField {
  field: "endingDirection" | "coreConflict" | "forbiddenDirections" | "styleTone";
  before: string | null;
  after: string | null;
}

export interface BookGoalAffectedChapterPreview {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  impactKind: "new_forbidden_violation_candidate" | "goal_alignment_review" | "payoff_realignment";
  matchedTerms: string[];
  reason: string;
  reasonUiMessage: UiMessage;
  authorDecisionRequired: true;
}

export interface BookGoalAffectedPayoffPreview {
  id: string;
  title: string;
  setupChapterOrder: number | null;
  reason: string;
  reasonUiMessage: UiMessage;
}

export interface BookGoalChangeImpactPreview {
  novelId: string;
  changedFields: BookGoalChangedField[];
  writtenChapterCount: number;
  latestWrittenChapterOrder: number;
  affectedWrittenChapters: BookGoalAffectedChapterPreview[];
  affectedWrittenChapterCount: number;
  affectedWrittenChaptersTruncated: boolean;
  affectedPayoffs: BookGoalAffectedPayoffPreview[];
  openConflictCount: number;
  impactSummary: string;
  impactSummaryUiMessage: UiMessage;
  notes: string[];
  noteUiMessages: UiMessage[];
}
