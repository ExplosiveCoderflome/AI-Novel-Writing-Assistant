import { z } from "zod";
import type { UiMessage } from "../api.js";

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
  "accepted",
  "rejected",
  "skipped",
  "stale",
] as const;

export type SecondDraftProposalStatus = typeof SECOND_DRAFT_PROPOSAL_STATUSES[number];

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
}

export interface SecondDraftUndoReceipt {
  receiptId: string;
  novelId: string;
  snapshotId: string;
  appliedAt: string;
  entries: SecondDraftUndoEntry[];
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
