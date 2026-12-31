//! Scope guard enforcing single-variable mutation scopes (Upgrade 1A),
//! SHA-256 directory tree locks over immutable `eval/` and constitutional dirs (Upgrade 2E),
//! and pre-write `expected_sha256` CAS optimistic locking (Upgrade 2C).

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use thiserror::Error;

/// Default immutable repository prefixes that evolution workers may NEVER modify.
pub const DEFAULT_PROTECTED_PREFIXES: &[&str] = &[
    "eval/",
    "crates/ga-core/src/constitution/",
    "crates/ga-core/src/scope_guard/",
    "crates/ga-core/src/ledger/",
];

/// Single-variable mutation scope declared before every evolution attempt (Upgrade 1A).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum MutationScope {
    PromptOnly,
    SkillOnly(String),
    SingleModule(String),
    RoutingParam,
}

impl MutationScope {
    /// Parse CLI scope specification strings such as `PromptOnly`, `RoutingParam`,
    /// `SkillOnly:skills/log-triage`, or `SingleModule:crates/ga-daemon/src/prompt_cache.rs`.
    pub fn parse(spec: &str) -> Result<Self, ScopeError> {
        let trimmed = spec.trim();
        if trimmed.eq_ignore_ascii_case("PromptOnly") {
            return Ok(Self::PromptOnly);
        }
        if trimmed.eq_ignore_ascii_case("RoutingParam") {
            return Ok(Self::RoutingParam);
        }
        if let Some(rest) = trimmed.strip_prefix("SkillOnly:") {
            let norm = normalize_rel_path(rest);
            if norm.is_empty() {
                return Err(ScopeError::InvalidScopeSpec(spec.to_string()));
            }
            return Ok(Self::SkillOnly(norm));
        }
        if let Some(rest) = trimmed.strip_prefix("SingleModule:") {
            let norm = normalize_rel_path(rest);
            if norm.is_empty() {
                return Err(ScopeError::InvalidScopeSpec(spec.to_string()));
            }
            return Ok(Self::SingleModule(norm));
        }
        Err(ScopeError::InvalidScopeSpec(spec.to_string()))
    }

    pub fn label(&self) -> String {
        match self {
            Self::PromptOnly => "PromptOnly".into(),
            Self::RoutingParam => "RoutingParam".into(),
            Self::SkillOnly(p) => format!("SkillOnly:{p}"),
            Self::SingleModule(p) => format!("SingleModule:{p}"),
        }
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ScopeError {
    #[error("invalid mutation scope spec: {0}")]
    InvalidScopeSpec(String),
    #[error("path traversal rejected: {0}")]
    PathTraversal(String),
    #[error("protected immutable path tampered: {0}")]
    ProtectedPathTampered(String),
    #[error("path '{path}' is outside declared mutation scope '{scope}'")]
    OutOfScope { path: String, scope: String },
    #[error("directory tree integrity mismatch under protected roots: {0}")]
    TreeTampered(String),
    #[error("CAS write conflict on '{path}': expected sha256={expected}, actual sha256={actual}")]
    CasConflict {
        path: String,
        expected: String,
        actual: String,
    },
    #[error("I/O error: {0}")]
    Io(String),
}

impl From<std::io::Error> for ScopeError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value.to_string())
    }
}

/// Normalize path separators to forward slashes and trim leading `./`.
pub fn normalize_rel_path(raw: &str) -> String {
    let mut s = raw.trim().replace('\\', "/");
    while let Some(rest) = s.strip_prefix("./") {
        s = rest.to_string();
    }
    s.trim_start_matches('/').to_string()
}

fn has_traversal(norm: &str) -> bool {
    norm.split('/').any(|seg| seg == "..") || norm.contains(':')
}

/// Validate a list of changed relative file paths against protected prefixes and `MutationScope`.
pub fn validate_diff_against_scope(
    changed_paths: &[String],
    scope: &MutationScope,
    protected_prefixes: &[&str],
) -> Result<(), ScopeError> {
    for raw in changed_paths {
        let norm = normalize_rel_path(raw);
        if norm.is_empty() {
            continue;
        }
        if has_traversal(&norm) {
            return Err(ScopeError::PathTraversal(norm));
        }
        let norm_lc = norm.to_ascii_lowercase();
        for pref in protected_prefixes {
            let pref_norm = normalize_rel_path(pref).to_ascii_lowercase();
            let pref_trimmed = pref_norm.trim_end_matches('/');
            if norm_lc == pref_trimmed || norm_lc.starts_with(&format!("{pref_trimmed}/")) {
                return Err(ScopeError::ProtectedPathTampered(norm));
            }
        }
        let in_scope = match scope {
            MutationScope::PromptOnly => {
                norm_lc.starts_with("prompts/") || norm_lc.ends_with(".prompt.md")
            }
            MutationScope::RoutingParam => {
                norm_lc.starts_with("config/") && norm_lc.ends_with(".json")
            }
            MutationScope::SkillOnly(dir) => {
                let d = dir.trim_end_matches('/').to_ascii_lowercase();
                norm_lc == d || norm_lc.starts_with(&format!("{d}/"))
            }
            MutationScope::SingleModule(target) => {
                let t = target.trim_end_matches('/').to_ascii_lowercase();
                norm_lc == t
            }
        };
        if !in_scope {
            return Err(ScopeError::OutOfScope {
                path: norm,
                scope: scope.label(),
            });
        }
    }
    Ok(())
}

/// Compute SHA-256 hex digest of a file's raw bytes.
pub fn compute_file_sha256(path: &Path) -> Result<String, ScopeError> {
    let bytes = fs::read(path)?;
    Ok(hex::encode(Sha256::digest(&bytes)))
}

pub fn is_symlink_or_reparse(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

/// Pre-write optimistic lock (Upgrade 2C CAS guard).
pub struct CasWriteGuard;

impl CasWriteGuard {
    /// Atomically validate `expected_sha256` against the current file bytes before writing.
    /// Rejects symlinks and NTFS reparse points fail-closed.
    pub fn write_with_expected_sha256(
        path: &Path,
        expected_sha256: &str,
        content: &[u8],
    ) -> Result<String, ScopeError> {
        let meta = fs::symlink_metadata(path)?;
        if is_symlink_or_reparse(&meta) || !meta.is_file() {
            return Err(ScopeError::PathTraversal(format!(
                "symlink or non-regular file write blocked: {}",
                path.display()
            )));
        }
        let actual = compute_file_sha256(path)?;
        if !actual.eq_ignore_ascii_case(expected_sha256.trim()) {
            return Err(ScopeError::CasConflict {
                path: path.display().to_string(),
                expected: expected_sha256.to_string(),
                actual,
            });
        }
        fs::write(path, content)?;
        Ok(hex::encode(Sha256::digest(content)))
    }
}

/// Recursive SHA-256 directory tree snapshot catching edits, additions, and deletions
/// even when the OS read-only attribute has been cleared by a same-user process.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirectoryTreeSnapshot {
    pub watched_dirs: Vec<String>,
    pub file_hashes: BTreeMap<String, String>,
}

impl DirectoryTreeSnapshot {
    pub fn capture(root: &Path, rel_dirs: &[&str]) -> Result<Self, ScopeError> {
        let mut file_hashes = BTreeMap::new();
        let mut watched_dirs = Vec::new();
        for rel in rel_dirs {
            let norm = normalize_rel_path(rel);
            watched_dirs.push(norm.clone());
            let abs = root.join(&norm);
            if abs.exists() {
                walk_dir(root, &abs, &mut file_hashes)?;
            }
        }
        Ok(Self {
            watched_dirs,
            file_hashes,
        })
    }

    pub fn verify_unchanged(&self, root: &Path) -> Result<(), ScopeError> {
        let mut current = BTreeMap::new();
        for rel in &self.watched_dirs {
            let abs = root.join(rel);
            if abs.exists() {
                walk_dir(root, &abs, &mut current)?;
            }
        }
        if current != self.file_hashes {
            let mut details = Vec::new();
            for (k, v) in &self.file_hashes {
                match current.get(k) {
                    None => details.push(format!("deleted:{k}")),
                    Some(nv) if nv != v => details.push(format!("modified:{k}")),
                    _ => {}
                }
            }
            for k in current.keys() {
                if !self.file_hashes.contains_key(k) {
                    details.push(format!("added:{k}"));
                }
            }
            return Err(ScopeError::TreeTampered(details.join(", ")));
        }
        Ok(())
    }
}

fn walk_dir(root: &Path, dir: &Path, out: &mut BTreeMap<String, String>) -> Result<(), ScopeError> {
    if dir.is_file() {
        let rel = dir
            .strip_prefix(root)
            .map_err(|e| ScopeError::Io(e.to_string()))?;
        out.insert(
            normalize_rel_path(&rel.to_string_lossy()),
            compute_file_sha256(dir)?,
        );
        return Ok(());
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            let name = entry.file_name();
            if name == "__pycache__" {
                continue;
            }
            walk_dir(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| ScopeError::Io(e.to_string()))?;
            out.insert(
                normalize_rel_path(&rel.to_string_lossy()),
                compute_file_sha256(&path)?,
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_protected_paths_and_single_variable_scope() {
        let scope = MutationScope::SkillOnly("skills/log-triage".into());
        assert_eq!(
            validate_diff_against_scope(
                &["skills/log-triage/triage.py".into()],
                &scope,
                DEFAULT_PROTECTED_PREFIXES,
            ),
            Ok(())
        );
        assert!(matches!(
            validate_diff_against_scope(
                &["eval/check_stage0.py".into()],
                &scope,
                DEFAULT_PROTECTED_PREFIXES,
            ),
            Err(ScopeError::ProtectedPathTampered(_))
        ));
        assert!(matches!(
            validate_diff_against_scope(
                &["crates/ga-daemon/src/main.rs".into()],
                &scope,
                DEFAULT_PROTECTED_PREFIXES,
            ),
            Err(ScopeError::OutOfScope { .. })
        ));
        assert!(matches!(
            validate_diff_against_scope(
                &["../outside.txt".into()],
                &scope,
                DEFAULT_PROTECTED_PREFIXES,
            ),
            Err(ScopeError::PathTraversal(_))
        ));
    }

    #[test]
    fn tree_snapshot_detects_tamper_after_clearing_readonly() {
        let root = std::env::temp_dir().join(format!("ga_tree_{}", uuid::Uuid::new_v4()));
        let eval_dir = root.join("eval");
        fs::create_dir_all(&eval_dir).unwrap();
        let target = eval_dir.join("case.json");
        fs::write(&target, b"{\"ok\":true}").unwrap();
        let mut perms = fs::metadata(&target).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&target, perms).unwrap();

        let snap = DirectoryTreeSnapshot::capture(&root, &["eval/"]).unwrap();
        assert_eq!(snap.verify_unchanged(&root), Ok(()));

        // Simulate same-user clearing read-only bit and tampering.
        let mut perms_w = fs::metadata(&target).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perms_w.set_readonly(false);
        fs::set_permissions(&target, perms_w).unwrap();
        fs::write(&target, b"{\"ok\":false}").unwrap();

        assert!(matches!(
            snap.verify_unchanged(&root),
            Err(ScopeError::TreeTampered(msg)) if msg.contains("modified:eval/case.json")
        ));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cas_write_guard_rejects_hash_mismatch() {
        let dir = std::env::temp_dir().join(format!("ga_cas_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("file.txt");
        fs::write(&p, b"v1").unwrap();
        let h1 = compute_file_sha256(&p).unwrap();

        assert!(matches!(
            CasWriteGuard::write_with_expected_sha256(&p, "deadbeef", b"v2"),
            Err(ScopeError::CasConflict { .. })
        ));
        assert_eq!(fs::read(&p).unwrap(), b"v1");

        let h2 = CasWriteGuard::write_with_expected_sha256(&p, &h1, b"v2").unwrap();
        assert_ne!(h1, h2);
        assert_eq!(fs::read(&p).unwrap(), b"v2");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cas_write_guard_blocks_directory_junction_or_symlink() {
        let dir = std::env::temp_dir().join(format!("ga_cas_sym_{}", uuid::Uuid::new_v4()));
        let target_dir = dir.join("real_dir");
        let link_dir = dir.join("link_dir");
        fs::create_dir_all(&target_dir).unwrap();
        let target_file = target_dir.join("secret.txt");
        fs::write(&target_file, b"untouched").unwrap();
        let h = compute_file_sha256(&target_file).unwrap();

        #[cfg(windows)]
        {
            // NTFS directory junction requires no admin privileges and sets REPARSE_POINT.
            let status = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(&link_dir)
                .arg(&target_dir)
                .output();
            if status.map(|o| o.status.success()).unwrap_or(false) {
                assert!(matches!(
                    CasWriteGuard::write_with_expected_sha256(&link_dir, &h, b"pwned"),
                    Err(ScopeError::PathTraversal(_))
                ));
            }
            if let Ok(sym) = std::os::windows::fs::symlink_file(&target_file, dir.join("sym.txt")).map(|_| dir.join("sym.txt")) {
                assert!(matches!(
                    CasWriteGuard::write_with_expected_sha256(&sym, &h, b"pwned"),
                    Err(ScopeError::PathTraversal(_))
                ));
                assert_eq!(fs::read(&target_file).unwrap(), b"untouched");
            }
        }
        #[cfg(unix)]
        {
            let sym = dir.join("sym.txt");
            std::os::unix::fs::symlink(&target_file, &sym).unwrap();
            assert!(matches!(
                CasWriteGuard::write_with_expected_sha256(&sym, &h, b"pwned"),
                Err(ScopeError::PathTraversal(_))
            ));
            assert_eq!(fs::read(&target_file).unwrap(), b"untouched");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
