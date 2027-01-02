//! Supporting helpers extracted from `seed_loop.rs` (constitution shell guard,
//! proposal schema, search-replace edit application, eval parsing, and rejection archive).

use crate::cage::{scrubbed_worker_env, WorktreeCage};
use crate::seed_loop::{BlindEvalResult, DevEvalResult, EvolutionProposal, EvolveOutcome, SeedLoopError};
use ga_core::constitution::{ActionRequest, ActionVerdict, ConstitutionGate};
use ga_core::durable::DurableStore;
use ga_core::fsm::{transition, GateStage, KernelEffect, KernelEvent, KernelState};
use ga_core::ledger::FlightRecorder;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

pub(crate) fn proposal_json_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "decision": {
                "type": "string",
                "enum": ["PROPOSE", "ABSTAIN", "INSUFFICIENT_EVIDENCE"]
            },
            "hypothesis": { "type": "string" },
            "predicted_outcome": { "type": "string" },
            "prior_confidence": { "type": "number" },
            "falsification_condition": { "type": "string" },
            "replacement_content": { "type": "string" }
        },
        "required": [
            "decision",
            "hypothesis",
            "predicted_outcome",
            "prior_confidence",
            "falsification_condition",
            "replacement_content"
        ]
    })
}

/// Fail-Closed constitutional & Zero-Git-On-Z gate executed before ANY shell command runs.
pub fn guard_shell_command(kind: &str, target: &str, cmd_str: &str, tainted: bool) -> Result<(), String> {
    let topo = crate::ecosystem_topology::default_topology_for_repo(Path::new("."));
    ga_core::ecosystem::check_git_command_on_path(cmd_str, target, &topo)?;
    let gate = ConstitutionGate;
    let req = ActionRequest {
        kind: kind.to_string(),
        target: target.to_string(),
        command_line: Some(cmd_str.to_string()),
        domain: None,
        payload_bytes: None,
        tainted,
        approval_token: None,
        now_unix: chrono::Utc::now().timestamp(),
    };
    match gate.evaluate(&req, None) {
        ActionVerdict::Allow => Ok(()),
        ActionVerdict::Quarantine { reason, .. } => Err(format!("constitution quarantine: {reason}")),
        ActionVerdict::Block(rule, reason) => Err(format!("constitution blocked ({rule:?}): {reason}")),
    }
}

pub(crate) fn run_scrubbed_shell(cwd: &Path, repo_root: &Path, cmd_str: &str) -> Result<(i32, String, String), SeedLoopError> {
    guard_shell_command("exec_worktree", &cwd.display().to_string(), cmd_str, false)
        .map_err(SeedLoopError::Proposal)?;
    let output = Command::new("cmd")
        .current_dir(cwd)
        .env_clear()
        .envs(scrubbed_worker_env(repo_root))
        .args(["/C", cmd_str])
        .output()?;
    Ok((
        output.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&output.stdout).to_string(),
        String::from_utf8_lossy(&output.stderr).to_string(),
    ))
}

pub(crate) fn apply_proposal_edits(original: &str, proposal: &EvolutionProposal) -> Result<String, SeedLoopError> {
    if proposal.edits.is_empty() {
        return Ok(proposal.replacement_content.clone());
    }
    let mut updated = original.to_string();
    for edit in &proposal.edits {
        if edit.target.is_empty() {
            continue;
        }
        if !updated.contains(&edit.target) {
            return Err(SeedLoopError::Proposal("search-replace target block not found".into()));
        }
        updated = updated.replacen(&edit.target, &edit.replacement, 1);
    }
    Ok(updated)
}

pub(crate) fn load_recent_rejected_diffs(data_dir: &Path, max_items: usize) -> String {
    let dir = data_dir.join("rejected_diffs");
    let Ok(entries) = fs::read_dir(&dir) else {
        return String::new();
    };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) == Some("diff") {
                let m = e.metadata().ok()?.modified().ok()?;
                Some((m, p))
            } else {
                None
            }
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let mut parts = Vec::new();
    for (_, p) in files.into_iter().take(max_items) {
        if let Ok(raw) = fs::read_to_string(&p) {
            let clip: String = raw.chars().take(600).collect();
            parts.push(format!("[Rejected {}]\n{clip}", p.file_name().unwrap_or_default().to_string_lossy()));
        }
    }
    parts.join("\n\n")
}

pub(crate) fn parse_dev_eval(stdout: &str) -> Result<DevEvalResult, SeedLoopError> {
    let last_json = stdout
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or_else(|| SeedLoopError::Proposal(format!("dev eval produced no JSON: {stdout}")))?;
    serde_json::from_str(last_json)
        .map_err(|e| SeedLoopError::Proposal(format!("invalid dev eval JSON: {e} | {last_json}")))
}

pub(crate) fn parse_blind_eval(stdout: &str) -> Result<BlindEvalResult, SeedLoopError> {
    let last_json = stdout
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or_else(|| SeedLoopError::Proposal(format!("blind eval produced no JSON: {stdout}")))?;
    serde_json::from_str(last_json)
        .map_err(|e| SeedLoopError::Proposal(format!("invalid blind eval JSON: {e} | {last_json}")))
}

pub(crate) fn git_head_sha(repo_root: &Path) -> String {
    Command::new("git")
        .current_dir(repo_root)
        .args(["rev-parse", "HEAD"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".into())
}

pub(crate) fn advance_gate(state: &mut KernelState, stage: GateStage) -> bool {
    let (next, effects) = transition(state, KernelEvent::CompleteGate { stage });
    *state = next;
    !effects
        .iter()
        .any(|e| matches!(e, KernelEffect::RejectStopEarly { .. }))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn reject_and_archive(
    store: &DurableStore,
    ledger: &mut FlightRecorder,
    cage: WorktreeCage,
    attempt_id: &str,
    hyp_id: &str,
    reason: &str,
    dev_score: Option<f64>,
    blind_pass_rate: Option<f64>,
    blind_regressed: Option<bool>,
) -> Result<EvolveOutcome, SeedLoopError> {
    let data_dir = ledger.path().parent().unwrap_or(Path::new(".")).to_path_buf();
    cage.archive_rejected_diff(&data_dir, reason);
    let brier = store.resolve_hypothesis(hyp_id, "refuted_hypothesis", reason, false)?;
    let entry = ledger.append(
        attempt_id,
        "evolve_rejected",
        "seed_loop",
        json!({
            "hypothesis_id": hyp_id,
            "reason": reason,
            "dev_score": dev_score,
            "blind_pass_rate": blind_pass_rate,
            "blind_regressed": blind_regressed,
            "brier_score": brier,
        }),
    )?;
    store.update_attempt_verdict(
        attempt_id,
        "rejected",
        "refuted_hypothesis",
        dev_score,
        blind_pass_rate,
        blind_regressed,
        entry.seq as i64,
    )?;
    cage.cleanup();
    Ok(EvolveOutcome {
        attempt_id: attempt_id.to_string(),
        hypothesis_id: Some(hyp_id.to_string()),
        status: "rejected".into(),
        reason: reason.to_string(),
        dev_score,
        blind_pass_rate,
        blind_regressed,
        brier_score: Some(brier),
        promoted_patch: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guard_shell_blocks_mutating_git_on_z_and_cache_but_allows_readonly_and_local() {
        assert!(guard_shell_command("exec_worktree", r"Z:\ca-ts", "git commit -m test", false).is_err());
        let cache_cats = crate::ecosystem_topology::resolve_cats_cache_root();
        assert!(guard_shell_command("exec_worktree", &cache_cats, "git checkout -b bad", false).is_err());
        assert!(guard_shell_command("exec_worktree", r"Z:\ca-ts", "git status --short", false).is_ok());
        assert!(guard_shell_command("exec_worktree", r"C:\temp\my-local-repo", "git commit -m ok", false).is_ok());
    }
}
