//! Append-only personal cognitive profile preferences & engineering lesson cards
//! (Zero Deletion: updates supersede prior active rows with lineage preserved).

use super::{MemoryError, MemoryStore, SelfPlanePref};
use chrono::Utc;
use rand::RngCore;
use rusqlite::params;
use serde::{Deserialize, Serialize};

fn random_hex_id(prefix: &str, bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len];
    rand::thread_rng().fill_bytes(&mut buf);
    format!("{prefix}-{}", hex::encode(buf))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LessonCard {
    pub id: String,
    pub domain: String,
    pub title: String,
    pub rule_text: String,
    pub evidence_ref: String,
    pub confidence: f64,
    pub status: String, // "active" | "superseded"
    pub created_at: String,
    #[serde(default)]
    pub hit_count: i64,
    #[serde(default)]
    pub last_hit_at: Option<String>,
}

impl MemoryStore {
    pub(super) fn init_v11_schema(&self) -> Result<(), MemoryError> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS lesson_cards (
                id TEXT PRIMARY KEY,
                domain TEXT NOT NULL,
                title TEXT NOT NULL,
                rule_text TEXT NOT NULL,
                evidence_ref TEXT NOT NULL,
                confidence REAL NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_lesson_domain_status
                ON lesson_cards(domain, status);
            ",
        )?;
        // Idempotent v1.2 migrations for hit tracking (existing DBs silently ignore duplicates).
        let _ = self.conn.execute(
            "ALTER TABLE lesson_cards ADD COLUMN hit_count INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = self
            .conn
            .execute("ALTER TABLE lesson_cards ADD COLUMN last_hit_at TEXT", []);
        Ok(())
    }

    pub fn list_active_prefs(&self) -> Result<Vec<SelfPlanePref>, MemoryError> {
        let mut stmt = self.conn.prepare(
            "SELECT pref_key, pref_value, evidence_trace_id, status, updated_at
             FROM self_plane_prefs
             WHERE status = 'active'
             ORDER BY pref_key ASC, rowid_id DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SelfPlanePref {
                key: r.get(0)?,
                value: r.get(1)?,
                evidence_trace_id: r.get(2)?,
                status: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Append a lesson card, marking any prior active card with the same `(domain, title)`
    /// as `superseded` (never deletes rows).
    pub fn add_lesson_card(
        &self,
        domain: &str,
        title: &str,
        rule_text: &str,
        evidence_ref: &str,
        confidence: f64,
    ) -> Result<LessonCard, MemoryError> {
        let domain_trim = domain.trim();
        let title_trim = title.trim();
        let rule_trim = rule_text.trim();
        let conf = confidence.clamp(0.0, 1.0);
        let now = Utc::now().to_rfc3339();
        let id = random_hex_id("lsn", 8);

        self.conn.execute(
            "UPDATE lesson_cards SET status = 'superseded'
             WHERE lower(domain) = lower(?1) AND lower(title) = lower(?2) AND status = 'active'",
            params![domain_trim, title_trim],
        )?;
        self.conn.execute(
            "INSERT INTO lesson_cards
                (id, domain, title, rule_text, evidence_ref, confidence, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7)",
            params![id, domain_trim, title_trim, rule_trim, evidence_ref.trim(), conf, now],
        )?;

        Ok(LessonCard {
            id,
            domain: domain_trim.to_string(),
            title: title_trim.to_string(),
            rule_text: rule_trim.to_string(),
            evidence_ref: evidence_ref.trim().to_string(),
            confidence: conf,
            status: "active".to_string(),
            created_at: now,
            hit_count: 0,
            last_hit_at: None,
        })
    }

    /// Increment recall hit counter for a lesson card (used for relevance & future pruning).
    pub fn record_lesson_hit(&self, id: &str) -> Result<(), MemoryError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE lesson_cards SET hit_count = hit_count + 1, last_hit_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    /// Consolidate normalized-duplicate active lesson cards, marking older duplicates
    /// `superseded` while keeping every row (Zero Deletion).
    pub fn consolidate_duplicate_lessons(&self) -> Result<usize, MemoryError> {
        let active = self.list_active_lessons(500)?;
        let mut seen = std::collections::HashSet::new();
        let mut superseded = 0usize;
        for card in active {
            let norm: String = card
                .rule_text
                .to_ascii_lowercase()
                .chars()
                .filter(|c| c.is_alphanumeric() || !c.is_ascii())
                .collect();
            let key = format!("{}::{norm}", card.domain.to_ascii_lowercase());
            if !seen.insert(key) {
                self.conn.execute(
                    "UPDATE lesson_cards SET status = 'superseded' WHERE id = ?1",
                    params![card.id],
                )?;
                superseded += 1;
            }
        }
        Ok(superseded)
    }

    pub fn list_active_lessons(&self, limit: usize) -> Result<Vec<LessonCard>, MemoryError> {
        let cap = limit.max(1).min(200) as i64;
        let mut stmt = self.conn.prepare(
            "SELECT id, domain, title, rule_text, evidence_ref, confidence, status, created_at, hit_count, last_hit_at
             FROM lesson_cards
             WHERE status = 'active'
             ORDER BY created_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![cap], row_to_lesson)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn search_lessons(&self, query: &str, limit: usize) -> Result<Vec<LessonCard>, MemoryError> {
        let tokens: Vec<String> = query
            .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
            .map(|t| t.trim().to_ascii_lowercase())
            .filter(|t| t.chars().count() >= 2)
            .collect();
        if tokens.is_empty() {
            return self.list_active_lessons(limit);
        }
        let all = self.list_active_lessons(200)?;
        let mut scored: Vec<(usize, LessonCard)> = all
            .into_iter()
            .filter_map(|card| {
                let hay = format!(
                    "{} {} {}",
                    card.domain, card.title, card.rule_text
                )
                .to_ascii_lowercase();
                let hits = tokens.iter().filter(|t| hay.contains(t.as_str())).count();
                if hits > 0 {
                    Some((hits, card))
                } else {
                    None
                }
            })
            .collect();
        scored.sort_by(|a, b| b.0.cmp(&a.0));
        Ok(scored
            .into_iter()
            .take(limit.max(1))
            .map(|(_, c)| c)
            .collect())
    }

    pub fn count_active_lessons(&self) -> Result<usize, MemoryError> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM lesson_cards WHERE status = 'active'",
            [],
            |r| r.get(0),
        )?;
        Ok(count.max(0) as usize)
    }

    /// Seed baseline non-sensitive owner preferences and verified engineering lessons
    /// only when both `self_plane_prefs` and `lesson_cards` are empty.
    pub fn seed_default_profile_if_empty(&self) -> Result<usize, MemoryError> {
        let pref_count: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM self_plane_prefs", [], |r| r.get(0))?;
        let lesson_count: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM lesson_cards", [], |r| r.get(0))?;
        if pref_count > 0 || lesson_count > 0 {
            return Ok(0);
        }

        let mut seeded = 0usize;
        let prefs = [
            ("chat_language", "zh-CN", "seed-v1.1"),
            ("code_docs_language", "en-US", "seed-v1.1"),
            ("decision_policy", "own_O_escalate_T_only", "seed-v1.1"),
            ("social_mail_policy", "read_only_social_draft_only_email", "seed-v1.1"),
            ("deletion_policy", "append_only_never_delete", "seed-v1.1"),
            ("finance_policy", "strict_zero_finance", "seed-v1.1"),
        ];
        for (k, v, ev) in prefs {
            self.set_self_plane_pref(k, v, ev)?;
            seeded += 1;
        }

        let lessons = [
            (
                "ca-ts-tra",
                "TRA Diagram Parity",
                "Preserve native AWS4 icons, no-fill nested groups, and zone-band layout in Draw.io TRA diagrams.",
                "v0.3.0-full-suite-local",
                0.98,
            ),
            (
                "aws-placement",
                "Edge and Regional Services Outside VPC",
                "AWS edge and regional services (CloudFront, Route 53, WAF, S3, IAM, KMS, DynamoDB, CloudWatch) must never be placed inside VPC or subnet frames.",
                "ica-tra-r04",
                0.99,
            ),
            (
                "ca-ts-recall",
                "Multi-Origin Recall Audits",
                "Multi-origin architectures (for example CloudFront serving both S3 static webpages and ALB/API origins) require explicit recall audits across all origins.",
                "ica-tra-r03",
                0.96,
            ),
            (
                "eval-integrity",
                "No Fake 100s or Hardcoded Fixtures",
                "Verifiers must never emit fabricated perfect scores or hardcode fixture IDs; every score must come from real structural or rendered evidence.",
                "core-04",
                0.99,
            ),
        ];
        for (domain, title, rule, ev, conf) in lessons {
            self.add_lesson_card(domain, title, rule, ev, conf)?;
            seeded += 1;
        }
        Ok(seeded)
    }
}

fn row_to_lesson(r: &rusqlite::Row<'_>) -> rusqlite::Result<LessonCard> {
    Ok(LessonCard {
        id: r.get(0)?,
        domain: r.get(1)?,
        title: r.get(2)?,
        rule_text: r.get(3)?,
        evidence_ref: r.get(4)?,
        confidence: r.get(5)?,
        status: r.get(6)?,
        created_at: r.get(7)?,
        hit_count: r.get::<_, i64>(8).unwrap_or(0),
        last_hit_at: r.get::<_, Option<String>>(9).unwrap_or(None),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_store(label: &str) -> (std::path::PathBuf, MemoryStore) {
        let dir = std::env::temp_dir().join(format!("ga_lsn_{}_{}", label, uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("memory.sqlite");
        let store = MemoryStore::open(&path).unwrap();
        (dir, store)
    }

    #[test]
    fn seed_is_idempotent_and_lesson_supersedes_without_deleting() {
        let (dir, store) = temp_store("seed");
        let first = store.seed_default_profile_if_empty().unwrap();
        assert_eq!(first, 10);
        let second = store.seed_default_profile_if_empty().unwrap();
        assert_eq!(second, 0);

        let prefs = store.list_active_prefs().unwrap();
        assert_eq!(prefs.len(), 6);
        assert_eq!(store.list_active_lessons(20).unwrap().len(), 4);

        let updated = store
            .add_lesson_card(
                "aws-placement",
                "Edge and Regional Services Outside VPC",
                "S3 static web origins, CloudFront, WAF, IAM, KMS, and Route 53 always sit outside VPC frames.",
                "r05",
                1.0,
            )
            .unwrap();
        assert_eq!(updated.status, "active");

        let active = store.list_active_lessons(20).unwrap();
        assert_eq!(active.len(), 4);
        let total_rows: i64 = store
            .conn
            .query_row("SELECT COUNT(*) FROM lesson_cards", [], |r| r.get(0))
            .unwrap();
        assert_eq!(total_rows, 5);

        let hits = store.search_lessons("cloudfront vpc", 5).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].domain, "aws-placement");
        store.record_lesson_hit(&hits[0].id).unwrap();
        let after_hit = store.list_active_lessons(10).unwrap();
        assert!(after_hit.iter().any(|c| c.id == hits[0].id && c.hit_count == 1));

        store
            .add_lesson_card("owner_correction", "Dup 1", "Always keep S3 outside VPC!", "e1", 0.9)
            .unwrap();
        store
            .add_lesson_card("owner_correction", "Dup 2", "always keep s3 outside vpc", "e2", 0.9)
            .unwrap();
        let merged = store.consolidate_duplicate_lessons().unwrap();
        assert_eq!(merged, 1);
        let _ = fs::remove_dir_all(dir);
    }
}
