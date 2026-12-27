import { z } from "zod";

export const reviewVersion = z.string().regex(/^[a-f0-9]{64}$/);
export const finalFindingCategory = z.enum([
  "continuity",
  "character",
  "pacing",
  "repetition",
  "payoff",
  "style",
  "other",
]);
export type FinalFindingCategory = z.infer<typeof finalFindingCategory>;
export const finalFinding = z
  .object({
    paragraph: z.number().int().positive(),
    quote: z.string().trim().min(1).max(600),
    problem: z.string().trim().min(1).max(1200),
    advice: z.string().trim().min(1).max(1200),
    category: finalFindingCategory.optional(),
    characterNames: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
    crossChapterTag: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export const chapterInspection = z.object({ findings: z.array(finalFinding).max(12) }).strict();
export type FinalFinding = z.infer<typeof finalFinding>;
export interface FinalChapter {
  id: string;
  order: number;
  title: string;
  content: string;
  sourceHash: string;
  findings: FinalFinding[] | null;
}
import type { UiMessage } from "../../api.js";

export type FinalDeliveryIssueSeverity = "blocking" | "advisory";

export type FinalDeliveryIssueActionKind =
  | "open_director"
  | "retry_sync"
  | "open_chapter"
  | "export_saved_draft"
  | "start_final_review"
  | "reconfirm_manuscript";

export interface FinalDeliveryIssue {
  code: string;
  severity: FinalDeliveryIssueSeverity;
  title: string;
  detail: string;
  impact: string;
  affectedChapterOrders: number[];
  nextStep: string;
  actionKind?: FinalDeliveryIssueActionKind;
  titleUiMessage?: UiMessage;
  detailUiMessage?: UiMessage;
  impactUiMessage?: UiMessage;
  nextStepUiMessage?: UiMessage;
}

export interface FinalDeliveryChapterScope {
  plannedCount: number;
  savedCount: number;
  pendingOrganizationCount: number;
  pendingReviewCount: number;
  exportableCount: number;
  exportableOrderRange: { from: number; to: number } | null;
  missingOrders: number[];
  emptyOrders: number[];
  duplicateOrders: number[];
}

export interface FinalDeliveryChapterManifestItem {
  chapterId: string;
  order: number;
  title: string;
  wordCount: number;
  hasProse: boolean;
  syncStatus: "synced" | "pending" | "failed" | "none";
  reviewStatus: "clear" | "has_findings" | "unchecked" | "quality_debt" | "replan_required";
  includedInExport: boolean;
  findingCount: number;
  isDirtySinceLastApproval: boolean;
}

export type FinalApprovalStaleReason =
  | "epoch_changed"
  | "book_metadata_changed"
  | "chapter_content_edited"
  | "chapter_structure_changed"
  | "inspection_context_changed";

export interface FinalApprovalStaleChapter {
  chapterId: string;
  order: number;
  title: string;
  changeKind:
    | "manual_edit"
    | "revision_or_rewrite"
    | "restored_snapshot"
    | "title_or_order_changed"
    | "added"
    | "removed";
  needsReinspection: boolean;
}

export interface FinalApprovalState {
  status: "never_confirmed" | "confirmed" | "outdated";
  confirmedVersion: string | null;
  previousConfirmedVersion: string | null;
  currentManuscriptVersion: string | null;
  approvedAt: string | null;
  staleReasons: FinalApprovalStaleReason[];
  changedChapters: FinalApprovalStaleChapter[];
  chaptersNeedingReinspection: number[];
}

export interface FinalDeliverySummary {
  canDeliver: boolean;
  canStartFinalReview: boolean;
  chapterScope: FinalDeliveryChapterScope;
  blockingErrors: FinalDeliveryIssue[];
  advisories: FinalDeliveryIssue[];
  savedOutcome: {
    savedChapterCount: number;
    totalWordCount: number;
    latestSavedAt: string | null;
    canExportSavedDraftBackup: boolean;
  };
  inspectionScope: {
    totalChapters: number;
    inspectedChapters: number;
    uninspectedChapters: number;
    totalFindings: number;
    chaptersWithFindings: number;
    promptVersion: string;
    manuscriptVersion: string | null;
  };
  approvalState: FinalApprovalState;
  chapterManifest: FinalDeliveryChapterManifestItem[];
}

export interface FinalReview {
  version: string;
  confirmedVersion: string | null;
  chapters: FinalChapter[];
  deliverySummary?: FinalDeliverySummary;
  approvalState?: FinalApprovalState;
}
export const finalApproval = z
  .object({
    version: reviewVersion,
    edits: z
      .array(z.object({ chapterId: z.string().min(1), content: z.string().refine((s) => !!s.trim()) }).strict())
      .refine((rows) => new Set(rows.map((row) => row.chapterId)).size === rows.length),
  })
  .strict();
export type FinalApproval = z.infer<typeof finalApproval>;
