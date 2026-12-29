//! Incremental local Markdown KB indexer (SQLite WAL + FTS5 BM25 + CJK fallback).
//! Append-only metadata: disappeared files are marked `archived`, never deleted.

use super::MemoryError;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

const MAX_BODY_CHARS: usize = 8000;
const EXCERPT_CHARS: usize = 240;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KbIndexStats {
    pub total_docs: usize,
    pub indexed_this_run: usize,
    pub skipped_unchanged: usize,
    pub archived_missing: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KbHit {
    pub rel_path: String,
    pub title: String,
    pub category: String,
    pub score: f64,
    pub snippet: String,
}

pub struct LocalKbIndex {
    conn: Connection,
}

impl LocalKbIndex {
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
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            ",
        )?;
        let idx = Self { conn };
        idx.init_schema()?;
        Ok(idx)
    }

    fn init_schema(&self) -> Result<(), MemoryError> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS kb_docs (
                rel_path TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                tags TEXT NOT NULL,
                mtime_unix INTEGER NOT NULL,
                size_bytes INTEGER NOT NULL,
                content_hash TEXT NOT NULL,
                body_excerpt TEXT NOT NULL,
                status TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(
                rel_path UNINDEXED,
                title,
                category,
                tags,
                body,
                tokenize='unicode61'
            );
            ",
        )?;
        // Idempotent v1.4 Knowledge-RSI utility telemetry columns.
        let mut has_recall = false;
        let mut has_admitted = false;
        let mut has_last_ts = false;
        {
            let mut stmt = self.conn.prepare("PRAGMA table_info(kb_docs)")?;
            let cols = stmt.query_map([], |r| r.get::<_, String>(1))?;
            for c in cols.flatten() {
                match c.as_str() {
                    "recall_hits" => has_recall = true,
                    "admitted_hits" => has_admitted = true,
                    "last_recalled_unix" => has_last_ts = true,
                    _ => {}
                }
            }
        }
        if !has_recall {
            self.conn.execute("ALTER TABLE kb_docs ADD COLUMN recall_hits INTEGER NOT NULL DEFAULT 0", [])?;
        }
        if !has_admitted {
            self.conn.execute("ALTER TABLE kb_docs ADD COLUMN admitted_hits INTEGER NOT NULL DEFAULT 0", [])?;
        }
        if !has_last_ts {
            self.conn.execute("ALTER TABLE kb_docs ADD COLUMN last_recalled_unix INTEGER NOT NULL DEFAULT 0", [])?;
        }
        Ok(())
    }

    /// Record implicit retrieval utility for Knowledge-RSI (v1.4 Gear 1).
    pub fn record_recall_hit(&self, rel_path: &str, admitted: bool) -> Result<(), MemoryError> {
        let now = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let adm_inc: i64 = if admitted { 1 } else { 0 };
        self.conn.execute(
            "UPDATE kb_docs
             SET recall_hits = recall_hits + 1,
                 admitted_hits = admitted_hits + ?1,
                 last_recalled_unix = ?2
             WHERE rel_path = ?3",
            params![adm_inc, now, rel_path],
        )?;
        Ok(())
    }

    /// Summarize KB retrieval utility for `GET /kb/utility` and weekly Knowledge-RSI.
    pub fn utility_summary(&self, limit: usize) -> Result<serde_json::Value, MemoryError> {
        let (total_recall, total_admitted): (i64, i64) = self.conn.query_row(
            "SELECT COALESCE(SUM(recall_hits), 0), COALESCE(SUM(admitted_hits), 0) FROM kb_docs",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let cap = limit.clamp(1, 50) as i64;
        let mut stmt = self.conn.prepare(
            "SELECT rel_path, title, category, recall_hits, admitted_hits
             FROM kb_docs WHERE recall_hits > 0
             ORDER BY admitted_hits DESC, recall_hits DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![cap], |r| {
            Ok(serde_json::json!({
                "rel_path": r.get::<_, String>(0)?,
                "title": r.get::<_, String>(1)?,
                "category": r.get::<_, String>(2)?,
                "recall_hits": r.get::<_, i64>(3)?,
                "admitted_hits": r.get::<_, i64>(4)?,
            }))
        })?;
        let mut top = Vec::new();
        for r in rows {
            top.push(r?);
        }
        Ok(serde_json::json!({
            "total_recall_hits": total_recall,
            "total_admitted_hits": total_admitted,
            "top_recalled": top,
        }))
    }

    /// Incrementally index all `.md` files beneath `root_dir` into SQLite FTS5.
    /// Unchanged `(mtime_unix, size_bytes)` entries are skipped; missing files are archived.
    pub fn sync_markdown_root(&self, root_dir: &Path) -> Result<KbIndexStats, MemoryError> {
        self.sync_markdown_root_with_prefix(root_dir, "")
    }

    /// Incrementally index `.md` files beneath `root_dir` under an isolated namespace `prefix`
    /// (e.g. `""` for `xagent/kb`, `"brain/"` for `my-agent-brain/core`). Archiving missing
    /// files is strictly scoped to that namespace so separate roots never cross-archive.
    pub fn sync_markdown_root_with_prefix(
        &self,
        root_dir: &Path,
        raw_prefix: &str,
    ) -> Result<KbIndexStats, MemoryError> {
        let trimmed = raw_prefix.trim().trim_matches('/').replace('\\', "/");
        let prefix = if trimmed.is_empty() {
            String::new()
        } else {
            format!("{trimmed}/")
        };
        let t0 = Instant::now();
        let mut files = Vec::new();
        collect_markdown_files(root_dir, &mut files)?;

        let existing = self.load_existing_meta()?;
        let mut seen_paths = HashSet::with_capacity(files.len());
        let mut indexed = 0usize;
        let mut skipped = 0usize;

        let tx = self.conn.unchecked_transaction()?;
        for abs_path in &files {
            let rel_local = abs_path
                .strip_prefix(root_dir)
                .unwrap_or(abs_path)
                .to_string_lossy()
                .replace('\\', "/");
            let rel = if prefix.is_empty() {
                rel_local.clone()
            } else {
                format!("{prefix}{rel_local}")
            };
            seen_paths.insert(rel.clone());

            let meta = match fs::metadata(abs_path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            let mtime_unix = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let size_bytes = meta.len() as i64;

            if let Some((prev_mtime, prev_size, prev_status)) = existing.get(&rel) {
                if *prev_mtime == mtime_unix && *prev_size == size_bytes && prev_status == "active" {
                    skipped += 1;
                    continue;
                }
            }

            let raw = match fs::read_to_string(abs_path) {
                Ok(s) => s,
                Err(_) => {
                    let bytes = fs::read(abs_path).unwrap_or_default();
                    String::from_utf8_lossy(&bytes).into_owned()
                }
            };
            let mut parsed = parse_markdown_doc(&rel, &raw);
            if prefix == "brain/" {
                parsed.category = if rel_local.starts_with("rules/") {
                    "BrainRules".into()
                } else if rel_local.starts_with("skills/") {
                    "BrainSkills".into()
                } else {
                    "BrainCore".into()
                };
            }
            let content_hash = hex::encode(Sha256::digest(raw.as_bytes()));

            tx.execute(
                "INSERT INTO kb_docs
                    (rel_path, title, category, tags, mtime_unix, size_bytes, content_hash, body_excerpt, status)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active')
                 ON CONFLICT(rel_path) DO UPDATE SET
                    title=excluded.title,
                    category=excluded.category,
                    tags=excluded.tags,
                    mtime_unix=excluded.mtime_unix,
                    size_bytes=excluded.size_bytes,
                    content_hash=excluded.content_hash,
                    body_excerpt=excluded.body_excerpt,
                    status='active'",
                params![
                    rel,
                    parsed.title,
                    parsed.category,
                    parsed.tags,
                    mtime_unix,
                    size_bytes,
                    content_hash,
                    parsed.excerpt
                ],
            )?;
            // Refresh FTS5 projection row for this rel_path (kb_docs retains append-only status).
            tx.execute("DELETE FROM kb_fts WHERE rel_path = ?1", params![rel])?;
            tx.execute(
                "INSERT INTO kb_fts (rel_path, title, category, tags, body) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![rel, parsed.title, parsed.category, parsed.tags, parsed.body],
            )?;
            indexed += 1;
        }

        let mut archived = 0usize;
        for (rel, (_mtime, _size, status)) in &existing {
            let in_scope = if prefix.is_empty() {
                !rel.starts_with("brain/")
            } else {
                rel.starts_with(&prefix)
            };
            if in_scope && !seen_paths.contains(rel) && status == "active" {
                tx.execute(
                    "UPDATE kb_docs SET status = 'archived' WHERE rel_path = ?1",
                    params![rel],
                )?;
                archived += 1;
            }
        }
        tx.commit()?;

        let total_docs: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM kb_docs WHERE status = 'active'",
            [],
            |r| r.get(0),
        )?;

        Ok(KbIndexStats {
            total_docs: total_docs.max(0) as usize,
            indexed_this_run: indexed,
            skipped_unchanged: skipped,
            archived_missing: archived,
            duration_ms: t0.elapsed().as_millis() as u64,
        })
    }

    pub fn active_doc_count(&self) -> Result<usize, MemoryError> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM kb_docs WHERE status = 'active'",
            [],
            |r| r.get(0),
        )?;
        Ok(count.max(0) as usize)
    }

    /// Ranked search via FTS5 BM25 with automatic `LIKE` fallback for CJK substrings.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<KbHit>, MemoryError> {
        let cap = limit.max(1).min(50) as i64;
        if let Some(fts_query) = build_safe_fts_query(query) {
            let mut stmt = self.conn.prepare(
                "SELECT d.rel_path, d.title, d.category, -bm25(kb_fts) AS rank, d.body_excerpt
                 FROM kb_fts
                 JOIN kb_docs d ON d.rel_path = kb_fts.rel_path
                 WHERE kb_fts MATCH ?1 AND d.status = 'active'
                 ORDER BY rank DESC
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![fts_query, cap], |r| {
                Ok(KbHit {
                    rel_path: r.get(0)?,
                    title: r.get(1)?,
                    category: r.get(2)?,
                    score: r.get::<_, f64>(3).unwrap_or(0.0),
                    snippet: r.get(4)?,
                })
            })?;
            let mut hits = Vec::new();
            for row in rows {
                hits.push(row?);
            }
            if !hits.is_empty() {
                return Ok(hits);
            }
        }

        // Fallback LIKE search for CJK substrings or non-tokenized punctuation queries.
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let pat = format!("%{trimmed}%");
        let mut stmt = self.conn.prepare(
            "SELECT rel_path, title, category, body_excerpt
             FROM kb_docs
             WHERE status = 'active' AND (title LIKE ?1 OR body_excerpt LIKE ?1 OR tags LIKE ?1 OR category LIKE ?1)
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![pat, cap], |r| {
            Ok(KbHit {
                rel_path: r.get(0)?,
                title: r.get(1)?,
                category: r.get(2)?,
                score: 1.0,
                snippet: r.get(3)?,
            })
        })?;
        let mut hits = Vec::new();
        for row in rows {
            hits.push(row?);
        }
        Ok(hits)
    }

    fn load_existing_meta(&self) -> Result<HashMap<String, (i64, i64, String)>, MemoryError> {
        let mut stmt = self
            .conn
            .prepare("SELECT rel_path, mtime_unix, size_bytes, status FROM kb_docs")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                (r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?),
            ))
        })?;
        let mut map = HashMap::new();
        for row in rows {
            let (k, v) = row?;
            map.insert(k, v);
        }
        Ok(map)
    }
}

struct ParsedDoc {
    title: String,
    category: String,
    tags: String,
    body: String,
    excerpt: String,
}

fn collect_markdown_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), MemoryError> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_markdown_files(&path, out)?;
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("md"))
            .unwrap_or(false)
        {
            out.push(path);
        }
    }
    Ok(())
}

fn parse_markdown_doc(rel_path: &str, raw: &str) -> ParsedDoc {
    let mut title = String::new();
    let mut category = String::new();
    let mut tags = String::new();
    let mut body = raw;

    if let Some(rest) = raw.strip_prefix("---\n").or_else(|| raw.strip_prefix("---\r\n")) {
        if let Some(end_idx) = rest.find("\n---") {
            let fm = &rest[..end_idx];
            for line in fm.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim().to_ascii_lowercase();
                    let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                    match key.as_str() {
                        "title" if !val.is_empty() => title = val,
                        "category" if !val.is_empty() => category = val,
                        "tags" if !val.is_empty() => tags = val,
                        _ => {}
                    }
                }
            }
            let after = &rest[end_idx + 4..];
            body = after.trim_start_matches(['\r', '\n']);
        }
    }

    if category.is_empty() {
        let parts: Vec<&str> = rel_path.split('/').collect();
        if let Some(pos) = parts.iter().position(|p| p.eq_ignore_ascii_case("Categories")) {
            if let Some(cat) = parts.get(pos + 1) {
                category = (*cat).to_string();
            }
        } else if parts.len() > 1 {
            category = parts[0].to_string();
        } else {
            category = "root".to_string();
        }
    }

    if title.is_empty() {
        if let Some(h1) = body.lines().find(|l| l.starts_with("# ")) {
            title = h1.trim_start_matches("# ").trim().to_string();
        } else {
            title = Path::new(rel_path)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(rel_path)
                .to_string();
        }
    }

    let body_trimmed: String = body.chars().take(MAX_BODY_CHARS).collect();
    let excerpt_flat = body_trimmed
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let excerpt: String = excerpt_flat.chars().take(EXCERPT_CHARS).collect();

    ParsedDoc {
        title,
        category,
        tags,
        body: body_trimmed,
        excerpt,
    }
}

fn build_safe_fts_query(raw: &str) -> Option<String> {
    let mut terms = Vec::new();
    for tok in raw.split(|c: char| !c.is_alphanumeric() && c != '_') {
        let t = tok.trim();
        if t.chars().count() >= 2 {
            let escaped = t.replace('"', "\"\"");
            terms.push(format!("\"{escaped}\""));
        }
        if terms.len() >= 12 {
            break;
        }
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" OR "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn sync_incremental_search_cjk_and_archive_without_delete() {
        let root = std::env::temp_dir().join(format!("ga_kb_{}", Uuid::new_v4()));
        let cat = root.join("Categories").join("Agents");
        fs::create_dir_all(&cat).unwrap();
        let f1 = cat.join("harness.md");
        let f2 = cat.join("chinese.md");
        fs::write(
            &f1,
            "---\ntitle: Harness Design\ncategory: Agents\ntags: [rsi, harness]\n---\n\nDeterministic guardrails make autonomous agents reliable.\n",
        )
        .unwrap();
        fs::write(
            &f2,
            "# 本地知识库架构\n\n使用分层记忆与渐进式检索提升响应质量。\n",
        )
        .unwrap();

        let db = root.join("kb_index.sqlite");
        let idx = LocalKbIndex::open(&db).unwrap();
        let s1 = idx.sync_markdown_root(&root).unwrap();
        assert_eq!(s1.total_docs, 2);
        assert_eq!(s1.indexed_this_run, 2);

        // Second sync skips unchanged files.
        let s2 = idx.sync_markdown_root(&root).unwrap();
        assert_eq!(s2.indexed_this_run, 0);
        assert_eq!(s2.skipped_unchanged, 2);

        // FTS5 BM25 search works.
        let hits = idx.search("harness guardrails", 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "Harness Design");

        // CJK LIKE fallback works.
        let zh_hits = idx.search("分层记忆", 5).unwrap();
        assert_eq!(zh_hits.len(), 1);

        // Missing file is archived, never physically deleted from kb_docs.
        fs::remove_file(&f1).unwrap();
        let s3 = idx.sync_markdown_root(&root).unwrap();
        assert_eq!(s3.archived_missing, 1);
        assert_eq!(s3.total_docs, 1);
        let total_rows: i64 = idx
            .conn
            .query_row("SELECT COUNT(*) FROM kb_docs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(total_rows, 2);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn kb_index_tracks_recall_and_admitted_hits() {
        let root = std::env::temp_dir().join(format!("ga_kb_util_{}", Uuid::new_v4()));
        let cat = root.join("Categories").join("Agents");
        fs::create_dir_all(&cat).unwrap();
        fs::write(cat.join("rsi.md"), "---\ntitle: RSIBench\ncategory: Agents\n---\n\nHarness RSI eval.\n").unwrap();
        let idx = LocalKbIndex::open(&root.join("kb_index.sqlite")).unwrap();
        idx.sync_markdown_root(&root).unwrap();
        let hits = idx.search("RSIBench", 3).unwrap();
        assert_eq!(hits.len(), 1);
        idx.record_recall_hit(&hits[0].rel_path, true).unwrap();
        idx.record_recall_hit(&hits[0].rel_path, false).unwrap();
        let summary = idx.utility_summary(5).unwrap();
        assert_eq!(summary["total_recall_hits"], 2);
        assert_eq!(summary["total_admitted_hits"], 1);
        assert_eq!(summary["top_recalled"].as_array().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sync_with_prefix_isolates_namespaces_without_cross_archiving() {
        let base = std::env::temp_dir().join(format!("ga_kb_ns_{}", Uuid::new_v4()));
        let dir_a = base.join("xagent");
        let dir_b = base.join("brain");
        fs::create_dir_all(dir_a.join("Categories").join("Agents")).unwrap();
        fs::create_dir_all(dir_b.join("rules")).unwrap();
        fs::create_dir_all(dir_b.join("skills").join("demo")).unwrap();
        fs::write(dir_a.join("Categories").join("Agents").join("a.md"), "# Note A\n\nAlpha content.\n").unwrap();
        fs::write(dir_b.join("rules").join("win.md"), "# Win Rule\n\nPowerShell rule.\n").unwrap();
        fs::write(dir_b.join("skills").join("demo").join("SKILL.md"), "# Demo Skill\n\nSkill details.\n").unwrap();

        let idx = LocalKbIndex::open(&base.join("kb_index.sqlite")).unwrap();
        let sa = idx.sync_markdown_root(&dir_a).unwrap();
        assert_eq!(sa.total_docs, 1);

        let sb = idx.sync_markdown_root_with_prefix(&dir_b, "brain/").unwrap();
        assert_eq!(sb.total_docs, 3);
        assert_eq!(sb.archived_missing, 0);

        // Re-syncing primary root must NOT archive brain/ docs.
        let sa2 = idx.sync_markdown_root(&dir_a).unwrap();
        assert_eq!(sa2.total_docs, 3);
        assert_eq!(sa2.archived_missing, 0);

        let hits = idx.search("PowerShell", 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].category, "BrainRules");
        assert!(hits[0].rel_path.starts_with("brain/"));
        let _ = fs::remove_dir_all(&base);
    }
}
