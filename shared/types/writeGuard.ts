export type WriteGuardTargetType =
  | "chapter_prose"
  | "chapter_plan"
  | "volume_plan"
  | "book_contract"
  | "book_goal"
  | "book_roadmap"
  | "character"
  | "character_relation"
  | "world"
  | "world_force"
  | "ledger_item"
  | "artifact_sync";

export type WriteGuardSource =
  | "title_polish"
  | "partial_rewrite"
  | "book_edit"
  | "volume_regenerate"
  | "artifact_backfill"
  | "snapshot_restore";

export type WriteGuardDecision = "apply" | "skip" | "conflict" | "pending_confirm";

export type WriteGuardReasonCode =
  | "ok"
  | "version_switched"
  | "manual_locked"
  | "drafted_prose_protected"
  | "field_modified_concurrently"
  | "related_context_changed"
  | "target_missing"
  | "duplicate_or_noop"
  | "policy_rejected";

export interface WriteGuardCheckInput {
  targetType: WriteGuardTargetType;
  targetId: string;
  field: string;
  label?: string;
  sourceVersion?: string | null;
  currentVersion?: string | null;
  expectedValue?: string | null;
  currentValue?: string | null;
  nextValue?: string | null;
  manualLock?: boolean;
  manualLockReason?: string | null;
  proseProtected?: boolean;
  relatedContextChanged?: boolean;
  relatedContextReason?: string | null;
  targetMissing?: boolean;
  policyRejected?: boolean;
  policyRejectedReason?: string | null;
  duplicateOrNoop?: boolean;
  duplicateOrNoopReason?: string | null;
  conflictMode?: "skip" | "conflict";
  canRegenerate?: boolean;
  normalizeWhitespace?: boolean;
}

export interface WriteGuardItemOutcome {
  targetType: WriteGuardTargetType;
  targetId: string;
  field: string;
  label?: string;
  decision: WriteGuardDecision;
  reason: WriteGuardReasonCode;
  message?: string;
  sourceVersion?: string | null;
  currentVersion?: string | null;
  expectedValue?: string | null;
  currentValue?: string | null;
  proposedValue?: string | null;
  manualLocked?: boolean;
  canRegenerate?: boolean;
}

export interface WriteGuardSummary {
  source: WriteGuardSource;
  appliedCount: number;
  skippedCount: number;
  conflictCount: number;
  pendingCount: number;
  items: WriteGuardItemOutcome[];
}
