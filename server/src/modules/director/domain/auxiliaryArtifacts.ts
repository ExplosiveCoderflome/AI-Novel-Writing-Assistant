/**
 * Auxiliary metadata stored in DirectorNextArtifact is not a director-step ledger fact.
 * PrismaArtifactLedger only accepts draft | confirmed | user_edited | stale. These rows
 * must use that same status set, and any pending/consumed lifecycle belongs in contentRef.
 *
 * Audited writers (server/src, directorNextArtifact create/upsert/update):
 * - chapterContextDeliveryReceipt: chapter_writing_context_receipt, chapter_invocation_receipt_log
 * - snapshotRestoreManifest: novel_snapshot_restore_manifest
 * - snapshotPostRestoreFollowUp: novel_snapshot_restore_followup_pending
 * - novelSnapshotChapterManifest / novelSnapshotMetaIndex
 * - volumeCanonicalHydration: volume_plan_exec_baseline
 * - bookSteeringDirectives: steering_directives
 * - batchStageSummary/store: director_batch_stage_summary(_settings)
 * - deferredQueue: book_edit_queue
 * - finalReview/deliveryReadiness: director_final_approval_receipt
 * - novel/reader/readerMemoryStore: independent_reader_memory, independent_reader_baseline_memory
 * - novel/editing/SecondDraftIssueVerificationService: second_draft_issue_verify
 * - prismaArtifactLedger, prismaCommandRepository, gateResolution, missingPlanning:
 *   genuine director artifacts; statuses stay inside the ledger set
 */
export const CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE = "chapter_writing_context_receipt";
export const CHAPTER_INVOCATION_RECEIPT_LOG_TYPE = "chapter_invocation_receipt_log";
export const NOVEL_SNAPSHOT_RESTORE_MANIFEST_TYPE = "novel_snapshot_restore_manifest";
export const NOVEL_SNAPSHOT_RESTORE_FOLLOWUP_TYPE = "novel_snapshot_restore_followup_pending";
export const NOVEL_SNAPSHOT_CHAPTER_MANIFEST_TYPE = "novel_snapshot_chapter_manifest";
export const NOVEL_SNAPSHOT_META_TYPE = "novel_snapshot_meta";
export const NOVEL_SNAPSHOT_META_INDEX_TYPE = "novel_snapshot_meta_index";
export const VOLUME_PLAN_EXEC_BASELINE_TYPE = "volume_plan_exec_baseline";
export const STEERING_DIRECTIVES_ARTIFACT_TYPE = "steering_directives";
export const BATCH_STAGE_SUMMARY_ARTIFACT_TYPE = "director_batch_stage_summary";
export const BATCH_STAGE_SUMMARY_SETTINGS_TYPE = "director_batch_stage_summary_settings";
export const BOOK_EDIT_QUEUE_ARTIFACT_TYPE = "book_edit_queue";
export const FINAL_APPROVAL_RECEIPT_TYPE = "director_final_approval_receipt";
export const INDEPENDENT_READER_MEMORY_TYPE = "independent_reader_memory";
export const INDEPENDENT_READER_BASELINE_MEMORY_TYPE = "independent_reader_baseline_memory";
export const SECOND_DRAFT_ISSUE_VERIFY_TYPE = "second_draft_issue_verify";

export const AUXILIARY_DIRECTOR_ARTIFACT_TYPES = [
  CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE,
  CHAPTER_INVOCATION_RECEIPT_LOG_TYPE,
  NOVEL_SNAPSHOT_RESTORE_MANIFEST_TYPE,
  NOVEL_SNAPSHOT_RESTORE_FOLLOWUP_TYPE,
  NOVEL_SNAPSHOT_CHAPTER_MANIFEST_TYPE,
  NOVEL_SNAPSHOT_META_TYPE,
  NOVEL_SNAPSHOT_META_INDEX_TYPE,
  VOLUME_PLAN_EXEC_BASELINE_TYPE,
  STEERING_DIRECTIVES_ARTIFACT_TYPE,
  BATCH_STAGE_SUMMARY_ARTIFACT_TYPE,
  BATCH_STAGE_SUMMARY_SETTINGS_TYPE,
  BOOK_EDIT_QUEUE_ARTIFACT_TYPE,
  FINAL_APPROVAL_RECEIPT_TYPE,
  INDEPENDENT_READER_MEMORY_TYPE,
  INDEPENDENT_READER_BASELINE_MEMORY_TYPE,
  SECOND_DRAFT_ISSUE_VERIFY_TYPE,
] as const;

export type AuxiliaryDirectorArtifactType = (typeof AUXILIARY_DIRECTOR_ARTIFACT_TYPES)[number];

const AUXILIARY_DIRECTOR_ARTIFACT_TYPE_SET = new Set<string>(AUXILIARY_DIRECTOR_ARTIFACT_TYPES);

export function isAuxiliaryDirectorArtifactType(type: string): type is AuxiliaryDirectorArtifactType {
  return AUXILIARY_DIRECTOR_ARTIFACT_TYPE_SET.has(type);
}
