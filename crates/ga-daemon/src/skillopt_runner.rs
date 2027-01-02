//! Generic SkillOpt orchestrator, optimizer reflection, LOO edit ablation, and CLI/IPC helpers.
//!
//! Runs completely offline against loopback Ollama (`127.0.0.1` / `localhost` / `::1`)
//! or a deterministic mock optimizer script for CI verification. Writes append-only
//! artifacts under `.ga-data/skillopt/runs/<run_id>/` and records a hash-chained
//! `FlightRecorder` entry upon completion.

use crate::skillopt::{
    apply_bounded_edits, clip_str, compute_edit_budget, estimate_tokens, evaluate_validation_gate,
    parse_skill_markdown, render_skill_markdown, sha256_hex, AblationEntry, ArchivedRuleRecord,
    EvalSplitResult, RejectedEditRecord, SkillEditOp, SkillOptConfig,
};
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptimizerProposal {
    #[serde(default)]
    pub hypothesis: String,
    #[serde(default)]
    pub edits: Vec<SkillEditOp>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillOptReport {
    pub run_id: String,
    pub skill_id: String,
    pub run_dir: String,
    pub completed_at_utc: String,
    pub optimizer_model: String,
    pub seed_bytes: usize,
    pub seed_tokens: usize,
    pub best_bytes: usize,
    pub best_tokens: usize,
    pub best_skill_sha256: String,
    pub best_skill_path: String,
    pub seed_train_score: f64,
    pub best_train_score: f64,
    pub seed_val_score: f64,
    pub best_val_score: f64,
    pub val_delta: f64,
    pub seed_val_cases: Vec<(String, f64)>,
    pub best_val_cases: Vec<(String, f64)>,
    pub accepted_steps: usize,
    pub rejected_steps: usize,
    pub ablated_rules: usize,
    pub archived_rules_count: usize,
    pub slow_updates_applied: usize,
}

pub fn skillopt_runs_root(data_dir: &Path) -> PathBuf {
    data_dir.join("skillopt").join("runs")
}

pub fn assert_loopback_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim().to_ascii_lowercase();
    let rest = trimmed
        .strip_prefix("http://")
        .or_else(|| trimmed.strip_prefix("https://"))
        .ok_or_else(|| format!("invalid_ollama_url_scheme:{url}"))?;
    let host_port = rest.split('/').next().unwrap_or("");
    let host = if let Some(after) = host_port.strip_prefix('[') {
        after.split(']').next().unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    if host == "127.0.0.1" || host == "localhost" || host == "::1" {
        Ok(())
    } else {
        Err(format!("non_loopback_ollama_url_blocked:{host}"))
    }
}

fn append_jsonl<T: Serialize>(path: &Path, entry: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir {}: {e}", parent.display()))?;
    }
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("open {}: {e}", path.display()))?;
    let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| format!("write {}: {e}", path.display()))?;
    Ok(())
}

fn strip_think_blocks(raw: &str) -> String {
    let mut out = raw.to_string();
    while let Some(start) = out.to_ascii_lowercase().find("<think>") {
        let lower = out.to_ascii_lowercase();
        if let Some(end_rel) = lower[start..].find("</think>") {
            out.replace_range(start..start + end_rel + 8, "");
        } else {
            out.truncate(start);
            break;
        }
    }
    out.trim().to_string()
}

fn extract_json_object(raw: &str) -> Option<String> {
    let clean = strip_think_blocks(raw);
    let s = clean.find('{')?;
    let e = clean.rfind('}')?;
    if e < s {
        return None;
    }
    Some(clean[s..=e].to_string())
}

fn run_subprocess_json(cmd_vec: &[String], stdin_payload: &Value, timeout_secs: u64) -> Result<String, String> {
    if cmd_vec.is_empty() {
        return Err("empty_subprocess_command".into());
    }
    let mut cmd = Command::new(&cmd_vec[0]);
    for arg in &cmd_vec[1..] {
        cmd.arg(arg);
    }
    crate::no_window(&mut cmd);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("spawn {}: {e}", cmd_vec[0]))?;
    if let Some(mut sin) = child.stdin.take() {
        let bytes = serde_json::to_vec(stdin_payload).map_err(|e| e.to_string())?;
        sin.write_all(&bytes).map_err(|e| format!("stdin write: {e}"))?;
    }

    let deadline = std::time::Instant::now() + Duration::from_secs(timeout_secs.max(10));
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("subprocess_timeout_{}s", timeout_secs));
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("wait failed: {e}")),
        }
    }
    let output = child.wait_with_output().map_err(|e| format!("output read: {e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        let tail: String = err.chars().rev().take(400).collect::<String>().chars().rev().collect();
        return Err(format!("subprocess_exit_{}: {tail}", output.status.code().unwrap_or(-1)));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn invoke_evaluator(
    cfg: &SkillOptConfig,
    candidate_path: &Path,
    split: &str,
    case_ids: &[String],
    work_dir: &Path,
) -> Result<EvalSplitResult, String> {
    fs::create_dir_all(work_dir).map_err(|e| format!("mkdir work_dir: {e}"))?;
    let payload = json!({
        "candidate_path": candidate_path.display().to_string(),
        "split": split,
        "case_ids": case_ids,
        "work_dir": work_dir.display().to_string(),
    });
    let stdout = run_subprocess_json(&cfg.evaluator_cmd, &payload, cfg.evaluator_timeout_secs)?;
    let raw_json = extract_json_object(&stdout)
        .ok_or_else(|| format!("evaluator_non_json_output: {}", clip_str(&stdout, 200)))?;
    let parsed: EvalSplitResult = serde_json::from_str(&raw_json)
        .map_err(|e| format!("evaluator_schema_error: {e}"))?;
    if parsed.cases.is_empty() || !parsed.aggregate_score.is_finite() {
        return Err("evaluator_empty_or_non_finite".into());
    }
    Ok(parsed)
}

fn build_reflection_prompt(
    cfg: &SkillOptConfig,
    numbered_skill: &str,
    train: &EvalSplitResult,
    rejected: &[RejectedEditRecord],
    meta_skill: &str,
    edit_budget: usize,
    slow_mode: bool,
) -> (String, String) {
    let cur_bytes = numbered_skill.len();
    let sys = "You are a strict SkillOpt text-space optimizer. Return ONLY valid JSON matching {\"hypothesis\": \"...\", \"edits\": [...]}. \
Never touch locked sections (Out-of-Scope / Honesty Gate / When NOT to). Never ask to drop [TBC] markers or fabricate metrics. \
Use ONLY anonymized diagnostics. Keep rules crisp, concrete, verifiable, and non-redundant.".to_string();

    let mut diag_lines = String::new();
    for c in &train.cases {
        diag_lines.push_str(&format!(
            "- case={} score={:.2} inv_ok={} submetrics={} diagnostics={}\n",
            c.case_id,
            c.score,
            c.passed_invariants,
            clip_str(&c.submetrics.to_string(), 240),
            c.diagnostics.iter().take(8).cloned().collect::<Vec<_>>().join(", ")
        ));
    }
    let mut rej_lines = String::new();
    for r in rejected.iter().rev().take(12).rev() {
        let ops = r.edits.iter().map(|e| e.summary()).collect::<Vec<_>>().join(" | ");
        rej_lines.push_str(&format!("- e{}s{} reason={} ops=[{}]\n", r.epoch, r.step, r.reason, ops));
    }
    if rej_lines.is_empty() {
        rej_lines.push_str("(none yet)\n");
    }

    let mode_instr = if slow_mode {
        "MODE: SLOW CONSOLIDATION. Propose 1 edit that merges or tightens verbose/redundant rules to reduce bytes WITHOUT losing quality."
    } else {
        "MODE: FAST STEP. Address the highest-impact anonymized diagnostics from the TRAIN split."
    };

    let user = format!(
        "{mode_instr}\n\
MAX_EDITS_THIS_STEP: {edit_budget}\n\
CURRENT_BYTES: {cur_bytes} / {} (est_tokens {} / {})\n\n\
CURRENT NUMBERED SKILL:\n{numbered_skill}\n\n\
TRAIN DIAGNOSTICS (aggregate={:.2}):\n{diag_lines}\n\
REJECTED-EDIT BUFFER (do NOT repeat these):\n{rej_lines}\n\
COACH META-SKILL:\n{meta_skill}\n\n\
Valid edit ops (at most {edit_budget} items):\n\
1) {{\"op\":\"add\",\"section\":\"<exact mutable ## heading>\",\"text\":\"<12-420 char actionable rule>\",\"rationale\":\"...\"}}\n\
2) {{\"op\":\"replace\",\"target_id\":\"R01\",\"text\":\"<12-420 char improved rule>\",\"rationale\":\"...\"}}\n\
3) {{\"op\":\"delete\",\"target_id\":\"R01\",\"rationale\":\"...\"}}\n\
Return ONLY JSON: {{\"hypothesis\":\"...\",\"edits\":[...]}}",
        cfg.max_skill_bytes,
        estimate_tokens(numbered_skill),
        cfg.max_skill_tokens,
        train.aggregate_score
    );
    (sys, user)
}

fn propose_edits(
    cfg: &SkillOptConfig,
    base_md: &str,
    train: &EvalSplitResult,
    rejected: &[RejectedEditRecord],
    meta_skill: &str,
    edit_budget: usize,
    epoch: usize,
    step: usize,
    slow_mode: bool,
) -> Result<OptimizerProposal, String> {
    let numbered = render_skill_markdown(&parse_skill_markdown(base_md), true);
    if let Some(ref script) = cfg.mock_optimizer_script {
        let payload = json!({
            "epoch": epoch,
            "step": step,
            "edit_budget": edit_budget,
            "slow_mode": slow_mode,
            "numbered_skill": numbered,
            "train": train,
            "rejected_count": rejected.len(),
            "meta_skill": meta_skill,
        });
        let out = run_subprocess_json(&["python".into(), script.clone()], &payload, 30)?;
        let raw = extract_json_object(&out).ok_or_else(|| format!("mock_opt_non_json: {out}"))?;
        return serde_json::from_str(&raw).map_err(|e| format!("mock_opt_parse: {e}"));
    }

    assert_loopback_url(&cfg.ollama_url)?;
    let (sys, user) = build_reflection_prompt(cfg, &numbered, train, rejected, meta_skill, edit_budget, slow_mode);
    let url = format!("{}/api/chat", cfg.ollama_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(cfg.optimizer_timeout_secs.max(30)))
        .build();
    let resp = agent
        .post(&url)
        .send_json(json!({
            "model": cfg.optimizer_model,
            "stream": false,
            "think": false,
            "format": "json",
            "options": { "temperature": 0.2, "num_ctx": 12288, "num_predict": 1536 },
            "messages": [
                { "role": "system", "content": sys },
                { "role": "user", "content": user }
            ]
        }))
        .map_err(|e| format!("ollama_optimizer_http: {e}"))?;
    let val: Value = resp.into_json().map_err(|e| format!("ollama_optimizer_json: {e}"))?;
    let content = val
        .pointer("/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let raw = extract_json_object(content)
        .ok_or_else(|| format!("optimizer_no_json_object: {}", clip_str(content, 160)))?;
    serde_json::from_str(&raw).map_err(|e| format!("optimizer_schema_error: {e}"))
}

fn build_meta_skill(
    epoch: usize,
    best_val: &EvalSplitResult,
    best_bytes: usize,
    accepted_summaries: &[String],
    rejected: &[RejectedEditRecord],
    ablated_count: usize,
) -> String {
    let mut s = format!(
        "# SkillOpt Meta-Skill (Coach's Notebook)\n\n\
- Updated after epoch: {}\n\
- Current best held-out val score: {:.2} ({} bytes / ~{} tokens)\n\
- Accepted edits so far: {} | Rejected attempts: {} | LOO-ablated rules: {}\n\n\
## Patterns That Worked\n",
        epoch,
        best_val.aggregate_score,
        best_bytes,
        estimate_tokens(&"x".repeat(best_bytes)),
        accepted_summaries.len(),
        rejected.len(),
        ablated_count
    );
    if accepted_summaries.is_empty() {
        s.push_str("- (none yet — prioritize highest-impact diagnostic gaps with small targeted edits)\n");
    } else {
        for item in accepted_summaries.iter().rev().take(6).rev() {
            s.push_str(&format!("- {item}\n"));
        }
    }
    s.push_str("\n## Rejected Patterns to Avoid\n");
    if rejected.is_empty() {
        s.push_str("- (none yet)\n");
    } else {
        for r in rejected.iter().rev().take(6).rev() {
            s.push_str(&format!("- {} (e{}s{})\n", r.reason, r.epoch, r.step));
        }
    }
    s
}

pub fn run_skillopt(data_dir: &Path, cfg: &SkillOptConfig) -> Result<SkillOptReport, String> {
    if cfg.mock_optimizer_script.is_none() {
        assert_loopback_url(&cfg.ollama_url)?;
    }
    let run_dir = skillopt_runs_root(data_dir).join(&cfg.run_id);
    let steps_dir = run_dir.join("steps");
    let eval_work = run_dir.join("eval_work");
    fs::create_dir_all(&steps_dir).map_err(|e| format!("mkdir steps: {e}"))?;
    fs::create_dir_all(&eval_work).map_err(|e| format!("mkdir eval_work: {e}"))?;

    let seed_md = fs::read_to_string(&cfg.seed_skill_path)
        .map_err(|e| format!("read seed skill {}: {e}", cfg.seed_skill_path))?
        .replace("\r\n", "\n");
    fs::write(run_dir.join("config.json"), serde_json::to_string_pretty(cfg).unwrap_or_default())
        .map_err(|e| e.to_string())?;
    fs::write(run_dir.join("seed_skill.md"), &seed_md).map_err(|e| e.to_string())?;
    let best_path = run_dir.join("best_skill.md");
    fs::write(&best_path, &seed_md).map_err(|e| e.to_string())?;

    let history_path = run_dir.join("history.jsonl");
    let rejected_path = run_dir.join("rejected_edits.jsonl");
    let archived_path = run_dir.join("archived_rules.jsonl");
    let ablation_path = run_dir.join("ablation_report.json");
    let meta_path = run_dir.join("meta_skill.md");

    let seed_train = invoke_evaluator(cfg, &best_path, "train", &cfg.train_cases, &eval_work.join("seed_train"))?;
    let seed_val = invoke_evaluator(cfg, &best_path, "val", &cfg.val_cases, &eval_work.join("seed_val"))?;
    append_jsonl(&history_path, &json!({
        "ts_utc": Utc::now().to_rfc3339(), "phase": "seed", "epoch": 0, "step": 0,
        "train_score": seed_train.aggregate_score, "val_score": seed_val.aggregate_score,
        "bytes": seed_md.len(), "tokens": estimate_tokens(&seed_md), "verdict": "BASELINE"
    }))?;

    let mut best_md = seed_md.clone();
    let mut best_train = seed_train.clone();
    let mut best_val = seed_val.clone();
    let mut rejected: Vec<RejectedEditRecord> = Vec::new();
    let mut accepted_summaries: Vec<String> = Vec::new();
    let mut all_ablations: Vec<AblationEntry> = Vec::new();
    let mut accepted_steps = 0usize;
    let mut rejected_steps = 0usize;
    let mut ablated_rules = 0usize;
    let mut archived_count = 0usize;
    let mut slow_updates_applied = 0usize;

    let mut meta_skill = build_meta_skill(0, &best_val, best_md.len(), &accepted_summaries, &rejected, 0);
    fs::write(&meta_path, &meta_skill).map_err(|e| e.to_string())?;

    for epoch in 0..cfg.epochs {
        let budget = compute_edit_budget(epoch, cfg.epochs, cfg.lr_max_edits, cfg.lr_min_edits, &cfg.lr_schedule);
        for step in 0..cfg.steps_per_epoch {
            let ts = Utc::now().to_rfc3339();
            let prop = match propose_edits(cfg, &best_md, &best_train, &rejected, &meta_skill, budget, epoch, step, false) {
                Ok(p) => p,
                Err(e) => {
                    rejected_steps += 1;
                    let rec = RejectedEditRecord {
                        ts_utc: ts, epoch, step, edits: vec![], reason: format!("optimizer_error:{e}"),
                        train_score: best_train.aggregate_score, val_score: None, best_val_score: best_val.aggregate_score,
                    };
                    append_jsonl(&rejected_path, &rec)?;
                    rejected.push(rec);
                    continue;
                }
            };

            let (cand_md, archived) = match apply_bounded_edits(
                &best_md, &prop.edits, budget, cfg.max_skill_bytes, cfg.max_skill_tokens, epoch, step, &ts,
            ) {
                Ok(v) => v,
                Err(e) => {
                    rejected_steps += 1;
                    let rec = RejectedEditRecord {
                        ts_utc: ts, epoch, step, edits: prop.edits, reason: e,
                        train_score: best_train.aggregate_score, val_score: None, best_val_score: best_val.aggregate_score,
                    };
                    append_jsonl(&rejected_path, &rec)?;
                    rejected.push(rec);
                    continue;
                }
            };

            let snap_path = steps_dir.join(format!("epoch_{epoch:02}_step_{step:02}.md"));
            fs::write(&snap_path, &cand_md).map_err(|e| e.to_string())?;
            let cand_train = match invoke_evaluator(cfg, &snap_path, "train", &cfg.train_cases, &eval_work.join(format!("e{epoch}s{step}_train"))) {
                Ok(r) => r,
                Err(e) => {
                    rejected_steps += 1;
                    let rec = RejectedEditRecord {
                        ts_utc: ts, epoch, step, edits: prop.edits, reason: format!("eval_train_error:{e}"),
                        train_score: best_train.aggregate_score, val_score: None, best_val_score: best_val.aggregate_score,
                    };
                    append_jsonl(&rejected_path, &rec)?;
                    rejected.push(rec);
                    continue;
                }
            };

            if cand_train.aggregate_score < best_train.aggregate_score - cfg.train_prefilter_drop_limit {
                rejected_steps += 1;
                let rec = RejectedEditRecord {
                    ts_utc: ts.clone(), epoch, step, edits: prop.edits,
                    reason: format!("train_prefilter_drop:{:.2}->{:.2}", best_train.aggregate_score, cand_train.aggregate_score),
                    train_score: cand_train.aggregate_score, val_score: None, best_val_score: best_val.aggregate_score,
                };
                append_jsonl(&rejected_path, &rec)?;
                append_jsonl(&history_path, &json!({
                    "ts_utc": ts, "phase": "step", "epoch": epoch, "step": step, "lr_budget": budget,
                    "train_score": cand_train.aggregate_score, "val_score": Value::Null,
                    "bytes": cand_md.len(), "verdict": "REJECT_PREFILTER", "reason": rec.reason
                }))?;
                rejected.push(rec);
                continue;
            }

            let cand_val = match invoke_evaluator(cfg, &snap_path, "val", &cfg.val_cases, &eval_work.join(format!("e{epoch}s{step}_val"))) {
                Ok(r) => r,
                Err(e) => {
                    rejected_steps += 1;
                    let rec = RejectedEditRecord {
                        ts_utc: ts, epoch, step, edits: prop.edits, reason: format!("eval_val_error:{e}"),
                        train_score: cand_train.aggregate_score, val_score: None, best_val_score: best_val.aggregate_score,
                    };
                    append_jsonl(&rejected_path, &rec)?;
                    rejected.push(rec);
                    continue;
                }
            };

            let cand_bytes = cand_md.len();
            let cand_tokens = estimate_tokens(&cand_md);
            let gate = evaluate_validation_gate(
                &best_val, &cand_val, best_md.len(), cand_bytes,
                cfg.gate_no_regression, cfg.regression_epsilon, false,
            );
            if gate.accepted {
                accepted_steps += 1;
                let prev_md = best_md.clone();
                best_md = cand_md;
                best_train = cand_train.clone();
                best_val = cand_val.clone();
                fs::write(&best_path, &best_md).map_err(|e| e.to_string())?;
                for a in &archived {
                    append_jsonl(&archived_path, a)?;
                    archived_count += 1;
                }
                for op in &prop.edits {
                    accepted_summaries.push(format!("{} (val {:+.2})", op.summary(), gate.delta));
                }

                // Leave-One-Out Edit Ablation (SkillOpt-Sleep `gate_edit_ablation`)
                if cfg.gate_edit_ablation && prop.edits.len() >= 2 {
                    let mut kept_ops = prop.edits.clone();
                    let mut i = 0usize;
                    while i < kept_ops.len() && kept_ops.len() >= 2 {
                        let mut subset = kept_ops.clone();
                        let removed_op = subset.remove(i);
                        if let Ok((sub_md, _)) = apply_bounded_edits(
                            &prev_md, &subset, budget, cfg.max_skill_bytes, cfg.max_skill_tokens, epoch, step, &ts,
                        ) {
                            let sub_path = steps_dir.join(format!("ablate_e{epoch}_s{step}_i{i}.md"));
                            let _ = fs::write(&sub_path, &sub_md);
                            if let Ok(sub_val) = invoke_evaluator(cfg, &sub_path, "val", &cfg.val_cases, &eval_work.join(format!("abl_e{epoch}s{step}i{i}"))) {
                                let sub_gate = evaluate_validation_gate(
                                    &best_val, &sub_val, best_md.len(), sub_md.len(),
                                    cfg.gate_no_regression, cfg.regression_epsilon, true,
                                );
                                let delta_wo = sub_val.aggregate_score - best_val.aggregate_score;
                                let prune = sub_gate.accepted || (delta_wo >= -1e-6 && sub_val.cases.iter().all(|c| c.passed_invariants));
                                all_ablations.push(AblationEntry {
                                    edit_index: i,
                                    op_summary: removed_op.summary(),
                                    score_with: best_val.aggregate_score,
                                    score_without: sub_val.aggregate_score,
                                    delta: delta_wo,
                                    kept: !prune,
                                });
                                if prune {
                                    kept_ops = subset;
                                    best_md = sub_md;
                                    best_val = sub_val;
                                    fs::write(&best_path, &best_md).map_err(|e| e.to_string())?;
                                    ablated_rules += 1;
                                    archived_count += 1;
                                    let _ = append_jsonl(&archived_path, &ArchivedRuleRecord {
                                        ts_utc: Utc::now().to_rfc3339(), epoch, step,
                                        rule_id: format!("LOO-e{epoch}s{step}i{i}"),
                                        section: "ablation".into(),
                                        text: removed_op.summary(),
                                        reason: "pruned_by_loo_ablation".into(),
                                    });
                                    continue;
                                }
                            }
                        }
                        i += 1;
                    }
                }
            } else {
                rejected_steps += 1;
                let rec = RejectedEditRecord {
                    ts_utc: ts.clone(), epoch, step, edits: prop.edits,
                    reason: gate.reasons.join(";"),
                    train_score: cand_train.aggregate_score, val_score: Some(cand_val.aggregate_score),
                    best_val_score: best_val.aggregate_score,
                };
                append_jsonl(&rejected_path, &rec)?;
                rejected.push(rec);
            }

            append_jsonl(&history_path, &json!({
                "ts_utc": ts, "phase": "step", "epoch": epoch, "step": step, "lr_budget": budget,
                "hypothesis": prop.hypothesis, "train_score": cand_train.aggregate_score,
                "val_score": cand_val.aggregate_score, "best_val_score": best_val.aggregate_score,
                "bytes": cand_bytes, "tokens": cand_tokens,
                "verdict": gate.verdict, "reasons": gate.reasons
            }))?;
        }

        // Slow / Meta Epoch Update
        if cfg.enable_slow_update {
            if let Ok(slow_prop) = propose_edits(cfg, &best_md, &best_train, &rejected, &meta_skill, 1, epoch, 99, true) {
                let ts = Utc::now().to_rfc3339();
                if let Ok((slow_md, slow_arch)) = apply_bounded_edits(
                    &best_md, &slow_prop.edits, 1, cfg.max_skill_bytes, cfg.max_skill_tokens, epoch, 99, &ts,
                ) {
                    let slow_path = steps_dir.join(format!("slow_epoch_{epoch:02}.md"));
                    if fs::write(&slow_path, &slow_md).is_ok() {
                        if let Ok(slow_val) = invoke_evaluator(cfg, &slow_path, "val", &cfg.val_cases, &eval_work.join(format!("slow_e{epoch}"))) {
                            let sg = evaluate_validation_gate(
                                &best_val, &slow_val, best_md.len(), slow_md.len(),
                                cfg.gate_no_regression, cfg.regression_epsilon, true,
                            );
                            if sg.accepted {
                                best_md = slow_md;
                                best_val = slow_val;
                                slow_updates_applied += 1;
                                fs::write(&best_path, &best_md).map_err(|e| e.to_string())?;
                                for a in &slow_arch {
                                    let _ = append_jsonl(&archived_path, a);
                                    archived_count += 1;
                                }
                            }
                        }
                    }
                }
            }
            meta_skill = build_meta_skill(epoch + 1, &best_val, best_md.len(), &accepted_summaries, &rejected, ablated_rules);
            fs::write(&meta_path, &meta_skill).map_err(|e| e.to_string())?;
        }
    }

    fs::write(&ablation_path, serde_json::to_string_pretty(&all_ablations).unwrap_or_default())
        .map_err(|e| e.to_string())?;

    let report = SkillOptReport {
        run_id: cfg.run_id.clone(),
        skill_id: cfg.skill_id.clone(),
        run_dir: run_dir.display().to_string(),
        completed_at_utc: Utc::now().to_rfc3339(),
        optimizer_model: cfg.optimizer_model.clone(),
        seed_bytes: seed_md.len(),
        seed_tokens: estimate_tokens(&seed_md),
        best_bytes: best_md.len(),
        best_tokens: estimate_tokens(&best_md),
        best_skill_sha256: sha256_hex(&best_md),
        best_skill_path: best_path.display().to_string(),
        seed_train_score: seed_train.aggregate_score,
        best_train_score: best_train.aggregate_score,
        seed_val_score: seed_val.aggregate_score,
        best_val_score: best_val.aggregate_score,
        val_delta: best_val.aggregate_score - seed_val.aggregate_score,
        seed_val_cases: seed_val.cases.iter().map(|c| (c.case_id.clone(), c.score)).collect(),
        best_val_cases: best_val.cases.iter().map(|c| (c.case_id.clone(), c.score)).collect(),
        accepted_steps,
        rejected_steps,
        ablated_rules,
        archived_rules_count: archived_count,
        slow_updates_applied,
    };
    fs::write(run_dir.join("report.json"), serde_json::to_string_pretty(&report).unwrap_or_default())
        .map_err(|e| e.to_string())?;
    let mut md_rep = format!(
        "# SkillOpt Run Report — `{}` (`{}`)\n\n\
- Optimizer: `{}` | Held-Out Val: **{:.2} → {:.2} ({:+.2})**\n\
- Train: {:.2} → {:.2} | Size: {} B (~{} tok) → {} B (~{} tok)\n\
- Accepted: {} | Rejected: {} | LOO-Ablated: {} | Archived: {} | Slow Updates: {}\n\
- Best Skill SHA-256: `{}`\n\n\
## Held-Out Validation Cases\n| Case | Seed | Best | Delta |\n| :--- | :---: | :---: | :---: |\n",
        report.run_id, report.skill_id, report.optimizer_model,
        report.seed_val_score, report.best_val_score, report.val_delta,
        report.seed_train_score, report.best_train_score,
        report.seed_bytes, report.seed_tokens, report.best_bytes, report.best_tokens,
        report.accepted_steps, report.rejected_steps, report.ablated_rules,
        report.archived_rules_count, report.slow_updates_applied, report.best_skill_sha256
    );
    for (cid, s_score) in &report.seed_val_cases {
        let b_score = report.best_val_cases.iter().find(|(k, _)| k == cid).map(|(_, v)| *v).unwrap_or(0.0);
        md_rep.push_str(&format!("| `{cid}` | {s_score:.2} | {b_score:.2} | {:+.2} |\n", b_score - s_score));
    }
    fs::write(run_dir.join("report.md"), md_rep).map_err(|e| e.to_string())?;

    let ledger_path = data_dir.join("flight_recorder.jsonl");
    if let Ok(mut rec) = FlightRecorder::open(&ledger_path) {
        let _ = rec.append(
            &report.run_id,
            "skillopt_run_completed",
            "skillopt_runner",
            json!({
                "skill_id": report.skill_id,
                "seed_val": report.seed_val_score,
                "best_val": report.best_val_score,
                "val_delta": report.val_delta,
                "accepted": report.accepted_steps,
                "rejected": report.rejected_steps,
                "ablated": report.ablated_rules,
                "best_sha256": report.best_skill_sha256,
            }),
        );
    }
    Ok(report)
}

pub fn list_skillopt_runs(data_dir: &Path, limit: usize) -> Vec<SkillOptReport> {
    let root = skillopt_runs_root(data_dir);
    let Ok(rd) = fs::read_dir(&root) else { return Vec::new(); };
    let mut reports = Vec::new();
    for ent in rd.flatten() {
        let rp = ent.path().join("report.json");
        if let Ok(raw) = fs::read_to_string(&rp) {
            if let Ok(rep) = serde_json::from_str::<SkillOptReport>(&raw) {
                reports.push(rep);
            }
        }
    }
    reports.sort_by(|a, b| b.completed_at_utc.cmp(&a.completed_at_utc));
    reports.truncate(limit.max(1));
    reports
}

pub fn run_skillopt_cli(cmd: &str, args: &[String]) {
    let flag = |name: &str| -> Option<String> {
        let mut i = 0;
        while i < args.len() {
            if args[i] == name { return args.get(i + 1).cloned(); }
            if let Some(rest) = args[i].strip_prefix(&format!("{name}=")) { return Some(rest.to_string()); }
            i += 1;
        }
        None
    };
    let data_dir = flag("--data-dir").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(".ga-data"));
    if cmd == "skillopt-status" {
        let runs = list_skillopt_runs(&data_dir, 20);
        if let Some(rid) = flag("--run-id") {
            match runs.into_iter().find(|r| r.run_id == rid) {
                Some(r) => println!("{}", serde_json::to_string_pretty(&r).unwrap_or_default()),
                None => { eprintln!("run_id not found: {rid}"); std::process::exit(1); }
            }
        } else {
            println!("{}", serde_json::to_string_pretty(&json!({"count": runs.len(), "runs": runs})).unwrap_or_default());
        }
        return;
    }
    let Some(cfg_path) = flag("--config") else {
        eprintln!("--config <path> required");
        std::process::exit(2);
    };
    let raw = fs::read_to_string(&cfg_path).unwrap_or_else(|e| {
        eprintln!("failed to read config {cfg_path}: {e}");
        std::process::exit(2);
    });
    let cfg: SkillOptConfig = serde_json::from_str(&raw).unwrap_or_else(|e| {
        eprintln!("invalid SkillOptConfig JSON: {e}");
        std::process::exit(2);
    });
    match run_skillopt(&data_dir, &cfg) {
        Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
        Err(e) => {
            eprintln!("skillopt error: {e}");
            std::process::exit(1);
        }
    }
}
