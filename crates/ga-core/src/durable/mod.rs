//! Append-only SQLite WAL durable control store.
//!
//! Stores missions, tickets, attempts, monotonic epoch leases, 4-dimension orthogonal
//! snapshots, and a 2-table hypothesis-dependency DAG with Brier calibration fields
//! (Upgrade 6B) and FADE win/loss balanced replay queries (Upgrade 6D).
//!
//! No physical `DELETE` methods exist by constitutional design (Constitution 1).

pub mod gates;
pub mod job_runs;
pub mod missions_v17;
pub mod reflexes_v20;
pub use gates::{AutonomyTarget, DecisionGate, InboxEvent, TaskStateCard};
pub use job_runs::JobRunRecord;
pub use missions_v17::{MissionRecipeRecord, MissionRunRecord};
pub use reflexes_v20::{CompiledReflexRecord, ReflexVersionRecord};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DurableError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("stale lease epoch for '{resource}': holder epoch {held} < current {current}")]
    StaleLeaseEpoch {
        resource: String,
        held: i64,
        current: i64,
    },
    #[error("hypothesis not found: {0}")]
    HypothesisNotFound(String),
    #[error("invalid prior_confidence {0}: must be in [0.0, 1.0]")]
    InvalidConfidence(f64),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HypothesisRecord {
    pub id: String,
    pub attempt_id: String,
    pub mutation_scope: String,
    pub summary: String,
    pub predicted_outcome: String,
    pub prior_confidence: f64,
    pub falsification_condition: String,
    pub actual_outcome: Option<String>,
    pub brier_score: Option<f64>,
    pub status: String,
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BalancedReplay {
    pub wins: Vec<HypothesisRecord>,
    pub losses: Vec<HypothesisRecord>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BrierStats {
    pub count: usize,
    pub mean_brier: f64,
    pub high_conf_recent_failures: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FourDimSnapshot {
    pub id: String,
    pub attempt_id: String,
    pub git_commit_sha: String,
    pub env_fingerprint: String,
    pub artifact_manifest_json: String,
    pub trace_seq_end: i64,
}

/// Append-only SQLite WAL backing store for the control plane.
pub struct DurableStore {
    conn: Connection,
}

impl DurableStore {
    /// Open or create the durable SQLite WAL database and apply schema migrations.
    pub fn open(path: &Path) -> Result<Self, DurableError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
            ",
        )?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<(), DurableError> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS missions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                goal TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS tickets (
                id TEXT PRIMARY KEY,
                mission_id TEXT NOT NULL REFERENCES missions(id),
                priority INTEGER NOT NULL,
                summary TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS attempts (
                id TEXT PRIMARY KEY,
                ticket_id TEXT,
                mutation_scope TEXT NOT NULL,
                worktree_path TEXT,
                status TEXT NOT NULL,
                verdict TEXT,
                dev_score REAL,
                blind_pass_rate REAL,
                blind_regressed INTEGER,
                trace_seq_start INTEGER NOT NULL,
                trace_seq_end INTEGER,
                created_at TEXT NOT NULL,
                finished_at TEXT
            );
            CREATE TABLE IF NOT EXISTS leases (
                resource TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL,
                epoch INTEGER NOT NULL,
                heartbeat_at_unix INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS snapshots (
                id TEXT PRIMARY KEY,
                attempt_id TEXT NOT NULL,
                git_commit_sha TEXT NOT NULL,
                env_fingerprint TEXT NOT NULL,
                artifact_manifest_json TEXT NOT NULL,
                trace_seq_end INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS hypotheses (
                id TEXT PRIMARY KEY,
                attempt_id TEXT NOT NULL,
                mutation_scope TEXT NOT NULL,
                summary TEXT NOT NULL,
                predicted_outcome TEXT NOT NULL,
                prior_confidence REAL NOT NULL,
                falsification_condition TEXT NOT NULL,
                actual_outcome TEXT,
                brier_score REAL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                resolved_at TEXT
            );
            CREATE TABLE IF NOT EXISTS hypothesis_deps (
                parent_id TEXT NOT NULL REFERENCES hypotheses(id),
                child_id TEXT NOT NULL REFERENCES hypotheses(id),
                relation TEXT NOT NULL,
                PRIMARY KEY (parent_id, child_id)
            );
            ",
        )?;
        self.init_v11_gates_schema()?;
        self.init_v13_runtime_schema()?;
        self.init_v157_job_runs_schema()?;
        self.init_v170_missions_schema()?;
        self.init_v180_recipes_schema()?;
        self.init_v200_reflexes_schema()?;
        Ok(())
    }

    pub fn create_mission(&self, id: &str, title: &str, goal: &str) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO missions (id, title, goal, status, created_at) VALUES (?1, ?2, ?3, 'active', ?4)",
            params![id, title, goal, now],
        )?;
        Ok(())
    }

    pub fn create_ticket(
        &self,
        id: &str,
        mission_id: &str,
        priority: i32,
        summary: &str,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO tickets (id, mission_id, priority, summary, status, created_at) VALUES (?1, ?2, ?3, ?4, 'open', ?5)",
            params![id, mission_id, priority, summary, now],
        )?;
        Ok(())
    }

    /// Acquire or renew a monotonic epoch-fenced lease.
    /// Rejects stale epochs where `expected_epoch < current_epoch`.
    pub fn acquire_or_renew_lease(
        &self,
        resource: &str,
        owner_id: &str,
        expected_epoch: Option<i64>,
        now_unix: i64,
    ) -> Result<i64, DurableError> {
        let current: Option<i64> = self
            .conn
            .query_row(
                "SELECT epoch FROM leases WHERE resource = ?1",
                params![resource],
                |row| row.get(0),
            )
            .optional()?;

        match (current, expected_epoch) {
            (None, _) => {
                self.conn.execute(
                    "INSERT INTO leases (resource, owner_id, epoch, heartbeat_at_unix) VALUES (?1, ?2, 1, ?3)",
                    params![resource, owner_id, now_unix],
                )?;
                Ok(1)
            }
            (Some(cur), Some(exp)) if exp < cur => Err(DurableError::StaleLeaseEpoch {
                resource: resource.to_string(),
                held: exp,
                current: cur,
            }),
            (Some(cur), _) => {
                let next_epoch = cur + 1;
                self.conn.execute(
                    "UPDATE leases SET owner_id = ?2, epoch = ?3, heartbeat_at_unix = ?4 WHERE resource = ?1",
                    params![resource, owner_id, next_epoch, now_unix],
                )?;
                Ok(next_epoch)
            }
        }
    }

    pub fn record_attempt(
        &self,
        id: &str,
        ticket_id: Option<&str>,
        mutation_scope: &str,
        worktree_path: Option<&str>,
        trace_seq_start: i64,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO attempts (id, ticket_id, mutation_scope, worktree_path, status, trace_seq_start, created_at)
             VALUES (?1, ?2, ?3, ?4, 'running', ?5, ?6)",
            params![id, ticket_id, mutation_scope, worktree_path, trace_seq_start, now],
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_attempt_verdict(
        &self,
        id: &str,
        status: &str,
        verdict: &str,
        dev_score: Option<f64>,
        blind_pass_rate: Option<f64>,
        blind_regressed: Option<bool>,
        trace_seq_end: i64,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        let reg_int = blind_regressed.map(|b| if b { 1i32 } else { 0i32 });
        self.conn.execute(
            "UPDATE attempts
             SET status = ?2, verdict = ?3, dev_score = ?4, blind_pass_rate = ?5,
                 blind_regressed = ?6, trace_seq_end = ?7, finished_at = ?8
             WHERE id = ?1",
            params![
                id,
                status,
                verdict,
                dev_score,
                blind_pass_rate,
                reg_int,
                trace_seq_end,
                now
            ],
        )?;
        Ok(())
    }

    pub fn record_snapshot(&self, snap: &FourDimSnapshot) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO snapshots (id, attempt_id, git_commit_sha, env_fingerprint, artifact_manifest_json, trace_seq_end, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                snap.id,
                snap.attempt_id,
                snap.git_commit_sha,
                snap.env_fingerprint,
                snap.artifact_manifest_json,
                snap.trace_seq_end,
                now
            ],
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_hypothesis(
        &self,
        id: &str,
        attempt_id: &str,
        mutation_scope: &str,
        summary: &str,
        predicted_outcome: &str,
        prior_confidence: f64,
        falsification_condition: &str,
    ) -> Result<(), DurableError> {
        if !(0.0..=1.0).contains(&prior_confidence) || prior_confidence.is_nan() {
            return Err(DurableError::InvalidConfidence(prior_confidence));
        }
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO hypotheses (id, attempt_id, mutation_scope, summary, predicted_outcome, prior_confidence, falsification_condition, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'proposed', ?8)",
            params![
                id,
                attempt_id,
                mutation_scope,
                summary,
                predicted_outcome,
                prior_confidence,
                falsification_condition,
                now
            ],
        )?;
        Ok(())
    }

    pub fn add_hypothesis_dep(
        &self,
        parent_id: &str,
        child_id: &str,
        relation: &str,
    ) -> Result<(), DurableError> {
        self.conn.execute(
            "INSERT OR IGNORE INTO hypothesis_deps (parent_id, child_id, relation) VALUES (?1, ?2, ?3)",
            params![parent_id, child_id, relation],
        )?;
        Ok(())
    }

    /// Resolve a hypothesis as `promoted`, `refuted_hypothesis`, or `archived`,
    /// recording the exact Brier score `(prior_confidence - actual_binary)^2`.
    pub fn resolve_hypothesis(
        &self,
        id: &str,
        status: &str,
        actual_outcome: &str,
        succeeded: bool,
    ) -> Result<f64, DurableError> {
        let prior: Option<f64> = self
            .conn
            .query_row(
                "SELECT prior_confidence FROM hypotheses WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        let prior = prior.ok_or_else(|| DurableError::HypothesisNotFound(id.to_string()))?;
        let y = if succeeded { 1.0 } else { 0.0 };
        let brier = ((prior - y) * (prior - y) * 1_000_000.0).round() / 1_000_000.0;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE hypotheses SET status = ?2, actual_outcome = ?3, brier_score = ?4, resolved_at = ?5 WHERE id = ?1",
            params![id, status, actual_outcome, brier, now],
        )?;
        Ok(brier)
    }

    /// FADE win/loss balanced replay query (Upgrade 6D).
    pub fn list_balanced_replay(
        &self,
        max_wins: usize,
        max_losses: usize,
    ) -> Result<BalancedReplay, DurableError> {
        let wins = self.query_hypotheses_by_status("promoted", max_wins)?;
        let losses = self.query_hypotheses_by_status("refuted_hypothesis", max_losses)?;
        Ok(BalancedReplay { wins, losses })
    }

    fn query_hypotheses_by_status(
        &self,
        status: &str,
        limit: usize,
    ) -> Result<Vec<HypothesisRecord>, DurableError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, attempt_id, mutation_scope, summary, predicted_outcome, prior_confidence,
                    falsification_condition, actual_outcome, brier_score, status, created_at, resolved_at
             FROM hypotheses
             WHERE status = ?1
             ORDER BY rowid DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![status, limit as i64], |r| {
            Ok(HypothesisRecord {
                id: r.get(0)?,
                attempt_id: r.get(1)?,
                mutation_scope: r.get(2)?,
                summary: r.get(3)?,
                predicted_outcome: r.get(4)?,
                prior_confidence: r.get(5)?,
                falsification_condition: r.get(6)?,
                actual_outcome: r.get(7)?,
                brier_score: r.get(8)?,
                status: r.get(9)?,
                created_at: r.get(10)?,
                resolved_at: r.get(11)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Compute recent Brier calibration metrics (Upgrade 6B brake input).
    pub fn recent_brier_stats(&self, limit: usize) -> Result<BrierStats, DurableError> {
        let mut stmt = self.conn.prepare(
            "SELECT prior_confidence, brier_score, status
             FROM hypotheses
             WHERE brier_score IS NOT NULL
             ORDER BY rowid DESC
             LIMIT ?1",
        )?;
        let mut rows = stmt.query(params![limit as i64])?;
        let mut count = 0usize;
        let mut sum_brier = 0.0f64;
        let mut high_conf_failures = 0usize;
        while let Some(row) = rows.next()? {
            let prior: f64 = row.get(0)?;
            let brier: f64 = row.get(1)?;
            let status: String = row.get(2)?;
            count += 1;
            sum_brier += brier;
            if prior >= 0.75 && status == "refuted_hypothesis" {
                high_conf_failures += 1;
            }
        }
        let mean_brier = if count == 0 {
            0.0
        } else {
            sum_brier / count as f64
        };
        Ok(BrierStats {
            count,
            mean_brier,
            high_conf_recent_failures: high_conf_failures,
        })
    }

    /// Compact SQLite WAL file during idle maintenance windows.
    pub fn checkpoint_truncate(&self) -> Result<(), DurableError> {
        self.conn
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("ga_db_{}_{}", label, uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir.join("state.sqlite")
    }

    #[test]
    fn epoch_lease_fences_stale_holders() {
        let db_path = temp_db("lease");
        let store = DurableStore::open(&db_path).unwrap();
        let e1 = store
            .acquire_or_renew_lease("worker", "a", None, 100)
            .unwrap();
        assert_eq!(e1, 1);
        let e2 = store
            .acquire_or_renew_lease("worker", "b", Some(1), 105)
            .unwrap();
        assert_eq!(e2, 2);
        let stale = store.acquire_or_renew_lease("worker", "a", Some(1), 110);
        assert!(matches!(stale, Err(DurableError::StaleLeaseEpoch { .. })));
        let _ = fs::remove_dir_all(db_path.parent().unwrap());
    }

    #[test]
    fn hypothesis_brier_fade_replay_and_snapshot() {
        let db_path = temp_db("hyp");
        let store = DurableStore::open(&db_path).unwrap();
        store.create_mission("m1", "Seed", "Bootstrap").unwrap();
        store.create_ticket("t1", "m1", 1, "Fix triage").unwrap();
        store
            .record_attempt("a1", Some("t1"), "SkillOnly:log-triage", None, 0)
            .unwrap();
        store
            .record_snapshot(&FourDimSnapshot {
                id: "s1".into(),
                attempt_id: "a1".into(),
                git_commit_sha: "abc123".into(),
                env_fingerprint: "win-gnu".into(),
                artifact_manifest_json: "{}".into(),
                trace_seq_end: 5,
            })
            .unwrap();

        store
            .record_hypothesis(
                "h1",
                "a1",
                "SkillOnly:log-triage",
                "Normalize case",
                "dev=1.0",
                0.8,
                "dev<0.9",
            )
            .unwrap();
        let b1 = store
            .resolve_hypothesis("h1", "promoted", "dev=1.0", true)
            .unwrap();
        assert!((b1 - 0.04).abs() < 1e-9);

        store
            .record_hypothesis(
                "h2",
                "a1",
                "SkillOnly:log-triage",
                "Hardcode dict",
                "dev=1.0",
                0.9,
                "blind regressed",
            )
            .unwrap();
        let b2 = store
            .resolve_hypothesis("h2", "refuted_hypothesis", "blind failed", false)
            .unwrap();
        assert!((b2 - 0.81).abs() < 1e-9);

        let replay = store.list_balanced_replay(2, 3).unwrap();
        assert_eq!(replay.wins.len(), 1);
        assert_eq!(replay.losses.len(), 1);

        let stats = store.recent_brier_stats(10).unwrap();
        assert_eq!(stats.count, 2);
        assert_eq!(stats.high_conf_recent_failures, 1);
        store.checkpoint_truncate().unwrap();
        let _ = fs::remove_dir_all(db_path.parent().unwrap());
    }
}
