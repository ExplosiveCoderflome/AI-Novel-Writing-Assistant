//! Encrypted, privacy-fenced, cross-machine portable IP bundle (`GAIPV2`).
//!
//! Format:
//!   `b"GAIPV2\0\0" || iters(u32_le) || salt(16) || nonce(12) ||`
//!   `AES-256-GCM(zstd(b"GAIPPKG1" || manifest_len(u32_le) || manifest_json || file_bytes))`
//!
//! Enforces strict corporate & secret isolation:
//! - Excludes `Z:\`, `SkillMarts`, `ca-ts`, `corp_terms`, `vault_map`, `*.key`, `*.pem`,
//!   `.env`, `control.token`, `credentials`, `mail_drafts`, `book_vault`, `.git`, `target`.
//! - Strips `domain_fence == "corp_internal"` entries from `capability.v1.json`.
//! - Relativizes `workspace_aliases.json` -> `workspace_aliases.template.json` (`${HOME}`).
//! - Rebinds `${HOME}` cleanly on `restore_ip_bundle` for off-site/remote reuse.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use chrono::Utc;
use hmac::{Hmac, Mac};
use rand::RngCore;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use thiserror::Error;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

const ARCHIVE_MAGIC: &[u8; 8] = b"GAIPV2\0\0";
const BUNDLE_MAGIC: &[u8; 8] = b"GAIPPKG1";
pub const DEFAULT_PBKDF2_ITERS: u32 = 600_000;

#[derive(Debug, Error)]
pub enum IpError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("SQLite snapshot error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("AEAD decryption/encryption failed (wrong passphrase or tampered archive)")]
    Crypto,
    #[error("invalid IP archive format: {0}")]
    Format(String),
    #[error("forbidden secret/corp path blocked: {0}")]
    ForbiddenPath(String),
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
pub struct IpBundleManifest {
    pub version: String,
    pub kdf: String,
    pub pbkdf2_iters: u32,
    pub created_at_utc: String,
    pub archive_path: String,
    pub manifest_path: String,
    pub ciphertext_sha256: String,
    pub encrypted_bytes: usize,
    pub file_count: usize,
    pub skipped_dlp_files: usize,
    pub corp_capabilities_stripped: usize,
    pub corp_excluded: bool,
    pub included_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IpVerifyReport {
    pub ok: bool,
    pub archive_path: String,
    pub file_count: usize,
    pub corp_excluded: bool,
    pub verified_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IpRestoreReport {
    pub ok: bool,
    pub archive_path: String,
    pub target_dir: String,
    pub files_restored: usize,
    pub aliases_rebound: bool,
}

/// Pure-Rust PBKDF2-HMAC-SHA256 (RFC 2898 / RFC 6070).
pub fn pbkdf2_hmac_sha256(passphrase: &[u8], salt: &[u8], iterations: u32, out: &mut [u8; 32]) {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(passphrase).expect("hmac accepts any key len");
    mac.update(salt);
    mac.update(&1u32.to_be_bytes());
    let mut u: [u8; 32] = mac.finalize().into_bytes().into();
    let mut t = u;
    for _ in 1..iterations.max(1) {
        let mut m = <HmacSha256 as Mac>::new_from_slice(passphrase).expect("hmac accepts any key len");
        m.update(&u);
        u = m.finalize().into_bytes().into();
        for i in 0..32 {
            t[i] ^= u[i];
        }
    }
    out.copy_from_slice(&t);
}

pub fn is_forbidden_ip_path(rel_path: &str) -> bool {
    let norm = rel_path.replace('\\', "/").to_ascii_lowercase();
    if norm.contains("..") || norm.starts_with('/') || norm.contains("::") {
        return true;
    }
    const FORBIDDEN: &[&str] = &[
        "z:/", "z-cache", "skillmarts", "ca-ts", "corp_terms", "vault_map", "vault_archive",
        ".key", ".pem", ".env", "control.token", "cred", "mail_drafts", "book_vault",
        ".ontology_runtime", ".git/", "__pycache__", "node_modules", "/target/",
        "ca_ts_eval", "mcp_spill", ".tmp",
    ];
    FORBIDDEN.iter().any(|f| norm.contains(f))
}

fn load_corp_terms(data_dir: &Path) -> Vec<String> {
    let p = data_dir.join("corp_terms.local.txt");
    fs::read_to_string(p)
        .ok()
        .map(|s| {
            s.lines()
                .map(|l| l.trim().to_ascii_lowercase())
                .filter(|l| l.len() >= 4 && !l.starts_with('#'))
                .collect()
        })
        .unwrap_or_default()
}

fn has_real_secret_or_corp_term(text: &str, corp_terms: &[String]) -> Option<String> {
    let filtered: String = text
        .lines()
        .filter(|l| {
            let lc = l.to_ascii_lowercase();
            !(lc.contains("dummy") || lc.contains("mock_") || lc.contains("example_") || lc.contains("placeholder"))
        })
        .collect::<Vec<_>>()
        .join("\n");
    let lc = filtered.to_ascii_lowercase();
    for hdr in ["-----begin private key-----", "-----begin rsa private key-----", "-----begin openssh private key-----"] {
        if lc.contains(hdr) { return Some("private_key_header".into()); }
    }
    for prefix in ["sk-proj-", "sk-ant-", "ghp_", "gho_", "AKIA", "AIza", "xoxb-"] {
        let mut off = 0;
        while let Some(rel) = filtered[off..].find(prefix) {
            let start = off + rel;
            let end = filtered[start..]
                .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')))
                .map(|n| start + n)
                .unwrap_or(filtered.len());
            if end - start >= 20 { return Some(format!("secret_prefix:{prefix}")); }
            off = end.max(start + 1);
        }
    }
    for term in corp_terms {
        if lc.contains(term) {
            return Some(format!("corp_term_hit:len={}", term.len()));
        }
    }
    None
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex::encode(h.finalize())
}

fn snapshot_sqlite(src: &Path, dst: &Path) -> Result<(), IpError> {
    if dst.exists() { let _ = fs::remove_file(dst); }
    let conn = Connection::open(src)?;
    let esc = dst.display().to_string().replace('\'', "''");
    conn.execute_batch(&format!("VACUUM INTO '{esc}';"))?;
    Ok(())
}

fn push_safe_file(
    src: &Path,
    rel: &str,
    corp_terms: &[String],
    out: &mut Vec<(String, Vec<u8>)>,
    skipped_dlp: &mut usize,
) -> Result<(), IpError> {
    if is_forbidden_ip_path(rel) { return Ok(()); }
    let meta = fs::symlink_metadata(src)?;
    if ga_core::scope_guard::is_symlink_or_reparse(&meta) || !meta.is_file() || meta.len() > 32 * 1024 * 1024 {
        return Ok(());
    }
    let bytes = fs::read(src)?;
    let is_text = [".md", ".json", ".jsonl", ".py", ".txt", ".toml", ".yaml", ".yml", ".rs"]
        .iter()
        .any(|ext| rel.to_ascii_lowercase().ends_with(ext));
    if is_text {
        let text = String::from_utf8_lossy(&bytes);
        if has_real_secret_or_corp_term(&text, corp_terms).is_some() {
            *skipped_dlp += 1;
            return Ok(());
        }
    }
    out.push((rel.to_string(), bytes));
    Ok(())
}

fn walk_dir_safe(
    dir: &Path,
    base: &Path,
    prefix: &str,
    ext_allow: Option<&[&str]>,
    corp_terms: &[String],
    out: &mut Vec<(String, Vec<u8>)>,
    skipped_dlp: &mut usize,
) -> Result<(), IpError> {
    if !dir.is_dir() { return Ok(()); }
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(rd) = fs::read_dir(&cur) else { continue };
        for ent in rd.flatten() {
            let p = ent.path();
            let Ok(meta) = fs::symlink_metadata(&p) else { continue };
            if ga_core::scope_guard::is_symlink_or_reparse(&meta) { continue; }
            let sub = p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            let rel = format!("{prefix}/{sub}");
            if is_forbidden_ip_path(&rel) { continue; }
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file() {
                if let Some(exts) = ext_allow {
                    let lc = rel.to_ascii_lowercase();
                    if !exts.iter().any(|e| lc.ends_with(e)) { continue; }
                }
                push_safe_file(&p, &rel, corp_terms, out, skipped_dlp)?;
            }
        }
    }
    Ok(())
}

fn relativize_workspace_aliases(data_dir: &Path) -> Option<Vec<u8>> {
    let raw = fs::read_to_string(data_dir.join("workspace_aliases.json")).ok()?;
    let arr: Vec<serde_json::Value> = serde_json::from_str(&raw).ok()?;
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    let home_lc = home.replace('/', "\\").to_ascii_lowercase();
    let mut clean = Vec::new();
    for mut item in arr {
        let p = item.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let plc = p.replace('/', "\\").to_ascii_lowercase();
        if plc.starts_with("z:\\") || plc.contains("z-cache") || plc.contains("skillmarts") || plc.contains("ca-ts") {
            continue;
        }
        let rel = if !home_lc.is_empty() && plc.starts_with(&home_lc) {
            format!("${{HOME}}{}", &p[home.len()..])
        } else {
            p
        };
        if let Some(obj) = item.as_object_mut() {
            obj.insert("path".into(), serde_json::json!(rel));
        }
        clean.push(item);
    }
    serde_json::to_vec_pretty(&clean).ok()
}

fn filter_capability_catalog(data_dir: &Path) -> Option<(Vec<u8>, usize)> {
    let raw = fs::read_to_string(data_dir.join("capabilities").join("capability.v1.json")).ok()?;
    let mut val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let mut stripped = 0usize;
    if let Some(caps) = val.get_mut("capabilities").and_then(|v| v.as_array_mut()) {
        let before = caps.len();
        caps.retain(|c| c.get("domain_fence").and_then(|v| v.as_str()) != Some("corp_internal"));
        stripped = before.saturating_sub(caps.len());
        val["total_count"] = serde_json::json!(caps.len());
    }
    serde_json::to_vec_pretty(&val).ok().map(|b| (b, stripped))
}

fn bootstrap_readme() -> &'static [u8] {
    b"# GeneralAgent Sovereign IP Bundle (GAIPV2)\n\n\
Restore on a new Windows or macOS machine:\n\n\
1. Set `GA_IP_PASSPHRASE` in your environment (never pass on command line).\n\
2. Verify integrity: `ga-daemon ip-verify --archive <file.gaip> --passphrase-env GA_IP_PASSPHRASE`\n\
3. Restore & rebind `${HOME}` paths: `ga-daemon ip-restore --archive <file.gaip> --target <dest_dir> --passphrase-env GA_IP_PASSPHRASE`\n\
4. Contents: `generalagent/` (SQLite snapshots, filtered catalog, decision history, promoted patches), `xagent_ip/` (compiled experts, calculators, scripts), `my_agent_brain_ip/` (rules, skills, hooks, genes).\n\
5. Excluded by fail-closed policy: `vault_map*`, `*.key`, `*.pem`, `control.token`, `corp_terms`, `Z:\\`, `SkillMarts`, `ca-ts`, `corp_internal` entries, and `book_vault`.\n"
}

fn load_or_derive_key(passphrase: Option<&[u8]>, key_hex: Option<&str>, salt: &[u8; 16], iters: u32) -> Result<[u8; 32], IpError> {
    if let Some(pw) = passphrase {
        if pw.is_empty() { return Err(IpError::Format("empty passphrase".into())); }
        let mut key = [0u8; 32];
        pbkdf2_hmac_sha256(pw, salt, iters, &mut key);
        return Ok(key);
    }
    if let Some(h) = key_hex {
        let bytes = hex::decode(h.trim()).map_err(|_| IpError::Format("invalid hex key".into()))?;
        if bytes.len() != 32 { return Err(IpError::Format("hex key must be 32 bytes".into())); }
        let mut key = [0u8; 32];
        key.copy_from_slice(&bytes);
        return Ok(key);
    }
    Err(IpError::Format("passphrase or key required".into()))
}

pub fn create_ip_bundle_with_iters(
    data_dir: &Path,
    xagent_root: &Path,
    brain_root: &Path,
    dest_dir: &Path,
    passphrase: &[u8],
    pbkdf2_iters: u32,
) -> Result<IpBundleManifest, IpError> {
    fs::create_dir_all(dest_dir)?;
    let corp_terms = load_corp_terms(data_dir);
    let staging = std::env::temp_dir().join(format!("ga-ip-stage-{}", Uuid::new_v4()));
    fs::create_dir_all(&staging)?;

    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut skipped_dlp = 0usize;

    for db in ["control.sqlite", "memory.sqlite"] {
        let src = data_dir.join(db);
        if src.is_file() {
            let snap = staging.join(db);
            snapshot_sqlite(&src, &snap)?;
            files.push((format!("generalagent/{db}"), fs::read(&snap)?));
        }
    }
    let _ = fs::remove_dir_all(&staging);

    for log_f in ["flight_recorder.jsonl", "capabilities/decision_history.jsonl"] {
        let src = data_dir.join(log_f);
        if src.is_file() {
            push_safe_file(&src, &format!("generalagent/{log_f}"), &corp_terms, &mut files, &mut skipped_dlp)?;
        }
    }
    let mut corp_stripped = 0usize;
    if let Some((cat_bytes, stripped)) = filter_capability_catalog(data_dir) {
        corp_stripped = stripped;
        files.push(("generalagent/capabilities/capability.v1.json".into(), cat_bytes));
    }
    if let Some(tpl) = relativize_workspace_aliases(data_dir) {
        files.push(("generalagent/workspace_aliases.template.json".into(), tpl));
    }
    walk_dir_safe(&data_dir.join("capabilities").join("intake"), &data_dir.join("capabilities").join("intake"), "generalagent/capabilities/intake", None, &corp_terms, &mut files, &mut skipped_dlp)?;
    walk_dir_safe(&data_dir.join("promoted_patches"), &data_dir.join("promoted_patches"), "generalagent/promoted_patches", None, &corp_terms, &mut files, &mut skipped_dlp)?;

    if xagent_root.is_dir() {
        walk_dir_safe(&xagent_root.join("experts"), &xagent_root.join("experts"), "xagent_ip/experts", Some(&[".json", ".py", ".md"]), &corp_terms, &mut files, &mut skipped_dlp)?;
        walk_dir_safe(&xagent_root.join("scripts"), &xagent_root.join("scripts"), "xagent_ip/scripts", Some(&[".py"]), &corp_terms, &mut files, &mut skipped_dlp)?;
        let dm = xagent_root.join("dist").join("packages").join("manifest.json");
        if dm.is_file() {
            push_safe_file(&dm, "xagent_ip/dist/packages/manifest.json", &corp_terms, &mut files, &mut skipped_dlp)?;
        }
    }
    if brain_root.is_dir() {
        walk_dir_safe(&brain_root.join("core").join("rules"), &brain_root.join("core").join("rules"), "my_agent_brain_ip/core/rules", Some(&[".md"]), &corp_terms, &mut files, &mut skipped_dlp)?;
        walk_dir_safe(&brain_root.join("core").join("skills"), &brain_root.join("core").join("skills"), "my_agent_brain_ip/core/skills", Some(&[".md", ".py", ".json"]), &corp_terms, &mut files, &mut skipped_dlp)?;
        walk_dir_safe(&brain_root.join("core").join("hooks"), &brain_root.join("core").join("hooks"), "my_agent_brain_ip/core/hooks", Some(&[".py", ".json"]), &corp_terms, &mut files, &mut skipped_dlp)?;
        let genes = brain_root.join("core").join("genes.json");
        if genes.is_file() {
            push_safe_file(&genes, "my_agent_brain_ip/core/genes.json", &corp_terms, &mut files, &mut skipped_dlp)?;
        }
    }
    files.push(("BOOTSTRAP_README.md".into(), bootstrap_readme().to_vec()));

    let mut entries = Vec::with_capacity(files.len());
    let mut payload = Vec::new();
    let mut included = Vec::with_capacity(files.len());
    for (rel, bytes) in &files {
        if is_forbidden_ip_path(rel) {
            return Err(IpError::ForbiddenPath(rel.clone()));
        }
        entries.push(BundleEntry { rel_path: rel.clone(), size: bytes.len() as u64, sha256: sha256_hex(bytes) });
        included.push(rel.clone());
        payload.extend_from_slice(bytes);
    }

    let hdr = serde_json::to_vec(&entries)?;
    let mut bundle = Vec::with_capacity(8 + 4 + hdr.len() + payload.len());
    bundle.extend_from_slice(BUNDLE_MAGIC);
    bundle.extend_from_slice(&(hdr.len() as u32).to_le_bytes());
    bundle.extend_from_slice(&hdr);
    bundle.extend_from_slice(&payload);

    let compressed = zstd::encode_all(bundle.as_slice(), 3)?;
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let key = load_or_derive_key(Some(passphrase), None, &salt, pbkdf2_iters)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| IpError::Crypto)?;
    let ct = cipher.encrypt(Nonce::from_slice(&nonce_bytes), compressed.as_slice()).map_err(|_| IpError::Crypto)?;

    let mut archive = Vec::with_capacity(8 + 4 + 16 + 12 + ct.len());
    archive.extend_from_slice(ARCHIVE_MAGIC);
    archive.extend_from_slice(&pbkdf2_iters.to_le_bytes());
    archive.extend_from_slice(&salt);
    archive.extend_from_slice(&nonce_bytes);
    archive.extend_from_slice(&ct);

    let stamp = Utc::now().format("%Y%m%d_%H%M%SZ");
    let tag = &Uuid::new_v4().simple().to_string()[..6];
    let archive_path = dest_dir.join(format!("ga_ip_{stamp}_{tag}.gaip"));
    let manifest_path = dest_dir.join(format!("ga_ip_{stamp}_{tag}.manifest.json"));
    let mut af = fs::File::create(&archive_path)?;
    af.write_all(&archive)?;
    af.flush()?;

    let manifest = IpBundleManifest {
        version: "GAIPV2".into(),
        kdf: "PBKDF2-HMAC-SHA256".into(),
        pbkdf2_iters,
        created_at_utc: Utc::now().to_rfc3339(),
        archive_path: archive_path.display().to_string(),
        manifest_path: manifest_path.display().to_string(),
        ciphertext_sha256: sha256_hex(&archive),
        encrypted_bytes: archive.len(),
        file_count: entries.len(),
        skipped_dlp_files: skipped_dlp,
        corp_capabilities_stripped: corp_stripped,
        corp_excluded: true,
        included_files: included,
    };
    fs::write(&manifest_path, serde_json::to_string_pretty(&manifest)?)?;
    Ok(manifest)
}

pub fn create_ip_bundle(
    data_dir: &Path,
    xagent_root: &Path,
    brain_root: &Path,
    dest_dir: &Path,
    passphrase: &[u8],
) -> Result<IpBundleManifest, IpError> {
    create_ip_bundle_with_iters(data_dir, xagent_root, brain_root, dest_dir, passphrase, DEFAULT_PBKDF2_ITERS)
}

fn decrypt_and_parse(archive_path: &Path, passphrase: &[u8]) -> Result<(Vec<BundleEntry>, Vec<u8>), IpError> {
    let raw = fs::read(archive_path)?;
    if raw.len() < 40 || &raw[..8] != ARCHIVE_MAGIC {
        return Err(IpError::Format("invalid GAIPV2 magic header".into()));
    }
    let iters = u32::from_le_bytes(raw[8..12].try_into().unwrap());
    if iters == 0 || iters > 2_000_000 {
        return Err(IpError::Format("invalid PBKDF2 iteration count".into()));
    }
    let mut salt = [0u8; 16];
    salt.copy_from_slice(&raw[12..28]);
    let nonce_bytes: [u8; 12] = raw[28..40].try_into().unwrap();
    let key = load_or_derive_key(Some(passphrase), None, &salt, iters)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| IpError::Crypto)?;
    let compressed = cipher.decrypt(Nonce::from_slice(&nonce_bytes), &raw[40..]).map_err(|_| IpError::Crypto)?;
    let bundle = zstd::decode_all(compressed.as_slice())?;
    if bundle.len() < 12 || &bundle[..8] != BUNDLE_MAGIC {
        return Err(IpError::Format("invalid inner GAIPPKG1 magic".into()));
    }
    let hdr_len = u32::from_le_bytes(bundle[8..12].try_into().unwrap()) as usize;
    if bundle.len() < 12 + hdr_len {
        return Err(IpError::Format("truncated bundle header".into()));
    }
    let entries: Vec<BundleEntry> = serde_json::from_slice(&bundle[12..12 + hdr_len])?;
    let payload = bundle[12 + hdr_len..].to_vec();
    let mut off = 0usize;
    for e in &entries {
        if is_forbidden_ip_path(&e.rel_path) {
            return Err(IpError::ForbiddenPath(e.rel_path.clone()));
        }
        let end = off + e.size as usize;
        if end > payload.len() { return Err(IpError::Format("truncated payload".into())); }
        if sha256_hex(&payload[off..end]) != e.sha256 {
            return Err(IpError::IntegrityMismatch(e.rel_path.clone()));
        }
        off = end;
    }
    Ok((entries, payload))
}

pub fn verify_ip_bundle(archive_path: &Path, passphrase: &[u8]) -> Result<IpVerifyReport, IpError> {
    let (entries, _) = decrypt_and_parse(archive_path, passphrase)?;
    Ok(IpVerifyReport {
        ok: true,
        archive_path: archive_path.display().to_string(),
        file_count: entries.len(),
        corp_excluded: true,
        verified_files: entries.into_iter().map(|e| e.rel_path).collect(),
    })
}

pub fn restore_ip_bundle(archive_path: &Path, target_dir: &Path, passphrase: &[u8], new_home: &str) -> Result<IpRestoreReport, IpError> {
    let (entries, payload) = decrypt_and_parse(archive_path, passphrase)?;
    fs::create_dir_all(target_dir)?;
    let target_canon = fs::canonicalize(target_dir)?;
    let mut off = 0usize;
    let mut aliases_rebound = false;
    for e in &entries {
        let end = off + e.size as usize;
        let dest = target_canon.join(e.rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
        if let Some(parent) = dest.parent() { fs::create_dir_all(parent)?; }
        fs::write(&dest, &payload[off..end])?;
        if e.rel_path == "generalagent/workspace_aliases.template.json" && !new_home.trim().is_empty() {
            let escaped_home = new_home.trim().replace('\\', "\\\\");
            let txt = String::from_utf8_lossy(&payload[off..end]).replace("${HOME}", &escaped_home);
            let rebound_path = target_canon.join("generalagent").join("workspace_aliases.json");
            fs::write(rebound_path, txt)?;
            aliases_rebound = true;
        }
        off = end;
    }
    Ok(IpRestoreReport {
        ok: true,
        archive_path: archive_path.display().to_string(),
        target_dir: target_dir.display().to_string(),
        files_restored: entries.len(),
        aliases_rebound,
    })
}

pub fn run_ip_cli(cmd: &str, args: &[String], default_xagent: &str) {
    let flag = |name: &str| -> Option<String> {
        let mut i = 0;
        while i < args.len() {
            if args[i] == name { return args.get(i + 1).cloned(); }
            if let Some(rest) = args[i].strip_prefix(&format!("{name}=")) { return Some(rest.to_string()); }
            i += 1;
        }
        None
    };
    let var = flag("--passphrase-env").unwrap_or_else(|| "GA_IP_PASSPHRASE".into());
    let pw = std::env::var(&var).unwrap_or_else(|_| {
        eprintln!("missing passphrase env var '{var}' (never pass passphrases via CLI argv)");
        std::process::exit(2);
    });
    if pw.is_empty() {
        eprintln!("passphrase env var '{var}' is empty");
        std::process::exit(2);
    }
    match cmd {
        "ip-bundle" => {
            let data_dir = flag("--data-dir").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(".ga-data"));
            let xa = flag("--xagent-root").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(default_xagent));
            let br = flag("--brain-root")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(crate::ecosystem_topology::resolve_brain_root()));
            let dest = flag("--dest").map(PathBuf::from).unwrap_or_else(|| data_dir.join("ip_bundles"));
            match create_ip_bundle(&data_dir, &xa, &br, &dest, pw.as_bytes()) {
                Ok(man) => println!("{}", serde_json::to_string_pretty(&man).unwrap_or_default()),
                Err(e) => { eprintln!("ip-bundle error: {e}"); std::process::exit(1); }
            }
        }
        "ip-verify" => {
            let archive = flag("--archive").unwrap_or_else(|| { eprintln!("--archive required"); std::process::exit(2); });
            match verify_ip_bundle(&PathBuf::from(archive), pw.as_bytes()) {
                Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
                Err(e) => { eprintln!("ip-verify error: {e}"); std::process::exit(1); }
            }
        }
        _ => {
            let archive = flag("--archive").unwrap_or_else(|| { eprintln!("--archive required"); std::process::exit(2); });
            let target = flag("--target").unwrap_or_else(|| { eprintln!("--target required"); std::process::exit(2); });
            let new_home = flag("--new-home").unwrap_or_else(|| std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default());
            match restore_ip_bundle(&PathBuf::from(archive), &PathBuf::from(target), pw.as_bytes(), &new_home) {
                Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
                Err(e) => { eprintln!("ip-restore error: {e}"); std::process::exit(1); }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pbkdf2_matches_rfc6070_vector() {
        let mut out = [0u8; 32];
        pbkdf2_hmac_sha256(b"password", b"salt", 1, &mut out);
        assert_eq!(hex::encode(out), "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b");
    }

    #[test]
    fn ip_bundle_roundtrip_blocks_tamper_wrong_pw_corp_and_rebinds_home() {
        let tmp = std::env::temp_dir().join(format!("ga-ip-test-{}", Uuid::new_v4()));
        let data = tmp.join("data");
        let xa = tmp.join("xagent");
        let br = tmp.join("brain");
        let out_dir = tmp.join("export");
        let restore_dir = tmp.join("remote");
        fs::create_dir_all(data.join("capabilities")).unwrap();
        fs::create_dir_all(xa.join("experts").join("sre_google")).unwrap();
        fs::create_dir_all(br.join("core").join("rules")).unwrap();
        fs::write(data.join("corp_terms.local.txt"), "ACME_SECRET_CORP\n").unwrap();
        fs::write(data.join("vault_map.json"), r#"{"secret":"never"}"#).unwrap();
        fs::write(data.join("capabilities").join("capability.v1.json"), r#"{"total_count":2,"capabilities":[{"id":"pub-1","domain_fence":"public"},{"id":"corp-1","domain_fence":"corp_internal"}]}"#).unwrap();
        fs::write(data.join("workspace_aliases.json"), r#"[{"alias":"home-doc","path":"${HOME}\\docs","mode":"ro","description":"ok"},{"alias":"z-corp","path":"Z:\\SkillMarts","mode":"ro","description":"no"}]"#).unwrap();
        fs::write(xa.join("experts").join("sre_google").join("manifest.json"), r#"{"expert_id":"sre_google"}"#).unwrap();
        fs::write(xa.join("experts").join("sre_google").join("leaked.md"), "contains ACME_SECRET_CORP").unwrap();
        fs::write(br.join("core").join("rules").join("global.md"), "# Clean Rule\n").unwrap();

        let man = create_ip_bundle_with_iters(&data, &xa, &br, &out_dir, b"correct-horse-pw", 1024).unwrap();
        assert_eq!(man.corp_capabilities_stripped, 1);
        assert_eq!(man.skipped_dlp_files, 1);
        assert!(!man.included_files.iter().any(|p| p.contains("vault_map") || p.contains("leaked.md")));

        let ap = PathBuf::from(&man.archive_path);
        assert!(verify_ip_bundle(&ap, b"wrong-pw").is_err());
        let ver = verify_ip_bundle(&ap, b"correct-horse-pw").unwrap();
        assert!(ver.ok && ver.corp_excluded);

        let rest = restore_ip_bundle(&ap, &restore_dir, b"correct-horse-pw", r"D:\NewMachine").unwrap();
        assert!(rest.ok && rest.aliases_rebound);
        let rebound = fs::read_to_string(restore_dir.join("generalagent").join("workspace_aliases.json")).unwrap();
        assert!(rebound.contains(r"D:\\NewMachine") || rebound.contains(r"D:\NewMachine"));
        assert!(!rebound.contains("SkillMarts"));

        // 1-byte ciphertext tamper detection
        let mut tampered = fs::read(&ap).unwrap();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x01;
        let tp = out_dir.join("tampered.gaip");
        fs::write(&tp, tampered).unwrap();
        assert!(verify_ip_bundle(&tp, b"correct-horse-pw").is_err());
        let _ = fs::remove_dir_all(&tmp);
    }
}
