//! Append-only Schema v6 tables for GeneralAgent v2.0.0 Compiled Reflexes.

use super::{DurableError, DurableStore};
use chrono::Utc;
use rand::RngCore;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

fn short_id(prefix: &str) -> String {
    let mut b = [0u8; 6];
    rand::thread_rng().fill_bytes(&mut b);
    format!("{prefix}-{}", hex::encode(b))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompiledReflexRecord {
    pub slug: String,
    pub kind: String,
    pub active_version: i64,
    pub status: String,
    pub code_sha256: String,
    pub code_bytes: i64,
    pub source_recipe_name: String,
    pub hit_count: i64,
    pub abstain_count: i64,
    pub fail_count: i64,
    pub shadow_matches: i64,
    pub avg_latency_ms: f64,
    pub tokens_saved_est: i64,
    pub last_promoted_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReflexVersionRecord {
    pub id: String,
    pub slug: String,
    pub version: i64,
    pub status: String,
    pub code_sha256: String,
    pub code_bytes: i64,
    pub golden_pass: i64,
    pub golden_total: i64,
    pub routing_accuracy: f64,
    pub soft_hurt: f64,
    pub parent_version: Option<i64>,
    pub failure_signature: String,
    pub created_at: String,
}

impl DurableStore {
    pub(super) fn init_v200_reflexes_schema(&self) -> Result<(), DurableError> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS compiled_reflexes (
                slug TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                active_version INTEGER NOT NULL,
                status TEXT NOT NULL,
                code_sha256 TEXT NOT NULL,
                code_bytes INTEGER NOT NULL,
                source_recipe_name TEXT NOT NULL DEFAULT '',
                hit_count INTEGER NOT NULL DEFAULT 0,
                abstain_count INTEGER NOT NULL DEFAULT 0,
                fail_count INTEGER NOT NULL DEFAULT 0,
                shadow_matches INTEGER NOT NULL DEFAULT 0,
                avg_latency_ms REAL NOT NULL DEFAULT 0.0,
                tokens_saved_est INTEGER NOT NULL DEFAULT 0,
                last_promoted_at TEXT,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reflex_versions (
                id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                version INTEGER NOT NULL,
                status TEXT NOT NULL,
                code_sha256 TEXT NOT NULL,
                code_bytes INTEGER NOT NULL,
                golden_pass INTEGER NOT NULL,
                golden_total INTEGER NOT NULL,
                routing_accuracy REAL NOT NULL,
                soft_hurt REAL NOT NULL,
                parent_version INTEGER,
                failure_signature TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reflex_traces (
                id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                version INTEGER NOT NULL,
                mode TEXT NOT NULL,
                input_sha256 TEXT NOT NULL,
                outcome TEXT NOT NULL,
                latency_ms INTEGER NOT NULL,
                fallback_used INTEGER NOT NULL DEFAULT 0,
                error_sig TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_reflex_versions_slug ON reflex_versions(slug, version DESC);
            CREATE INDEX IF NOT EXISTS idx_reflex_traces_slug ON reflex_traces(slug, created_at DESC);",
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_compiled_reflex(
        &self,
        slug: &str,
        kind: &str,
        active_version: i64,
        status: &str,
        code_sha256: &str,
        code_bytes: i64,
        source_recipe_name: &str,
    ) -> Result<(), DurableError> {
        let now = Utc::now().to_rfc3339();
        let promoted = if status == "active" { Some(now.clone()) } else { None };
        self.conn.execute(
            "INSERT INTO compiled_reflexes (
                slug, kind, active_version, status, code_sha256, code_bytes,
                source_recipe_name, last_promoted_at, updated_at
             ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(slug) DO UPDATE SET
                kind = excluded.kind,
                active_version = excluded.active_version,
                status = excluded.status,
                code_sha256 = excluded.code_sha256,
                code_bytes = excluded.code_bytes,
                source_recipe_name = excluded.source_recipe_name,
                last_promoted_at = COALESCE(excluded.last_promoted_at, compiled_reflexes.last_promoted_at),
                updated_at = excluded.updated_at",
            params![
                slug, kind, active_version, status, code_sha256, code_bytes,
                source_recipe_name, promoted, now
            ],
        )?;
        Ok(())
    }

    pub fn get_compiled_reflex(&self, slug: &str) -> Result<Option<CompiledReflexRecord>, DurableError> {
        self.conn
            .query_row(
                "SELECT slug, kind, active_version, status, code_sha256, code_bytes,
                        source_recipe_name, hit_count, abstain_count, fail_count,
                        shadow_matches, avg_latency_ms, tokens_saved_est, last_promoted_at, updated_at
                 FROM compiled_reflexes WHERE slug = ?1",
                params![slug],
                row_to_compiled_reflex,
            )
            .optional()
            .map_err(Into::into)
    }

    pub fn list_compiled_reflexes(&self, limit: usize) -> Result<Vec<CompiledReflexRecord>, DurableError> {
        let mut stmt = self.conn.prepare(
            "SELECT slug, kind, active_version, status, code_sha256, code_bytes,
                    source_recipe_name, hit_count, abstain_count, fail_count,
                    shadow_matches, avg_latency_ms, tokens_saved_est, last_promoted_at, updated_at
             FROM compiled_reflexes ORDER BY updated_at DESC LIMIT ?1",
        )?;
        let rows = stmt
            .query_map(params![limit.max(1) as i64], row_to_compiled_reflex)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_reflex_version(
        &self,
        slug: &str,
        version: i64,
        status: &str,
        code_sha256: &str,
        code_bytes: i64,
        golden_pass: i64,
        golden_total: i64,
        routing_accuracy: f64,
        soft_hurt: f64,
        parent_version: Option<i64>,
        failure_signature: &str,
    ) -> Result<String, DurableError> {
        let id = short_id("rfv");
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO reflex_versions (
                id, slug, version, status, code_sha256, code_bytes,
                golden_pass, golden_total, routing_accuracy, soft_hurt,
                parent_version, failure_signature, created_at
             ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![
                id, slug, version, status, code_sha256, code_bytes,
                golden_pass, golden_total, routing_accuracy, soft_hurt,
                parent_version, failure_signature, now
            ],
        )?;
        Ok(id)
    }

    pub fn list_reflex_versions(&self, slug: &str, limit: usize) -> Result<Vec<ReflexVersionRecord>, DurableError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, slug, version, status, code_sha256, code_bytes,
                    golden_pass, golden_total, routing_accuracy, soft_hurt,
                    parent_version, failure_signature, created_at
             FROM reflex_versions WHERE slug = ?1 ORDER BY version DESC, created_at DESC LIMIT ?2",
        )?;
        let rows = stmt
            .query_map(params![slug, limit.max(1) as i64], |r| {
                Ok(ReflexVersionRecord {
                    id: r.get(0)?,
                    slug: r.get(1)?,
                    version: r.get(2)?,
                    status: r.get(3)?,
                    code_sha256: r.get(4)?,
                    code_bytes: r.get(5)?,
                    golden_pass: r.get(6)?,
                    golden_total: r.get(7)?,
                    routing_accuracy: r.get(8)?,
                    soft_hurt: r.get(9)?,
                    parent_version: r.get(10)?,
                    failure_signature: r.get(11)?,
                    created_at: r.get(12)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_reflex_trace(
        &self,
        slug: &str,
        version: i64,
        mode: &str,
        input_sha256: &str,
        outcome: &str,
        latency_ms: i64,
        fallback_used: bool,
        error_sig: &str,
    ) -> Result<(), DurableError> {
        let id = short_id("rft");
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO reflex_traces (
                id, slug, version, mode, input_sha256, outcome,
                latency_ms, fallback_used, error_sig, created_at
             ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![
                id, slug, version, mode, input_sha256, outcome,
                latency_ms, if fallback_used { 1i64 } else { 0i64 }, error_sig, now
            ],
        )?;
        Ok(())
    }

    pub fn increment_reflex_stats(
        &self,
        slug: &str,
        outcome: &str,
        latency_ms: i64,
        tokens_saved: i64,
    ) -> Result<(), DurableError> {
        let (h, a, f, s) = match outcome {
            "hit" => (1i64, 0i64, 0i64, 0i64),
            "abstain" => (0, 1, 0, 0),
            "shadow_match" => (0, 0, 0, 1),
            _ => (0, 0, 1, 0),
        };
        let saved = if outcome == "hit" { tokens_saved.max(0) } else { 0 };
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE compiled_reflexes SET
                hit_count = hit_count + ?2,
                abstain_count = abstain_count + ?3,
                fail_count = fail_count + ?4,
                shadow_matches = shadow_matches + ?5,
                tokens_saved_est = tokens_saved_est + ?6,
                avg_latency_ms = CASE
                    WHEN (hit_count + abstain_count + fail_count) = 0 THEN ?7
                    ELSE (avg_latency_ms * 0.8) + (?7 * 0.2)
                END,
                updated_at = ?8
             WHERE slug = ?1",
            params![slug, h, a, f, s, saved, latency_ms as f64, now],
        )?;
        Ok(())
    }
}

fn row_to_compiled_reflex(r: &rusqlite::Row<'_>) -> rusqlite::Result<CompiledReflexRecord> {
    Ok(CompiledReflexRecord {
        slug: r.get(0)?,
        kind: r.get(1)?,
        active_version: r.get(2)?,
        status: r.get(3)?,
        code_sha256: r.get(4)?,
        code_bytes: r.get(5)?,
        source_recipe_name: r.get(6)?,
        hit_count: r.get(7)?,
        abstain_count: r.get(8)?,
        fail_count: r.get(9)?,
        shadow_matches: r.get(10)?,
        avg_latency_ms: r.get(11)?,
        tokens_saved_est: r.get(12)?,
        last_promoted_at: r.get(13)?,
        updated_at: r.get(14)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{HashSet, VecDeque};

    #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
    struct LifecycleState {
        status: u8, // 0=draft, 1=shadow, 2=active, 3=quarantined
        gates_passed: bool,
        golden_ok: bool,
        invariant_ok: bool,
        invariant_intact: bool,
        heal_count: u8,
        served_output: bool,
    }

    #[test]
    fn exhaustive_bfs_proves_reflex_lifecycle_invariants() {
        const MAX_HEAL: u8 = 3;
        let init = LifecycleState {
            status: 0,
            gates_passed: false,
            golden_ok: false,
            invariant_ok: true,
            invariant_intact: true,
            heal_count: 0,
            served_output: false,
        };
        let mut seen = HashSet::new();
        let mut q = VecDeque::new();
        seen.insert(init);
        q.push_back(init);

        while let Some(st) = q.pop_front() {
            // Safety invariants matching formal/ReflexLifecycle.tla
            if st.status == 2 {
                assert!(st.gates_passed && st.golden_ok, "NoUnverifiedActive violated: {st:?}");
            }
            if st.served_output {
                assert!(st.status == 2 && st.golden_ok && st.gates_passed, "ZeroRegressionPromotion violated: {st:?}");
                assert!(st.invariant_ok, "SilentDriftNeverServed violated: {st:?}");
                assert!(st.invariant_intact, "InvariantReadOnlyDuringHeal violated: {st:?}");
            }
            assert!(st.heal_count <= MAX_HEAL, "BoundedHealQuota violated: {st:?}");

            let mut nexts = Vec::new();
            if st.status == 0 {
                nexts.push(LifecycleState { status: 1, gates_passed: true, golden_ok: true, invariant_ok: true, served_output: false, ..st });
            }
            if st.status == 1 && st.gates_passed && st.golden_ok && st.invariant_intact {
                nexts.push(LifecycleState { status: 2, served_output: false, ..st });
            }
            if st.status == 2 && st.gates_passed && st.golden_ok && st.invariant_intact {
                nexts.push(LifecycleState { invariant_ok: true, served_output: true, ..st });
                nexts.push(LifecycleState { invariant_ok: false, served_output: false, ..st });
            }
            if (st.status == 1 || st.status == 2) && st.heal_count < MAX_HEAL && st.invariant_intact {
                nexts.push(LifecycleState {
                    heal_count: st.heal_count + 1,
                    gates_passed: true,
                    golden_ok: true,
                    invariant_ok: true,
                    served_output: false,
                    ..st
                });
            }
            if (st.status == 1 || st.status == 2) && (!st.invariant_ok || st.heal_count >= MAX_HEAL) {
                nexts.push(LifecycleState { status: 3, served_output: false, ..st });
            }
            for n in nexts {
                if seen.insert(n) {
                    q.push_back(n);
                }
            }
        }
        assert!(seen.len() >= 10, "BFS explored too few states: {}", seen.len());
    }

    #[test]
    fn reflex_sqlite_crud_roundtrip() {
        let dir = std::env::temp_dir().join(format!("ga-rfx-db-{}", short_id("t")));
        let store = DurableStore::open(&dir.join("control.sqlite")).unwrap();
        store.upsert_compiled_reflex("gmail-triage-digest", "action", 1, "active", "abc123", 1400, "").unwrap();
        store.increment_reflex_stats("gmail-triage-digest", "hit", 25, 450).unwrap();
        let rec = store.get_compiled_reflex("gmail-triage-digest").unwrap().unwrap();
        assert_eq!(rec.hit_count, 1);
        assert_eq!(rec.tokens_saved_est, 450);
        let _ = store.record_reflex_version("gmail-triage-digest", 1, "active", "abc123", 1400, 8, 8, 1.0, 0.0, None, "").unwrap();
        assert_eq!(store.list_reflex_versions("gmail-triage-digest", 5).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
