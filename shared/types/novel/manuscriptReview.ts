import { z } from "zod";
import type { UiMessage } from "../api.js";

export const MANUSCRIPT_REVIEW_TASK_KINDS = [
  "final_review",
  "focused_review",
  "full_book_checkup",
] as const;
export type ManuscriptReviewTaskKind = (typeof MANUSCRIPT_REVIEW_TASK_KINDS)[number];

export const MANUSCRIPT_REVIEW_TASK_STATUSES = [
  "queued",
  "running",
  "paused",
  "completed",
  "insufficient_evidence",
  "failed",
  "cancelled",
] as const;
export type ManuscriptReviewTaskStatus = (typeof MANUSCRIPT_REVIEW_TASK_STATUSES)[number];

export const MANUSCRIPT_REVIEW_CHAPTER_STATUSES = [
  "pending",
  "running",
  "checked",
  "insufficient_evidence",
  "failed",
  "stale",
  "uncovered",
] as const;
export type ManuscriptReviewChapterStatus = (typeof MANUSCRIPT_REVIEW_CHAPTER_STATUSES)[number];

export const CHECKUP_DIMENSIONS = [
  "character_motivation_voice",
  "time_and_space",
  "setting_and_resources",
  "foreshadowing_and_promises",
  "pacing_and_ending_payoff",
] as const;
export type CheckupDimension = (typeof CHECKUP_DIMENSIONS)[number];

export const REVIEW_ITEM_DISPOSITIONS = [
  "open",
  "kept",
  "discussed",
  "handed_off",
  "candidate_generated",
] as const;
export type ReviewItemDisposition = (typeof REVIEW_ITEM_DISPOSITIONS)[number];

export const REVIEW_SEVERITIES = ["low", "medium", "high"] as const;
export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];

export const focusedReviewPlanSchema = z.object({
  objective: z.string().trim().min(1).max(600),
  reviewMode: z.enum(["single_chapter", "cross_chapter"]).optional(),
  targets: z.array(z.string().trim().min(1).max(160)).max(12),
  chapterRange: z.object({
    fromOrder: z.number().int().min(1),
    toOrder: z.number().int().min(1),
    rationale: z.string().trim().min(1).max(400),
  }),
  comparisonMethod: z.string().trim().min(1).max(600),
  requiredEvidence: z.array(z.string().trim().min(1).max(200)).max(10),
  estimatedCalls: z.number().int().min(0),
  estimatedTokens: z.number().int().min(0),
  uncertainties: z.array(z.string().trim().min(1).max(300)).max(8),
  needsClarification: z.boolean(),
  clarificationQuestions: z.array(z.string().trim().min(1).max(300)).max(4),
  focusDimensions: z.array(z.string().trim().min(1).max(80)).max(8),
});
export type FocusedReviewPlan = z.infer<typeof focusedReviewPlanSchema>;

export interface ReviewCoverageSummary {
  totalChapters: number;
  targetChapters: number;
  checkedCount: number;
  uncoveredCount: number;
  insufficientEvidenceCount: number;
  failedCount: number;
  staleCount: number;
  pendingCount: number;
  reusedCount: number;
  completionRatio: number;
}

export interface ReviewEvidenceAnchor {
  chapterId?: string;
  chapterOrder: number;
  paragraph: number;
  quote: string;
  verified: boolean;
  note: string;
  rejectionReason?: string;
  rejectionReasonUiMessage?: UiMessage | null;
}

export interface FocusedChapterObservation {
  paragraph: number;
  quote: string;
  verified: boolean;
  observation: string;
  dimension: string;
  groupKey: string;
  severity: ReviewSeverity;
  characterNames: string[];
  suggestion: string;
  rejectionReason?: string;
  rejectionReasonUiMessage?: UiMessage | null;
}

export interface FocusedChapterResultPayload {
  kind: "focused_review";
  evidenceStatus: "matched" | "no_relevant_signal" | "insufficient_evidence";
  summary: string;
  observations: FocusedChapterObservation[];
  insufficientReason?: string;
  insufficientReasonUiMessage?: UiMessage | null;
}

export interface CheckupChapterSignalItem {
  dimension: CheckupDimension;
  paragraph: number;
  quote: string;
  verified: boolean;
  signal: string;
  severity: ReviewSeverity;
  characterNames: string[];
  crossChapterTag?: string;
  suggestion: string;
  rejectionReason?: string;
  rejectionReasonUiMessage?: UiMessage | null;
}

export interface CheckupChapterResultPayload {
  kind: "full_book_checkup";
  evidenceStatus: "matched" | "no_relevant_signal" | "insufficient_evidence";
  summary: string;
  signals: CheckupChapterSignalItem[];
  insufficientReason?: string;
  insufficientReasonUiMessage?: UiMessage | null;
}

export interface FinalReviewChapterResultPayload {
  kind: "final_review";
  findings: Array<{
    paragraph: number;
    quote: string;
    problem: string;
    advice: string;
    category?: "continuity" | "character" | "pacing" | "repetition" | "payoff" | "style" | "other";
    characterNames?: string[];
    crossChapterTag?: string;
  }>;
}

export type ManuscriptReviewChapterResultPayload =
  | FocusedChapterResultPayload
  | CheckupChapterResultPayload
  | FinalReviewChapterResultPayload;

export interface FocusedReviewGroup {
  groupId: string;
  title: string;
  summary: string;
  severity: ReviewSeverity;
  impact: string;
  editScope: string;
  chapterOrders: number[];
  evidences: ReviewEvidenceAnchor[];
  recommendedAction: string;
}

export interface FocusedReviewSummaryReport {
  kind: "focused_review";
  outcome?: "conclusive" | "partial_evidence" | "insufficient_evidence";
  conclusion: string;
  conclusionUiMessage?: UiMessage | null;
  coverageNote: string;
  coverageNoteUiMessage?: UiMessage | null;
  groups: FocusedReviewGroup[];
  checkedChapterOrders: number[];
  uncoveredChapterOrders: number[];
  insufficientChapterOrders: number[];
  failedChapterOrders: number[];
  staleChapterOrders: number[];
  synthesizedAt: string;
}

export interface FullBookCheckupDimensionReport {
  dimension: CheckupDimension;
  status: "healthy" | "watch" | "attention" | "insufficient_evidence";
  summary: string;
  summaryUiMessage?: UiMessage | null;
  issueCount: number;
  chapterOrders: number[];
}

export interface FullBookCheckupPriorityItem {
  priorityId: string;
  rank: 1 | 2 | 3;
  dimension: CheckupDimension;
  title: string;
  impact: string;
  editScope: string;
  chapterOrders: number[];
  evidences: ReviewEvidenceAnchor[];
  suggestedDirection: string;
  handoffPrompt: string;
}

export interface FullBookCheckupReport {
  kind: "full_book_checkup";
  outcome?: "conclusive" | "partial_evidence" | "insufficient_evidence";
  overallHealthSummary: string;
  overallHealthSummaryUiMessage?: UiMessage | null;
  coverageNote: string;
  coverageNoteUiMessage?: UiMessage | null;
  dimensions: FullBookCheckupDimensionReport[];
  topPriorities: FullBookCheckupPriorityItem[];
  checkedChapterOrders: number[];
  uncoveredChapterOrders: number[];
  insufficientChapterOrders: number[];
  failedChapterOrders: number[];
  staleChapterOrders: number[];
  synthesizedAt: string;
}

export type ManuscriptReviewSummaryReport =
  | FocusedReviewSummaryReport
  | FullBookCheckupReport;

export interface ReviewItemDispositionEntry {
  status: ReviewItemDisposition;
  note?: string;
  updatedAt: string;
}

export interface ManuscriptReviewTaskChapterView {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  sourceHash: string;
  currentSourceHash: string;
  cacheKey: string;
  status: ManuscriptReviewChapterStatus;
  isStale: boolean;
  reusedFromTaskId: string | null;
  attemptCount: number;
  errorMessage: string | null;
  errorMessageUiMessage?: UiMessage | null;
  checkedAt: string | null;
  result: ManuscriptReviewChapterResultPayload | null;
}

export interface ManuscriptReviewTaskView {
  id: string;
  novelId: string;
  kind: ManuscriptReviewTaskKind;
  status: ManuscriptReviewTaskStatus;
  sourcePage: "final_review" | "reader" | "studio";
  manuscriptVersion: string;
  planFingerprint: string;
  modelKey: string;
  userRequest: string | null;
  plan: FocusedReviewPlan | null;
  coverage: ReviewCoverageSummary;
  chapters: ManuscriptReviewTaskChapterView[];
  focusedSummary: FocusedReviewSummaryReport | null;
  checkupReport: FullBookCheckupReport | null;
  dispositions: Record<string, ReviewItemDispositionEntry>;
  pendingManualRecovery: boolean;
  pauseReason: string | null;
  lastError: string | null;
  lastErrorUiMessage?: UiMessage | null;
  runEpoch: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ReviewCandidatePreviewResult {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  paragraph: number;
  originalText: string;
  candidateText: string;
  rationale: string;
  preservedConstraints: string[];
}
