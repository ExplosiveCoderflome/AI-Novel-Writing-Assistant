//! Encrypted cold backup to mounted Google Drive (`G:\我的云端硬盘\GeneralAgent-Backups`).
//!
//! Format (`GA_BAK_V1`):
//!   `b"GABAKV1\0" || nonce(12) || AES-256-GCM(zstd(b"GABUNDLE1" || u32_le(header_len) || header_json || file_bytes))`
//!
//! Privacy invariant: strict allowlist + Fail-Closed denylist ensures `vault_map*`,
//! `.key` files, `workspaces/`, `ca_ts_eval/`, `mail_drafts/`, and secrets are NEVER archived.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use rand::RngCore;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::Path;
use thiserror::Error;
use uuid::Uuid;

pub const DEFAULT_BACKUP_DEST: &str = r"G:\我的云端硬盘\GeneralAgent-Backups";
const ARCHIVE_MAGIC: &[u8; 8] = b"GABAKV1\0";
const BUNDLE_MAGIC: &[u8; 9] = b"GABUNDLE1";
const BACKUP_KEY_FILE: &str = "backup.key";

#[derive(Debug, Error)]
pub enum BackupError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("SQLite snapshot error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("AEAD encryption/decryption failed")]
    Crypto,
    #[error("invalid archive format: {0}")]
    Format(String),
    #[error("forbidden secret/vault file detected in bundle: {0}")]
    ForbiddenEntry(String),
    #[error("integrity checksum mismatch for '{0}'")]
    IntegrityMismatch(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BundleEntry {
    rel_path: String,
    size: u64,
    sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub version: String,
    pub created_at_utc: String,
    pub archive_path: String,
    pub manifest_path: String,
    pub ciphertext_sha256: String,
    pub plaintext_bundle_sha256: String,
    pub compressed_bytes: usize,
    pub encrypted_bytes: usize,
    pub file_count: usize,
    pub included_files: Vec<String>,
    pub vault_excluded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupVerifyReport {
    pub ok: bool,
    pub archive_path: String,
    pub file_count: usize,
    pub verified_files: Vec<String>,
    pub vault_excluded: bool,
}

/// Fail-Closed denylist blocking vault material, private keys, drafts, and corporate workspaces.
pub fn is_forbidden_backup_path(rel_path: &str) -> bool {
    let norm = rel_path.replace('\\', "/").to_ascii_lowercase();
    const FORBIDDEN_FRAGMENTS: &[&str] = &[
        "vault_map",
        "vault_archive",
        ".key",
        ".pem",
        ".env",
        "control.token",
        "corp_terms.local",
        "workspaces",
        "ca_ts_eval",
        "mail_drafts",
        "cred",
        "secret",
        "token",
        ".tmp",
    ];
    FORBIDDEN_FRAGMENTS.iter().any(|frag| norm.contains(frag))
}

fn load_or_create_backup_key(data_dir: &Path) -> Result<[u8; 32], BackupError> {
    fs::create_dir_all(data_dir)?;
    let key_path = data_dir.join(BACKUP_KEY_FILE);
    if key_path.is_file() {
        let raw = fs::read(&key_path)?;
        if raw.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&raw);
            return Ok(key);
        }
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    fs::write(&key_path, key)?;
    Ok(key)
}

fn snapshot_sqlite(src: &Path, dst: &Path) -> Result<(), BackupError> {
    if dst.exists() {
        let _ = fs::remove_file(dst);
    }
    let conn = Connection::open(src)?;
    let escaped = dst.display().to_string().replace('\'', "''");
    conn.execute_batch(&format!("VACUUM INTO '{escaped}';"))?;
    Ok(())
}

fn collect_allowlisted_files(
    data_dir: &Path,
    staging_dir: &Path,
) -> Result<Vec<(String, Vec<u8>)>, BackupError> {
    let mut out = Vec::new();

    // 1. Consistent online snapshots of append-only SQLite databases.
    for db_name in ["control.sqlite", "memory.sqlite"] {
        let src = data_dir.join(db_name);
        if src.is_file() && !is_forbidden_backup_path(db_name) {
            let snap = staging_dir.join(db_name);
            snapshot_sqlite(&src, &snap)?;
            out.push((db_name.to_string(), fs::read(&snap)?));
        }
    }

    // 2. Append-only audit logs.
    for log_name in [
        "flight_recorder.jsonl",
        "gateway_audit.jsonl",
        "observations.jsonl",
    ] {
        let src = data_dir.join(log_name);
        if src.is_file() && !is_forbidden_backup_path(log_name) {
            out.push((log_name.to_string(), fs::read(&src)?));
        }
    }

    // 3. Promoted patch records and Phase 4 capability lifecycle records (denylist-checked).
    let dh = data_dir.join("capabilities").join("decision_history.jsonl");
    if dh.is_file() && !is_forbidden_backup_path("capabilities/decision_history.jsonl") {
        out.push(("capabilities/decision_history.jsonl".to_string(), fs::read(&dh)?));
    }
    let intake_dir = data_dir.join("capabilities").join("intake");
    if intake_dir.is_dir() {
        collect_dir_safe(&intake_dir, data_dir, &mut out)?;
    }
    let patches_dir = data_dir.join("promoted_patches");
    if patches_dir.is_dir() {
        collect_dir_safe(&patches_dir, data_dir, &mut out)?;
    }

    Ok(out)
}

fn collect_dir_safe(
    dir: &Path,
    base: &Path,
    out: &mut Vec<(String, Vec<u8>)>,
) -> Result<(), BackupError> {
    let base_canon = fs::canonicalize(base)?;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let p = entry.path();
        let rel = p
            .strip_prefix(base)
            .unwrap_or(&p)
            .to_string_lossy()
            .replace('\\', "/");
        let meta = fs::symlink_metadata(&p)?;
        if ga_core::scope_guard::is_symlink_or_reparse(&meta) {
            return Err(BackupError::ForbiddenEntry(format!(
                "symlink or reparse point blocked in backup: {rel}"
            )));
        }
        if meta.is_dir() {
            collect_dir_safe(&p, base, out)?;
        } else if meta.is_file() {
            if is_forbidden_backup_path(&rel) {
                continue;
            }
            let canon = fs::canonicalize(&p)?;
            if !canon.starts_with(&base_canon) {
                return Err(BackupError::ForbiddenEntry(format!(
                    "backup entry escapes data_dir: {rel}"
                )));
            }
            out.push((rel, fs::read(&canon)?));
        }
    }
    Ok(())
}

/// Write a compressed, AES-256-GCM encrypted backup archive + manifest into `dest_dir`.
pub fn run_encrypted_backup(
    data_dir: &Path,
    dest_dir: &Path,
) -> Result<BackupManifest, BackupError> {
    fs::create_dir_all(dest_dir)?;
    let staging_dir = std::env::temp_dir().join(format!("ga_bak_stage_{}", Uuid::new_v4()));
    fs::create_dir_all(&staging_dir)?;

    let files = collect_allowlisted_files(data_dir, &staging_dir);
    let _ = fs::remove_dir_all(&staging_dir);
    let files = files?;

    let mut entries = Vec::with_capacity(files.len());
    let mut payload_bytes = Vec::new();
    let mut included_files = Vec::with_capacity(files.len());

    for (rel, bytes) in &files {
        if is_forbidden_backup_path(rel) {
            return Err(BackupError::ForbiddenEntry(rel.clone()));
        }
        let digest = hex::encode(Sha256::digest(bytes));
        entries.push(BundleEntry {
            rel_path: rel.clone(),
            size: bytes.len() as u64,
            sha256: digest,
        });
        included_files.push(rel.clone());
        payload_bytes.extend_from_slice(bytes);
    }

    let header_json = serde_json::to_vec(&entries)?;
    let mut bundle = Vec::with_capacity(BUNDLE_MAGIC.len() + 4 + header_json.len() + payload_bytes.len());
    bundle.extend_from_slice(BUNDLE_MAGIC);
    bundle.extend_from_slice(&(header_json.len() as u32).to_le_bytes());
    bundle.extend_from_slice(&header_json);
    bundle.extend_from_slice(&payload_bytes);

    let plaintext_bundle_sha256 = hex::encode(Sha256::digest(&bundle));
    let compressed = zstd::stream::encode_all(bundle.as_slice(), 6)?;

    let key = load_or_create_backup_key(data_dir)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| BackupError::Crypto)?;
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), compressed.as_slice())
        .map_err(|_| BackupError::Crypto)?;

    let mut archive_bytes = Vec::with_capacity(ARCHIVE_MAGIC.len() + 12 + ciphertext.len());
    archive_bytes.extend_from_slice(ARCHIVE_MAGIC);
    archive_bytes.extend_from_slice(&nonce_bytes);
    archive_bytes.extend_from_slice(&ciphertext);
    let ciphertext_sha256 = hex::encode(Sha256::digest(&archive_bytes));

    let stamp = Utc::now().format("%Y%m%d_%H%M%SZ");
    let short_id = &Uuid::new_v4().simple().to_string()[..6];
    let base_name = format!("ga_backup_{stamp}_{short_id}");
    let archive_path = dest_dir.join(format!("{base_name}.gabak"));
    let manifest_path = dest_dir.join(format!("{base_name}.manifest.json"));

    write_file_safe(&archive_path, &archive_bytes)?;

    let manifest = BackupManifest {
        version: "GA_BAK_V1".to_string(),
        created_at_utc: Utc::now().to_rfc3339(),
        archive_path: archive_path.display().to_string(),
        manifest_path: manifest_path.display().to_string(),
        ciphertext_sha256: ciphertext_sha256.clone(),
        plaintext_bundle_sha256,
        compressed_bytes: compressed.len(),
        encrypted_bytes: archive_bytes.len(),
        file_count: entries.len(),
        included_files,
        vault_excluded: true,
    };
    let manifest_json = serde_json::to_vec_pretty(&manifest)?;
    write_file_safe(&manifest_path, &manifest_json)?;

    // Record backup metadata in Flight Recorder (never keys or file contents).
    if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
        let _ = rec.append(
            &base_name,
            "cold_backup_completed",
            "backup",
            json!({
                "archive_path": manifest.archive_path,
                "file_count": manifest.file_count,
                "encrypted_bytes": manifest.encrypted_bytes,
                "ciphertext_sha256": ciphertext_sha256,
                "vault_excluded": true,
            }),
        );
    }

    Ok(manifest)
}

/// Fallback-safe write: attempts temp-file + rename, falling back to direct write if a
/// virtual filesystem (e.g. Google Drive Desktop) rejects rename semantics.
fn write_file_safe(target: &Path, bytes: &[u8]) -> Result<(), BackupError> {
    let tmp = target.with_extension("ga_tmp");
    if let Ok(mut f) = fs::File::create(&tmp) {
        if f.write_all(bytes).is_ok() && f.sync_data().is_ok() {
            drop(f);
            if fs::rename(&tmp, target).is_ok() {
                return Ok(());
            }
        }
        let _ = fs::remove_file(&tmp);
    }
    fs::write(target, bytes)?;
    Ok(())
}

/// Decrypt, decompress, and verify SHA-256 integrity of a `.gabak` archive.
pub fn verify_and_decrypt_backup(
    archive_path: &Path,
    key_path: &Path,
    extract_dir: Option<&Path>,
) -> Result<BackupVerifyReport, BackupError> {
    let raw = fs::read(archive_path)?;
    if raw.len() < ARCHIVE_MAGIC.len() + 12 || &raw[..8] != ARCHIVE_MAGIC {
        return Err(BackupError::Format("missing GABAKV1 magic header".into()));
    }
    let key_bytes = fs::read(key_path)?;
    if key_bytes.len() != 32 {
        return Err(BackupError::Format("backup key must be 32 bytes".into()));
    }
    let nonce = Nonce::from_slice(&raw[8..20]);
    let ciphertext = &raw[20..];

    let cipher = Aes256Gcm::new_from_slice(&key_bytes).map_err(|_| BackupError::Crypto)?;
    let compressed = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| BackupError::Crypto)?;
    let bundle = zstd::stream::decode_all(compressed.as_slice())?;

    if bundle.len() < BUNDLE_MAGIC.len() + 4 || &bundle[..9] != BUNDLE_MAGIC {
        return Err(BackupError::Format("missing GABUNDLE1 magic header".into()));
    }
    let header_len =
        u32::from_le_bytes([bundle[9], bundle[10], bundle[11], bundle[12]]) as usize;
    let header_start = 13;
    let header_end = header_start + header_len;
    if header_end > bundle.len() {
        return Err(BackupError::Format("truncated bundle header".into()));
    }
    let entries: Vec<BundleEntry> = serde_json::from_slice(&bundle[header_start..header_end])?;

    let mut cursor = header_end;
    let mut verified_files = Vec::with_capacity(entries.len());
    for entry in entries {
        if is_forbidden_backup_path(&entry.rel_path) {
            return Err(BackupError::ForbiddenEntry(entry.rel_path));
        }
        let end = cursor + entry.size as usize;
        if end > bundle.len() {
            return Err(BackupError::Format(format!("truncated entry {}", entry.rel_path)));
        }
        let slice = &bundle[cursor..end];
        let digest = hex::encode(Sha256::digest(slice));
        if digest != entry.sha256 {
            return Err(BackupError::IntegrityMismatch(entry.rel_path));
        }
        if let Some(dst_root) = extract_dir {
            let out_path = dst_root.join(&entry.rel_path);
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(out_path, slice)?;
        }
        verified_files.push(entry.rel_path);
        cursor = end;
    }

    Ok(BackupVerifyReport {
        ok: true,
        archive_path: archive_path.display().to_string(),
        file_count: verified_files.len(),
        verified_files,
        vault_excluded: true,
    })
}

/// Export the 256-bit backup recovery key (hex + SHA-256 fingerprint) for offline safekeeping.
pub fn export_recovery_key(data_dir: &Path) -> Result<serde_json::Value, BackupError> {
    let key = load_or_create_backup_key(data_dir)?;
    let key_sha256 = hex::encode(Sha256::digest(key));
    let key_path = data_dir.join(BACKUP_KEY_FILE);
    Ok(json!({
        "key_path": key_path.display().to_string(),
        "key_sha256": key_sha256,
        "key_hex": hex::encode(key),
    }))
}

/// Decrypt and restore a `.gabak` archive using an offline 64-char hex recovery key
/// (does not require an existing `.ga-data/backup.key` on a fresh host).
pub fn restore_backup_with_key_hex(
    archive_path: &Path,
    key_hex: &str,
    extract_dir: &Path,
) -> Result<BackupVerifyReport, BackupError> {
    let trimmed = key_hex.trim();
    let decoded = hex::decode(trimmed)
        .map_err(|_| BackupError::Format("recovery key must be valid hex".into()))?;
    if decoded.len() != 32 {
        return Err(BackupError::Format("recovery key must decode to 32 bytes".into()));
    }
    let tmp_key = std::env::temp_dir().join(format!("ga_rk_{}.tmp", Uuid::new_v4().simple()));
    fs::write(&tmp_key, &decoded)?;
    let res = verify_and_decrypt_backup(archive_path, &tmp_key, Some(extract_dir));
    let _ = fs::remove_file(&tmp_key);
    res
}

/// Compact loose `vault_map_*.enc` files older than `older_than_days` into a local
/// encrypted monthly archive under `.ga-data/vault_archives/` (NEVER uploaded to Google Drive).
/// Verifies the encrypted archive in memory before removing loose copies (Zero Deletion).
pub fn compact_old_vault_maps(data_dir: &Path, older_than_days: u64) -> Result<usize, BackupError> {
    let entries = match fs::read_dir(data_dir) {
        Ok(e) => e,
        Err(_) => return Ok(0),
    };
    let cutoff = std::time::SystemTime::now()
        .checked_sub(std::time::Duration::from_secs(older_than_days * 86_400))
        .unwrap_or(std::time::UNIX_EPOCH);
    let mut old_files: Vec<(String, std::path::PathBuf, Vec<u8>)> = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !p.is_file() || !name.starts_with("vault_map_") || !name.ends_with(".enc") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let modified = meta.modified().unwrap_or(std::time::SystemTime::now());
        if modified <= cutoff {
            if let Ok(bytes) = fs::read(&p) {
                old_files.push((name, p, bytes));
            }
        }
    }
    if old_files.is_empty() {
        return Ok(0);
    }

    let key = load_or_create_backup_key(data_dir)?;
    let archive_dir = data_dir.join("vault_archives");
    fs::create_dir_all(&archive_dir)?;
    let month = Utc::now().format("%Y-%m").to_string();
    let archive_path = archive_dir.join(format!("vault_maps_{month}_{}.gabak", &Uuid::new_v4().simple().to_string()[..6]));

    let mut manifest_entries = Vec::with_capacity(old_files.len());
    let mut payload = Vec::new();
    for (name, _p, bytes) in &old_files {
        let digest = hex::encode(Sha256::digest(bytes));
        manifest_entries.push(BundleEntry {
            rel_path: name.clone(),
            size: bytes.len() as u64,
            sha256: digest,
        });
        payload.extend_from_slice(bytes);
    }
    let header_bytes = serde_json::to_vec(&manifest_entries)?;
    let mut bundle = Vec::with_capacity(BUNDLE_MAGIC.len() + 4 + header_bytes.len() + payload.len());
    bundle.extend_from_slice(BUNDLE_MAGIC);
    bundle.extend_from_slice(&(header_bytes.len() as u32).to_le_bytes());
    bundle.extend_from_slice(&header_bytes);
    bundle.extend_from_slice(&payload);

    let compressed = zstd::stream::encode_all(bundle.as_slice(), 3)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| BackupError::Crypto)?;
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), compressed.as_ref())
        .map_err(|_| BackupError::Crypto)?;
    let mut blob = Vec::with_capacity(ARCHIVE_MAGIC.len() + 12 + ct.len());
    blob.extend_from_slice(ARCHIVE_MAGIC);
    blob.extend_from_slice(&nonce_bytes);
    blob.extend_from_slice(&ct);
    fs::write(&archive_path, &blob)?;

    // Round-trip decrypt verification before cleaning loose copies.
    let decrypted = cipher
        .decrypt(Nonce::from_slice(&nonce_bytes), ct.as_ref())
        .map_err(|_| BackupError::Crypto)?;
    let decoded = zstd::stream::decode_all(decrypted.as_slice())?;
    if decoded.len() != bundle.len() {
        return Err(BackupError::Format("vault archive verification size mismatch".into()));
    }

    let count = old_files.len();
    for (_name, p, _bytes) in old_files {
        let _ = fs::remove_file(p);
    }
    Ok(count)
}

pub fn list_recent_manifests(dest_dir: &Path, limit: usize) -> Vec<BackupManifest> {
    let mut items = Vec::new();
    let entries = match fs::read_dir(dest_dir) {
        Ok(e) => e,
        Err(_) => return items,
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".manifest.json") {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(m) = serde_json::from_str::<BackupManifest>(&raw) {
                    items.push(m);
                }
            }
        }
    }
    items.sort_by(|a, b| b.created_at_utc.cmp(&a.created_at_utc));
    items.truncate(limit);
    items
}

#[cfg(test)]
mod tests {
    use super::*;
    use ga_core::memory::MemoryStore;

    #[test]
    fn backup_round_trip_excludes_secrets_and_detects_tamper() {
        let base = std::env::temp_dir().join(format!("ga_bak_test_{}", Uuid::new_v4()));
        let data_dir = base.join("data");
        let dest_dir = base.join("gdrive");
        let extract_dir = base.join("extracted");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(data_dir.join("workspaces")).unwrap();
        fs::create_dir_all(data_dir.join("mail_drafts")).unwrap();

        // Legitimate files
        let mem = MemoryStore::open(&data_dir.join("memory.sqlite")).unwrap();
        mem.seed_default_profile_if_empty().unwrap();
        drop(mem);
        let mut rec = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")).unwrap();
        rec.append("t1", "boot", "test", json!({"ok": true})).unwrap();
        drop(rec);

        // Poison files that MUST NEVER enter the archive
        fs::write(data_dir.join("vault_map.key"), b"super-secret-key").unwrap();
        fs::write(data_dir.join("vault_map_rly-123.enc"), b"enc-vault").unwrap();
        fs::write(data_dir.join("workspaces").join("corp.txt"), b"corp-data").unwrap();
        fs::write(data_dir.join("mail_drafts").join("draft.eml"), b"private-draft").unwrap();

        let manifest = run_encrypted_backup(&data_dir, &dest_dir).unwrap();
        assert!(manifest.vault_excluded);
        assert!(manifest.included_files.contains(&"memory.sqlite".to_string()));
        assert!(manifest.included_files.contains(&"flight_recorder.jsonl".to_string()));
        for f in &manifest.included_files {
            assert!(!is_forbidden_backup_path(f));
        }

        let report = verify_and_decrypt_backup(
            Path::new(&manifest.archive_path),
            &data_dir.join(BACKUP_KEY_FILE),
            Some(&extract_dir),
        )
        .unwrap();
        assert!(report.ok);
        assert!(extract_dir.join("memory.sqlite").is_file());
        assert!(!extract_dir.join("vault_map.key").exists());

        // Flip 1 byte in ciphertext -> AES-256-GCM must fail closed
        let mut tampered = fs::read(&manifest.archive_path).unwrap();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x01;
        let bad_path = dest_dir.join("tampered.gabak");
        fs::write(&bad_path, tampered).unwrap();
        assert!(verify_and_decrypt_backup(&bad_path, &data_dir.join(BACKUP_KEY_FILE), None).is_err());

        // Recovery key export + fresh-host restore without local backup.key
        let exported = export_recovery_key(&data_dir).unwrap();
        let key_hex = exported.get("key_hex").unwrap().as_str().unwrap();
        let fresh_extract = base.join("fresh_restore");
        let fresh_rep = restore_backup_with_key_hex(
            Path::new(&manifest.archive_path),
            key_hex,
            &fresh_extract,
        )
        .unwrap();
        assert!(fresh_rep.ok);
        assert!(fresh_extract.join("memory.sqlite").is_file());

        // Local vault_map compaction archives loose files and stays blocked from cloud backup.
        assert!(is_forbidden_backup_path("vault_archives/vault_maps_2026-12.gabak"));
        let compacted = compact_old_vault_maps(&data_dir, 0).unwrap();
        assert_eq!(compacted, 1);
        assert!(!data_dir.join("vault_map_rly-123.enc").exists());
        assert!(data_dir.join("vault_archives").is_dir());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn backup_rejects_symlink_or_junction_inside_promoted_patches() {
        let base = std::env::temp_dir().join(format!("ga_bak_sym_{}", Uuid::new_v4()));
        let data_dir = base.join("data");
        let outside_dir = base.join("outside");
        let patches_dir = data_dir.join("promoted_patches");
        let dest_dir = base.join("dest");
        fs::create_dir_all(&patches_dir).unwrap();
        fs::create_dir_all(&outside_dir).unwrap();
        fs::write(outside_dir.join("secret.txt"), b"top-secret").unwrap();

        #[cfg(windows)]
        {
            let link = patches_dir.join("innocent_dir");
            let ok = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(&link)
                .arg(&outside_dir)
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if ok {
                let err = run_encrypted_backup(&data_dir, &dest_dir).unwrap_err();
                assert!(matches!(err, BackupError::ForbiddenEntry(_)));
            }
        }
        let _ = fs::remove_dir_all(&base);
    }
}
