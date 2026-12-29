//! Append-only execution history (`job_runs`) for periodic autonomy jobs
//! (Zero Deletion: records are only inserted and never removed).

use super::{DurableError, DurableStore};
use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JobRunRecord {
    pub id: String,
    pub target_id: String,
    pub kind: String,
    pub trigger_source: String,
    pub started_at: String,
    pub finished_at: String,
    pub duration_ms: i64,
    pub status: String,
    pub summary: String,
    pub result_json: String,
}

impl DurableStore {
    pub(super) fn init_v157_job_runs_schema(&self) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS job_runs (
                id TEXT PRIMARY KEY,
                target_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                trigger_source TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                status TEXT NOT NULL,
                summary TEXT NOT NULL,
                result_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_job_runs_target_ts
                ON job_runs(target_id, started_at DESC);
            ",
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (3, 'v157_job_runs', ?1)",
            params![now],
        )?;
        Ok(())
    }

    /// Append a single execution outcome for a scheduled job.
    pub fn record_job_run(&self, run: &JobRunRecord) -> Result<(), DurableError> {
        self.conn.execute(
            "INSERT INTO job_runs
                (id, target_id, kind, trigger_source, started_at, finished_at, duration_ms, status, summary, result_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                run.id,
                run.target_id,
                run.kind,
                run.trigger_source,
                run.started_at,
                run.finished_at,
                run.duration_ms,
                run.status,
                run.summary,
                run.result_json
            ],
        )?;
        Ok(())
    }

    /// List recent job runs ordered newest-first, optionally filtered by `target_id`.
    pub fn list_job_runs(
        &self,
        target_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<JobRunRecord>, DurableError> {
        let cap = limit.clamp(1, 100) as i64;
        let sql = if target_id.is_some() {
            "SELECT id, target_id, kind, trigger_source, started_at, finished_at, duration_ms, status, summary, result_json
             FROM job_runs WHERE target_id = ?1 ORDER BY started_at DESC, rowid DESC LIMIT ?2"
        } else {
            "SELECT id, target_id, kind, trigger_source, started_at, finished_at, duration_ms, status, summary, result_json
             FROM job_runs ORDER BY started_at DESC, rowid DESC LIMIT ?1"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = if let Some(tid) = target_id {
            stmt.query_map(params![tid, cap], row_to_job_run)?
        } else {
            stmt.query_map(params![cap], row_to_job_run)?
        };
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Count total recorded runs for a target (append-only).
    pub fn count_job_runs(&self, target_id: &str) -> Result<i64, DurableError> {
        let n: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM job_runs WHERE target_id = ?1",
            params![target_id],
            |r| r.get(0),
        )?;
        Ok(n)
    }
}

fn row_to_job_run(r: &rusqlite::Row<'_>) -> rusqlite::Result<JobRunRecord> {
    Ok(JobRunRecord {
        id: r.get(0)?,
        target_id: r.get(1)?,
        kind: r.get(2)?,
        trigger_source: r.get(3)?,
        started_at: r.get(4)?,
        finished_at: r.get(5)?,
        duration_ms: r.get(6)?,
        status: r.get(7)?,
        summary: r.get(8)?,
        result_json: r.get(9)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn records_filters_and_counts_job_runs_newest_first() {
        let dir = std::env::temp_dir().join(format!("ga-job-runs-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let db = dir.join("control.sqlite");
        let _ = std::fs::remove_file(&db);
        let store = DurableStore::open(&db).expect("open store");

        let mk = |id: &str, tid: &str, ts: &str, status: &str| JobRunRecord {
            id: id.into(),
            target_id: tid.into(),
            kind: "cold_backup".into(),
            trigger_source: "scheduled".into(),
            started_at: ts.into(),
            finished_at: ts.into(),
            duration_ms: 120,
            status: status.into(),
            summary: format!("run {id}"),
            result_json: "{}".into(),
        };

        store.record_job_run(&mk("run-1", "job-a", "2026-12-29T01:00:00Z", "ok")).unwrap();
        store.record_job_run(&mk("run-2", "job-b", "2026-12-29T02:00:00Z", "ok")).unwrap();
        store.record_job_run(&mk("run-3", "job-a", "2026-12-29T03:00:00Z", "backup_ok")).unwrap();

        let all = store.list_job_runs(None, 10).unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].id, "run-3");

        let only_a = store.list_job_runs(Some("job-a"), 10).unwrap();
        assert_eq!(only_a.len(), 2);
        assert_eq!(only_a[0].id, "run-3");
        assert_eq!(only_a[1].id, "run-1");
        assert_eq!(store.count_job_runs("job-a").unwrap(), 2);
        assert_eq!(store.count_job_runs("job-b").unwrap(), 1);

        let _ = std::fs::remove_file(&PathBuf::from(&db));
    }
}
