-- Idempotent repair for auxiliary DirectorNextArtifact rows that used statuses
-- outside draft | confirmed | user_edited | stale. Lifecycle stays in contentRef.
-- Reads do not run this repair.

UPDATE "DirectorNextArtifact"
SET "status" = 'confirmed'
WHERE "type" = 'chapter_writing_context_receipt'
  AND "status" = 'completed';

UPDATE "DirectorNextArtifact"
SET
  "contentRef" = CASE
    WHEN json_valid("contentRef") AND json_type("contentRef") = 'object'
      THEN json_set(
        "contentRef",
        '$.lifecycle',
        CASE WHEN "status" = 'consumed' THEN 'consumed' ELSE 'pending' END
      )
    ELSE "contentRef"
  END,
  "status" = CASE WHEN "status" = 'consumed' THEN 'stale' ELSE 'confirmed' END
WHERE "type" = 'novel_snapshot_restore_manifest'
  AND "status" IN ('pending', 'consumed');

UPDATE "DirectorNextArtifact"
SET
  "contentRef" = CASE
    WHEN json_valid("contentRef") AND json_type("contentRef") = 'object'
      THEN json_set("contentRef", '$.lifecycle', 'pending')
    ELSE "contentRef"
  END,
  "status" = 'confirmed'
WHERE "type" = 'novel_snapshot_restore_followup_pending'
  AND "status" = 'pending';
