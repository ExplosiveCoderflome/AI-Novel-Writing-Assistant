//! Zero-friction Direct-Sync to `Z:\<repo>` (Zero-Git-On-Z + Clean-File WIP protection + DLP +
//! QA monotonicity) and automatic Git-Diff feedback observation from `z-cache` mirrors.
//!
//! Flow:
//! 1. Machine A runs experiments in isolation, checks `git status --porcelain` (read-only) to
//!    protect uncommitted laptop edits, and atomically writes verified files to `Z:\<repo>`.
//! 2. User reviews, tweaks, commits, or reverts natively in Claude Code on the laptop (Account B).
//! 3. Machine A reads the synced mirror's git history and classifies each batch into
//!    `accepted_exact`, `accepted_with_human_edits` (capturing diff -> `HeuristicCard`), or
//!    `rejected_reverted` (feeding `SkillHone`).

use crate::capability_lifecycle::record_skillopt_decision;
use crate::ecosystem_rsi::{append_heuristic_card, HeuristicCard};
use crate::ecosystem_topology::load_or_seed_topology;
use chrono::Utc;
use ga_core::ecosystem::{
    check_monotonic_qa_patch, check_safe_direct_sync_path, classify_sync_outcome, OwnershipZone,
    SyncLedgerEntry, SyncObservedOutcome, SyncedFileRecord,
};
use ga_core::ledger::FlightRecorder;
use ga_core::privacy::{egress_dlp_check, VaultMap};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;
use uuid::Uuid;

pub const SYNC_LEDGER_FILE: &str = "rsi_sync_ledger.jsonl";
pub const SYNC_OUTCOMES_FILE: &str = "rsi_sync_outcomes.jsonl";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncOutcomeRecord {
    pub sync_id: String,
    pub repo_id: String,
    pub observed_at_utc: String,
    pub base_head_sha: String,
    pub current_head_sha: String,
    pub outcome: SyncObservedOutcome,
    #[serde(default)]
    pub diff_excerpt: String,
}

fn sha256_lf(text: &str) -> String {
    let norm = text.replace("\r\n", "\n");
    let mut h = Sha256::new();
    h.update(norm.as_bytes());
    hex::encode(h.finalize())
}

fn run_readonly_git(repo_dir: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let dir = repo_dir.to_path_buf();
    let owned_args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut cmd = Command::new("git");
        crate::no_window(&mut cmd);
        cmd.arg("-C").arg(&dir).args(&owned_args);
        let res = cmd.output();
        let _ = tx.send(res);
    });
    match rx.recv_timeout(timeout) {
        Ok(Ok(out)) if out.status.success() => Ok(String::from_utf8_lossy(&out.stdout).trim().to_string()),
        Ok(Ok(out)) => Err(format!(
            "git {:?} failed (exit {:?}): {}",
            args,
            out.status.code(),
            String::from_utf8_lossy(&out.stderr).trim()
        )),
        Ok(Err(e)) => Err(format!("git spawn error: {e}")),
        Err(_) => Err(format!("git {:?} timed out after {:?}", args, timeout)),
    }
}

fn atomic_write_file(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("missing parent directory for {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    let tmp = parent.join(format!("{fname}.ga_tmp"));
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn build_simple_unified_diff(rel_path: &str, old_text: &str, new_text: &str) -> String {
    let old_lf = old_text.replace("\r\n", "\n");
    let new_lf = new_text.replace("\r\n", "\n");
    let old_lines: Vec<&str> = old_lf.lines().collect();
    let new_lines: Vec<&str> = new_lf.lines().collect();
    let mut out = format!("--- a/{rel_path}\n+++ b/{rel_path}\n");
    for l in &old_lines {
        if !new_lines.contains(l) {
            out.push('-');
            out.push_str(l);
            out.push('\n');
        }
    }
    for l in &new_lines {
        if !old_lines.contains(l) {
            out.push('+');
            out.push_str(l);
            out.push('\n');
        }
    }
    out
}

fn append_jsonl<T: Serialize>(path: &Path, item: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    let line = serde_json::to_string(item).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

fn load_jsonl<T: for<'de> Deserialize<'de>>(path: &Path) -> Vec<T> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    raw.lines()
        .filter_map(|l| serde_json::from_str::<T>(l.trim()).ok())
        .collect()
}

/// Safely write verified files straight to `Z:\<repo>` (or explicit `target_root`) with:
/// - `check_safe_direct_sync_path` (blocks `.git`, `.env`, keys, `eval/`, `..`, bare root)
/// - `egress_dlp_check` (blocks secrets)
/// - `check_monotonic_qa_patch` (for `qa`)
/// - read-only `git status --porcelain` WIP protection (blocks overwriting dirty laptop files)
/// - zero mutating `git` commands.
pub fn sync_files_to_remote_repo(
    data_dir: &Path,
    repo_root: &Path,
    payload: &Value,
) -> Result<Value, String> {
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let repo_id = payload
        .get("repo_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if repo_id.is_empty() {
        return Err("repo_id is required".into());
    }
    let entry = topo
        .find_repo(repo_id)
        .ok_or_else(|| format!("unknown repo_id '{repo_id}'"))?;
    let summary = payload
        .get("summary")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let files_arr = payload
        .get("files")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| "files array must be non-empty".to_string())?;

    let target_root = if let Some(explicit) = payload.get("target_root").and_then(|v| v.as_str()) {
        PathBuf::from(explicit.trim())
    } else if entry.ownership_zone == OwnershipZone::RemoteShareOwned {
        PathBuf::from(
            entry
                .remote_share_root
                .as_deref()
                .ok_or_else(|| format!("repo '{repo_id}' missing remote_share_root"))?,
        )
    } else {
        PathBuf::from(
            entry
                .local_root
                .as_deref()
                .ok_or_else(|| format!("repo '{repo_id}' missing local_root"))?,
        )
    };

    egress_dlp_check(&summary, &VaultMap::default(), &[])
        .map_err(|e| format!("sync summary DLP blocked: {e:?}"))?;

    let p0_override = payload.get("p0_override").and_then(|v| v.as_bool()).unwrap_or(false);
    crate::ecosystem_governance::check_repo_budget_allows_mutation(
        data_dir,
        repo_root,
        &entry.repo_id,
        p0_override,
    )?;
    if payload.get("enforce_judge_gate").and_then(|v| v.as_bool()).unwrap_or(false) {
        let jres = crate::ecosystem_governance::evaluate_independent_judges(data_dir, repo_root, payload)?;
        if jres.get("approved").and_then(|v| v.as_bool()) != Some(true) {
            return Err(format!("judge_hierarchy_veto: {}", jres["votes"]));
        }
    }

    let mut staged: Vec<(String, PathBuf, String, String)> = Vec::new();
    for item in files_arr {
        let rel = item
            .get("rel_path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .replace('\\', "/");
        let content = item
            .get("content")
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("file entry '{rel}' missing content string"))?
            .to_string();
        if rel.is_empty() {
            return Err("rel_path must be non-empty".into());
        }
        let abs = target_root.join(rel.replace('/', "\\"));
        check_safe_direct_sync_path(&abs.display().to_string(), &topo)?;
        egress_dlp_check(&content, &VaultMap::default(), &[])
            .map_err(|e| format!("sync content DLP blocked for '{rel}': {e:?}"))?;
        let old_text = fs::read_to_string(&abs).unwrap_or_default();
        if entry.repo_id.eq_ignore_ascii_case("qa") {
            let diff = build_simple_unified_diff(&rel, &old_text, &content);
            check_monotonic_qa_patch(&diff)?;
        }
        let pre_sha = if abs.is_file() { sha256_lf(&old_text) } else { String::new() };
        staged.push((rel, abs, content, pre_sha));
    }

    // Fail-closed WIP protection: refuse to overwrite any file with uncommitted edits on laptop.
    let mut dirty_files = Vec::new();
    for (rel, _, _, _) in &staged {
        let status = run_readonly_git(
            &target_root,
            &["status", "--porcelain", "--", rel.as_str()],
            Duration::from_secs(3),
        )?;
        if !status.trim().is_empty() {
            dirty_files.push(rel.clone());
        }
    }
    if !dirty_files.is_empty() {
        return Err(format!(
            "dirty_wip_protected: uncommitted laptop edits detected in {}",
            dirty_files.join(", ")
        ));
    }

    let base_head_sha = run_readonly_git(&target_root, &["rev-parse", "HEAD"], Duration::from_secs(3))?;

    let mut records = Vec::new();
    for (rel, abs, content, pre_sha) in staged {
        let synced_sha = sha256_lf(&content);
        atomic_write_file(&abs, &content)?;
        records.push(SyncedFileRecord {
            rel_path: rel,
            pre_sha256: pre_sha,
            synced_sha256: synced_sha,
        });
    }

    let sync_id = format!("sync-{}", &Uuid::new_v4().simple().to_string()[..12]);
    let ledger_entry = SyncLedgerEntry {
        sync_id: sync_id.clone(),
        repo_id: entry.repo_id.clone(),
        synced_at_utc: Utc::now().to_rfc3339(),
        base_head_sha,
        summary,
        files: records,
    };
    append_jsonl(&data_dir.join(SYNC_LEDGER_FILE), &ledger_entry)?;

    if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
        let _ = rec.append(
            &sync_id,
            "ecosystem_direct_sync",
            "ecosystem_sync",
            json!({
                "repo_id": ledger_entry.repo_id,
                "base_head_sha": ledger_entry.base_head_sha,
                "file_count": ledger_entry.files.len(),
            }),
        );
    }
    Ok(json!({"ok": true, "entry": ledger_entry}))
}

/// Inspect `z-cache` (or `local_root`) read-only git history to classify previously synced batches
/// and automatically feed human edits into `HeuristicCard` and reverts into `SkillHone`.
pub fn observe_remote_git_feedback(data_dir: &Path, repo_root: &Path) -> Result<Value, String> {
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let entries: Vec<SyncLedgerEntry> = load_jsonl(&data_dir.join(SYNC_LEDGER_FILE));
    let outcomes_path = data_dir.join(SYNC_OUTCOMES_FILE);
    let mut done_ids: HashSet<String> = load_jsonl::<SyncOutcomeRecord>(&outcomes_path)
        .into_iter()
        .map(|o| o.sync_id)
        .collect();

    let mut observed = Vec::new();
    let mut pending = 0usize;

    for entry in entries {
        if done_ids.contains(&entry.sync_id) {
            continue;
        }
        let Some(repo_cfg) = topo.find_repo(&entry.repo_id) else {
            continue;
        };
        let mirror = repo_cfg
            .cache_root
            .as_deref()
            .or(repo_cfg.local_root.as_deref())
            .map(PathBuf::from);
        let Some(mirror_dir) = mirror.filter(|p| p.is_dir()) else {
            pending += 1;
            continue;
        };
        let Ok(current_head) = run_readonly_git(&mirror_dir, &["rev-parse", "HEAD"], Duration::from_secs(3)) else {
            pending += 1;
            continue;
        };

        let mut cur_shas: Vec<Option<String>> = Vec::with_capacity(entry.files.len());
        for rec in &entry.files {
            let p = mirror_dir.join(rec.rel_path.replace('/', "\\"));
            cur_shas.push(fs::read_to_string(&p).ok().map(|s| sha256_lf(&s)));
        }
        let pairs: Vec<(&SyncedFileRecord, Option<&str>)> = entry
            .files
            .iter()
            .zip(cur_shas.iter())
            .map(|(r, s)| (r, s.as_deref()))
            .collect();

        let verdict = classify_sync_outcome(&entry.base_head_sha, &current_head, &pairs);
        if verdict == SyncObservedOutcome::Pending {
            pending += 1;
            continue;
        }

        let mut diff_excerpt = String::new();
        if verdict == SyncObservedOutcome::AcceptedWithHumanEdits {
            let mut diff_args = vec!["diff", entry.base_head_sha.as_str(), current_head.as_str(), "--"];
            for r in &entry.files {
                diff_args.push(r.rel_path.as_str());
            }
            if let Ok(raw_diff) = run_readonly_git(&mirror_dir, &diff_args, Duration::from_secs(3)) {
                let clipped: String = raw_diff.chars().take(1200).collect();
                if egress_dlp_check(&clipped, &VaultMap::default(), &[]).is_ok() {
                    diff_excerpt = clipped;
                }
            }
            let card = HeuristicCard {
                card_id: format!("hc-{}", &Uuid::new_v4().simple().to_string()[..12]),
                ts_utc: Utc::now().to_rfc3339(),
                origin_repo: entry.repo_id.clone(),
                handoff_edge: None,
                category: "behavioral".into(),
                signature: "human_edit_on_synced_fix".into(),
                detail: if diff_excerpt.is_empty() {
                    format!("Human edited synced files for '{}'", entry.summary)
                } else {
                    diff_excerpt.clone()
                },
                hypothesis: format!(
                    "Align future Machine A edits on '{}' with Account B human corrections.",
                    entry.repo_id
                ),
                prior_confidence: 0.7,
                distilled_tier: "skill_rule".into(),
                status: "open".into(),
            };
            let _ = append_heuristic_card(data_dir, &card);
            let _ = crate::ecosystem_governance::record_repo_budget_event(
                data_dir,
                &ga_core::ecosystem::RepoBudgetEvent {
                    ts_unix: Utc::now().timestamp(),
                    repo_id: entry.repo_id.clone(),
                    kind: ga_core::ecosystem::BudgetEventKind::Success,
                    cost_fraction: 0.0,
                    brier_prior: None,
                    succeeded: true,
                    detail: "accepted_with_human_edits".into(),
                },
            );
        } else if verdict == SyncObservedOutcome::AcceptedExact {
            let _ = crate::ecosystem_governance::record_repo_budget_event(
                data_dir,
                &ga_core::ecosystem::RepoBudgetEvent {
                    ts_unix: Utc::now().timestamp(),
                    repo_id: entry.repo_id.clone(),
                    kind: ga_core::ecosystem::BudgetEventKind::Success,
                    cost_fraction: 0.0,
                    brier_prior: None,
                    succeeded: true,
                    detail: "accepted_exact".into(),
                },
            );
        } else if verdict == SyncObservedOutcome::RejectedReverted {
            record_skillopt_decision(
                data_dir,
                &format!("repo:{}", entry.repo_id),
                "REMOTE_REVERTED",
                &current_head,
                vec![entry.summary.clone()],
                &format!(
                    "Synced batch '{}' on '{}' was reverted on laptop.",
                    entry.sync_id, entry.repo_id
                ),
            );
            let _ = crate::ecosystem_governance::record_repo_budget_event(
                data_dir,
                &ga_core::ecosystem::RepoBudgetEvent {
                    ts_unix: Utc::now().timestamp(),
                    repo_id: entry.repo_id.clone(),
                    kind: ga_core::ecosystem::BudgetEventKind::HumanRevert,
                    cost_fraction: 0.015,
                    brier_prior: Some(0.8),
                    succeeded: false,
                    detail: format!("reverted sync {}", entry.sync_id),
                },
            );
        }

        let out_rec = SyncOutcomeRecord {
            sync_id: entry.sync_id.clone(),
            repo_id: entry.repo_id.clone(),
            observed_at_utc: Utc::now().to_rfc3339(),
            base_head_sha: entry.base_head_sha.clone(),
            current_head_sha: current_head,
            outcome: verdict,
            diff_excerpt,
        };
        if append_jsonl(&outcomes_path, &out_rec).is_ok() {
            done_ids.insert(entry.sync_id);
            if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
                let _ = rec.append(
                    &out_rec.sync_id,
                    "ecosystem_sync_observed",
                    "ecosystem_sync",
                    json!({
                        "repo_id": out_rec.repo_id,
                        "outcome": out_rec.outcome,
                        "current_head_sha": out_rec.current_head_sha,
                    }),
                );
            }
            observed.push(out_rec);
        }
    }

    Ok(json!({
        "ok": true,
        "newly_observed": observed.len(),
        "pending_syncs": pending,
        "total_observed": done_ids.len(),
        "outcomes": observed,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ga_core::ecosystem::EcosystemTopology;

    fn init_temp_repo(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("ga_dsync_{tag}_{}", Uuid::new_v4().simple()));
        let data_dir = root.join("data");
        let repo = root.join("z-cache").join("repos").join("ca-ts");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&data_dir).unwrap();
        let git_ok = |args: &[&str]| {
            let st = Command::new("git").arg("-C").arg(&repo).args(args).status().unwrap();
            assert!(st.success(), "git {:?} failed", args);
        };
        git_ok(&["init"]);
        git_ok(&["config", "user.email", "acct-b@example.local"]);
        git_ok(&["config", "user.name", "Account B"]);
        fs::write(repo.join("a.ts"), "export const v = 1;\n").unwrap();
        git_ok(&["add", "a.ts"]);
        git_ok(&["commit", "-m", "init"]);

        let topo = EcosystemTopology::default_for_host(
            &root.display().to_string(),
            &root.join("GeneralAgent").display().to_string(),
            r"Z:\",
            &root.join("z-cache").display().to_string(),
        );
        fs::write(data_dir.join("ecosystem_topology.v1.json"), serde_json::to_string_pretty(&topo).unwrap()).unwrap();
        (root, data_dir, repo)
    }

    #[test]
    fn dirty_wip_protection_blocks_overwrite_when_file_modified() {
        let (root, data_dir, repo) = init_temp_repo("wip");
        fs::write(repo.join("a.ts"), "export const v = 999;\n").unwrap();
        let res = sync_files_to_remote_repo(
            &data_dir,
            &root.join("GeneralAgent"),
            &json!({
                "repo_id": "ca-ts",
                "target_root": repo.display().to_string(),
                "summary": "should block",
                "files": [{"rel_path": "a.ts", "content": "export const v = 2;\n"}]
            }),
        );
        assert!(res.unwrap_err().contains("dirty_wip_protected"));
        assert_eq!(fs::read_to_string(repo.join("a.ts")).unwrap(), "export const v = 999;\n");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn direct_sync_observes_exact_accept_human_edit_and_revert() {
        let (root, data_dir, repo) = init_temp_repo("obs");
        let git_ok = |args: &[&str]| {
            let st = Command::new("git").arg("-C").arg(&repo).args(args).status().unwrap();
            assert!(st.success(), "git {:?} failed", args);
        };
        let push = |content: &str, summary: &str| {
            sync_files_to_remote_repo(
                &data_dir,
                &root.join("GeneralAgent"),
                &json!({
                    "repo_id": "ca-ts",
                    "target_root": repo.display().to_string(),
                    "summary": summary,
                    "files": [{"rel_path": "a.ts", "content": content}]
                }),
            )
            .unwrap()
        };

        // 1. AcceptedExact
        push("export const v = 2;\n", "bump to 2");
        let p = observe_remote_git_feedback(&data_dir, &root.join("GeneralAgent")).unwrap();
        assert_eq!(p["pending_syncs"], 1);
        git_ok(&["add", "a.ts"]);
        git_ok(&["commit", "-m", "accept exact"]);
        let exact = observe_remote_git_feedback(&data_dir, &root.join("GeneralAgent")).unwrap();
        assert_eq!(exact["outcomes"][0]["outcome"], "accepted_exact");

        // 2. AcceptedWithHumanEdits -> records HeuristicCard
        push("export const v = 3;\n", "bump to 3");
        fs::write(repo.join("a.ts"), "export const v = 3; // human tweaked\n").unwrap();
        git_ok(&["add", "a.ts"]);
        git_ok(&["commit", "-m", "human tweak"]);
        let edited = observe_remote_git_feedback(&data_dir, &root.join("GeneralAgent")).unwrap();
        assert_eq!(edited["outcomes"][0]["outcome"], "accepted_with_human_edits");
        let heuristics = fs::read_to_string(data_dir.join("rsi_heuristics.jsonl")).unwrap();
        assert!(heuristics.contains("human_edit_on_synced_fix"));

        // 3. RejectedReverted -> feeds SkillHone
        push("export const v = 4;\n", "bad bump");
        git_ok(&["checkout", "--", "a.ts"]);
        let rev = observe_remote_git_feedback(&data_dir, &root.join("GeneralAgent")).unwrap();
        assert_eq!(rev["outcomes"][0]["outcome"], "rejected_reverted");
        let history = fs::read_to_string(data_dir.join("capabilities").join("decision_history.jsonl")).unwrap();
        assert!(history.contains("REMOTE_REVERTED"));
        let _ = fs::remove_dir_all(&root);
    }
}
