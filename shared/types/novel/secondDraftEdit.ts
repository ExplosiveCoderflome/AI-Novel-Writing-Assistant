import { z } from "zod";
import type { UiMessage } from "../api.js";
import type { ThreeLayerChapterChangeImpactReport } from "./storyReadScope.js";

export const SECOND_DRAFT_PASS_TYPES = [
  "structure",
  "character",
  "continuity",
  "language",
  "final_reading",
] as const;

export type SecondDraftPassType = typeof SECOND_DRAFT_PASS_TYPES[number];

export const SECOND_DRAFT_PROPOSAL_STATUSES = [
  "pending",
  "handed_off",
  "modified_unverified",
  "accepted",
  "confirmed_keep",
  "rejected",
  "skipped",
  "stale",
] as const;

export type SecondDraftProposalStatus = typeof SECOND_DRAFT_PROPOSAL_STATUSES[number];

export const REVISION_ISSUE_SOURCES = [
  "second_draft_scan",
  "independent_reader",
  "focused_review",
  "director_quality_debt",
  "character_impact",
] as const;

export type RevisionIssueSource = typeof REVISION_ISSUE_SOURCES[number];

export interface RevisionIssueHandoffMeta {
  source: RevisionIssueSource;
  sourceLabel?: string;
  readerFeedback?: string | null;
  keepFacts?: string[];
  affectedChapterOrders?: number[];
  authorNote?: string | null;
  modifiedContentHash?: string | null;
}

export const secondDraftProposalModelSchema = z.object({
  pass: z.enum(SECOND_DRAFT_PASS_TYPES),
  priority: z.enum(["p0", "p1", "p2"]),
  chapterOrder: z.number().int().min(1),
  targetQuote: z.string().min(2),
  replacementText: z.string().min(1),
  reason: z.string().min(1),
  impactWarning: z.string().optional().nullable(),
  dependsOnChapterOrders: z.array(z.number().int().min(1)).max(8).default([]),
});

export const secondDraftPlanModelOutputSchema = z.object({
  summary: z.string().min(1),
  proposals: z.array(secondDraftProposalModelSchema).max(24),
});

export type SecondDraftPlanModelOutput = z.infer<typeof secondDraftPlanModelOutputSchema>;

export interface SecondDraftProposalItem {
  proposalId: string;
  pass: SecondDraftPassType;
  priority: "p0" | "p1" | "p2";
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  sourceContentHash: string;
  sourceExactContentHash?: string;
  isWholeChapterRewrite: boolean;
  targetQuote: string;
  replacementText: string;
  quoteVerified: boolean;
  quoteOccurrencesCount: number;
  reason: string;
  impactWarning?: string | null;
  impactWarningUiMessage?: UiMessage | null;
  dependsOnChapterOrders: number[];
  status: SecondDraftProposalStatus;
  /** Origin of the issue (defaults to second_draft_scan for AI-generated second-draft proposals). */
  source?: RevisionIssueSource;
  /** Unified handoff context carried across Independent Reader, Second Draft, Deep Revision, and Book Edit. */
  handoff?: RevisionIssueHandoffMeta | null;
}

export interface SecondDraftEnqueueIssueInput {
  chapterId?: string;
  chapterOrder: number;
  pass?: SecondDraftPassType;
  priority?: "p0" | "p1" | "p2";
  source: RevisionIssueSource;
  reason: string;
  targetQuote?: string | null;
  replacementText?: string | null;
  readerFeedback?: string | null;
  keepFacts?: string[];
  affectedChapterOrders?: number[];
  impactWarning?: string | null;
}

export interface SecondDraftEnqueueIssueResult {
  session: SecondDraftPendingSession;
  proposal: SecondDraftProposalItem;
  deduplicated: boolean;
}

export interface SecondDraftPlan {
  planId: string;
  novelId: string;
  summary: string;
  summaryUiMessage?: UiMessage;
  passesExecuted: SecondDraftPassType[];
  skippedPasses: SecondDraftPassType[];
  proposals: SecondDraftProposalItem[];
  rejectedUnverifiedCount: number;
  createdAt: string;
}

export interface SafeChapterRewriteCandidate {
  candidateId: string;
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  sourceContentHash: string;
  sourceExactContentHash?: string;
  previousContent: string;
  candidateContent: string;
  reason: string;
  createdAt: string;
}

export interface SecondDraftUndoEntry {
  proposalId: string;
  chapterId: string;
  chapterOrder: number;
  beforeContent: string;
  afterContent: string;
  beforeContentHash: string;
  afterContentHash: string;
  beforeExactContentHash?: string;
  afterExactContentHash?: string;
}

export interface SecondDraftUndoReceipt {
  receiptId: string;
  novelId: string;
  snapshotId: string;
  appliedAt: string;
  entries: SecondDraftUndoEntry[];
}

/** Lightweight undo-entry metadata for session listing; never includes full prose. */
export interface SecondDraftUndoReceiptSummaryEntry {
  proposalId: string;
  chapterId: string;
  chapterOrder: number;
  beforeContentHash: string;
  afterContentHash: string;
}

/**
 * Session-list receipt: enough to display and undo, without shipping
 * `beforeContent` / `afterContent` for every historical batch.
 */
export interface SecondDraftUndoReceiptSummary {
  receiptId: string;
  novelId: string;
  snapshotId: string;
  appliedAt: string;
  createdAt: string;
  chapterCount: number;
  affectedChapterOrders: number[];
  entries: SecondDraftUndoReceiptSummaryEntry[];
}

export interface SecondDraftBatchApplyResult {
  appliedIds: string[];
  skippedIds: string[];
  failedItems: Array<{ proposalId: string; chapterOrder: number; reason: string; uiMessage?: UiMessage }>;
  undoReceipt: SecondDraftUndoReceipt | null;
  impactedDownstreamChapterCounts: Record<number, number>;
  impactAnalysisDegraded?: boolean;
  warnings?: Array<{ message: string; uiMessage?: UiMessage }>;
}

export interface SecondDraftUndoResult {
  restoredProposalIds: string[];
  blockedItems: Array<{ proposalId: string; reason: string; uiMessage?: UiMessage }>;
}

/** Author-facing persisted second-draft workspace (survives refresh / restart). */
export interface SecondDraftPendingSession {
  sessionId: string;
  novelId: string;
  plan: SecondDraftPlan;
  excludedProposalIds: string[];
  proposalStatuses: Record<string, SecondDraftProposalStatus>;
  fromChapterOrder: number | null;
  toChapterOrder: number | null;
  selectedPasses: SecondDraftPassType[];
  completedPasses: SecondDraftPassType[];
  /** Suggested next pass set after the current batch was applied (multi-pass chaining). */
  nextPassHint: SecondDraftPassType[] | null;
  updatedAt: string;
}

export interface SecondDraftSessionView {
  pendingSession: SecondDraftPendingSession | null;
  undoableReceipts: SecondDraftUndoReceiptSummary[];
}

export interface SafeChapterRewritePreviewResult {
  candidate: SafeChapterRewriteCandidate;
  proposal: SecondDraftProposalItem;
  /** Read-only three-layer impact preview; never persists invalidation markers. */
  impactReport: ThreeLayerChapterChangeImpactReport | null;
}

export const SECOND_DRAFT_ISSUE_VERIFY_VERDICTS = [
  "resolved",
  "partially_addressed",
  "still_needs_revision",
  "cannot_determine",
] as const;

export type SecondDraftIssueVerifyVerdict = typeof SECOND_DRAFT_ISSUE_VERIFY_VERDICTS[number];

export const secondDraftIssueVerifyModelOutputSchema = z.object({
  verdict: z.enum(SECOND_DRAFT_ISSUE_VERIFY_VERDICTS),
  confidence: z.enum(["high", "medium", "low"]),
  summary: z.string().min(1),
  evidenceQuote: z.string().nullable().optional(),
  remainingGap: z.string().nullable().optional(),
  suggestedNextStep: z.string().min(1),
});

export type SecondDraftIssueVerifyModelOutput = z.infer<typeof secondDraftIssueVerifyModelOutputSchema>;

export interface SecondDraftIssueSemanticVerificationResult {
  proposalId: string;
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  verifiedContentHash: string;
  verifiedExactContentHash: string;
  promptVersion: string;
  provider: string;
  model: string;
  cached: boolean;
  verifiedAt: string;
  verdict: SecondDraftIssueVerifyVerdict;
  confidence: "high" | "medium" | "low";
  summary: string;
  evidenceQuote: string | null;
  evidenceQuoteVerified: boolean;
  remainingGap: string | null;
  suggestedNextStep: string;
  /** Semantic verification is strictly advisory; author always confirms final issue status. */
  advisoryOnly: true;
}
