//! SkillOpt report persistence, CLI dispatch, and `ga_core::rsi::AblationPruner`
//! rule-level Leave-One-Out (LOO) pruning engine (Zero Deletion — soft archives to
//! `archived_rules.jsonl` and `SkillHone`'s `decision_history.jsonl`).

use crate::capability_lifecycle::record_skillopt_decision;
use crate::skillopt::{
    apply_bounded_edits, estimate_tokens, evaluate_validation_gate, parse_skill_markdown,
    sha256_hex, ArchivedRuleRecord, SkillEditOp, SkillOptConfig,
};
use crate::skillopt_runner::{
    append_jsonl, invoke_evaluator_cmd, run_skillopt, skillopt_runs_root, SkillOptReport,
};
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use ga_core::rsi::{AblationDecision, AblationPruner, ComponentAblation, PruneVerdict};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillAblationConfig {
    pub run_id: String,
    pub skill_id: String,
    pub skill_path: String,
    pub evaluator_cmd: Vec<String>,
    pub val_cases: Vec<String>,
    #[serde(default = "default_true")]
    pub gate_no_regression: bool,
    #[serde(default = "default_eps")]
    pub regression_epsilon: f64,
    #[serde(default = "default_eval_timeout")]
    pub evaluator_timeout_secs: u64,
}

fn default_true() -> bool { true }
fn default_eps() -> f64 { 0.05 }
fn default_eval_timeout() -> u64 { 300 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillAblationReport {
    pub run_id: String,
    pub skill_id: String,
    pub run_dir: String,
    pub completed_at_utc: String,
    pub base_score: f64,
    pub final_score: f64,
    pub base_bytes: usize,
    pub final_bytes: usize,
    pub bytes_saved: usize,
    pub rules_tested: usize,
    pub rules_archived: usize,
    pub decisions: Vec<AblationDecision>,
    pub pruned_skill_path: String,
    pub pruned_skill_sha256: String,
}

pub fn write_skillopt_report(
    data_dir: &Path,
    run_dir: &Path,
    report: &SkillOptReport,
) -> Result<(), String> {
    fs::write(
        run_dir.join("report.json"),
        serde_json::to_string_pretty(report).unwrap_or_default(),
    )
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
                "best_tokens": estimate_tokens(&"x".repeat(report.best_bytes)),
            }),
        );
    }
    let sh_decision = if report.val_delta > 1e-6 {
        "SKILLOPT_PROMOTED"
    } else {
        "SKILLOPT_NO_PROMOTION"
    };
    record_skillopt_decision(
        data_dir,
        &report.skill_id,
        sh_decision,
        &report.best_skill_sha256,
        vec![format!("val_delta:{:+.2}", report.val_delta)],
        &format!(
            "SkillOpt run {} completed: val {:.2}->{:.2} ({} accepted, {} rejected, {} ablated).",
            report.run_id, report.seed_val_score, report.best_val_score,
            report.accepted_steps, report.rejected_steps, report.ablated_rules
        ),
    );
    Ok(())
}

/// Run rule-level Leave-One-Out ablation powered by `ga_core::rsi::AblationPruner`.
/// Locked sections are strictly untouchable; pruned rules are soft-archived (Zero Deletion).
pub fn run_skillopt_rule_ablation(
    data_dir: &Path,
    cfg: &SkillAblationConfig,
) -> Result<SkillAblationReport, String> {
    let run_dir = skillopt_runs_root(data_dir).join(&cfg.run_id);
    let eval_work = run_dir.join("eval_work");
    let cand_dir = run_dir.join("candidates");
    fs::create_dir_all(&eval_work).map_err(|e| format!("mkdir eval_work: {e}"))?;
    fs::create_dir_all(&cand_dir).map_err(|e| format!("mkdir candidates: {e}"))?;

    let base_md = fs::read_to_string(&cfg.skill_path)
        .map_err(|e| format!("read skill {}: {e}", cfg.skill_path))?
        .replace("\r\n", "\n");
    let base_path = cand_dir.join("baseline.md");
    fs::write(&base_path, &base_md).map_err(|e| e.to_string())?;
    let base_val = invoke_evaluator_cmd(
        &cfg.evaluator_cmd, &base_path, "val", &cfg.val_cases,
        &eval_work.join("base"), cfg.evaluator_timeout_secs,
    )?;

    let parsed = parse_skill_markdown(&base_md);
    let mut components: Vec<ComponentAblation> = Vec::new();
    let mut rule_meta: Vec<(String, String, String)> = Vec::new();
    let ts = Utc::now().to_rfc3339();

    for sec in &parsed.sections {
        if sec.locked || sec.rules.len() <= 1 {
            continue;
        }
        for r in &sec.rules {
            let Ok((sub_md, _)) = apply_bounded_edits(
                &base_md,
                &[SkillEditOp::Delete { target_id: r.id.clone(), rationale: "loo_ablation_probe".into() }],
                1, 64_000, 16_000, 0, 0, &ts,
            ) else {
                continue;
            };
            let p_path = cand_dir.join(format!("without_{}.md", r.id));
            fs::write(&p_path, &sub_md).map_err(|e| e.to_string())?;
            let sub_val = invoke_evaluator_cmd(
                &cfg.evaluator_cmd, &p_path, "val", &cfg.val_cases,
                &eval_work.join(format!("wo_{}", r.id)), cfg.evaluator_timeout_secs,
            )?;
            components.push(ComponentAblation {
                name: r.id.clone(),
                full_fitness: base_val.aggregate_score,
                without_fitness: sub_val.aggregate_score,
            });
            rule_meta.push((r.id.clone(), r.section.clone(), r.text.clone()));
        }
    }

    let mut decisions = AblationPruner::evaluate(&components);
    decisions.sort_by(|a, b| a.marginal_gain.partial_cmp(&b.marginal_gain).unwrap_or(std::cmp::Ordering::Equal));

    let archived_path = run_dir.join("archived_rules.jsonl");
    let mut cur_md = base_md.clone();
    let mut cur_val = base_val.clone();
    let mut rules_archived = 0usize;

    for dec in &decisions {
        if dec.verdict != PruneVerdict::ArchiveCandidate {
            continue;
        }
        let Some((_, sec_name, orig_text)) = rule_meta.iter().find(|(id, _, _)| id == &dec.name) else {
            continue;
        };
        // Locate current rule ID after prior deletions by matching exact text + section.
        let cur_parsed = parse_skill_markdown(&cur_md);
        let cur_id = cur_parsed.sections.iter()
            .filter(|s| !s.locked && s.heading == *sec_name && s.rules.len() > 1)
            .flat_map(|s| s.rules.iter())
            .find(|r| r.text == *orig_text)
            .map(|r| r.id.clone());
        let Some(target_id) = cur_id else { continue; };

        let Ok((next_md, _)) = apply_bounded_edits(
            &cur_md,
            &[SkillEditOp::Delete { target_id: target_id.clone(), rationale: "ablation_pruner_archive".into() }],
            1, 64_000, 16_000, 0, 0, &ts,
        ) else {
            continue;
        };
        let try_path = cand_dir.join(format!("greedy_drop_{}.md", dec.name));
        fs::write(&try_path, &next_md).map_err(|e| e.to_string())?;
        let next_val = invoke_evaluator_cmd(
            &cfg.evaluator_cmd, &try_path, "val", &cfg.val_cases,
            &eval_work.join(format!("drop_{}", dec.name)), cfg.evaluator_timeout_secs,
        )?;
        let gate = evaluate_validation_gate(
            &cur_val, &next_val, cur_md.len(), next_md.len(),
            cfg.gate_no_regression, cfg.regression_epsilon, true,
        );
        if gate.accepted {
            cur_md = next_md;
            cur_val = next_val;
            rules_archived += 1;
            append_jsonl(&archived_path, &ArchivedRuleRecord {
                ts_utc: Utc::now().to_rfc3339(),
                epoch: 0,
                step: rules_archived,
                rule_id: dec.name.clone(),
                section: sec_name.clone(),
                text: orig_text.clone(),
                reason: format!("ablation_pruner_marginal_gain:{:.4}", dec.marginal_gain),
            })?;
            record_skillopt_decision(
                data_dir,
                &cfg.skill_id,
                "ARCHIVED_LOO_ABLATION",
                &sha256_hex(orig_text),
                vec![format!("rule:{}", dec.name), format!("marginal_gain:{:.4}", dec.marginal_gain)],
                &format!("Soft-archived zero/negative-gain rule {} in section '{}' (Zero Deletion).", dec.name, sec_name),
            );
        }
    }

    let pruned_path = run_dir.join("ablated_skill.md");
    fs::write(&pruned_path, &cur_md).map_err(|e| e.to_string())?;
    let report = SkillAblationReport {
        run_id: cfg.run_id.clone(),
        skill_id: cfg.skill_id.clone(),
        run_dir: run_dir.display().to_string(),
        completed_at_utc: Utc::now().to_rfc3339(),
        base_score: base_val.aggregate_score,
        final_score: cur_val.aggregate_score,
        base_bytes: base_md.len(),
        final_bytes: cur_md.len(),
        bytes_saved: base_md.len().saturating_sub(cur_md.len()),
        rules_tested: components.len(),
        rules_archived,
        decisions,
        pruned_skill_path: pruned_path.display().to_string(),
        pruned_skill_sha256: sha256_hex(&cur_md),
    };
    fs::write(run_dir.join("ablation_audit.json"), serde_json::to_string_pretty(&report).unwrap_or_default())
        .map_err(|e| e.to_string())?;

    let ledger_path = data_dir.join("flight_recorder.jsonl");
    if let Ok(mut rec) = FlightRecorder::open(&ledger_path) {
        let _ = rec.append(
            &report.run_id,
            "skillopt_ablation_completed",
            "skillopt_io",
            json!({
                "skill_id": report.skill_id,
                "rules_tested": report.rules_tested,
                "rules_archived": report.rules_archived,
                "bytes_saved": report.bytes_saved,
                "base_score": report.base_score,
                "final_score": report.final_score,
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
    if cmd == "skillopt-ablate" {
        let cfg: SkillAblationConfig = serde_json::from_str(&raw).unwrap_or_else(|e| {
            eprintln!("invalid SkillAblationConfig JSON: {e}");
            std::process::exit(2);
        });
        match run_skillopt_rule_ablation(&data_dir, &cfg) {
            Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
            Err(e) => { eprintln!("skillopt-ablate error: {e}"); std::process::exit(1); }
        }
        return;
    }
    let cfg: SkillOptConfig = serde_json::from_str(&raw).unwrap_or_else(|e| {
        eprintln!("invalid SkillOptConfig JSON: {e}");
        std::process::exit(2);
    });
    match run_skillopt(&data_dir, &cfg) {
        Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
        Err(e) => { eprintln!("skillopt error: {e}"); std::process::exit(1); }
    }
}

/// Evaluate the held-out validation split with optional Ruler-SI noise-calibrated early stopping.
pub(crate) fn eval_val_with_ruler_si(
    cfg: &SkillOptConfig,
    candidate_path: &Path,
    best_val: &crate::skillopt::EvalSplitResult,
    work_dir: &Path,
) -> Result<Result<crate::skillopt::EvalSplitResult, String>, String> {
    if !cfg.enable_ruler_si_early_stop
        || cfg.val_cases.len() <= cfg.ruler_si_min_probe
        || cfg.ruler_si_min_probe < 2
    {
        return invoke_evaluator_cmd(
            &cfg.evaluator_cmd, candidate_path, "val", &cfg.val_cases, work_dir, cfg.evaluator_timeout_secs,
        )
        .map(Ok);
    }
    let probe_ids = &cfg.val_cases[..cfg.ruler_si_min_probe];
    let rest_ids = &cfg.val_cases[cfg.ruler_si_min_probe..];
    let probe = invoke_evaluator_cmd(
        &cfg.evaluator_cmd, candidate_path, "val", probe_ids, &work_dir.join("probe"), cfg.evaluator_timeout_secs,
    )?;
    let diffs: Vec<f64> = probe
        .cases
        .iter()
        .filter_map(|c| {
            best_val
                .cases
                .iter()
                .find(|b| b.case_id == c.case_id)
                .map(|b| c.score - b.score)
        })
        .collect();
    let eps = if cfg.gate_no_regression { Some(cfg.regression_epsilon) } else { None };
    let dec = ga_core::rsi::RulerSiGate::evaluate(
        &diffs, cfg.val_cases.len(), cfg.ruler_si_min_probe, cfg.ruler_si_z_threshold, cfg.ruler_si_noise_floor, eps,
    );
    if let ga_core::rsi::RulerDecision::RejectEarly { reason, .. } = dec {
        return Ok(Err(reason));
    }
    let rest = invoke_evaluator_cmd(
        &cfg.evaluator_cmd, candidate_path, "val", rest_ids, &work_dir.join("rest"), cfg.evaluator_timeout_secs,
    )?;
    let mut all_cases = probe.cases;
    all_cases.extend(rest.cases);
    let agg = all_cases.iter().map(|c| c.score).sum::<f64>() / all_cases.len().max(1) as f64;
    Ok(Ok(crate::skillopt::EvalSplitResult {
        split: "val".into(),
        aggregate_score: agg,
        cases: all_cases,
    }))
}
