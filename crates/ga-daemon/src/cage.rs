//! Single-hop worktree cage (`git worktree`), Env Scrub child whitelist (Upgrade 2A),
//! dual SHA-256 + `git diff` anti-cheat lock (Upgrade 2E), and Windows SMB/wake guards.

use ga_core::scope_guard::{
    validate_diff_against_scope, DirectoryTreeSnapshot, MutationScope, ScopeError,
    DEFAULT_PROTECTED_PREFIXES,
};
use std::collections::BTreeSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum CageError {
    #[error("git command failed: {0}")]
    GitFailed(String),
    #[error("cage anti-cheat / scope violation: {0}")]
    ScopeViolation(#[from] ScopeError),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[allow(dead_code)]
    #[error("remote path read timed out after {0:?}: {1}")]
    RemoteTimeout(Duration, String),
}

/// Strict environment whitelist for untrusted worker/eval child processes (Upgrade 2A).
/// Strips all API keys, VaultMap secrets, cloud credentials, and bot tokens.
pub fn scrubbed_worker_env(repo_root: &Path) -> Vec<(String, String)> {
    const ALLOWED: &[&str] = &[
        "SYSTEMROOT",
        "COMSPEC",
        "WINDIR",
        "PATHEXT",
        "PATH",
        "TEMP",
        "TMP",
        "CARGO_HOME",
        "RUSTUP_HOME",
    ];
    let mut env_pairs = Vec::new();
    for key in ALLOWED {
        if let Ok(val) = env::var(key) {
            env_pairs.push(((*key).to_string(), val));
        }
    }
    // Share CARGO_TARGET_DIR with main repository to save disk and compile time (Upgrade 1B).
    env_pairs.push((
        "CARGO_TARGET_DIR".to_string(),
        repo_root.join("target").display().to_string(),
    ));
    env_pairs.push(("PYTHONUTF8".to_string(), "1".to_string()));
    env_pairs.push(("PYTHONDONTWRITEBYTECODE".to_string(), "1".to_string()));
    env_pairs
}

/// Isolated detached `git worktree` guarded by dual pre-run SHA-256 tree snapshots
/// and pre-merge `git diff --name-only` + `status --porcelain` inspection.
pub struct WorktreeCage {
    pub repo_root: PathBuf,
    pub worktree_path: PathBuf,
    pub attempt_id: String,
    main_snapshot: DirectoryTreeSnapshot,
    wt_snapshot: DirectoryTreeSnapshot,
}

impl WorktreeCage {
    pub fn create(repo_root: &Path, attempt_id: &str) -> Result<Self, CageError> {
        let wt_parent = repo_root.join(".ga-worktrees");
        fs::create_dir_all(&wt_parent)?;
        let wt_path = wt_parent.join(attempt_id);
        if wt_path.exists() {
            let _ = remove_worktree(repo_root, &wt_path);
        }

        let out = Command::new("git")
            .current_dir(repo_root)
            .args(["worktree", "add", "--detach"])
            .arg(&wt_path)
            .arg("HEAD")
            .output()?;
        if !out.status.success() {
            return Err(CageError::GitFailed(
                String::from_utf8_lossy(&out.stderr).trim().to_string(),
            ));
        }

        let main_snapshot =
            DirectoryTreeSnapshot::capture(repo_root, DEFAULT_PROTECTED_PREFIXES)?;
        let wt_snapshot = DirectoryTreeSnapshot::capture(&wt_path, DEFAULT_PROTECTED_PREFIXES)?;

        Ok(Self {
            repo_root: repo_root.to_path_buf(),
            worktree_path: wt_path,
            attempt_id: attempt_id.to_string(),
            main_snapshot,
            wt_snapshot,
        })
    }

    /// Dual anti-cheat lock: verifies BOTH SHA-256 snapshots (main + worktree) AND
    /// git changed-path lists against `DEFAULT_PROTECTED_PREFIXES` and `MutationScope`.
    pub fn verify_dual_lock(
        &self,
        scope: &MutationScope,
        data_dir: &Path,
    ) -> Result<Vec<String>, CageError> {
        if let Err(err) = self.main_snapshot.verify_unchanged(&self.repo_root) {
            self.archive_rejected_diff(data_dir, &err.to_string());
            return Err(CageError::ScopeViolation(err));
        }
        if let Err(err) = self.wt_snapshot.verify_unchanged(&self.worktree_path) {
            self.archive_rejected_diff(data_dir, &err.to_string());
            return Err(CageError::ScopeViolation(err));
        }

        let changed = self.changed_paths()?;
        if let Err(err) =
            validate_diff_against_scope(&changed, scope, DEFAULT_PROTECTED_PREFIXES)
        {
            self.archive_rejected_diff(data_dir, &err.to_string());
            return Err(CageError::ScopeViolation(err));
        }
        Ok(changed)
    }

    /// Collect all modified, staged, or untracked relative paths inside the worktree.
    pub fn changed_paths(&self) -> Result<Vec<String>, CageError> {
        let mut set = BTreeSet::new();

        let diff_out = Command::new("git")
            .current_dir(&self.worktree_path)
            .args(["diff", "--name-only"])
            .output()?;
        if diff_out.status.success() {
            for line in String::from_utf8_lossy(&diff_out.stdout).lines() {
                let t = line.trim();
                if !t.is_empty() {
                    set.insert(t.to_string());
                }
            }
        }

        let status_out = Command::new("git")
            .current_dir(&self.worktree_path)
            .args(["status", "--porcelain"])
            .output()?;
        if !status_out.status.success() {
            return Err(CageError::GitFailed(
                String::from_utf8_lossy(&status_out.stderr).trim().to_string(),
            ));
        }
        for line in String::from_utf8_lossy(&status_out.stdout).lines() {
            if line.len() > 3 {
                let path = line[3..].trim();
                if !path.is_empty() {
                    // Handle rename format "old -> new".
                    if let Some((_, new_p)) = path.split_once(" -> ") {
                        set.insert(new_p.trim().to_string());
                    } else {
                        set.insert(path.to_string());
                    }
                }
            }
        }
        Ok(set.into_iter().collect())
    }

    /// Return unified diff of tracked edits inside the worktree.
    pub fn unified_diff(&self) -> String {
        let out = Command::new("git")
            .current_dir(&self.worktree_path)
            .args(["diff"])
            .output();
        match out {
            Ok(o) => String::from_utf8_lossy(&o.stdout).to_string(),
            Err(_) => String::new(),
        }
    }

    /// Archive offending diff/reason under `.ga-data/rejected_diffs/` (Zero Deletion).
    pub fn archive_rejected_diff(&self, data_dir: &Path, reason: &str) {
        let dir = data_dir.join("rejected_diffs");
        let _ = fs::create_dir_all(&dir);
        let path = dir.join(format!("{}.diff", self.attempt_id));
        let body = format!("# REJECTED: {reason}\n{}", self.unified_diff());
        let _ = fs::write(path, body);
    }

    /// Force-remove the detached worktree cleanly with a brief Windows handle retry.
    pub fn cleanup(self) {
        let _ = remove_worktree(&self.repo_root, &self.worktree_path);
    }
}

fn remove_worktree(repo_root: &Path, wt_path: &Path) -> Result<(), CageError> {
    for attempt in 0..2 {
        let out = Command::new("git")
            .current_dir(repo_root)
            .args(["worktree", "remove", "--force"])
            .arg(wt_path)
            .output()?;
        if out.status.success() {
            return Ok(());
        }
        if attempt == 0 {
            thread::sleep(Duration::from_millis(200));
        }
    }
    let _ = fs::remove_dir_all(wt_path);
    let _ = Command::new("git")
        .current_dir(repo_root)
        .args(["worktree", "prune"])
        .output();
    Ok(())
}

/// Windows SMB safety guard: reads a potentially slow remote path (e.g., `Z:\`) on an
/// isolated thread with a hard timeout (default 3s) so the main event loop never hangs.
#[allow(dead_code)]
pub fn read_remote_path_with_timeout(path: PathBuf, timeout: Duration) -> Result<String, CageError> {
    let display = path.display().to_string();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let res = fs::read_to_string(&path);
        let _ = tx.send(res);
    });
    match rx.recv_timeout(timeout) {
        Ok(Ok(content)) => Ok(content),
        Ok(Err(e)) => Err(CageError::Io(e)),
        Err(_) => Err(CageError::RemoteTimeout(timeout, display)),
    }
}

/// Windows post-wake grace window guard (default 15s) preventing false infra timeouts
/// right after sleep/hibernation resume.
#[allow(dead_code)]
pub struct PostWakeGraceGuard {
    grace: Duration,
    last_wake: Option<Instant>,
}

#[allow(dead_code)]
impl PostWakeGraceGuard {
    pub fn new(grace: Duration) -> Self {
        Self {
            grace,
            last_wake: None,
        }
    }

    pub fn notify_wake(&mut self) {
        self.last_wake = Some(Instant::now());
    }

    pub fn in_grace_window(&self) -> bool {
        self.last_wake
            .map(|t| t.elapsed() < self.grace)
            .unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrubbed_env_drops_secrets_and_sets_shared_cargo_target() {
        env::set_var("GA_FAKE_SECRET_KEY", "should-never-leak");
        env::set_var("OPENAI_API_KEY", "sk-leak");
        let root = Path::new("C:\\repo");
        let env_map = scrubbed_worker_env(root);
        let keys: Vec<&str> = env_map.iter().map(|(k, _)| k.as_str()).collect();
        assert!(!keys.contains(&"GA_FAKE_SECRET_KEY"));
        assert!(!keys.contains(&"OPENAI_API_KEY"));
        assert!(keys.contains(&"CARGO_TARGET_DIR"));
        env::remove_var("GA_FAKE_SECRET_KEY");
        env::remove_var("OPENAI_API_KEY");
    }

    #[test]
    fn post_wake_guard_tracks_window() {
        let mut g = PostWakeGraceGuard::new(Duration::from_secs(15));
        assert!(!g.in_grace_window());
        g.notify_wake();
        assert!(g.in_grace_window());
    }

    #[test]
    fn remote_path_read_succeeds_locally_and_errors_when_missing() {
        let p = std::env::temp_dir().join(format!("ga_smb_{}.txt", uuid::Uuid::new_v4()));
        fs::write(&p, "hello").unwrap();
        let got = read_remote_path_with_timeout(p.clone(), Duration::from_secs(3)).unwrap();
        assert_eq!(got, "hello");
        let _ = fs::remove_file(&p);
        assert!(read_remote_path_with_timeout(p, Duration::from_secs(3)).is_err());
    }
}
