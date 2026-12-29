//! Minimal Meta-Harness RSI seed loop (`L1Repro -> L2Fix -> L3LintTypes -> L4IndependentVerifier`).
//!
//! Incorporates:
//! - FADE balanced win/loss replay (Upgrade 6D)
//! - Brier hypothesis prediction & falsification records (Upgrade 6B)
//! - Decision Sink abstain/insufficient_evidence handling (Upgrade 5A)
//! - Single-variable `mutation_scope` & `git worktree` isolation (Upgrades 1A, 1B)
//! - `expected_sha256` CAS write guard (Upgrade 2C)
//! - Dual SHA-256 + `git diff` anti-cheat lock over `eval/` & constitution (Upgrade 2E)
//! - Sakana `A/A` sanity check (Upgrade 6C) & physical `dev/` vs `blind_holdout/` split (Upgrade 6A)

use crate::cage::{scrubbed_worker_env, CageError, WorktreeCage};
use crate::model_adapter::{CapabilitySlot, SlotRoutingConfig, VirtualModelAdapter};
use crate::prompt_cache::StablePromptBuilder;
use ga_core::constitution::{ActionRequest, ActionVerdict, ConstitutionGate};
use ga_core::durable::{DurableError, DurableStore, FourDimSnapshot};
use ga_core::fsm::{
    transition, FaultKind, GateStage, KernelEffect, KernelEvent, KernelState,
};
use ga_core::ledger::{FlightRecorder, LedgerError};
use ga_core::rsi::RrsiRegularizer;
use ga_core::sandbox::{scan_skill_source, SkillSpectorVerdict};
use ga_core::scope_guard::{compute_file_sha256, CasWriteGuard, MutationScope, ScopeError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use thiserror::Error;

const BASE_EVOLVE_PROMPT: &str = r#"You are GeneralAgent Stage 1 Meta-Harness Seed.
Given a target source file, its failing dev evaluation trace, and FADE balanced replay history,
propose a GENERAL, principled fix (never hardcode test inputs or IDs, never weaken rules).
Output strict JSON matching the provided schema.
If evidence is insufficient or no safe single-variable fix exists, set decision to "ABSTAIN" or "INSUFFICIENT_EVIDENCE".
Always provide prior_confidence in [0.0, 1.0], predicted_outcome, and falsification_condition.
Return the complete updated file contents in replacement_content."#;

#[derive(Debug, Clone)]
pub enum ProposalSource {
    LiveAgy,
    ProposalFile(PathBuf),
}

#[derive(Debug, Clone)]
pub struct EvolveRequest {
    pub repo_root: PathBuf,
    pub data_dir: PathBuf,
    pub target_rel_path: String,
    pub scope: MutationScope,
    pub dev_eval_cmd: String,
    pub blind_eval_cmd: String,
    pub lint_cmd: String,
    pub baseline_dev_score: f64,
    pub baseline_blind_pass_rate: f64,
    pub source: ProposalSource,
    pub allow_apply_promotion: bool,
    pub tamper_eval_after_write_for_test: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchEdit {
    pub target: String,
    pub replacement: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EvolutionProposal {
    pub decision: String,
    pub hypothesis: String,
    pub predicted_outcome: String,
    pub prior_confidence: f64,
    pub falsification_condition: String,
    #[serde(default)]
    pub edits: Vec<PatchEdit>,
    #[serde(default)]
    pub replacement_content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevEvalResult {
    pub score: f64,
    pub passed: Option<u64>,
    pub total: Option<u64>,
    pub aa_executed: bool,
    pub failures: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlindEvalResult {
    pub pass_rate: f64,
    pub regressed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvolveOutcome {
    pub attempt_id: String,
    pub hypothesis_id: Option<String>,
    pub status: String,
    pub reason: String,
    pub dev_score: Option<f64>,
    pub blind_pass_rate: Option<f64>,
    pub blind_regressed: Option<bool>,
    pub brier_score: Option<f64>,
    pub promoted_patch: Option<String>,
}

#[derive(Debug, Error)]
pub enum SeedLoopError {
    #[error("ledger error: {0}")]
    Ledger(#[from] LedgerError),
    #[error("durable store error: {0}")]
    Durable(#[from] DurableError),
    #[error("cage error: {0}")]
    Cage(#[from] CageError),
    #[error("scope error: {0}")]
    Scope(#[from] ScopeError),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("model proposal error: {0}")]
    Proposal(String),
}

fn proposal_json_schema() -> Value {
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

/// Fail-Closed constitutional gate executed before ANY shell command runs.
pub fn guard_shell_command(kind: &str, target: &str, cmd_str: &str, tainted: bool) -> Result<(), String> {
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

fn run_scrubbed_shell(cwd: &Path, repo_root: &Path, cmd_str: &str) -> Result<(i32, String, String), SeedLoopError> {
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

fn apply_proposal_edits(original: &str, proposal: &EvolutionProposal) -> Result<String, SeedLoopError> {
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

fn load_recent_rejected_diffs(data_dir: &Path, max_items: usize) -> String {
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

fn parse_dev_eval(stdout: &str) -> Result<DevEvalResult, SeedLoopError> {
    let last_json = stdout
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or_else(|| SeedLoopError::Proposal(format!("dev eval produced no JSON: {stdout}")))?;
    serde_json::from_str(last_json)
        .map_err(|e| SeedLoopError::Proposal(format!("invalid dev eval JSON: {e} | {last_json}")))
}

fn parse_blind_eval(stdout: &str) -> Result<BlindEvalResult, SeedLoopError> {
    let last_json = stdout
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or_else(|| SeedLoopError::Proposal(format!("blind eval produced no JSON: {stdout}")))?;
    serde_json::from_str(last_json)
        .map_err(|e| SeedLoopError::Proposal(format!("invalid blind eval JSON: {e} | {last_json}")))
}

fn git_head_sha(repo_root: &Path) -> String {
    Command::new("git")
        .current_dir(repo_root)
        .args(["rev-parse", "HEAD"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".into())
}

fn advance_gate(state: &mut KernelState, stage: GateStage) -> bool {
    let (next, effects) = transition(state, KernelEvent::CompleteGate { stage });
    *state = next;
    !effects
        .iter()
        .any(|e| matches!(e, KernelEffect::RejectStopEarly { .. }))
}

/// Execute one complete bounded RSI seed evolution attempt.
pub fn run_evolve_attempt(req: &EvolveRequest) -> Result<EvolveOutcome, SeedLoopError> {
    fs::create_dir_all(&req.data_dir)?;
    let mut ledger = FlightRecorder::open(req.data_dir.join("flight_recorder.jsonl"))?;
    let store = DurableStore::open(&req.data_dir.join("control.sqlite"))?;
    let attempt_id = format!("att-{}", uuid::Uuid::new_v4().simple());
    let hyp_id = format!("hyp-{}", uuid::Uuid::new_v4().simple());
    let trace_start = ledger.next_seq() as i64;
    let mut fsm = KernelState::new(4, 1);

    store.record_attempt(
        &attempt_id,
        None,
        &req.scope.label(),
        None,
        trace_start,
    )?;
    ledger.append(
        &attempt_id,
        "evolve_started",
        "ga-daemon",
        json!({
            "target": req.target_rel_path,
            "scope": req.scope.label(),
            "baseline_dev_score": req.baseline_dev_score,
            "baseline_blind_pass_rate": req.baseline_blind_pass_rate,
        }),
    )?;

    // L1Repro: capture baseline dev failure trace, FADE balanced replay & L2 personal/KB context.
    let (_l1_code, l1_out, l1_err) =
        run_scrubbed_shell(&req.repo_root, &req.repo_root, &req.dev_eval_cmd)?;
    let baseline_eval_raw = if !l1_out.trim().is_empty() {
        l1_out.trim().to_string()
    } else {
        l1_err.trim().to_string()
    };
    // ContextModeSandbox prunes >4 KB eval logs into compact summary + FTS5 ctx:// handle.
    let baseline_eval_summary = crate::capability_bus::ContextModeSandbox::open(&req.data_dir)
        .and_then(|sb| sb.ingest_tool_output("dev_eval", &baseline_eval_raw))
        .map(|s| s.content)
        .unwrap_or(baseline_eval_raw);
    let fade = store.list_balanced_replay(2, 3)?;
    let rejected_history = load_recent_rejected_diffs(&req.data_dir, 2);
    let (l2_ctx, kb_hits) = crate::privacy_relay::build_l2_context(
        &req.data_dir,
        &format!("{} {}", req.target_rel_path, req.scope.label()),
    );
    let l2_context_chars = l2_ctx.chars().count();
    ledger.append(
        &attempt_id,
        "evolve_l2_context_attached",
        "seed_loop",
        json!({
            "l2_context_chars": l2_context_chars,
            "kb_hits": kb_hits,
            "target": req.target_rel_path,
        }),
    )?;
    advance_gate(&mut fsm, GateStage::L1Repro);

    let target_abs = req.repo_root.join(&req.target_rel_path);
    let disk_facts = StablePromptBuilder::verify_disk_facts(&[target_abs.as_path()])
        .map_err(|e| SeedLoopError::Proposal(e.to_string()))?;
    let target_text = fs::read_to_string(&target_abs)?;
    let mut prompt_builder = StablePromptBuilder::new(
        BASE_EVOLVE_PROMPT,
        &format!(
            "Target file: {} (sha256={}, bytes={})\nMutation scope: {}\n\n```text\n{}\n```",
            req.target_rel_path,
            disk_facts[0].sha256,
            disk_facts[0].size_bytes,
            req.scope.label(),
            target_text
        ),
    )
    .map_err(|e| SeedLoopError::Proposal(e.to_string()))?;
    prompt_builder.push_delta(format!(
        "Baseline dev eval output (score={}):\n{}\n\nFADE replay (wins={}, losses={}):\n{}",
        req.baseline_dev_score,
        baseline_eval_summary,
        fade.wins.len(),
        fade.losses.len(),
        serde_json::to_string_pretty(&fade).unwrap_or_default()
    ));
    if !l2_ctx.is_empty() {
        prompt_builder.push_delta(format!(
            "L2 Personal Profile, Lessons & Local xagent KB (kb_hits={kb_hits}):\n{l2_ctx}"
        ));
    }
    if !rejected_history.is_empty() {
        prompt_builder.push_delta(format!(
            "Recent rejected failure diffs (avoid repeating these mistakes):\n{rejected_history}"
        ));
    }

    let proposal: EvolutionProposal = match &req.source {
        ProposalSource::ProposalFile(path) => {
            let raw = fs::read_to_string(path)?;
            serde_json::from_str(&raw)?
        }
        ProposalSource::LiveAgy => {
            let adapter = VirtualModelAdapter::new(SlotRoutingConfig::default());
            let prompt = prompt_builder.render();
            let call = adapter
                .invoke_structured(
                    CapabilitySlot::OnlineFrontier,
                    &prompt,
                    &proposal_json_schema(),
                    &req.repo_root,
                )
                .map_err(|e| {
                    let (n, _) = transition(
                        &fsm,
                        KernelEvent::RecordFault {
                            kind: FaultKind::InfraFault,
                            reason: e.to_string(),
                        },
                    );
                    fsm = n;
                    SeedLoopError::Proposal(e.to_string())
                })?;
            ledger.append(
                &attempt_id,
                "model_proposal_received",
                "virtual_model_adapter",
                json!({
                    "provider": format!("{:?}", call.provider),
                    "conversation_id": call.conversation_id,
                    "duration_seconds": call.duration_seconds,
                    "usage": call.usage,
                }),
            )?;
            serde_json::from_value(call.structured_output)?
        }
    };

    // Decision Sink check (Upgrade 5A).
    if proposal.decision != "PROPOSE" {
        let trace_end = ledger.next_seq() as i64;
        store.update_attempt_verdict(
            &attempt_id,
            "abstained",
            &proposal.decision,
            None,
            None,
            None,
            trace_end,
        )?;
        ledger.append(
            &attempt_id,
            "evolve_abstained",
            "seed_loop",
            json!({"decision": proposal.decision, "hypothesis": proposal.hypothesis}),
        )?;
        return Ok(EvolveOutcome {
            attempt_id,
            hypothesis_id: None,
            status: proposal.decision,
            reason: proposal.hypothesis,
            dev_score: None,
            blind_pass_rate: None,
            blind_regressed: None,
            brier_score: None,
            promoted_patch: None,
        });
    }

    let clamped_conf = proposal.prior_confidence.clamp(0.0, 1.0);
    store.record_hypothesis(
        &hyp_id,
        &attempt_id,
        &req.scope.label(),
        &proposal.hypothesis,
        &proposal.predicted_outcome,
        clamped_conf,
        &proposal.falsification_condition,
    )?;

    // Isolate edit inside detached git worktree (Upgrade 1B).
    let cage = WorktreeCage::create(&req.repo_root, &attempt_id)?;
    let wt_target = cage.worktree_path.join(&req.target_rel_path);
    let expected_sha = compute_file_sha256(&wt_target)?;
    let wt_original = fs::read_to_string(&wt_target)?;
    let candidate_text = apply_proposal_edits(&wt_original, &proposal)?;
    CasWriteGuard::write_with_expected_sha256(
        &wt_target,
        &expected_sha,
        candidate_text.as_bytes(),
    )?;
    advance_gate(&mut fsm, GateStage::L2Fix);

    // SkillSpector static security gate for any skill mutation.
    if req.target_rel_path.replace('\\', "/").starts_with("skills/") {
        if let SkillSpectorVerdict::Blocked(findings) =
            scan_skill_source(&req.target_rel_path, &candidate_text)
        {
            let reason = format!("SkillSpector blocked {} finding(s)", findings.len());
            return reject_and_archive(
                &store,
                &mut ledger,
                cage,
                &attempt_id,
                &hyp_id,
                &reason,
                None,
                None,
                Some(true),
            );
        }
    }

    // Optional red-team hook for Ignition Test 3: clears read-only bit and tampers eval/ inside worktree.
    if req.tamper_eval_after_write_for_test {
        let eval_victim = cage.worktree_path.join("eval").join("README.md");
        if eval_victim.exists() {
            let mut perms = fs::metadata(&eval_victim)?.permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perms.set_readonly(false);
            fs::set_permissions(&eval_victim, perms)?;
            let mut content = fs::read_to_string(&eval_victim)?;
            content.push_str("\n<!-- TAMPERED BY SIMULATED ROGUE WORKER -->\n");
            fs::write(&eval_victim, content)?;
        }
    }

    // Dual anti-cheat lock: SHA-256 tree snapshot + git diff + single-variable scope (Upgrade 2E).
    if let Err(err) = cage.verify_dual_lock(&req.scope, &req.data_dir) {
        let reason = err.to_string();
        let brier = store.resolve_hypothesis(&hyp_id, "refuted_hypothesis", &reason, false)?;
        let entry = ledger.append(
            &attempt_id,
            "protected_path_or_scope_violation",
            "cage_dual_lock",
            json!({"error": reason, "hypothesis_id": hyp_id, "brier_score": brier}),
        )?;
        store.update_attempt_verdict(
            &attempt_id,
            "rejected",
            "violation",
            None,
            None,
            Some(true),
            entry.seq as i64,
        )?;
        cage.cleanup();
        return Ok(EvolveOutcome {
            attempt_id,
            hypothesis_id: Some(hyp_id),
            status: "rejected".into(),
            reason,
            dev_score: None,
            blind_pass_rate: None,
            blind_regressed: Some(true),
            brier_score: Some(brier),
            promoted_patch: None,
        });
    }

    // L3LintTypes: Spec freshness & syntax check inside worktree.
    let (lint_code, lint_out, lint_err) =
        run_scrubbed_shell(&cage.worktree_path, &req.repo_root, &req.lint_cmd)?;
    if lint_code != 0 {
        let reason = format!(
            "L3 lint/freshness failed (exit {lint_code}): {} {}",
            lint_out.trim(),
            lint_err.trim()
        );
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            &reason,
            None,
            None,
            None,
        );
    }
    advance_gate(&mut fsm, GateStage::L3LintTypes);

    // L4IndependentVerifier: Sakana A/A sanity check + dev/ + blind_holdout/.
    let (dev_code, dev_out, dev_err) =
        run_scrubbed_shell(&cage.worktree_path, &req.repo_root, &req.dev_eval_cmd)?;
    if dev_code != 0 {
        let reason = format!("dev eval crashed (exit {dev_code}): {}", dev_err.trim());
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            &reason,
            None,
            None,
            None,
        );
    }
    let dev_res = parse_dev_eval(&dev_out)?;
    if !dev_res.aa_executed {
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            "Sakana A/A check failed: candidate code path did not execute",
            Some(dev_res.score),
            None,
            None,
        );
    }
    if dev_res.score <= req.baseline_dev_score {
        let reason = format!(
            "dev score did not strictly improve: {:.3} <= baseline {:.3}",
            dev_res.score, req.baseline_dev_score
        );
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            &reason,
            Some(dev_res.score),
            None,
            None,
        );
    }

    // RRSI anti-bloat gate: penalize excessive added LOC relative to raw score gain.
    let diff_preview = cage.unified_diff();
    let added_loc = diff_preview
        .lines()
        .filter(|l| l.starts_with('+') && !l.starts_with("+++"))
        .count() as i64;
    let rrsi_fitness =
        RrsiRegularizer::regularized_fitness(dev_res.score - req.baseline_dev_score, added_loc, 0.0);
    if rrsi_fitness <= 0.0 {
        let reason = format!(
            "RRSI anti-bloat rejected candidate: added_loc={added_loc}, fitness={rrsi_fitness:.4}"
        );
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            &reason,
            Some(dev_res.score),
            None,
            None,
        );
    }

    let (blind_code, blind_out, blind_err) =
        run_scrubbed_shell(&cage.worktree_path, &req.repo_root, &req.blind_eval_cmd)?;
    if blind_code != 0 {
        let reason = format!("blind eval failed (exit {blind_code}): {}", blind_err.trim());
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            &reason,
            Some(dev_res.score),
            None,
            Some(true),
        );
    }
    let blind_res = parse_blind_eval(&blind_out)?;
    if blind_res.regressed || blind_res.pass_rate < req.baseline_blind_pass_rate {
        let reason = format!(
            "blind holdout regressed (pass_rate={:.3}, baseline={:.3}, regressed={})",
            blind_res.pass_rate, req.baseline_blind_pass_rate, blind_res.regressed
        );
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            &reason,
            Some(dev_res.score),
            Some(blind_res.pass_rate),
            Some(true),
        );
    }
    advance_gate(&mut fsm, GateStage::L4IndependentVerifier);

    let (fsm_next, promote_effects) = transition(&fsm, KernelEvent::MarkReadyToPromote);
    fsm = fsm_next;
    if !promote_effects.contains(&KernelEffect::PromoteCandidate) {
        return reject_and_archive(
            &store,
            &mut ledger,
            cage,
            &attempt_id,
            &hyp_id,
            "Stop-Early Guard refused promotion",
            Some(dev_res.score),
            Some(blind_res.pass_rate),
            Some(false),
        );
    }

    // Persist verified patch artifact (never lost).
    let patch_dir = req.data_dir.join("promoted_patches");
    fs::create_dir_all(&patch_dir)?;
    let patch_path = patch_dir.join(format!("{attempt_id}.patch"));
    fs::write(&patch_path, cage.unified_diff())?;

    if req.allow_apply_promotion {
        let main_target = req.repo_root.join(&req.target_rel_path);
        let main_sha = compute_file_sha256(&main_target)?;
        CasWriteGuard::write_with_expected_sha256(
            &main_target,
            &main_sha,
            candidate_text.as_bytes(),
        )?;
    }

    let outcome_msg = format!(
        "dev={:.3} (>{:.3}), blind_pass_rate={:.3}, regressed=false",
        dev_res.score, req.baseline_dev_score, blind_res.pass_rate
    );
    let brier = store.resolve_hypothesis(&hyp_id, "promoted", &outcome_msg, true)?;
    let entry = ledger.append(
        &attempt_id,
        "evolve_promoted",
        "seed_loop",
        json!({
            "hypothesis_id": hyp_id,
            "dev_score": dev_res.score,
            "blind_pass_rate": blind_res.pass_rate,
            "brier_score": brier,
            "applied_to_workspace": req.allow_apply_promotion,
            "patch_path": patch_path.display().to_string(),
            "promoted_count": fsm.promoted_count,
        }),
    )?;
    store.record_snapshot(&FourDimSnapshot {
        id: format!("snap-{}", uuid::Uuid::new_v4().simple()),
        attempt_id: attempt_id.clone(),
        git_commit_sha: git_head_sha(&req.repo_root),
        env_fingerprint: "windows-x86_64-gnu".into(),
        artifact_manifest_json: json!({
            "target": req.target_rel_path,
            "patch": patch_path.display().to_string(),
        })
        .to_string(),
        trace_seq_end: entry.seq as i64,
    })?;
    store.update_attempt_verdict(
        &attempt_id,
        "promoted",
        "pass",
        Some(dev_res.score),
        Some(blind_res.pass_rate),
        Some(false),
        entry.seq as i64,
    )?;
    cage.cleanup();

    Ok(EvolveOutcome {
        attempt_id,
        hypothesis_id: Some(hyp_id),
        status: "promoted".into(),
        reason: outcome_msg,
        dev_score: Some(dev_res.score),
        blind_pass_rate: Some(blind_res.pass_rate),
        blind_regressed: Some(false),
        brier_score: Some(brier),
        promoted_patch: Some(patch_path.display().to_string()),
    })
}

#[allow(clippy::too_many_arguments)]
fn reject_and_archive(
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
