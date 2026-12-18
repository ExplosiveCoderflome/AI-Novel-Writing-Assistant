-- Idempotent repair for auxiliary DirectorNextArtifact rows that used statuses
-- outside draft | confirmed | user_edited | stale. Lifecycle stays in contentRef.
-- Reads do not run this repair.

UPDATE "DirectorNextArtifact"
SET "status" = 'confirmed'
WHERE "type" = 'chapter_writing_context_receipt'
  AND "status" = 'completed';

DO $$
DECLARE
  artifact record;
  payload jsonb;
  next_lifecycle text;
  next_status text;
BEGIN
  FOR artifact IN
    SELECT id, status, "contentRef"
    FROM "DirectorNextArtifact"
    WHERE "type" = 'novel_snapshot_restore_manifest'
      AND status IN ('pending', 'consumed')
  LOOP
    next_lifecycle := CASE WHEN artifact.status = 'consumed' THEN 'consumed' ELSE 'pending' END;
    next_status := CASE WHEN artifact.status = 'consumed' THEN 'stale' ELSE 'confirmed' END;
    BEGIN
      payload := artifact."contentRef"::jsonb;
      IF jsonb_typeof(payload) = 'object' THEN
        payload := jsonb_set(payload, '{lifecycle}', to_jsonb(next_lifecycle), true);
        UPDATE "DirectorNextArtifact"
        SET status = next_status,
            "contentRef" = payload::text
        WHERE id = artifact.id
          AND status = artifact.status;
      ELSE
        UPDATE "DirectorNextArtifact"
        SET status = next_status
        WHERE id = artifact.id
          AND status = artifact.status;
      END IF;
    EXCEPTION WHEN others THEN
      UPDATE "DirectorNextArtifact"
      SET status = next_status
      WHERE id = artifact.id
        AND status = artifact.status;
    END;
  END LOOP;

  FOR artifact IN
    SELECT id, status, "contentRef"
    FROM "DirectorNextArtifact"
    WHERE "type" = 'novel_snapshot_restore_followup_pending'
      AND status = 'pending'
  LOOP
    BEGIN
      payload := artifact."contentRef"::jsonb;
      IF jsonb_typeof(payload) = 'object' THEN
        payload := jsonb_set(payload, '{lifecycle}', '"pending"'::jsonb, true);
        UPDATE "DirectorNextArtifact"
        SET status = 'confirmed',
            "contentRef" = payload::text
        WHERE id = artifact.id
          AND status = 'pending';
      ELSE
        UPDATE "DirectorNextArtifact"
        SET status = 'confirmed'
        WHERE id = artifact.id
          AND status = 'pending';
      END IF;
    EXCEPTION WHEN others THEN
      UPDATE "DirectorNextArtifact"
      SET status = 'confirmed'
      WHERE id = artifact.id
        AND status = 'pending';
    END;
  END LOOP;
END $$;
