//! Layer 02 L2 Hot Memory (Mission 3.2):
//! - 7-section `IssueSpace` structured brief
//! - `WorkLedgerEntry`, `BenchCard`, and superseded-lineage `SelfPlanePref`
//! - `LCM` lossless summary DAG with `ACM` subtask breakpoint folding (Upgrade 4C)
//! - Logical forgetting via `Hot -> Warm` decay (Upgrade 4E, zero physical deletion)

pub mod kb_index;
pub mod lessons;

pub use kb_index::{KbHit, KbIndexStats, LocalKbIndex};
pub use lessons::LessonCard;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum MemoryError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("LCM node not found: {0}")]
    NodeNotFound(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueSpace {
    pub id: String,
    pub title: String,
    pub goal: String,
    pub constraints: String,
    pub current_state: String,
    pub evidence: String,
    pub open_questions: String,
    pub next_actions: String,
    pub lineage_parent: Option<String>,
    pub tier: String,
    pub last_accessed_unix: i64,
    pub access_count: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BenchCard {
    pub id: String,
    pub asset_kind: String, // "model" | "skill" | "tool"
    pub asset_name: String,
    pub metric_name: String,
    pub score: f64,
    pub latency_ms: f64,
    pub recorded_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelfPlanePref {
    pub key: String,
    pub value: String,
    pub evidence_trace_id: String,
    pub status: String, // "active" | "superseded"
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LcmNode {
    pub id: String,
    pub parent_id: Option<String>,
    pub kind: String, // "raw" | "summary"
    pub content: String,
    pub token_est: i64,
    pub tier: String, // "Hot" | "Warm"
    pub created_at: String,
}

/// Append-only SQLite WAL backing store for Layer 02 L2 hot memory.
/// No physical `DELETE` methods exist (Constitution 1).
pub struct MemoryStore {
    conn: Connection,
}

impl MemoryStore {
    pub fn open(path: &Path) -> Result<Self, MemoryError> {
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

    fn init_schema(&self) -> Result<(), MemoryError> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS issue_spaces (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                goal TEXT NOT NULL,
                constraints TEXT NOT NULL,
                current_state TEXT NOT NULL,
                evidence TEXT NOT NULL,
                open_questions TEXT NOT NULL,
                next_actions TEXT NOT NULL,
                lineage_parent TEXT,
                tier TEXT NOT NULL,
                last_accessed_unix INTEGER NOT NULL,
                access_count INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS work_ledger (
                id TEXT PRIMARY KEY,
                issue_id TEXT NOT NULL,
                action TEXT NOT NULL,
                artifact_ref TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS bench_cards (
                id TEXT PRIMARY KEY,
                asset_kind TEXT NOT NULL,
                asset_name TEXT NOT NULL,
                metric_name TEXT NOT NULL,
                score REAL NOT NULL,
                latency_ms REAL NOT NULL,
                recorded_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS self_plane_prefs (
                rowid_id INTEGER PRIMARY KEY AUTOINCREMENT,
                pref_key TEXT NOT NULL,
                pref_value TEXT NOT NULL,
                evidence_trace_id TEXT NOT NULL,
                status TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS lcm_nodes (
                id TEXT PRIMARY KEY,
                parent_id TEXT,
                kind TEXT NOT NULL,
                content TEXT NOT NULL,
                token_est INTEGER NOT NULL,
                tier TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            ",
        )?;
        self.init_v11_schema()?;
        self.init_v13_memory_schema()?;
        Ok(())
    }

    fn init_v13_memory_schema(&self) -> Result<(), MemoryError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            );
            ",
        )?;
        let mut has_thread_id = false;
        let mut has_role = false;
        {
            let mut stmt = self.conn.prepare("PRAGMA table_info(lcm_nodes)")?;
            let cols = stmt.query_map([], |r| r.get::<_, String>(1))?;
            for c in cols.flatten() {
                if c == "thread_id" {
                    has_thread_id = true;
                } else if c == "role" {
                    has_role = true;
                }
            }
        }
        if !has_thread_id {
            self.conn.execute(
                "ALTER TABLE lcm_nodes ADD COLUMN thread_id TEXT NOT NULL DEFAULT 'default'",
                [],
            )?;
        }
        if !has_role {
            self.conn.execute(
                "ALTER TABLE lcm_nodes ADD COLUMN role TEXT NOT NULL DEFAULT 'user'",
                [],
            )?;
        }
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_lcm_thread_rowid ON lcm_nodes(thread_id, kind)",
            [],
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1, 'base_v11', ?1)",
            params![now],
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'v13_thread_turns', ?1)",
            params![now],
        )?;
        Ok(())
    }

    pub fn upsert_issue(&self, issue: &IssueSpace) -> Result<(), MemoryError> {
        self.conn.execute(
            "INSERT INTO issue_spaces
                (id, title, goal, constraints, current_state, evidence, open_questions, next_actions, lineage_parent, tier, last_accessed_unix, access_count)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
                title=excluded.title, goal=excluded.goal, constraints=excluded.constraints,
                current_state=excluded.current_state, evidence=excluded.evidence,
                open_questions=excluded.open_questions, next_actions=excluded.next_actions,
                tier=excluded.tier, last_accessed_unix=excluded.last_accessed_unix,
                access_count=excluded.access_count",
            params![
                issue.id,
                issue.title,
                issue.goal,
                issue.constraints,
                issue.current_state,
                issue.evidence,
                issue.open_questions,
                issue.next_actions,
                issue.lineage_parent,
                issue.tier,
                issue.last_accessed_unix,
                issue.access_count
            ],
        )?;
        Ok(())
    }

    pub fn record_work_ledger(
        &self,
        id: &str,
        issue_id: &str,
        action: &str,
        artifact_ref: &str,
        status: &str,
    ) -> Result<(), MemoryError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO work_ledger (id, issue_id, action, artifact_ref, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, issue_id, action, artifact_ref, status, now],
        )?;
        Ok(())
    }

    pub fn record_bench_card(&self, card: &BenchCard) -> Result<(), MemoryError> {
        self.conn.execute(
            "INSERT INTO bench_cards (id, asset_kind, asset_name, metric_name, score, latency_ms, recorded_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                card.id,
                card.asset_kind,
                card.asset_name,
                card.metric_name,
                card.score,
                card.latency_ms,
                card.recorded_at
            ],
        )?;
        Ok(())
    }

    /// Update an owner preference by marking previous active rows `superseded` (Zero Deletion).
    pub fn set_self_plane_pref(
        &self,
        key: &str,
        value: &str,
        evidence_trace_id: &str,
    ) -> Result<(), MemoryError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE self_plane_prefs SET status = 'superseded' WHERE pref_key = ?1 AND status = 'active'",
            params![key],
        )?;
        self.conn.execute(
            "INSERT INTO self_plane_prefs (pref_key, pref_value, evidence_trace_id, status, updated_at) VALUES (?1, ?2, ?3, 'active', ?4)",
            params![key, value, evidence_trace_id, now],
        )?;
        Ok(())
    }

    pub fn get_active_pref(&self, key: &str) -> Result<Option<SelfPlanePref>, MemoryError> {
        self.conn
            .query_row(
                "SELECT pref_key, pref_value, evidence_trace_id, status, updated_at
                 FROM self_plane_prefs WHERE pref_key = ?1 AND status = 'active'
                 ORDER BY rowid_id DESC LIMIT 1",
                params![key],
                |r| {
                    Ok(SelfPlanePref {
                        key: r.get(0)?,
                        value: r.get(1)?,
                        evidence_trace_id: r.get(2)?,
                        status: r.get(3)?,
                        updated_at: r.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(Into::into)
    }

    /// Append a verbatim raw turn node into the `LCM` lossless DAG.
    pub fn append_raw_turn(&self, id: &str, content: &str, token_est: i64) -> Result<(), MemoryError> {
        self.append_thread_turn(id, "default", "user", content, token_est)
    }

    /// Append a thread-scoped verbatim turn (`user` or `assistant`) for multi-turn continuity.
    pub fn append_thread_turn(
        &self,
        id: &str,
        thread_id: &str,
        role: &str,
        content: &str,
        token_est: i64,
    ) -> Result<(), MemoryError> {
        let now = Utc::now().to_rfc3339();
        let tid = if thread_id.trim().is_empty() {
            "default"
        } else {
            thread_id.trim()
        };
        let r = if role.trim().is_empty() { "user" } else { role.trim() };
        self.conn.execute(
            "INSERT INTO lcm_nodes (id, parent_id, kind, content, token_est, tier, created_at, thread_id, role)
             VALUES (?1, NULL, 'raw', ?2, ?3, 'Hot', ?4, ?5, ?6)",
            params![id, content, token_est, now, tid, r],
        )?;
        Ok(())
    }

    /// Return the most recent `limit` turns for `thread_id` in chronological order `(role, content, created_at)`.
    pub fn recent_thread_turns(
        &self,
        thread_id: &str,
        limit: usize,
    ) -> Result<Vec<(String, String, String)>, MemoryError> {
        let tid = if thread_id.trim().is_empty() {
            "default"
        } else {
            thread_id.trim()
        };
        let cap = limit.clamp(1, 50) as i64;
        let mut stmt = self.conn.prepare(
            "SELECT role, content, created_at FROM lcm_nodes
             WHERE kind = 'raw' AND thread_id = ?1
             ORDER BY rowid DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![tid, cap], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        out.reverse();
        Ok(out)
    }

    /// `ACM` natural subtask breakpoint folding: links child nodes under a new summary node
    /// without deleting any raw child rows.
    pub fn fold_acm_breakpoint(
        &self,
        summary_id: &str,
        child_ids: &[&str],
        summary_text: &str,
        summary_tokens: i64,
    ) -> Result<(), MemoryError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO lcm_nodes (id, parent_id, kind, content, token_est, tier, created_at) VALUES (?1, NULL, 'summary', ?2, ?3, 'Hot', ?4)",
            params![summary_id, summary_text, summary_tokens, now],
        )?;
        for cid in child_ids {
            self.conn.execute(
                "UPDATE lcm_nodes SET parent_id = ?1 WHERE id = ?2",
                params![summary_id, cid],
            )?;
        }
        Ok(())
    }

    /// Losslessly expand a summary node back into its verbatim `raw` leaf nodes (Upgrade 4C).
    pub fn expand_lossless(&self, root_id: &str) -> Result<Vec<LcmNode>, MemoryError> {
        let root: Option<LcmNode> = self
            .conn
            .query_row(
                "SELECT id, parent_id, kind, content, token_est, tier, created_at FROM lcm_nodes WHERE id = ?1",
                params![root_id],
                row_to_lcm,
            )
            .optional()?;
        let root = root.ok_or_else(|| MemoryError::NodeNotFound(root_id.to_string()))?;
        let mut leaves = Vec::new();
        self.collect_leaves(&root, &mut leaves)?;
        Ok(leaves)
    }

    fn collect_leaves(&self, node: &LcmNode, out: &mut Vec<LcmNode>) -> Result<(), MemoryError> {
        if node.kind == "raw" {
            out.push(node.clone());
            return Ok(());
        }
        let mut stmt = self.conn.prepare(
            "SELECT id, parent_id, kind, content, token_est, tier, created_at
             FROM lcm_nodes WHERE parent_id = ?1 ORDER BY rowid ASC",
        )?;
        let rows = stmt.query_map(params![node.id], row_to_lcm)?;
        for row in rows {
            self.collect_leaves(&row?, out)?;
        }
        Ok(())
    }

    /// Logical forgetting (Upgrade 4E): demote stale `Hot` issues to `Warm` without deleting rows.
    pub fn run_decay_sweep(&self, now_unix: i64, hot_ttl_secs: i64) -> Result<usize, MemoryError> {
        let cutoff = now_unix - hot_ttl_secs;
        let changed = self.conn.execute(
            "UPDATE issue_spaces SET tier = 'Warm' WHERE tier = 'Hot' AND last_accessed_unix < ?1",
            params![cutoff],
        )?;
        Ok(changed)
    }

    pub fn list_hot_issues(&self) -> Result<Vec<IssueSpace>, MemoryError> {
        self.query_issues("SELECT id, title, goal, constraints, current_state, evidence, open_questions, next_actions, lineage_parent, tier, last_accessed_unix, access_count FROM issue_spaces WHERE tier = 'Hot' ORDER BY last_accessed_unix DESC", params![])
    }

    pub fn search_all_including_warm(&self, keyword: &str) -> Result<Vec<IssueSpace>, MemoryError> {
        let pat = format!("%{keyword}%");
        self.query_issues(
            "SELECT id, title, goal, constraints, current_state, evidence, open_questions, next_actions, lineage_parent, tier, last_accessed_unix, access_count
             FROM issue_spaces
             WHERE title LIKE ?1 OR goal LIKE ?1 OR current_state LIKE ?1
             ORDER BY last_accessed_unix DESC",
            params![pat],
        )
    }

    fn query_issues<P: rusqlite::Params>(
        &self,
        sql: &str,
        params: P,
    ) -> Result<Vec<IssueSpace>, MemoryError> {
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map(params, |r| {
            Ok(IssueSpace {
                id: r.get(0)?,
                title: r.get(1)?,
                goal: r.get(2)?,
                constraints: r.get(3)?,
                current_state: r.get(4)?,
                evidence: r.get(5)?,
                open_questions: r.get(6)?,
                next_actions: r.get(7)?,
                lineage_parent: r.get(8)?,
                tier: r.get(9)?,
                last_accessed_unix: r.get(10)?,
                access_count: r.get(11)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }
}

fn row_to_lcm(r: &rusqlite::Row<'_>) -> rusqlite::Result<LcmNode> {
    Ok(LcmNode {
        id: r.get(0)?,
        parent_id: r.get(1)?,
        kind: r.get(2)?,
        content: r.get(3)?,
        token_est: r.get(4)?,
        tier: r.get(5)?,
        created_at: r.get(6)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_mem(label: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ga_mem_{}_{}", label, uuid::Uuid::new_v4()));
        fs::create_dir_all(&d).unwrap();
        d.join("memory.sqlite")
    }

    #[test]
    fn issue_decay_moves_hot_to_warm_without_deleting() {
        let db = temp_mem("decay");
        let store = MemoryStore::open(&db).unwrap();
        store
            .upsert_issue(&IssueSpace {
                id: "iss-1".into(),
                title: "Old Task".into(),
                goal: "Migrate parser".into(),
                constraints: "zero delete".into(),
                current_state: "done".into(),
                evidence: "sha256:abc".into(),
                open_questions: "none".into(),
                next_actions: "archive".into(),
                lineage_parent: None,
                tier: "Hot".into(),
                last_accessed_unix: 100,
                access_count: 1,
            })
            .unwrap();
        assert_eq!(store.list_hot_issues().unwrap().len(), 1);
        let decayed = store.run_decay_sweep(1000, 500).unwrap();
        assert_eq!(decayed, 1);
        assert!(store.list_hot_issues().unwrap().is_empty());
        let all = store.search_all_including_warm("parser").unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].tier, "Warm");
        let _ = fs::remove_dir_all(db.parent().unwrap());
    }

    #[test]
    fn acm_fold_and_lcm_lossless_expand_recovers_raw_turns() {
        let db = temp_mem("lcm");
        let store = MemoryStore::open(&db).unwrap();
        store.append_raw_turn("r1", "raw turn one verbatim", 5).unwrap();
        store.append_raw_turn("r2", "raw turn two verbatim", 5).unwrap();
        store
            .fold_acm_breakpoint("s1", &["r1", "r2"], "summary of 1+2", 4)
            .unwrap();
        let leaves = store.expand_lossless("s1").unwrap();
        assert_eq!(leaves.len(), 2);
        assert_eq!(leaves[0].content, "raw turn one verbatim");
        assert_eq!(leaves[1].content, "raw turn two verbatim");
        let _ = fs::remove_dir_all(db.parent().unwrap());
    }

    #[test]
    fn self_plane_pref_supersedes_without_deleting_and_bench_card_saves() {
        let db = temp_mem("pref");
        let store = MemoryStore::open(&db).unwrap();
        store.set_self_plane_pref("reply_style", "short", "tr-1").unwrap();
        store.set_self_plane_pref("reply_style", "pyramid_450", "tr-2").unwrap();
        assert_eq!(
            store.get_active_pref("reply_style").unwrap().unwrap().value,
            "pyramid_450"
        );
        store
            .record_bench_card(&BenchCard {
                id: "bc-1".into(),
                asset_kind: "skill".into(),
                asset_name: "log-triage".into(),
                metric_name: "dev_score".into(),
                score: 1.0,
                latency_ms: 42.0,
                recorded_at: "2026-12-26T00:00:00Z".into(),
            })
            .unwrap();
        store.record_work_ledger("wl-1", "iss-1", "promote", "patch-1", "ok").unwrap();
        let _ = fs::remove_dir_all(db.parent().unwrap());
    }

    #[test]
    fn thread_turns_isolate_by_thread_id_and_return_chronological() {
        let db = temp_mem("threads");
        let store = MemoryStore::open(&db).unwrap();
        store.append_thread_turn("a1", "thr-a", "user", "First A", 2).unwrap();
        store.append_thread_turn("b1", "thr-b", "user", "Noise B", 2).unwrap();
        store.append_thread_turn("a2", "thr-a", "assistant", "Reply A", 2).unwrap();
        store.append_thread_turn("a3", "thr-a", "user", "Followup A", 2).unwrap();

        let a_turns = store.recent_thread_turns("thr-a", 10).unwrap();
        assert_eq!(a_turns.len(), 3);
        assert_eq!(a_turns[0].0, "user");
        assert_eq!(a_turns[0].1, "First A");
        assert_eq!(a_turns[1].0, "assistant");
        assert_eq!(a_turns[2].1, "Followup A");

        let last_two = store.recent_thread_turns("thr-a", 2).unwrap();
        assert_eq!(last_two.len(), 2);
        assert_eq!(last_two[0].1, "Reply A");
        assert_eq!(last_two[1].1, "Followup A");
        let _ = fs::remove_dir_all(db.parent().unwrap());
    }
}
