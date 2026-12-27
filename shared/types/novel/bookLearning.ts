import type { UiMessage } from "../api.js";
import type { AuthorPreferenceDimension, AuthorPreferenceScope } from "./authorPersonalization.js";

export const COMPARATIVE_STUDY_DIMENSIONS = [
  "opening_conflict",
  "character_entrance",
  "information_density",
  "payoff_timing",
] as const;
export type ComparativeStudyDimension = (typeof COMPARATIVE_STUDY_DIMENSIONS)[number];

export const COMPARATIVE_SOURCE_TYPES = [
  "knowledge_document",
  "book_analysis",
  "novel",
] as const;
export type ComparativeSourceType = (typeof COMPARATIVE_SOURCE_TYPES)[number];

export const BOOK_LEARNING_SESSION_TYPES = [
  "comparative_study",
  "post_revision_recheck",
] as const;
export type BookLearningSessionType = (typeof BOOK_LEARNING_SESSION_TYPES)[number];

export const BOOK_LEARNING_SESSION_STATUSES = [
  "running",
  "completed",
  "cancelled",
  "failed",
] as const;
export type BookLearningSessionStatus = (typeof BOOK_LEARNING_SESSION_STATUSES)[number];

export const RETROSPECTIVE_OUTCOMES = [
  "improved",
  "mixed",
  "unchanged",
  "reverted",
] as const;
export type RetrospectiveOutcome = (typeof RETROSPECTIVE_OUTCOMES)[number];

export interface ComparativeSourceOption {
  sourceType: ComparativeSourceType;
  sourceRefId: string;
  title: string;
  chapterCount: number;
  subtitle?: string;
  subtitleUiMessage?: UiMessage;
}

export interface ComparativeIsolationAudit {
  referenceSourceType: ComparativeSourceType;
  referenceSourceId: string;
  referenceReadChapterOrders: number[];
  targetReadChapterOrders: number[];
  maxChapterOrderRead: number;
  laterChaptersAccessed: boolean;
  copiedSpanWarnings: string[];
  referenceEntityOverlapWarnings: string[];
}

export interface ComparativeDimensionAnalysis {
  dimension: ComparativeStudyDimension;
  referenceApproach: string;
  targetApproach: string;
  reasonForDifference: string;
  applicableConditions: string[];
  suggestedAdjustment: string;
}

export interface SuggestedLearningLesson {
  lessonId: string;
  dimension: AuthorPreferenceDimension;
  title: string;
  ruleStatement: string;
  scope: AuthorPreferenceScope;
  rationale: string;
}

export interface ComparativeStudyResult {
  summary: string;
  dimensions: ComparativeDimensionAnalysis[];
  doNotCopyGuardrails: string[];
  suggestedLessons: SuggestedLearningLesson[];
  isolationAudit: ComparativeIsolationAudit;
}

export interface PostRevisionRecheckItem {
  itemId: string;
  title: string;
  detail: string;
  chapterOrder: number;
  beforeQuote?: string;
  beforeQuoteVerified?: boolean;
  afterQuote?: string;
  afterQuoteVerified?: boolean;
  uncertaintyReason?: string;
}

export interface PostRevisionRecheckResult {
  originalQuestion: string;
  modelKey: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  overallVerdict: string;
  improvedItems: PostRevisionRecheckItem[];
  unresolvedItems: PostRevisionRecheckItem[];
  indeterminateItems: PostRevisionRecheckItem[];
  newRisks: string[];
  suggestedLessons: SuggestedLearningLesson[];
}

export interface LearningRetrospectiveLesson {
  lessonId: string;
  dimension: AuthorPreferenceDimension;
  title: string;
  ruleStatement: string;
  scope: AuthorPreferenceScope;
  selected: boolean;
  promotedRuleId: string | null;
}

export interface BookLearningSessionView {
  id: string;
  novelId: string;
  sessionType: BookLearningSessionType;
  status: BookLearningSessionStatus;
  sourceType: ComparativeSourceType | null;
  sourceRefId: string | null;
  sourceTitle: string | null;
  fromChapterOrder: number;
  toChapterOrder: number;
  modelKey: string;
  question: string;
  result: ComparativeStudyResult | PostRevisionRecheckResult | null;
  errorMessage?: string | null;
  errorUiMessage?: UiMessage | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookLearningRetrospectiveRecord {
  id: string;
  novelId: string;
  sessionId: string | null;
  chapterOrder: number | null;
  keptWhat: string;
  whyChanged: string;
  outcome: RetrospectiveOutcome;
  outcomeSummary: string;
  lessons: LearningRetrospectiveLesson[];
  promotedRuleIds: string[];
  createdAt: string;
  updatedAt: string;
}
