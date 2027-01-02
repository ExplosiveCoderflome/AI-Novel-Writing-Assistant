/**
 * NovelSnapshot rows used for the internal second-draft workspace, undo ledger and model auditions.
 * They must never appear in author-facing version history, chapter versions,
 * director book history, or restore / copy-restore candidates.
 */
export const INTERNAL_NOVEL_SNAPSHOT_TRIGGER_TYPES = [
  "second_draft_session",
  "second_draft_apply",
  "model_audition",
  "model_audition_plan",
] as const;

export type InternalNovelSnapshotTriggerType = typeof INTERNAL_NOVEL_SNAPSHOT_TRIGGER_TYPES[number];

export function isInternalNovelSnapshotTrigger(
  triggerType: string | null | undefined,
): triggerType is InternalNovelSnapshotTriggerType {
  return Boolean(
    triggerType
    && (INTERNAL_NOVEL_SNAPSHOT_TRIGGER_TYPES as readonly string[]).includes(triggerType),
  );
}

export function authorVisibleNovelSnapshotWhere(novelId: string): {
  novelId: string;
  triggerType: { notIn: InternalNovelSnapshotTriggerType[] };
} {
  return {
    novelId,
    triggerType: { notIn: [...INTERNAL_NOVEL_SNAPSHOT_TRIGGER_TYPES] },
  };
}
