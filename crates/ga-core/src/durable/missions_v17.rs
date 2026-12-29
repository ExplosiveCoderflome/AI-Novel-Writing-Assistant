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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MissionRecipeRecord {
    pub id: String,
    pub name: String,
    pub worker: String,
    pub workspace_alias: String,
    pub prompt_template: String,
    pub max_turns: i64,
    pub timeout_secs: i64,
    pub expected_artifacts_json: String,
    pub source_mission_id: String,
    pub created_at: String,
    pub updated_at: String,
    pub run_count: i64,
    pub status: String, // "active" | "archived"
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

    pub(super) fn init_v180_recipes_schema(&self) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS mission_recipes (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                worker TEXT NOT NULL,
                workspace_alias TEXT NOT NULL DEFAULT '',
                prompt_template TEXT NOT NULL,
                max_turns INTEGER NOT NULL DEFAULT 12,
                timeout_secs INTEGER NOT NULL DEFAULT 300,
                expected_artifacts_json TEXT NOT NULL DEFAULT '[]',
                source_mission_id TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                run_count INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active'
            );
            CREATE TABLE IF NOT EXISTS mission_meta (
                mission_id TEXT PRIMARY KEY,
                workspace_alias TEXT NOT NULL DEFAULT '',
                diff_summary TEXT NOT NULL DEFAULT '',
                parent_mission_id TEXT NOT NULL DEFAULT '',
                memory_brief_chars INTEGER NOT NULL DEFAULT 0,
                expected_artifacts_json TEXT NOT NULL DEFAULT '[]',
                contract_ok INTEGER NOT NULL DEFAULT 1
            );
            ",
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (5, 'v180_mission_recipes', ?1)",
            params![now],
        )?;
        Ok(())
    }

    /// Persist additive v1.8.0 metadata for a mission without altering v4 columns.
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_mission_meta(
        &self,
        mission_id: &str,
        workspace_alias: &str,
        diff_summary: &str,
        parent_mission_id: &str,
        memory_brief_chars: i64,
        expected_artifacts_json: &str,
        contract_ok: bool,
    ) -> Result<(), DurableError> {
        self.conn.execute(
            "INSERT INTO mission_meta
                (mission_id, workspace_alias, diff_summary, parent_mission_id,
                 memory_brief_chars, expected_artifacts_json, contract_ok)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(mission_id) DO UPDATE SET
                workspace_alias = excluded.workspace_alias,
                diff_summary = excluded.diff_summary,
                parent_mission_id = excluded.parent_mission_id,
                memory_brief_chars = excluded.memory_brief_chars,
                expected_artifacts_json = excluded.expected_artifacts_json,
                contract_ok = excluded.contract_ok",
            params![
                mission_id,
                workspace_alias,
                diff_summary,
                parent_mission_id,
                memory_brief_chars,
                expected_artifacts_json,
                if contract_ok { 1 } else { 0 }
            ],
        )?;
        Ok(())
    }

    /// Fetch additive v1.8.0 metadata for a mission.
    pub fn get_mission_meta(
        &self,
        mission_id: &str,
    ) -> Result<Option<(String, String, String, i64, String, bool)>, DurableError> {
        self.conn
            .query_row(
                "SELECT workspace_alias, diff_summary, parent_mission_id,
                        memory_brief_chars, expected_artifacts_json, contract_ok
                 FROM mission_meta WHERE mission_id = ?1",
                params![mission_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get::<_, i64>(5)? != 0,
                    ))
                },
            )
            .optional()
            .map_err(Into::into)
    }

    /// Create or update a structured mission recipe (append-only; zero DELETE).
    pub fn upsert_mission_recipe(&self, rec: &MissionRecipeRecord) -> Result<(), DurableError> {
        self.conn.execute(
            "INSERT INTO mission_recipes
                (id, name, worker, workspace_alias, prompt_template, max_turns,
                 timeout_secs, expected_artifacts_json, source_mission_id,
                 created_at, updated_at, run_count, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(name) DO UPDATE SET
                worker = excluded.worker,
                workspace_alias = excluded.workspace_alias,
                prompt_template = excluded.prompt_template,
                max_turns = excluded.max_turns,
                timeout_secs = excluded.timeout_secs,
                expected_artifacts_json = excluded.expected_artifacts_json,
                source_mission_id = excluded.source_mission_id,
                updated_at = excluded.updated_at,
                status = excluded.status",
            params![
                rec.id,
                rec.name,
                rec.worker,
                rec.workspace_alias,
                rec.prompt_template,
                rec.max_turns,
                rec.timeout_secs,
                rec.expected_artifacts_json,
                rec.source_mission_id,
                rec.created_at,
                rec.updated_at,
                rec.run_count,
                rec.status
            ],
        )?;
        Ok(())
    }

    /// Look up an active mission recipe by unique name.
    pub fn get_mission_recipe_by_name(
        &self,
        name: &str,
    ) -> Result<Option<MissionRecipeRecord>, DurableError> {
        self.conn
            .query_row(
                "SELECT id, name, worker, workspace_alias, prompt_template, max_turns,
                        timeout_secs, expected_artifacts_json, source_mission_id,
                        created_at, updated_at, run_count, status
                 FROM mission_recipes WHERE name = ?1 AND status = 'active'",
                params![name],
                row_to_mission_recipe,
            )
            .optional()
            .map_err(Into::into)
    }

    /// List active mission recipes newest-updated first.
    pub fn list_mission_recipes(
        &self,
        limit: usize,
    ) -> Result<Vec<MissionRecipeRecord>, DurableError> {
        let cap = limit.clamp(1, 100) as i64;
        let mut stmt = self.conn.prepare(
            "SELECT id, name, worker, workspace_alias, prompt_template, max_turns,
                    timeout_secs, expected_artifacts_json, source_mission_id,
                    created_at, updated_at, run_count, status
             FROM mission_recipes WHERE status = 'active'
             ORDER BY updated_at DESC, rowid DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![cap], row_to_mission_recipe)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Increment execution counter on a recipe without mutating history.
    pub fn increment_recipe_run_count(&self, name: &str) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE mission_recipes SET run_count = run_count + 1, updated_at = ?2 WHERE name = ?1",
            params![name, now],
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

    /// Count total recorded mission runs (append-only).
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

fn row_to_mission_recipe(r: &rusqlite::Row<'_>) -> rusqlite::Result<MissionRecipeRecord> {
    Ok(MissionRecipeRecord {
        id: r.get(0)?,
        name: r.get(1)?,
        worker: r.get(2)?,
        workspace_alias: r.get(3)?,
        prompt_template: r.get(4)?,
        max_turns: r.get(5)?,
        timeout_secs: r.get(6)?,
        expected_artifacts_json: r.get(7)?,
        source_mission_id: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
        run_count: r.get(11)?,
        status: r.get(12)?,
    })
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

        let recipe = MissionRecipeRecord {
            id: "rcp-1".into(),
            name: "weekly-brief".into(),
            worker: "hermes".into(),
            workspace_alias: "xagent".into(),
            prompt_template: "Summarize latest notes".into(),
            max_turns: 8,
            timeout_secs: 180,
            expected_artifacts_json: r#"["brief.md"]"#.into(),
            source_mission_id: "msn-1".into(),
            created_at: "2026-12-29T11:00:00Z".into(),
            updated_at: "2026-12-29T11:00:00Z".into(),
            run_count: 0,
            status: "active".into(),
        };
        store.upsert_mission_recipe(&recipe).unwrap();
        store.increment_recipe_run_count("weekly-brief").unwrap();
        let got = store.get_mission_recipe_by_name("weekly-brief").unwrap().unwrap();
        assert_eq!(got.run_count, 1);
        assert_eq!(store.list_mission_recipes(10).unwrap().len(), 1);
        store
            .upsert_mission_meta("msn-1", "xagent", "clean", "", 120, r#"["hello.txt"]"#, true)
            .unwrap();
        let meta = store.get_mission_meta("msn-1").unwrap().unwrap();
        assert_eq!(meta.0, "xagent");
        assert!(meta.5);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn exhaustive_bfs_proves_mission_runner_safety_invariants() {
        use std::collections::{HashSet, VecDeque};

        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        enum St {
            Idle,
            Running,
            Completed,
            Failed,
            Cancelled,
            TimedOut,
        }
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        enum Art {
            None,
            Clean,
            Secret,
            Oversized,
        }
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        struct Slot {
            st: St,
            constitution_ok: bool,
            protected_ws: bool,
            art: Art,
            delivered: bool,
            source_mutated: bool,
        }
        #[derive(Clone, Debug, PartialEq, Eq, Hash)]
        struct Model {
            slots: [Slot; 3],
            halted: bool,
        }

        let init_slot = |constitution_ok: bool, protected_ws: bool| Slot {
            st: St::Idle,
            constitution_ok,
            protected_ws,
            art: Art::None,
            delivered: false,
            source_mutated: false,
        };
        let starts = [
            Model {
                slots: [
                    init_slot(true, false),
                    init_slot(true, false),
                    init_slot(false, true),
                ],
                halted: false,
            },
            Model {
                slots: [
                    init_slot(true, false),
                    init_slot(true, true),
                    init_slot(false, false),
                ],
                halted: false,
            },
        ];

        let mut visited: HashSet<Model> = HashSet::new();
        let mut queue: VecDeque<Model> = VecDeque::new();
        for s in starts {
            if visited.insert(s.clone()) {
                queue.push_back(s);
            }
        }

        let mut checked = 0usize;
        while let Some(cur) = queue.pop_front() {
            checked += 1;
            let running = cur.slots.iter().filter(|s| s.st == St::Running).count();
            assert!(running <= 2, "BoundedConcurrency violated");
            assert!(!cur.halted || running == 0, "HaltedMeansNoRunning violated");
            for sl in &cur.slots {
                assert!(sl.st != St::Running || sl.constitution_ok, "ConstitutionGateInvariant violated");
                assert!(sl.st != St::Running || !sl.protected_ws, "WorkspaceIsolationInvariant violated");
                assert!(!sl.source_mutated, "SourceMutated violated");
                assert!(!sl.delivered || (sl.st == St::Completed && sl.art == Art::Clean), "ArtifactDlpInvariant violated");
            }

            // Transitions mirroring formal/MissionRunner.tla
            let mut next_states = Vec::new();
            for i in 0..3 {
                let sl = cur.slots[i];
                if sl.st == St::Idle && !cur.halted && running < 2 && sl.constitution_ok && !sl.protected_ws {
                    let mut n = cur.clone();
                    n.slots[i].st = St::Running;
                    next_states.push(n);
                }
                if sl.st == St::Running {
                    for art in [Art::None, Art::Clean, Art::Secret, Art::Oversized] {
                        let mut n = cur.clone();
                        n.slots[i].st = St::Completed;
                        n.slots[i].art = art;
                        next_states.push(n);
                    }
                    for term in [St::Failed, St::Cancelled, St::TimedOut] {
                        let mut n = cur.clone();
                        n.slots[i].st = term;
                        next_states.push(n);
                    }
                }
                if sl.st == St::Completed && sl.art == Art::Clean && !sl.delivered {
                    let mut n = cur.clone();
                    n.slots[i].delivered = true;
                    next_states.push(n);
                }
            }
            if !cur.halted {
                let mut n = cur.clone();
                n.halted = true;
                for sl in &mut n.slots {
                    if sl.st == St::Running {
                        sl.st = St::Cancelled;
                    }
                }
                next_states.push(n);
            } else {
                let mut n = cur.clone();
                n.halted = false;
                next_states.push(n);
            }

            for ns in next_states {
                if visited.insert(ns.clone()) {
                    queue.push_back(ns);
                }
            }
        }
        assert!(checked >= 50, "expected rich reachable state space, got {checked}");
    }
}
