//! Real autonomous evolution executors for `autonomy.rs`:
//! - `seed_evolve`: runs `seed_loop::run_evolve_attempt` in an isolated git worktree with
//!   L2 memory + xagent KB context, `eval/` dual SHA-256 lock, and auto `T`-gate escalation.
//! - `ca_ts_evolve`: full hands-off director cycle — Machine B health ping -> allowlisted
//!   Machine B `dispatch` -> local objective verifier (`run_phase3_tra_dod.py`) -> BenchCard
//!   vs historical best -> optional local mirror `seed_loop` evolution -> `T`-gate before `Z:\ca-ts`.
//! - `execute_approved_gate_action`: runs real patch check/apply or sync readiness verification
//!   when the owner approves a `T` decision gate.

use crate::autonomy::create_gate_and_notify;
use crate::ipc::ControlState;
use crate::rsi_flywheel::build_rsi_report;
use crate::seed_loop::{run_evolve_attempt, EvolveRequest, ProposalSource};
use chrono::Utc;
use ga_core::constitution::{mint_approval_token, verify_approval_token, ApprovalToken};
use ga_core::context::DelegationSummary;
use ga_core::durable::{DecisionGate, DurableStore, TaskStateCard};
use ga_core::ledger::FlightRecorder;
use ga_core::memory::{BenchCard, MemoryStore};
use ga_core::scope_guard::{compute_file_sha256, MutationScope};
use rand::RngCore;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

/// Load or create local 32-byte HMAC secret for NOCA approval token binding (never backed up).
pub fn load_or_create_approval_hmac_key(data_dir: &Path) -> [u8; 32] {
    let _ = fs::create_dir_all(data_dir);
    let key_path = data_dir.join("approval_hmac.key");
    if let Ok(raw) = fs::read(&key_path) {
        if raw.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&raw);
            return key;
        }
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    let _ = fs::write(&key_path, key);
    key
}

/// Execute a real `seed_evolve` cycle guarded by BrierBrake and `T` decision gates.
pub fn run_seed_evolve_target(
    state: &ControlState,
    target_id: &str,
    cfg_val: &Value,
    dry_run: bool,
) -> Result<Value, String> {
    if let Ok(rep) = build_rsi_report(&state.data_dir) {
        if rep.brier_verdict.is_tripped() {
            let (gate, notified) = create_gate_and_notify(
                state,
                target_id,
                "brier_brake_reset",
                "自我进化已自动刹车，等待人工复核",
                "最近几次高置信度预测连续未达标，系统主动刹车防止盲目试错。",
                "点「批准并恢复」解除刹车继续低风险迭代；点「拒绝」保持暂停。",
                json!({"brier": rep.brier_verdict}),
            )?;
            return Ok(json!({
                "ok": false,
                "blocked_by": "brier_brake",
                "gate_id": gate.id,
                "telegram_notified": notified,
            }));
        }
    }

    let target_repo = cfg_val
        .get("repo_root")
        .and_then(|v| v.as_str())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.repo_root.clone());
    let target_rel_path = cfg_val
        .get("target_rel_path")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "seed_evolve config missing target_rel_path".to_string())?
        .to_string();
    let scope_spec = cfg_val
        .get("scope")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "seed_evolve config missing scope".to_string())?;
    let scope = MutationScope::parse(scope_spec).map_err(|e| format!("invalid scope: {e}"))?;
    let dev_eval_cmd = cfg_val
        .get("dev_eval_cmd")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "seed_evolve config missing dev_eval_cmd".to_string())?
        .to_string();
    let blind_eval_cmd = cfg_val
        .get("blind_eval_cmd")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "seed_evolve config missing blind_eval_cmd".to_string())?
        .to_string();
    let lint_cmd = cfg_val
        .get("lint_cmd")
        .and_then(|v| v.as_str())
        .unwrap_or("python eval/check_spec_freshness.py")
        .to_string();
    let baseline_dev_score = cfg_val
        .get("baseline_dev_score")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let baseline_blind_pass_rate = cfg_val
        .get("baseline_blind_pass_rate")
        .and_then(|v| v.as_f64())
        .unwrap_or(baseline_dev_score);
    let allow_apply_promotion = cfg_val
        .get("allow_apply_promotion")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let source = match cfg_val.get("proposal_file").and_then(|v| v.as_str()) {
        Some(p) if !p.trim().is_empty() => ProposalSource::ProposalFile(PathBuf::from(p)),
        _ => ProposalSource::LiveAgy,
    };

    if dry_run {
        return Ok(json!({
            "dry_run": true,
            "target_repo": target_repo.display().to_string(),
            "target_rel_path": target_rel_path,
            "scope": scope.label(),
            "allow_apply_promotion": allow_apply_promotion,
        }));
    }

    let req = EvolveRequest {
        repo_root: target_repo.clone(),
        data_dir: state.data_dir.clone(),
        target_rel_path: target_rel_path.clone(),
        scope,
        dev_eval_cmd,
        blind_eval_cmd,
        lint_cmd,
        baseline_dev_score,
        baseline_blind_pass_rate,
        source,
        allow_apply_promotion,
        tamper_eval_after_write_for_test: false,
    };
    let outcome = run_evolve_attempt(&req).map_err(|e| e.to_string())?;

    if let Ok(mem) = MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
        let _ = mem.record_bench_card(&BenchCard {
            id: format!("bc-{}", Uuid::new_v4().simple()),
            asset_kind: "evolve".into(),
            asset_name: target_id.to_string(),
            metric_name: "dev_score".into(),
            score: outcome.dev_score.unwrap_or(0.0),
            latency_ms: 0.0,
            recorded_at: Utc::now().to_rfc3339(),
        });
    }

    let mut gate_info = Value::Null;
    if outcome.status == "promoted" && !allow_apply_promotion {
        let dry_apply = cfg_val
            .get("dry_run_apply_gate")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let title = format!("发现并通过验证的优化补丁：{target_rel_path}");
        let rationale = format!("已通过开发集与盲测回归门（{}）。", outcome.reason);
        let impact = format!(
            "点「批准并恢复」会将该补丁应用到本地仓库（{}）；点「拒绝」则放弃并记入经验库。",
            target_repo.display()
        );
        let patch_sha256 = outcome
            .promoted_patch
            .as_deref()
            .and_then(|p| compute_file_sha256(Path::new(p)).ok())
            .unwrap_or_default();
        let payload = json!({
            "attempt_id": outcome.attempt_id,
            "target_repo": target_repo.display().to_string(),
            "target_rel_path": target_rel_path,
            "promoted_patch": outcome.promoted_patch,
            "patch_sha256": patch_sha256,
            "dev_score": outcome.dev_score,
            "blind_pass_rate": outcome.blind_pass_rate,
            "dry_run_apply": dry_apply,
        });
        if let Ok((gate, notified)) = create_gate_and_notify(
            state,
            target_id,
            "promote_patch",
            &title,
            &rationale,
            &impact,
            payload,
        ) {
            gate_info = json!({"gate_id": gate.id, "telegram_notified": notified});
        }
    }
    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        let now = Utc::now().timestamp();
        let _ = store.mark_target_run(target_id, now, &outcome.status, None);
        let _ = store.upsert_task_state_card(&TaskStateCard {
            task_id: target_id.to_string(),
            goal: format!("Evolve {target_rel_path}"),
            constraints_json: "[\"zero_deletion\",\"eval_read_only\",\"no_self_approve\"]".into(),
            completed_steps_json: serde_json::to_string(&[format!("attempt:{}", outcome.attempt_id)]).unwrap_or_default(),
            active_decisions_json: serde_json::to_string(&[&outcome.status]).unwrap_or_default(),
            refuted_hypotheses_json: "[]".into(),
            blockers_json: if outcome.status == "promoted" { "[]".into() } else { serde_json::to_string(&[&outcome.reason]).unwrap_or_default() },
            acceptance_criteria_json: "[\"dev_pass\",\"blind_no_regress\"]".into(),
            revision: 0,
            updated_at: String::new(),
        });
    }

    let delegation = DelegationSummary {
        worker_id: target_id.to_string(),
        conclusions: vec![format!("status={} reason={}", outcome.status, outcome.reason)],
        structured_metrics: json!({"dev_score": outcome.dev_score, "blind_pass_rate": outcome.blind_pass_rate}),
        evidence_refs: outcome.promoted_patch.iter().cloned().collect(),
        risks: if outcome.status == "promoted" { Vec::new() } else { vec![outcome.reason.clone()] },
        pending_t_decisions: gate_info.get("gate_id").and_then(|v| v.as_str()).map(|s| vec![s.to_string()]).unwrap_or_default(),
    };

    Ok(json!({
        "ok": outcome.status == "promoted",
        "outcome": outcome,
        "gate": gate_info,
        "delegation_summary": delegation,
    }))
}

/// Execute a real hands-off `ca-ts` director cycle:
/// Machine B ping -> allowlisted dispatch -> local objective verifier -> optional evolution + `T` gate.
pub fn run_ca_ts_evolve_target(
    state: &ControlState,
    target_id: &str,
    cfg_val: &Value,
    dry_run: bool,
) -> Result<Value, String> {
    let default_runner = crate::ecosystem_topology::resolve_cats_runner_root();
    let runner_root = cfg_val
        .get("runner_root")
        .and_then(|v| v.as_str())
        .unwrap_or(&default_runner);
    let dispatch_action = cfg_val
        .get("dispatch_action")
        .and_then(|v| v.as_str())
        .unwrap_or("test");
    let dispatch_args = cfg_val
        .get("dispatch_args_json")
        .and_then(|v| v.as_str())
        .unwrap_or("[]");
    let skip_excel_com = cfg_val
        .get("skip_excel_com")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let target_score = cfg_val
        .get("target_score")
        .and_then(|v| v.as_f64())
        .unwrap_or(100.0);
    let mirror_dir = cfg_val
        .get("mirror_dir")
        .and_then(|v| v.as_str())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.data_dir.join("workspaces").join("ca-ts"));

    let bridge = state.repo_root.join("scripts").join("ga_ca_ts_bridge.py");
    let tra_dod = state.repo_root.join("eval").join("ca-ts").join("run_phase3_tra_dod.py");

    if dry_run {
        return Ok(json!({
            "dry_run": true,
            "runner_root": runner_root,
            "dispatch_action": dispatch_action,
            "mirror_dir": mirror_dir.display().to_string(),
            "target_score": target_score,
        }));
    }

    // Stage 1: Ping & allowlisted Machine B dispatch.
    let ping = run_python_json(&bridge, &["ping", "--runner-root", runner_root]);
    let mb_live = ping.get("live").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut dispatch_res = json!({"skipped": true, "reason": "machine_b_offline"});
    let mut mb_ok = false;
    if mb_live {
        dispatch_res = run_python_json(
            &bridge,
            &[
                "dispatch",
                "--runner-root",
                runner_root,
                "--action",
                dispatch_action,
                "--args-json",
                dispatch_args,
                "--wait-secs",
                "180",
            ],
        );
        mb_ok = dispatch_res.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    }

    // Stage 2: Objective local TRA verifier (Draw.io + XLSX + VPC placement law).
    let mut dod_args: Vec<&str> = Vec::new();
    if skip_excel_com {
        dod_args.push("--skip-excel-com");
    }
    let dod_res = run_python_json(&tra_dod, &dod_args);
    let dod_passed = dod_res
        .get("all_gates_passed")
        .or_else(|| dod_res.get("ok"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let drawio_score = dod_res
        .get("drawio_score")
        .or_else(|| dod_res.get("summary").and_then(|s| s.get("drawio_score")))
        .and_then(|v| v.as_f64())
        .unwrap_or(if dod_passed { 100.0 } else { 0.0 });
    let xlsx_score = dod_res
        .get("xlsx_score")
        .or_else(|| dod_res.get("summary").and_then(|s| s.get("xlsx_score")))
        .and_then(|v| v.as_f64())
        .unwrap_or(if dod_passed { 100.0 } else { 0.0 });
    let vpc_violations = dod_res
        .get("vpc_placement_violations")
        .or_else(|| dod_res.get("summary").and_then(|s| s.get("vpc_placement_violations")))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let composite = (drawio_score + xlsx_score) / 2.0;

    if let Ok(mem) = MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
        let _ = mem.record_bench_card(&BenchCard {
            id: format!("bc-{}", Uuid::new_v4().simple()),
            asset_kind: "ca-ts".into(),
            asset_name: "ca_ts_tra_composite".into(),
            metric_name: "composite_score".into(),
            score: composite,
            latency_ms: ping.get("age_secs").and_then(|v| v.as_f64()).unwrap_or(-1.0),
            recorded_at: Utc::now().to_rfc3339(),
        });
    }

    let now = Utc::now().timestamp();
    let needs_attention = !mb_ok || !dod_passed || composite < target_score || vpc_violations > 0;
    let status = if needs_attention {
        "needs_evolution"
    } else {
        "verified_pass"
    };
    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        let _ = store.mark_target_run(target_id, now, status, None);
    }

    let mut evolution = Value::Null;
    let mut gate_info = Value::Null;

    // Stage 3: Autonomous mirror evolution (never touches Z:\ca-ts directly) + T gate.
    if needs_attention {
        if let (Some(rel), Some(sc)) = (
            cfg_val.get("evolve_target_rel_path").and_then(|v| v.as_str()),
            cfg_val.get("evolve_scope").and_then(|v| v.as_str()),
        ) {
            let ev_cfg = json!({
                "repo_root": mirror_dir.display().to_string(),
                "target_rel_path": rel,
                "scope": sc,
                "dev_eval_cmd": cfg_val.get("dev_eval_cmd").and_then(|v| v.as_str()).unwrap_or("npm test"),
                "blind_eval_cmd": cfg_val.get("blind_eval_cmd").and_then(|v| v.as_str()).unwrap_or("npm test"),
                "lint_cmd": cfg_val.get("lint_cmd").and_then(|v| v.as_str()).unwrap_or("npx tsc -p tsconfig.json --noEmit"),
                "baseline_dev_score": composite,
                "baseline_blind_pass_rate": if dod_passed { 1.0 } else { 0.0 },
                "allow_apply_promotion": false,
            });
            if let Ok(ev_out) = run_seed_evolve_target(state, target_id, &ev_cfg, false) {
                evolution = ev_out;
            }
        } else {
            let title = if !mb_ok && dod_passed {
                "B 机（IBM-69VX8J4）离线或网盘超时"
            } else if vpc_violations > 0 {
                "ca-ts 架构图检测到 AWS VPC 摆放违规"
            } else {
                "ca-ts 自动巡检发现待处理问题"
            };
            let mb_text = if mb_ok { "B 机已连通且测试通过" } else { "B 机未连上或 Z: 盘读取超时" };
            let rationale = format!(
                "{mb_text}；本机 TRA 验收 Draw.io {drawio_score:.1} 分、Excel {xlsx_score:.1} 分、VPC 违规 {vpc_violations} 处。"
            );
            let impact = "已暂时暂停 ca-ts 自动巡检，不会改动 Z:\\ca-ts。确认情况后点「批准并恢复」即可继续。";
            if let Ok((gate, notified)) = create_gate_and_notify(
                state,
                target_id,
                "ca_ts_alert",
                title,
                &rationale,
                impact,
                json!({"ping": ping, "dispatch_ok": mb_ok, "composite": composite, "vpc_violations": vpc_violations}),
            ) {
                gate_info = json!({"gate_id": gate.id, "telegram_notified": notified});
            }
        }
    }

    let _ledger_guard = state.ledger_lock.lock();
    if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
        let _ = rec.append(
            target_id,
            "autonomy_ca_ts_cycle",
            "autonomy_evolve",
            json!({
                "mb_live": mb_live,
                "mb_ok": mb_ok,
                "dispatch_action": dispatch_action,
                "dod_passed": dod_passed,
                "drawio_score": drawio_score,
                "xlsx_score": xlsx_score,
                "composite": composite,
                "vpc_violations": vpc_violations,
                "status": status,
            }),
        );
    }

    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        let _ = store.upsert_task_state_card(&TaskStateCard {
            task_id: target_id.to_string(),
            goal: "ca-ts autonomous director cycle".into(),
            constraints_json: "[\"zero_deletion\",\"local_4090_eval\",\"t_gate_before_z_drive\"]".into(),
            completed_steps_json: serde_json::to_string(&[format!("ping:live={mb_live}"), format!("dod:passed={dod_passed}")]).unwrap_or_default(),
            active_decisions_json: serde_json::to_string(&[status]).unwrap_or_default(),
            refuted_hypotheses_json: "[]".into(),
            blockers_json: if mb_ok { "[]".into() } else { "[\"machine_b_offline_or_failed\"]".into() },
            acceptance_criteria_json: "[\"composite_100\",\"vpc_violations_0\",\"machine_b_ok\"]".into(),
            revision: 0,
            updated_at: String::new(),
        });
    }

    let delegation = DelegationSummary {
        worker_id: target_id.to_string(),
        conclusions: vec![format!("status={status} mb_live={mb_live} dod_passed={dod_passed}")],
        structured_metrics: json!({"composite": composite, "drawio_score": drawio_score, "xlsx_score": xlsx_score, "vpc_violations": vpc_violations}),
        evidence_refs: vec![mirror_dir.display().to_string()],
        risks: if needs_attention { vec!["requires_owner_review_or_machine_b".into()] } else { Vec::new() },
        pending_t_decisions: gate_info.get("gate_id").and_then(|v| v.as_str()).map(|s| vec![s.to_string()]).unwrap_or_default(),
    };

    Ok(json!({
        "ok": !needs_attention,
        "status": status,
        "machine_b": { "live": mb_live, "dispatch_ok": mb_ok, "action": dispatch_action, "detail": dispatch_res },
        "verifier": { "ok": dod_passed, "drawio_score": drawio_score, "xlsx_score": xlsx_score, "composite": composite, "vpc_violations": vpc_violations },
        "evolution": evolution,
        "gate": gate_info,
        "delegation_summary": delegation,
    }))
}

/// Execute follow-up action when an owner approves a `T` decision gate.
/// Uses NOCA HMAC-SHA256 approval token binding + nonce anti-replay for patch application.
pub fn execute_approved_gate_action(state: &ControlState, gate: &DecisionGate) -> Value {
    let payload: Value = serde_json::from_str(&gate.payload_json).unwrap_or_else(|_| json!({}));
    match gate.category.as_str() {
        "promote_patch" => {
            let patch_path = payload.get("promoted_patch").and_then(|v| v.as_str());
            let expected_sha = payload.get("patch_sha256").and_then(|v| v.as_str()).unwrap_or("");
            let target_repo = payload
                .get("target_repo")
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
                .unwrap_or_else(|| state.repo_root.clone());
            let dry_apply = payload.get("dry_run_apply").and_then(|v| v.as_bool()).unwrap_or(false);
            let Some(p) = patch_path.filter(|s| Path::new(s).is_file()) else {
                return json!({"executed": false, "reason": "patch_file_missing"});
            };
            let live_sha = match compute_file_sha256(Path::new(p)) {
                Ok(h) => h,
                Err(e) => return json!({"executed": false, "reason": format!("hash_failed: {e}")}),
            };
            let secret = load_or_create_approval_hmac_key(&state.data_dir);
            let now = Utc::now().timestamp();
            let nonce = format!("n-{}", Uuid::new_v4().simple());
            let token: ApprovalToken = mint_approval_token(&secret, &expected_sha, &nonce, now + 600);
            if !expected_sha.is_empty() {
                if let Err(err) = verify_approval_token(&secret, &token, &live_sha, now) {
                    return json!({"executed": false, "reason": format!("noca_binding_rejected: {err}")});
                }
            }
            if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
                if matches!(store.record_consumed_nonce(&nonce, &gate.id), Ok(false)) {
                    return json!({"executed": false, "reason": "noca_nonce_replayed"});
                }
            }
            let check = Command::new("git")
                .current_dir(&target_repo)
                .args(["apply", "--check", p])
                .output();
            let check_ok = check.as_ref().map(|o| o.status.success()).unwrap_or(false);
            if !check_ok {
                return json!({"executed": false, "reason": "git_apply_check_failed"});
            }
            if dry_apply {
                return json!({"executed": true, "mode": "dry_run_check_passed", "noca_verified": !expected_sha.is_empty(), "patch": p});
            }
            let apply = Command::new("git")
                .current_dir(&target_repo)
                .args(["apply", p])
                .output();
            let applied = apply.as_ref().map(|o| o.status.success()).unwrap_or(false);
            json!({"executed": applied, "mode": "git_apply", "noca_verified": !expected_sha.is_empty(), "patch": p})
        }
        "ca_ts_sync_to_z" => {
            let mirror = payload
                .get("mirror_dir")
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
                .unwrap_or_else(|| state.data_dir.join("workspaces").join("ca-ts"));
            let status_out = Command::new("git")
                .current_dir(&mirror)
                .args(["status", "--short"])
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_default();
            json!({"executed": true, "mode": "sync_approved_ready", "mirror_clean": status_out.is_empty()})
        }
        _ => json!({"executed": false, "reason": "no_automated_action_for_category"}),
    }
}

fn run_python_json(script: &Path, args: &[&str]) -> Value {
    let output = Command::new("python").arg(script).args(args).output();
    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let trimmed = stdout.trim();
            if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
                return v;
            }
            // Fallback: try parsing the final JSON object block printed by the script.
            if let Some(pos) = trimmed.rfind("\n{") {
                if let Ok(v) = serde_json::from_str::<Value>(&trimmed[pos + 1..]) {
                    return v;
                }
            }
            json!({
                "ok": out.status.success(),
                "exit_code": out.status.code(),
                "stdout_tail": trimmed.chars().rev().take(240).collect::<String>().chars().rev().collect::<String>(),
                "stderr_tail": String::from_utf8_lossy(&out.stderr).chars().rev().take(240).collect::<String>().chars().rev().collect::<String>(),
            })
        }
        Err(e) => json!({"ok": false, "error": e.to_string()}),
    }
}
