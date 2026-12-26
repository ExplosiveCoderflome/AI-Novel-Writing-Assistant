#![allow(dead_code)]
//! Mission 3.2:
//! - `Mousa` cross-tool scrubbed Markdown session mirror + SQLite FTS5 search (Upgrade 4A)
//! - 20 TB Google Drive `zstd + AES-256-GCM` cold archive packager (strictly blocking
//!   `CorpConfidential`, `vault_map*`, and `*.key`).

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use ga_core::privacy::{egress_dlp_check, Sensitivity, VaultMap};
use rand::RngCore;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum MirrorError {
    #[error("Mousa mirror blocked by DLP: {0}")]
    DlpBlocked(String),
    #[error("cold archive blocked: corp_confidential / vault / key files may NEVER be uploaded ({0})")]
    CorpConfidentialBlocked(String),
    #[error("compression error: {0}")]
    Compression(String),
    #[error("crypto error: {0}")]
    Crypto(String),
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MirrorResult {
    pub markdown_path: String,
    pub tool: String,
    pub session_id: String,
    pub redacted_entities: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MousaHit {
    pub tool: String,
    pub session_id: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveReceipt {
    pub archive_path: String,
    pub raw_bytes: usize,
    pub compressed_bytes: usize,
    pub archive_bytes: usize,
    pub archive_sha256: String,
}

/// Scrub secrets with `VaultMap` + Fail-Closed DLP, write Markdown mirror, and index in FTS5.
pub fn mirror_session(
    data_dir: &Path,
    tool_name: &str,
    session_id: &str,
    raw_markdown: &str,
    corp_terms: &[String],
) -> Result<MirrorResult, MirrorError> {
    let mut vault = VaultMap::new();
    let (scrubbed, report) = vault.redact_with_spans(raw_markdown, &[], corp_terms);
    if let Err(violations) = egress_dlp_check(&scrubbed, &vault, corp_terms) {
        return Err(MirrorError::DlpBlocked(format!(
            "{} violation(s)",
            violations.len()
        )));
    }

    let safe_tool = sanitize_segment(tool_name);
    let safe_sid = sanitize_segment(session_id);
    let md_dir = data_dir.join("mousa_mirror").join(&safe_tool);
    fs::create_dir_all(&md_dir)?;
    let md_path = md_dir.join(format!("{safe_sid}.md"));
    fs::write(&md_path, &scrubbed)?;

    let fts_path = data_dir.join("mousa_fts.sqlite");
    let conn = Connection::open(&fts_path)?;
    conn.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS mousa_docs USING fts5(tool, session_id, body);",
    )?;
    conn.execute(
        "INSERT INTO mousa_docs (tool, session_id, body) VALUES (?1, ?2, ?3)",
        params![safe_tool, safe_sid, scrubbed],
    )?;

    Ok(MirrorResult {
        markdown_path: md_path.display().to_string(),
        tool: safe_tool,
        session_id: safe_sid,
        redacted_entities: report.unique_entities,
    })
}

/// BM25 search across mirrored sessions (`GeneralAgent`, `agy`, `claude`, `codex`).
pub fn search_mousa_fts(
    data_dir: &Path,
    query: &str,
    limit: usize,
) -> Result<Vec<MousaHit>, MirrorError> {
    let fts_path = data_dir.join("mousa_fts.sqlite");
    if !fts_path.is_file() {
        return Ok(Vec::new());
    }
    let conn = Connection::open(&fts_path)?;
    let mut stmt = conn.prepare(
        "SELECT tool, session_id, snippet(mousa_docs, 2, '[', ']', '...', 16)
         FROM mousa_docs WHERE mousa_docs MATCH ?1 ORDER BY rank LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![query, limit.max(1) as i64], |r| {
        Ok(MousaHit {
            tool: r.get(0)?,
            session_id: r.get(1)?,
            snippet: r.get(2)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// Package an eligible non-corp file into `<name>.enc.zst` (`zstd` + `AES-256-GCM`).
/// Strictly refuses `Sensitivity::CorpConfidential`, `vault_map*`, and `*.key`.
pub fn package_cold_archive(
    source_path: &Path,
    sensitivity: Sensitivity,
    output_dir: &Path,
    key: &[u8; 32],
) -> Result<ArchiveReceipt, MirrorError> {
    let file_name = source_path
        .file_name()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if sensitivity == Sensitivity::CorpConfidential {
        return Err(MirrorError::CorpConfidentialBlocked(file_name));
    }
    if file_name.contains("vault_map") || file_name.ends_with(".key") {
        return Err(MirrorError::CorpConfidentialBlocked(file_name));
    }

    let raw = fs::read(source_path)?;
    let compressed =
        zstd::encode_all(raw.as_slice(), 3).map_err(|e| MirrorError::Compression(e.to_string()))?;

    let cipher =
        Aes256Gcm::new_from_slice(key).map_err(|e| MirrorError::Crypto(e.to_string()))?;
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), compressed.as_ref())
        .map_err(|e| MirrorError::Crypto(e.to_string()))?;

    let mut blob = Vec::with_capacity(12 + ct.len());
    blob.extend_from_slice(&nonce_bytes);
    blob.extend_from_slice(&ct);
    let sha = hex::encode(Sha256::digest(&blob));

    fs::create_dir_all(output_dir)?;
    let out_name = format!(
        "{}.enc.zst",
        source_path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "archive".into())
    );
    let out_path: PathBuf = output_dir.join(out_name);
    fs::write(&out_path, &blob)?;

    Ok(ArchiveReceipt {
        archive_path: out_path.display().to_string(),
        raw_bytes: raw.len(),
        compressed_bytes: compressed.len(),
        archive_bytes: blob.len(),
        archive_sha256: sha,
    })
}

/// Decrypt and decompress a `.enc.zst` archive to verify lossless integrity.
pub fn restore_cold_archive(archive_path: &Path, key: &[u8; 32]) -> Result<Vec<u8>, MirrorError> {
    let blob = fs::read(archive_path)?;
    if blob.len() < 12 + 16 {
        return Err(MirrorError::Crypto("archive too short".into()));
    }
    let (nonce_bytes, ct) = blob.split_at(12);
    let cipher =
        Aes256Gcm::new_from_slice(key).map_err(|e| MirrorError::Crypto(e.to_string()))?;
    let compressed = cipher
        .decrypt(Nonce::from_slice(nonce_bytes), ct)
        .map_err(|e| MirrorError::Crypto(format!("decrypt failed: {e}")))?;
    zstd::decode_all(compressed.as_slice()).map_err(|e| MirrorError::Compression(e.to_string()))
}

fn sanitize_segment(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mousa_mirror_scrubs_secrets_and_indexes_fts5() {
        let dir = std::env::temp_dir().join(format!("ga_mousa_{}", uuid::Uuid::new_v4()));
        let md = "Session discussed Rust SQLite optimization with key sk-secret1234567890abcd and ProjectZeta.";
        let res = mirror_session(&dir, "agy", "sess-1", md, &["ProjectZeta".into()]).unwrap();
        let disk = fs::read_to_string(&res.markdown_path).unwrap();
        assert!(!disk.contains("sk-secret1234567890abcd"));
        assert!(!disk.contains("ProjectZeta"));
        assert!(disk.contains("SQLite"));

        let hits = search_mousa_fts(&dir, "SQLite", 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].tool, "agy");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cold_archive_roundtrips_and_blocks_corp_or_vault() {
        let dir = std::env::temp_dir().join(format!("ga_cold_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("public_ledger.jsonl");
        let payload = b"{\"seq\":0,\"event\":\"boot\"}\n".repeat(20);
        fs::write(&src, &payload).unwrap();
        let key = [42u8; 32];

        let receipt = package_cold_archive(&src, Sensitivity::Public, &dir.join("out"), &key).unwrap();
        assert!(receipt.compressed_bytes < receipt.raw_bytes);
        let restored = restore_cold_archive(Path::new(&receipt.archive_path), &key).unwrap();
        assert_eq!(restored, payload);

        // CorpConfidential blocked!
        assert!(matches!(
            package_cold_archive(&src, Sensitivity::CorpConfidential, &dir.join("out"), &key),
            Err(MirrorError::CorpConfidentialBlocked(_))
        ));
        // vault_map* blocked even if marked Public!
        let vault_f = dir.join("vault_map_rly1.enc");
        fs::write(&vault_f, b"secret").unwrap();
        assert!(matches!(
            package_cold_archive(&vault_f, Sensitivity::Public, &dir.join("out"), &key),
            Err(MirrorError::CorpConfidentialBlocked(_))
        ));
        let _ = fs::remove_dir_all(&dir);
    }
}
