//! Append-only mission execution records (`mission_runs`, schema v4) for the
//! multi-step task execution center (`hermes`, `agy`, and `local-4090` workers).
//! Zero Deletion: rows are inserted and updated in place by status transition only.

use super::{DurableError, DurableStore};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MissionRunRecord {
    pub id: String,
    pub prompt: String,
    pub worker: String,
    pub requested_worker: String,
    pub status: String, // "running" | "completed" | "failed" | "cancelled" | "timed_out"
    pub workdir: String,
    pub source: String, // "telegram" | "web" | "cli" | "api"
    pub max_turns: i64,
    pub timeout_secs: i64,
    pub exit_code: Option<i64>,
    pub output_summary: String,
    pub error_message: String,
    pub artifacts_json: String,
    pub created_at: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub duration_ms: i64,
}

impl DurableStore {
    pub(super) fn init_v170_missions_schema(&self) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS mission_runs (
                id TEXT PRIMARY KEY,
                prompt TEXT NOT NULL,
                worker TEXT NOT NULL,
                requested_worker TEXT NOT NULL,
                status TEXT NOT NULL,
                workdir TEXT NOT NULL,
                source TEXT NOT NULL,
                max_turns INTEGER NOT NULL,
                timeout_secs INTEGER NOT NULL,
                exit_code INTEGER,
                output_summary TEXT NOT NULL,
                error_message TEXT NOT NULL,
                artifacts_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                duration_ms INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_mission_runs_created_ts
                ON mission_runs(created_at DESC);
            ",
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (4, 'v170_mission_runs', ?1)",
            params![now],
        )?;
        Ok(())
    }

    /// Insert a new mission execution record (typically in `running` status).
    pub fn create_mission_run(&self, rec: &MissionRunRecord) -> Result<(), DurableError> {
        self.conn.execute(
            "INSERT INTO mission_runs
                (id, prompt, worker, requested_worker, status, workdir, source,
                 max_turns, timeout_secs, exit_code, output_summary, error_message,
                 artifacts_json, created_at, started_at, finished_at, duration_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                rec.id,
                rec.prompt,
                rec.worker,
                rec.requested_worker,
                rec.status,
                rec.workdir,
                rec.source,
                rec.max_turns,
                rec.timeout_secs,
                rec.exit_code,
                rec.output_summary,
                rec.error_message,
                rec.artifacts_json,
                rec.created_at,
                rec.started_at,
                rec.finished_at,
                rec.duration_ms
            ],
        )?;
        Ok(())
    }

    /// Update terminal outcome fields for an existing mission run (append-only lineage).
    #[allow(clippy::too_many_arguments)]
    pub fn finish_mission_run(
        &self,
        id: &str,
        status: &str,
        exit_code: Option<i64>,
        output_summary: &str,
        error_message: &str,
        artifacts_json: &str,
        duration_ms: i64,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE mission_runs
             SET status = ?2,
                 exit_code = ?3,
                 output_summary = ?4,
                 error_message = ?5,
                 artifacts_json = ?6,
                 finished_at = ?7,
                 duration_ms = ?8
             WHERE id = ?1",
            params![
                id,
                status,
                exit_code,
                output_summary,
                error_message,
                artifacts_json,
                now,
                duration_ms
            ],
        )?;
        Ok(())
    }

    /// Fetch a single mission record by ID.
    pub fn get_mission_run(&self, id: &str) -> Result<Option<MissionRunRecord>, DurableError> {
        self.conn
            .query_row(
                "SELECT id, prompt, worker, requested_worker, status, workdir, source,
                        max_turns, timeout_secs, exit_code, output_summary, error_message,
                        artifacts_json, created_at, started_at, finished_at, duration_ms
                 FROM mission_runs WHERE id = ?1",
                params![id],
                row_to_mission_run,
            )
            .optional()
            .map_err(Into::into)
    }

    /// List recent mission runs ordered newest-first.
    pub fn list_mission_runs(&self, limit: usize) -> Result<Vec<MissionRunRecord>, DurableError> {
        let cap = limit.clamp(1, 100) as i64;
        let mut stmt = self.conn.prepare(
            "SELECT id, prompt, worker, requested_worker, status, workdir, source,
                    max_turns, timeout_secs, exit_code, output_summary, error_message,
                    artifacts_json, created_at, started_at, finished_at, duration_ms
             FROM mission_runs ORDER BY created_at DESC, rowid DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![cap], row_to_mission_run)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }
}

fn row_to_mission_run(r: &rusqlite::Row<'_>) -> rusqlite::Result<MissionRunRecord> {
    Ok(MissionRunRecord {
        id: r.get(0)?,
        prompt: r.get(1)?,
        worker: r.get(2)?,
        requested_worker: r.get(3)?,
        status: r.get(4)?,
        workdir: r.get(5)?,
        source: r.get(6)?,
        max_turns: r.get(7)?,
        timeout_secs: r.get(8)?,
        exit_code: r.get(9)?,
        output_summary: r.get(10)?,
        error_message: r.get(11)?,
        artifacts_json: r.get(12)?,
        created_at: r.get(13)?,
        started_at: r.get(14)?,
        finished_at: r.get(15)?,
        duration_ms: r.get(16)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_finishes_and_lists_mission_runs_newest_first() {
        let dir = std::env::temp_dir().join(format!("ga-missions-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("control.sqlite");
        let store = DurableStore::open(&db).expect("open store");

        let mk = |id: &str, worker: &str, ts: &str| MissionRunRecord {
            id: id.into(),
            prompt: format!("task {id}"),
            worker: worker.into(),
            requested_worker: "auto".into(),
            status: "running".into(),
            workdir: dir.display().to_string(),
            source: "api".into(),
            max_turns: 8,
            timeout_secs: 180,
            exit_code: None,
            output_summary: String::new(),
            error_message: String::new(),
            artifacts_json: "[]".into(),
            created_at: ts.into(),
            started_at: ts.into(),
            finished_at: None,
            duration_ms: 0,
        };

        store
            .create_mission_run(&mk("msn-1", "hermes", "2026-12-29T10:00:00Z"))
            .unwrap();
        store
            .create_mission_run(&mk("msn-2", "agy", "2026-12-29T10:05:00Z"))
            .unwrap();
        store
            .finish_mission_run(
                "msn-1",
                "completed",
                Some(0),
                "done ok",
                "",
                r#"[{"path":"hello.txt","change":"created","size_bytes":5}]"#,
                450,
            )
            .unwrap();

        let list = store.list_mission_runs(10).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "msn-2");
        assert_eq!(list[0].status, "running");
        assert_eq!(list[1].id, "msn-1");
        assert_eq!(list[1].status, "completed");
        assert_eq!(list[1].exit_code, Some(0));
        assert_eq!(list[1].duration_ms, 450);

        let fetched = store.get_mission_run("msn-1").unwrap().unwrap();
        assert_eq!(fetched.output_summary, "done ok");
        assert!(fetched.finished_at.is_some());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
