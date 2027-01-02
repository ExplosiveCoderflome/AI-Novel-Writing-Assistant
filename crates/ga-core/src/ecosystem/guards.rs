//! Direct-sync path guard and automatic Git-diff feedback outcome classifier (zero I/O).

use super::{has_traversal_segment, normalize_path_key, EcosystemTopology};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncedFileRecord {
    pub rel_path: String,
    pub pre_sha256: String,
    pub synced_sha256: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncObservedOutcome {
    Pending,
    AcceptedExact,
    AcceptedWithHumanEdits,
    RejectedReverted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncLedgerEntry {
    pub sync_id: String,
    pub repo_id: String,
    pub synced_at_utc: String,
    pub base_head_sha: String,
    pub summary: String,
    pub files: Vec<SyncedFileRecord>,
}

/// Fail-closed guard for direct verified file syncs to `Z:\<repo>\<rel_path>` or local repos.
///
/// Permits clean source/config/doc files while strictly blocking:
/// - `..` traversal segments;
/// - `.git` metadata directory segments;
/// - `.env*`, `*.key`, `*.pem`, `control.token`, `vault_map*`;
/// - `eval/` read-only verifier directories;
/// - bare drive/share root writes (`Z:\` or `Z:\repo` with no relative file path).
pub fn check_safe_direct_sync_path(
    target_path: &str,
    _topology: &EcosystemTopology,
) -> Result<(), String> {
    if target_path.trim().is_empty() {
        return Err("direct-sync blocked: empty target path".into());
    }
    if has_traversal_segment(target_path) {
        return Err(format!(
            "direct-sync blocked: path traversal '..' rejected in '{target_path}'"
        ));
    }
    let norm = normalize_path_key(target_path);
    let segments: Vec<&str> = norm.split('\\').filter(|s| !s.is_empty()).collect();

    if norm.starts_with("z:\\") || norm == "z:" {
        // Must be at least Z:\<repo>\<file>
        if segments.len() < 3 {
            return Err(format!(
                "direct-sync blocked: refusing write to bare share root or repo root '{target_path}'"
            ));
        }
    }

    for seg in &segments {
        if *seg == ".git" {
            return Err(format!(
                "direct-sync blocked: refusing write inside .git metadata '{target_path}'"
            ));
        }
        if *seg == "eval" {
            return Err(format!(
                "direct-sync blocked: refusing write inside read-only eval/ '{target_path}'"
            ));
        }
        if seg.contains("control.token") || seg.contains("vault_map") {
            return Err(format!(
                "direct-sync blocked: refusing write to protected secret file '{target_path}'"
            ));
        }
    }

    if let Some(file_name) = segments.last() {
        if file_name.starts_with(".env")
            || file_name.ends_with(".key")
            || file_name.ends_with(".pem")
        {
            return Err(format!(
                "direct-sync blocked: refusing write to sensitive file '{target_path}'"
            ));
        }
    }
    Ok(())
}

/// Classify what happened to a synced batch after the user reviewed it on the laptop in Claude Code.
pub fn classify_sync_outcome(
    base_head_sha: &str,
    current_head_sha: &str,
    files_current_sha: &[(&SyncedFileRecord, Option<&str>)],
) -> SyncObservedOutcome {
    if files_current_sha.is_empty() {
        return SyncObservedOutcome::Pending;
    }
    let all_match_synced = files_current_sha
        .iter()
        .all(|(rec, cur)| *cur == Some(rec.synced_sha256.as_str()));
    let all_match_pre = files_current_sha.iter().all(|(rec, cur)| {
        if rec.pre_sha256.is_empty() {
            cur.is_none()
        } else {
            *cur == Some(rec.pre_sha256.as_str())
        }
    });

    if current_head_sha == base_head_sha {
        if all_match_pre {
            SyncObservedOutcome::RejectedReverted
        } else {
            SyncObservedOutcome::Pending
        }
    } else if all_match_synced {
        SyncObservedOutcome::AcceptedExact
    } else if all_match_pre {
        SyncObservedOutcome::RejectedReverted
    } else {
        SyncObservedOutcome::AcceptedWithHumanEdits
    }
}

/// **QA Separation of Powers** monotonic tightening check for unified diff patches.
pub fn check_monotonic_qa_patch(patch_text: &str) -> Result<(), String> {
    let mut added_checks = 0usize;
    let mut removed_checks = 0usize;
    for line in patch_text.lines() {
        if line.starts_with("deleted file mode") || line.trim() == "+++ /dev/null" {
            return Err("qa monotonic policy blocked: patch deletes a file".into());
        }
        if line.starts_with("+++ ") || line.starts_with("--- ") || line.starts_with("@@") {
            continue;
        }
        let marker_hit = |s: &str| {
            let l = s.to_ascii_lowercase();
            l.contains("#[test]")
                || l.contains("def test_")
                || l.contains("assert")
                || l.contains("check_")
        };
        if let Some(body) = line.strip_prefix('+') {
            if marker_hit(body) {
                added_checks += 1;
            }
        } else if let Some(body) = line.strip_prefix('-') {
            if marker_hit(body) {
                removed_checks += 1;
            }
        }
    }
    if removed_checks > added_checks {
        return Err(format!(
            "qa monotonic policy blocked: patch removes {removed_checks} test/assert/check line(s) with only {added_checks} added"
        ));
    }
    Ok(())
}
