//! Append-only `T` Decision Gates and autonomous scheduler target records
//! (Zero Deletion: gates and targets transition status without row removal).

use super::{DurableError, DurableStore};
use chrono::Utc;
use rand::RngCore;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

fn random_hex_id(prefix: &str, bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len];
    rand::thread_rng().fill_bytes(&mut buf);
    format!("{prefix}-{}", hex::encode(buf))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecisionGate {
    pub id: String,
    pub target_id: String,
    pub category: String,
    pub title: String,
    pub rationale: String,
    pub impact: String,
    pub payload_json: String,
    pub status: String, // "pending" | "approved" | "rejected" | "expired"
    pub resolution_note: Option<String>,
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutonomyTarget {
    pub id: String,
    pub kind: String,
    pub config_json: String,
    pub enabled: bool,
    pub cadence_secs: i64,
    pub last_run_unix: i64,
    pub last_status: String,
    pub paused_by_gate_id: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InboxEvent {
    pub id: String,
    pub kind: String,
    pub source: String,
    pub payload_json: String,
    pub status: String, // "queued" | "processing" | "done" | "failed"
    pub result_json: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
}

/// Model-agnostic transparent task checkpoint stored in `control.sqlite` (v1.3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskStateCard {
    pub task_id: String,
    pub goal: String,
    pub constraints_json: String,
    pub completed_steps_json: String,
    pub active_decisions_json: String,
    pub refuted_hypotheses_json: String,
    pub blockers_json: String,
    pub acceptance_criteria_json: String,
    pub revision: i64,
    pub updated_at: String,
}

impl DurableStore {
    pub(super) fn init_v13_runtime_schema(&self) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS task_state_cards (
                task_id TEXT PRIMARY KEY,
                goal TEXT NOT NULL,
                constraints_json TEXT NOT NULL,
                completed_steps_json TEXT NOT NULL,
                active_decisions_json TEXT NOT NULL,
                refuted_hypotheses_json TEXT NOT NULL,
                blockers_json TEXT NOT NULL,
                acceptance_criteria_json TEXT NOT NULL,
                revision INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS quota_events (
                id TEXT PRIMARY KEY,
                bucket TEXT NOT NULL,
                units INTEGER NOT NULL,
                recorded_at_unix INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_quota_bucket_ts ON quota_events(bucket, recorded_at_unix);
            ",
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1, 'base_v11', ?1)",
            params![now],
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'v13_context_and_quota', ?1)",
            params![now],
        )?;
        Ok(())
    }

    pub fn upsert_task_state_card(&self, card: &TaskStateCard) -> Result<i64, DurableError> {
        let now = Utc::now().to_rfc3339();
        let next_rev: i64 = self
            .conn
            .query_row(
                "SELECT revision FROM task_state_cards WHERE task_id = ?1",
                params![card.task_id],
                |r| r.get::<_, i64>(0),
            )
            .optional()?
            .unwrap_or(0)
            + 1;
        self.conn.execute(
            "INSERT INTO task_state_cards
                (task_id, goal, constraints_json, completed_steps_json, active_decisions_json,
                 refuted_hypotheses_json, blockers_json, acceptance_criteria_json, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(task_id) DO UPDATE SET
                goal=excluded.goal,
                constraints_json=excluded.constraints_json,
                completed_steps_json=excluded.completed_steps_json,
                active_decisions_json=excluded.active_decisions_json,
                refuted_hypotheses_json=excluded.refuted_hypotheses_json,
                blockers_json=excluded.blockers_json,
                acceptance_criteria_json=excluded.acceptance_criteria_json,
                revision=excluded.revision,
                updated_at=excluded.updated_at",
            params![
                card.task_id,
                card.goal,
                card.constraints_json,
                card.completed_steps_json,
                card.active_decisions_json,
                card.refuted_hypotheses_json,
                card.blockers_json,
                card.acceptance_criteria_json,
                next_rev,
                now
            ],
        )?;
        Ok(next_rev)
    }

    pub fn get_task_state_card(&self, task_id: &str) -> Result<Option<TaskStateCard>, DurableError> {
        self.conn
            .query_row(
                "SELECT task_id, goal, constraints_json, completed_steps_json, active_decisions_json,
                        refuted_hypotheses_json, blockers_json, acceptance_criteria_json, revision, updated_at
                 FROM task_state_cards WHERE task_id = ?1",
                params![task_id],
                row_to_task_card,
            )
            .optional()
            .map_err(Into::into)
    }

    pub fn list_task_state_cards(&self, limit: usize) -> Result<Vec<TaskStateCard>, DurableError> {
        let cap = limit.clamp(1, 100) as i64;
        let mut stmt = self.conn.prepare(
            "SELECT task_id, goal, constraints_json, completed_steps_json, active_decisions_json,
                    refuted_hypotheses_json, blockers_json, acceptance_criteria_json, revision, updated_at
             FROM task_state_cards ORDER BY updated_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![cap], row_to_task_card)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn record_quota_usage(
        &self,
        bucket: &str,
        units: i64,
        now_unix: i64,
    ) -> Result<(), DurableError> {
        let id = random_hex_id("qt", 6);
        self.conn.execute(
            "INSERT INTO quota_events (id, bucket, units, recorded_at_unix) VALUES (?1, ?2, ?3, ?4)",
            params![id, bucket, units, now_unix],
        )?;
        Ok(())
    }

    pub fn sum_quota_usage_since(&self, bucket: &str, since_unix: i64) -> Result<i64, DurableError> {
        let total: i64 = self.conn.query_row(
            "SELECT COALESCE(SUM(units), 0) FROM quota_events WHERE bucket = ?1 AND recorded_at_unix >= ?2",
            params![bucket, since_unix],
            |r| r.get(0),
        )?;
        Ok(total)
    }

    /// Re-queue orphaned `processing` inbox events after a crash or sudden power loss.
    pub fn recover_orphaned_processing_events(
        &self,
        stale_before_rfc3339: &str,
    ) -> Result<usize, DurableError> {
        let changed = self.conn.execute(
            "UPDATE event_inbox
             SET status = 'queued', result_json = '{\"recovered_after_crash\":true}'
             WHERE status = 'processing' AND created_at < ?1",
            params![stale_before_rfc3339],
        )?;
        Ok(changed)
    }

    pub(super) fn init_v11_gates_schema(&self) -> Result<(), DurableError> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS decision_gates (
                id TEXT PRIMARY KEY,
                target_id TEXT NOT NULL,
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                rationale TEXT NOT NULL,
                impact TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL,
                resolution_note TEXT,
                created_at TEXT NOT NULL,
                resolved_at TEXT
            );
            CREATE TABLE IF NOT EXISTS autonomy_targets (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                config_json TEXT NOT NULL,
                enabled INTEGER NOT NULL,
                cadence_secs INTEGER NOT NULL,
                last_run_unix INTEGER NOT NULL,
                last_status TEXT NOT NULL,
                paused_by_gate_id TEXT,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS event_inbox (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                source TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL,
                result_json TEXT,
                created_at TEXT NOT NULL,
                finished_at TEXT
            );
            CREATE TABLE IF NOT EXISTS consumed_approval_nonces (
                nonce TEXT PRIMARY KEY,
                gate_id TEXT NOT NULL,
                consumed_at TEXT NOT NULL
            );
            ",
        )?;
        Ok(())
    }

    /// Persist a new event in `event_inbox` (survives restarts; zero deletion).
    pub fn enqueue_event(
        &self,
        kind: &str,
        source: &str,
        payload_json: &str,
    ) -> Result<InboxEvent, DurableError> {
        let id = random_hex_id("evt", 6);
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO event_inbox (id, kind, source, payload_json, status, result_json, created_at, finished_at)
             VALUES (?1, ?2, ?3, ?4, 'queued', NULL, ?5, NULL)",
            params![id, kind, source, payload_json, now],
        )?;
        Ok(InboxEvent {
            id,
            kind: kind.to_string(),
            source: source.to_string(),
            payload_json: payload_json.to_string(),
            status: "queued".to_string(),
            result_json: None,
            created_at: now,
            finished_at: None,
        })
    }

    pub fn list_events(
        &self,
        status_filter: Option<&str>,
        limit: usize,
    ) -> Result<Vec<InboxEvent>, DurableError> {
        let cap = limit.clamp(1, 200) as i64;
        let sql = if status_filter.is_some() {
            "SELECT id, kind, source, payload_json, status, result_json, created_at, finished_at
             FROM event_inbox WHERE status = ?1 ORDER BY created_at ASC LIMIT ?2"
        } else {
            "SELECT id, kind, source, payload_json, status, result_json, created_at, finished_at
             FROM event_inbox ORDER BY created_at DESC LIMIT ?1"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = if let Some(st) = status_filter {
            stmt.query_map(params![st, cap], row_to_event)?
        } else {
            stmt.query_map(params![cap], row_to_event)?
        };
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn mark_event_status(
        &self,
        id: &str,
        status: &str,
        result_json: Option<&str>,
    ) -> Result<(), DurableError> {
        let finished = if matches!(status, "done" | "failed") {
            Some(Utc::now().to_rfc3339())
        } else {
            None
        };
        self.conn.execute(
            "UPDATE event_inbox SET status = ?1, result_json = ?2, finished_at = ?3 WHERE id = ?4",
            params![status, result_json, finished, id],
        )?;
        Ok(())
    }

    /// Record a NOCA `ApprovalToken` nonce; returns `false` if already consumed (anti-replay).
    pub fn record_consumed_nonce(&self, nonce: &str, gate_id: &str) -> Result<bool, DurableError> {
        let now = Utc::now().to_rfc3339();
        let inserted = self.conn.execute(
            "INSERT OR IGNORE INTO consumed_approval_nonces (nonce, gate_id, consumed_at) VALUES (?1, ?2, ?3)",
            params![nonce, gate_id, now],
        )?;
        Ok(inserted == 1)
    }

    pub fn create_decision_gate(
        &self,
        target_id: &str,
        category: &str,
        title: &str,
        rationale: &str,
        impact: &str,
        payload_json: &str,
    ) -> Result<DecisionGate, DurableError> {
        let id = random_hex_id("gate", 4);
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO decision_gates
                (id, target_id, category, title, rationale, impact, payload_json, status, resolution_note, created_at, resolved_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', NULL, ?8, NULL)",
            params![id, target_id, category, title, rationale, impact, payload_json, now],
        )?;
        Ok(DecisionGate {
            id,
            target_id: target_id.to_string(),
            category: category.to_string(),
            title: title.to_string(),
            rationale: rationale.to_string(),
            impact: impact.to_string(),
            payload_json: payload_json.to_string(),
            status: "pending".to_string(),
            resolution_note: None,
            created_at: now,
            resolved_at: None,
        })
    }

    pub fn list_decision_gates(
        &self,
        status_filter: Option<&str>,
    ) -> Result<Vec<DecisionGate>, DurableError> {
        let sql = if status_filter.is_some() {
            "SELECT id, target_id, category, title, rationale, impact, payload_json, status, resolution_note, created_at, resolved_at
             FROM decision_gates WHERE status = ?1 ORDER BY created_at DESC LIMIT 100"
        } else {
            "SELECT id, target_id, category, title, rationale, impact, payload_json, status, resolution_note, created_at, resolved_at
             FROM decision_gates ORDER BY created_at DESC LIMIT 100"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = if let Some(st) = status_filter {
            stmt.query_map(params![st], row_to_gate)?
        } else {
            stmt.query_map([], row_to_gate)?
        };
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn resolve_decision_gate(
        &self,
        gate_id: &str,
        decision: &str,
        note: &str,
    ) -> Result<DecisionGate, DurableError> {
        let existing: Option<DecisionGate> = self
            .conn
            .query_row(
                "SELECT id, target_id, category, title, rationale, impact, payload_json, status, resolution_note, created_at, resolved_at
                 FROM decision_gates WHERE id = ?1",
                params![gate_id],
                row_to_gate,
            )
            .optional()?;
        let mut gate = existing.ok_or_else(|| DurableError::HypothesisNotFound(gate_id.to_string()))?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE decision_gates SET status = ?1, resolution_note = ?2, resolved_at = ?3 WHERE id = ?4",
            params![decision, note, now, gate_id],
        )?;
        // Clear any pause on the target linked to this gate.
        self.conn.execute(
            "UPDATE autonomy_targets SET paused_by_gate_id = NULL, updated_at = ?1 WHERE paused_by_gate_id = ?2",
            params![now, gate_id],
        )?;
        gate.status = decision.to_string();
        gate.resolution_note = Some(note.to_string());
        gate.resolved_at = Some(now);
        Ok(gate)
    }

    pub fn upsert_autonomy_target(
        &self,
        id: &str,
        kind: &str,
        config_json: &str,
        enabled: bool,
        cadence_secs: i64,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO autonomy_targets
                (id, kind, config_json, enabled, cadence_secs, last_run_unix, last_status, paused_by_gate_id, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, 'never', NULL, ?6)
             ON CONFLICT(id) DO UPDATE SET
                kind=excluded.kind,
                config_json=excluded.config_json,
                enabled=excluded.enabled,
                cadence_secs=excluded.cadence_secs,
                updated_at=excluded.updated_at",
            params![id, kind, config_json, if enabled { 1 } else { 0 }, cadence_secs, now],
        )?;
        Ok(())
    }

    pub fn list_autonomy_targets(&self) -> Result<Vec<AutonomyTarget>, DurableError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, kind, config_json, enabled, cadence_secs, last_run_unix, last_status, paused_by_gate_id, updated_at
             FROM autonomy_targets ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            let enabled_i: i64 = r.get(3)?;
            Ok(AutonomyTarget {
                id: r.get(0)?,
                kind: r.get(1)?,
                config_json: r.get(2)?,
                enabled: enabled_i != 0,
                cadence_secs: r.get(4)?,
                last_run_unix: r.get(5)?,
                last_status: r.get(6)?,
                paused_by_gate_id: r.get(7)?,
                updated_at: r.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn mark_target_run(
        &self,
        id: &str,
        now_unix: i64,
        status: &str,
        paused_by_gate_id: Option<&str>,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE autonomy_targets
             SET last_run_unix = ?1, last_status = ?2, paused_by_gate_id = ?3, updated_at = ?4
             WHERE id = ?5",
            params![now_unix, status, paused_by_gate_id, now, id],
        )?;
        Ok(())
    }
}

fn row_to_task_card(r: &rusqlite::Row<'_>) -> rusqlite::Result<TaskStateCard> {
    Ok(TaskStateCard {
        task_id: r.get(0)?,
        goal: r.get(1)?,
        constraints_json: r.get(2)?,
        completed_steps_json: r.get(3)?,
        active_decisions_json: r.get(4)?,
        refuted_hypotheses_json: r.get(5)?,
        blockers_json: r.get(6)?,
        acceptance_criteria_json: r.get(7)?,
        revision: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

fn row_to_event(r: &rusqlite::Row<'_>) -> rusqlite::Result<InboxEvent> {
    Ok(InboxEvent {
        id: r.get(0)?,
        kind: r.get(1)?,
        source: r.get(2)?,
        payload_json: r.get(3)?,
        status: r.get(4)?,
        result_json: r.get(5)?,
        created_at: r.get(6)?,
        finished_at: r.get(7)?,
    })
}

fn row_to_gate(r: &rusqlite::Row<'_>) -> rusqlite::Result<DecisionGate> {
    Ok(DecisionGate {
        id: r.get(0)?,
        target_id: r.get(1)?,
        category: r.get(2)?,
        title: r.get(3)?,
        rationale: r.get(4)?,
        impact: r.get(5)?,
        payload_json: r.get(6)?,
        status: r.get(7)?,
        resolution_note: r.get(8)?,
        created_at: r.get(9)?,
        resolved_at: r.get(10)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn gate_pauses_target_and_resolution_resumes_without_delete() {
        let dir = std::env::temp_dir().join(format!("ga_gates_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let store = DurableStore::open(&dir.join("control.sqlite")).unwrap();
        store
            .upsert_autonomy_target("ca-ts-machine-b", "machine_b_health", "{}", true, 1800)
            .unwrap();
        let g = store
            .create_decision_gate(
                "ca-ts-machine-b",
                "promote_patch",
                "Promote patch",
                "blind pass",
                "updates renderer",
                "{}",
            )
            .unwrap();
        store
            .mark_target_run("ca-ts-machine-b", 100, "awaiting_gate", Some(&g.id))
            .unwrap();
        let targets = store.list_autonomy_targets().unwrap();
        assert_eq!(targets[0].paused_by_gate_id.as_deref(), Some(g.id.as_str()));

        let resolved = store.resolve_decision_gate(&g.id, "approved", "looks good").unwrap();
        assert_eq!(resolved.status, "approved");
        let after = store.list_autonomy_targets().unwrap();
        assert!(after[0].paused_by_gate_id.is_none());
        assert_eq!(store.list_decision_gates(None).unwrap().len(), 1);

        // Event inbox lifecycle
        let ev = store.enqueue_event("steer", "owner", "{\"msg\":\"hi\"}").unwrap();
        assert_eq!(store.list_events(Some("queued"), 10).unwrap().len(), 1);
        store.mark_event_status(&ev.id, "done", Some("{\"ok\":true}")).unwrap();
        assert!(store.list_events(Some("queued"), 10).unwrap().is_empty());

        // NOCA nonce anti-replay
        assert!(store.record_consumed_nonce("nonce-1", &g.id).unwrap());
        assert!(!store.record_consumed_nonce("nonce-1", &g.id).unwrap());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn task_state_cards_quota_and_crash_recovery_work() {
        let dir = std::env::temp_dir().join(format!("ga_v13_dur_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let store = DurableStore::open(&dir.join("control.sqlite")).unwrap();

        let card = TaskStateCard {
            task_id: "task-alpha".into(),
            goal: "Build ContextManager".into(),
            constraints_json: "[\"zero_deletion\"]".into(),
            completed_steps_json: "[\"step1\"]".into(),
            active_decisions_json: "[]".into(),
            refuted_hypotheses_json: "[]".into(),
            blockers_json: "[]".into(),
            acceptance_criteria_json: "[\"redteam_pass\"]".into(),
            revision: 0,
            updated_at: String::new(),
        };
        assert_eq!(store.upsert_task_state_card(&card).unwrap(), 1);
        assert_eq!(store.upsert_task_state_card(&card).unwrap(), 2);
        let got = store.get_task_state_card("task-alpha").unwrap().unwrap();
        assert_eq!(got.revision, 2);
        assert_eq!(store.list_task_state_cards(10).unwrap().len(), 1);

        store.record_quota_usage("evolve_cycle", 2, 1000).unwrap();
        store.record_quota_usage("evolve_cycle", 3, 2000).unwrap();
        assert_eq!(store.sum_quota_usage_since("evolve_cycle", 1500).unwrap(), 3);
        assert_eq!(store.sum_quota_usage_since("evolve_cycle", 500).unwrap(), 5);

        let ev = store.enqueue_event("steer", "owner", "{\"msg\":\"stuck\"}").unwrap();
        store.mark_event_status(&ev.id, "processing", None).unwrap();
        let recovered = store
            .recover_orphaned_processing_events("2999-01-01T00:00:00Z")
            .unwrap();
        assert_eq!(recovered, 1);
        assert_eq!(store.list_events(Some("queued"), 10).unwrap().len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}
