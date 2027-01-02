//! Multi-step Task Execution Center (v1.7.0) supporting strictly two external
//! execution workers (`hermes` and `agy`) plus the local RTX 4090 confidential lane
//! (`local-4090`).

use crate::autonomy::notify_owner_via_gateway;
use crate::ipc::ControlState;
use crate::mission_quality::{
    audit_mission_deliverables, build_mission_notify_payload, build_mode_instruction,
    diff_snapshots, list_live_workspace_files, read_mission_audit, read_mission_meta_v211,
    run_mission_critic_review, select_worker_for_mission, snapshot_dir, write_mission_audit,
    write_mission_meta_v211,
};
use crate::mission_recipes::verify_expected_artifacts;
use crate::mission_workers::{
    resolve_agy_bin, resolve_hermes_bin, run_agy_worker, run_hermes_refusal_fallback,
    run_hermes_worker, run_local_4090_refusal_fallback, run_local_4090_worker,
    strip_ansi,
};
use crate::mission_workspace::{
    build_readonly_memory_brief, capture_worktree_diff_summary, prepare_mission_workspace,
    resolve_reference_workspaces,
};
use chrono::Utc;
use ga_core::constitution::{ActionRequest, ActionVerdict, ConstitutionGate};
use ga_core::durable::{DurableStore, MissionRunRecord, TaskStateCard};
use ga_core::ledger::FlightRecorder;
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Instant;

const MAX_CONCURRENT_MISSIONS: usize = 2;
const DEFAULT_MAX_TURNS: i64 = 20;
const DEFAULT_TIMEOUT_SECS: i64 = 300;
const MAX_OUTPUT_CHARS: usize = 3_500;

struct ActiveMissionState {
    cancel: Arc<AtomicBool>,
    started: Instant,
    phase: Mutex<String>,
    workdir: PathBuf,
    reference_aliases: Vec<String>,
}

fn active_missions() -> &'static Mutex<HashMap<String, Arc<ActiveMissionState>>> {
    static REG: OnceLock<Mutex<HashMap<String, Arc<ActiveMissionState>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

fn set_mission_phase(id: &str, phase: &str) {
    if let Ok(reg) = active_missions().lock() {
        if let Some(st) = reg.get(id) {
            if let Ok(mut p) = st.phase.lock() {
                *p = phase.to_string();
            }
        }
    }
}

fn new_mission_id() -> String {
    let mut buf = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut buf);
    format!("msn-{}", hex::encode(buf))
}

fn is_stub_reply(status: &str, artifacts_empty: bool, summary_raw: &str) -> bool {
    if status != "completed" || !artifacts_empty {
        return false;
    }
    let trimmed = summary_raw.trim();
    let stub_lc = trimmed.to_ascii_lowercase();
    if stub_lc.contains("agy: no output produced") {
        return true;
    }
    if trimmed.chars().count() > 220 {
        return false;
    }
    stub_lc.contains("i am ready. please provide a task")
        || stub_lc.contains("i am ready. how can i help")
        || stub_lc.contains("i am ready to assist")
        || stub_lc.contains("please provide your request")
        || stub_lc.contains("how can i help")
        || stub_lc.contains("what would you like to work on")
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= max_chars {
            out.push_str("...");
            break;
        }
        out.push(ch);
    }
    out
}

/// Pure deterministic worker routing across strictly `hermes`, `agy`, and `local-4090`.
pub fn select_worker(requested: &str, prompt: &str) -> &'static str {
    let trimmed = prompt.trim();
    let lc = trimmed.to_ascii_lowercase();
    if trimmed.starts_with("纯本地:") || trimmed.starts_with("纯本地：") || lc.starts_with("local:") {
        return "local-4090";
    }
    match requested.trim().to_ascii_lowercase().as_str() {
        "hermes" => "hermes",
        "agy" => "agy",
        "local-4090" | "local" => "local-4090",
        _ => {
            const AGY_HINTS: &[&str] = &[
                "code", "coding", "refactor", "bug", "compile", "cargo", "pytest",
                "unit test", "rust", "python", "golang", "typescript", "patch",
                "xagent", "report", "brief",
                "代码", "重构", "修复", "报错", "编译", "单元测试", "脚本", "实现功能",
                "笔记", "简报", "调研",
            ];
            if AGY_HINTS.iter().any(|h| lc.contains(h) || trimmed.contains(h)) {
                "agy"
            } else {
                "hermes"
            }
        }
    }
}

/// Fail-closed constitutional validation before any worker process is launched.
pub fn validate_mission_constitution(prompt: &str) -> Result<(), String> {
    let trimmed = prompt.trim();
    if trimmed.is_empty() {
        return Err("empty mission prompt".into());
    }
    let gate = ConstitutionGate;
    let req = ActionRequest {
        kind: "exec_worktree".into(),
        target: "mission_workspace".into(),
        command_line: Some(trimmed.to_string()),
        domain: None,
        payload_bytes: None,
        tainted: false,
        approval_token: None,
        now_unix: Utc::now().timestamp(),
    };
    if let ActionVerdict::Block(rule, reason) = gate.evaluate(&req, None) {
        return Err(format!("constitution blocked ({rule:?}): {reason}"));
    }

    let lc = trimmed.to_ascii_lowercase();
    const EXTRA_BLOCKED_PATTERNS: &[&str] = &[
        "rm -rf", "rm -fr", "remove-item -recurse", "del /f /s", "rmdir /s",
        "format c:", "format d:", "drop table", "truncate table",
        "transfer $", "wire money", "checkout cart", "send email to",
        "转账", "付款", "支付", "汇款",
        "control.token", ".ga-data/vault", ".ga-data\\vault",
        "c:\\windows\\system32", "c:/windows/system32",
    ];
    for pat in EXTRA_BLOCKED_PATTERNS {
        if lc.contains(pat) {
            return Err(format!("mission blocked by safety policy: matched '{pat}'"));
        }
    }
    Ok(())
}

fn validate_custom_workdir(raw: &str, data_dir: &Path) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw.trim());
    if !p.is_dir() {
        return Err(format!("workdir does not exist: {}", p.display()));
    }
    let canon = fs::canonicalize(&p).unwrap_or(p.clone());
    let lc = canon.to_string_lossy().to_ascii_lowercase();
    let blocked_substrs = ["\\eval\\", "/eval/", "\\windows\\", "/windows/", "\\system32"];
    if blocked_substrs.iter().any(|s| lc.contains(s)) || lc.ends_with("\\eval") || lc.ends_with("/eval") {
        return Err("custom workdir points to a protected directory".into());
    }
    let data_canon = fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_path_buf());
    let missions_canon = data_canon.join("missions");
    if canon.starts_with(&data_canon) && !canon.starts_with(&missions_canon) {
        return Err("custom workdir cannot target daemon internal .ga-data directory".into());
    }
    Ok(canon)
}

pub(crate) fn snapshot_dir_count(root: &Path) -> usize {
    snapshot_dir(root).len()
}

pub fn mission_record_to_json(rec: &MissionRunRecord) -> Value {
    let artifacts: Value = serde_json::from_str(&rec.artifacts_json).unwrap_or_else(|_| json!([]));
    json!({
        "id": rec.id,
        "prompt": rec.prompt,
        "worker": rec.worker,
        "requested_worker": rec.requested_worker,
        "status": rec.status,
        "workdir": rec.workdir,
        "source": rec.source,
        "max_turns": rec.max_turns,
        "timeout_secs": rec.timeout_secs,
        "exit_code": rec.exit_code,
        "output_summary": rec.output_summary,
        "error_message": rec.error_message,
        "artifacts": artifacts,
        "created_at": rec.created_at,
        "started_at": rec.started_at,
        "finished_at": rec.finished_at,
        "duration_ms": rec.duration_ms,
    })
}

pub fn build_missions_overview(state: &ControlState, limit: usize) -> Value {
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).ok();
    let runs = store.as_ref().and_then(|s| s.list_mission_runs(limit).ok()).unwrap_or_default();
    let active_count = active_missions().lock().map(|m| m.len()).unwrap_or(0);
    let hermes_path = resolve_hermes_bin();
    let agy_path = resolve_agy_bin();
    json!({
        "active_count": active_count,
        "max_concurrent": MAX_CONCURRENT_MISSIONS,
        "workers": {
            "hermes": {
                "available": hermes_path.is_some(),
                "path": hermes_path.map(|p| p.display().to_string()),
                "role": "general_tool_worker",
            },
            "agy": {
                "available": agy_path.is_some(),
                "path": agy_path.map(|p| p.display().to_string()),
                "role": "coding_and_repo_worker",
            },
            "local-4090": {
                "available": true,
                "role": "offline_confidential_lane",
            }
        },
        "missions": runs.iter().map(mission_record_to_json).collect::<Vec<_>>(),
    })
}

pub fn get_mission_detail(state: &ControlState, id: &str) -> Option<Value> {
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).ok()?;
    let rec = store.get_mission_run(id).ok()??;
    let mut val = mission_record_to_json(&rec);
    let mdir = state.data_dir.join("missions").join(id);
    let live = active_missions().lock().ok().and_then(|m| m.get(id).cloned());
    if let Some(obj) = val.as_object_mut() {
        if let Ok(Some((alias, diff, parent, mem_chars, exp_json, contract_ok))) = store.get_mission_meta(id) {
            obj.insert("workspace_alias".into(), json!(alias));
            obj.insert("diff_summary".into(), json!(diff));
            obj.insert("parent_mission_id".into(), json!(parent));
            obj.insert("memory_brief_chars".into(), json!(mem_chars));
            obj.insert("expected_artifacts".into(), serde_json::from_str(&exp_json).unwrap_or_else(|_| json!([])));
            obj.insert("contract_ok".into(), json!(contract_ok));
        }
        if let Some(meta) = read_mission_meta_v211(&mdir) {
            if let Some(refs) = meta.get("reference_workspaces") { obj.insert("reference_workspaces".into(), refs.clone()); }
            if let Some(rev) = meta.get("review_enabled") { obj.insert("review_enabled".into(), rev.clone()); }
        }
        if let Some(audit_val) = read_mission_audit(&mdir) {
            if let Some(qa) = audit_val.get("quality_audit") { obj.insert("quality_audit".into(), qa.clone()); }
            if let Some(cr) = audit_val.get("critic_review") { obj.insert("critic_review".into(), cr.clone()); }
        }
        if let Some(st) = live {
            let phase = st.phase.lock().map(|p| p.clone()).unwrap_or_else(|_| "running".into());
            obj.insert("live_elapsed_ms".into(), json!(st.started.elapsed().as_millis() as i64));
            obj.insert("live_phase".into(), json!(phase));
            obj.insert("live_workspace_files".into(), json!(list_live_workspace_files(&st.workdir, 20)));
            obj.insert("reference_workspaces".into(), json!(st.reference_aliases));
        }
    }
    Some(val)
}

pub fn cancel_mission(state: &ControlState, id: &str) -> Result<Value, String> {
    let target = id.trim();
    if target.is_empty() {
        return Err("mission id required".into());
    }
    if let Ok(reg) = active_missions().lock() {
        if let Some(entry) = reg.get(target) {
            entry.cancel.store(true, Ordering::SeqCst);
            return Ok(json!({"id": target, "cancelling": true}));
        }
    }
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    if let Some(rec) = store.get_mission_run(target).map_err(|e| e.to_string())? {
        return Ok(json!({"id": target, "cancelling": false, "status": rec.status}));
    }
    Err(format!("mission not found: {target}"))
}

pub fn start_mission(state: &Arc<ControlState>, payload: &Value) -> Result<Value, (u16, String)> {
    if state.halted.load(Ordering::SeqCst) {
        return Err((409, "daemon is halted; send /resume before starting missions".into()));
    }
    let prompt = payload.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if let Err(reason) = validate_mission_constitution(&prompt) {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append("mission-gate", "mission_blocked", "mission_runner",
                json!({"reason": reason, "prompt_preview": truncate_chars(&prompt, 120)}));
        }
        return Err((403, reason));
    }

    let requested_worker = payload.get("worker").and_then(|v| v.as_str()).unwrap_or("auto").trim().to_string();
    let source = payload.get("source").and_then(|v| v.as_str()).unwrap_or("api").trim().to_string();
    let max_turns = payload.get("max_turns").and_then(|v| v.as_i64()).unwrap_or(DEFAULT_MAX_TURNS).clamp(1, 30);
    let timeout_secs = payload.get("timeout_secs").and_then(|v| v.as_i64()).unwrap_or(DEFAULT_TIMEOUT_SECS).clamp(15, 1800);
    let effort = payload.get("effort").and_then(|v| v.as_str()).unwrap_or("medium").to_string();
    let review_enabled = payload.get("review").and_then(|v| v.as_bool()).unwrap_or(false);
    let raw_refs: Vec<String> = payload.get("reference_workspaces").and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
        .unwrap_or_default();
    let resolved_refs = resolve_reference_workspaces(&state.data_dir, &state.repo_root, &raw_refs).map_err(|e| (403, e))?;
    let ref_aliases: Vec<String> = resolved_refs.iter().map(|(a, _)| a.clone()).collect();
    let expected_count = payload.get("expected_artifacts").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
    let worker = select_worker_for_mission(&requested_worker, &prompt, &effort, !ref_aliases.is_empty(), expected_count);

    let mission_id = new_mission_id();
    let ws_alias_raw = payload
        .get("workspace_alias")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let prepared = if let Some(raw_wd) = payload.get("workdir").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        let wd = validate_custom_workdir(raw_wd, &state.data_dir).map_err(|e| (403, e))?;
        fs::create_dir_all(&wd).map_err(|e| (500, format!("create workdir failed: {e}")))?;
        crate::mission_workspace::PreparedWorkspace {
            workdir: wd,
            mode: "custom".into(),
            alias: String::new(),
            source_root: None,
        }
    } else {
        prepare_mission_workspace(&state.data_dir, &state.repo_root, &mission_id, ws_alias_raw)
            .map_err(|e| (403, e))?
    };
    let workdir = prepared.workdir.clone();
    let inject_memory = payload.get("inject_memory").and_then(|v| v.as_bool()).unwrap_or(true);
    let memory_brief = if inject_memory && worker != "local-4090" {
        build_readonly_memory_brief(&state.data_dir, &prompt)
    } else {
        String::new()
    };
    let mem_chars = memory_brief.chars().count() as i64;
    let mut extra_read_dirs: Vec<PathBuf> = Vec::new();
    if let Some(src) = prepared.source_root.clone() { extra_read_dirs.push(src); }
    for (_, p) in resolved_refs { if !extra_read_dirs.contains(&p) { extra_read_dirs.push(p); } }
    let mode_instruction = build_mode_instruction(&prepared.mode, &extra_read_dirs);
    let worker_prompt = if memory_brief.trim().is_empty() {
        format!("{prompt}\n\n{mode_instruction}")
    } else {
        format!(
            "{prompt}\n\n{mode_instruction}\n\nBackground context (reference only):\n{}",
            memory_brief.trim()
        )
    };
    let parent_id = payload.get("parent_mission_id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let auto_deliver = payload.get("auto_deliver_artifacts").and_then(|v| v.as_bool()).unwrap_or(false);
    let expected_artifacts_json = payload
        .get("expected_artifacts")
        .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "[]".into()))
        .unwrap_or_else(|| "[]".into());
    let ws_alias_label = prepared.alias.clone();
    let ws_mode_label = prepared.mode.clone();
    let mission_base_dir = state.data_dir.join("missions").join(&mission_id);
    write_mission_meta_v211(&mission_base_dir, &ref_aliases, review_enabled);

    let cancel_flag = Arc::new(AtomicBool::new(false));
    let active_state = Arc::new(ActiveMissionState {
        cancel: Arc::clone(&cancel_flag),
        started: Instant::now(),
        phase: Mutex::new(format!("executing:{worker}")),
        workdir: workdir.clone(),
        reference_aliases: ref_aliases.clone(),
    });
    {
        let mut reg = active_missions().lock().map_err(|_| (500, "mission registry poisoned".to_string()))?;
        if reg.len() >= MAX_CONCURRENT_MISSIONS {
            return Err((429, format!("max {MAX_CONCURRENT_MISSIONS} concurrent missions reached")));
        }
        reg.insert(mission_id.clone(), active_state);
    }

    let now = Utc::now().to_rfc3339();
    let rec = MissionRunRecord {
        id: mission_id.clone(),
        prompt: prompt.clone(),
        worker: worker.to_string(),
        requested_worker: requested_worker.clone(),
        status: "running".into(),
        workdir: workdir.display().to_string(),
        source,
        max_turns,
        timeout_secs,
        exit_code: None,
        output_summary: String::new(),
        error_message: String::new(),
        artifacts_json: "[]".into(),
        created_at: now.clone(),
        started_at: now,
        finished_at: None,
        duration_ms: 0,
    };

    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        if let Err(e) = store.create_mission_run(&rec) {
            if let Ok(mut reg) = active_missions().lock() { reg.remove(&mission_id); }
            return Err((500, e.to_string()));
        }
        let _ = store.upsert_mission_meta(&mission_id, &ws_alias_label, "", &parent_id, mem_chars, &expected_artifacts_json, true);
        let _ = store.upsert_task_state_card(&TaskStateCard {
            task_id: mission_id.clone(),
            goal: truncate_chars(&prompt, 240),
            constraints_json: json!([format!("worker={worker}"), "constitution=fail_closed"]).to_string(),
            completed_steps_json: json!([]).to_string(),
            active_decisions_json: json!([format!("running via {worker}")]).to_string(),
            refuted_hypotheses_json: json!([]).to_string(),
            blockers_json: json!([]).to_string(),
            acceptance_criteria_json: json!(["exit_code=0", "artifacts_sha256_verified"]).to_string(),
            revision: 1,
            updated_at: Utc::now().to_rfc3339(),
        });
    }
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
            let _ = lr.append(&mission_id, "mission_started", "mission_runner",
                json!({"worker": worker, "requested": requested_worker, "workdir": workdir.display().to_string()}));
        }
    }

    let st = Arc::clone(state);
    let mid = mission_id.clone();
    let wd = workdir.clone();
    let w_name = worker.to_string();
    let ws_alias_resp = ws_alias_label.clone();
    let ws_mode_resp = ws_mode_label.clone();
    let ref_aliases_resp = ref_aliases;
    let prompt_for_critic = prompt.clone();
    thread::spawn(move || {
        let started = Instant::now();
        let before = snapshot_dir(&wd);
        let finished_flag = Arc::new(AtomicBool::new(false));
        let hb_handle = crate::mission_ux::spawn_progress_heartbeat(
            mid.clone(),
            w_name.clone(),
            ws_alias_label.clone(),
            wd.clone(),
            before.len(),
            st.autonomy_cfg.gateway_notify_url.clone(),
            st.control_token.clone(),
            Arc::clone(&finished_flag),
            Arc::clone(&cancel_flag),
            Arc::clone(&st),
        );
        let mut outcome = match w_name.as_str() {
            "hermes" => run_hermes_worker(&worker_prompt, &wd, &ws_mode_label, max_turns, timeout_secs, &cancel_flag, &st.halted),
            "agy" => run_agy_worker(&worker_prompt, &wd, &extra_read_dirs, &ws_mode_label, &effort, timeout_secs, &cancel_flag, &st.halted),
            _ => run_local_4090_worker(&worker_prompt, timeout_secs),
        };
        if w_name == "agy" && !cancel_flag.load(Ordering::SeqCst) && !st.halted.load(Ordering::SeqCst) {
            if let Some(reason) = crate::mission_workers::should_fallback_agy_mission(&outcome) {
                {
                    let _lg = st.ledger_lock.lock();
                    if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                        let _ = lr.append(&mid, "mission_refusal_local_fallback", "mission_runner", json!({"reason": reason}));
                    }
                }
                let fb = if crate::mission_workers::resolve_hermes_bin().is_some() {
                    run_hermes_refusal_fallback(&worker_prompt, &wd, &ws_mode_label, max_turns, timeout_secs, &cancel_flag, &st.halted)
                } else {
                    run_local_4090_refusal_fallback(&worker_prompt, timeout_secs)
                };
                if fb.status == "completed" {
                    outcome = fb;
                    outcome.stdout = format!("[Online refusal ({reason}), auto-switched to local 4090]\n{}", outcome.stdout);
                }
            }
        }
        finished_flag.store(true, Ordering::SeqCst);
        let _ = hb_handle.join();
        let duration_ms = started.elapsed().as_millis() as i64;
        let artifacts = diff_snapshots(&before, &snapshot_dir(&wd));
        let artifacts_json = serde_json::to_string(&artifacts).unwrap_or_else(|_| "[]".into());
        let diff_summary = if ws_mode_label == "worktree" {
            capture_worktree_diff_summary(&wd, &mission_base_dir)
        } else {
            String::new()
        };
        let (contract_ok, missing_expected) = verify_expected_artifacts(&wd, &expected_artifacts_json);
        let summary_raw = if !outcome.stdout.trim().is_empty() {
            strip_ansi(&outcome.stdout).trim().to_string()
        } else if !outcome.stderr.trim().is_empty() {
            strip_ansi(&outcome.stderr).trim().to_string()
        } else {
            strip_ansi(&outcome.error).trim().to_string()
        };
        let summary = truncate_chars(&summary_raw, MAX_OUTPUT_CHARS);
        set_mission_phase(&mid, "auditing_deliverables");
        let audit = audit_mission_deliverables(&wd, &artifacts, &extra_read_dirs);
        let mut critic_review: Option<Value> = None;
        let is_stub_failure = is_stub_reply(outcome.status, artifacts.is_empty(), &summary_raw);
        let err_msg = if !missing_expected.is_empty() {
            format!("missing expected artifacts: {}", missing_expected.join(", "))
        } else if !audit.passed {
            format!("deliverable audit failed: {}", audit.blocking_reasons.join("; "))
        } else if is_stub_failure {
            "worker returned stub/permission-denied message without executing task".into()
        } else {
            truncate_chars(strip_ansi(&outcome.error).trim(), 400)
        };
        let final_status = if outcome.status == "completed" && (!contract_ok || !audit.passed || is_stub_failure) {
            "failed"
        } else {
            outcome.status
        };
        if review_enabled && final_status == "completed" && !artifacts.is_empty() && !cancel_flag.load(Ordering::SeqCst) && !st.halted.load(Ordering::SeqCst) {
            set_mission_phase(&mid, "critic_review");
            critic_review = run_mission_critic_review(&wd, &mission_base_dir, &prompt_for_critic, &artifacts, &extra_read_dirs, &cancel_flag, &st.halted);
            if let Some(ref cr) = critic_review {
                let _lg = st.ledger_lock.lock();
                if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                    let _ = lr.append(&mid, "mission_reviewed", "mission_runner", json!({"status": cr["status"], "duration_ms": cr["duration_ms"]}));
                }
            }
        }
        set_mission_phase(&mid, "finalizing");
        write_mission_audit(&mission_base_dir, &audit, critic_review.as_ref());
        let completed_steps = json!([
            format!("executed:{w_name}"),
            format!("audited:{}", if audit.passed { "pass" } else { "fail" }),
            format!("critic_review:{}", critic_review.as_ref().and_then(|c| c.get("status")).and_then(|v| v.as_str()).unwrap_or("skipped")),
        ]);

        let assumptions = crate::decision_boundary::parse_assumptions_file(&wd);
        let assumptions_json = serde_json::to_string(&assumptions).unwrap_or_else(|_| "[]".into());
        let assumptions_line = crate::decision_boundary::format_assumptions_summary(&assumptions);
        if let Ok(store) = DurableStore::open(&st.data_dir.join("control.sqlite")) {
            let _ = store.finish_mission_run(&mid, final_status, outcome.exit_code, &summary, &err_msg, &artifacts_json, duration_ms);
            let _ = store.upsert_mission_meta(&mid, &ws_alias_label, &diff_summary, &parent_id, mem_chars, &expected_artifacts_json, contract_ok && audit.passed);
            let _ = store.upsert_task_state_card(&TaskStateCard {
                task_id: mid.clone(),
                goal: truncate_chars(&prompt, 240),
                constraints_json: json!([format!("worker={w_name}"), format!("workspace={ws_alias_label}"), "constitution=fail_closed"]).to_string(),
                completed_steps_json: completed_steps.to_string(),
                active_decisions_json: assumptions_json,
                refuted_hypotheses_json: json!([]).to_string(),
                blockers_json: if final_status == "completed" { json!([]).to_string() } else { json!([err_msg.clone()]).to_string() },
                acceptance_criteria_json: json!(["exit_code=0", "artifacts_sha256_verified"]).to_string(),
                revision: 2,
                updated_at: Utc::now().to_rfc3339(),
            });
        }
        if let Ok(mut reg) = active_missions().lock() { reg.remove(&mid); }
        {
            let _lg = st.ledger_lock.lock();
            if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                let _ = lr.append(&mid, "mission_finished", "mission_runner", json!({
                    "worker": w_name, "status": final_status, "exit_code": outcome.exit_code,
                    "duration_ms": duration_ms, "artifacts_count": artifacts.len(),
                }));
            }
        }
        let preview = truncate_chars(&summary, 280);
        let critic_st = critic_review.as_ref().and_then(|c| c.get("status")).and_then(|v| v.as_str());
        let (notify_text, rows) = build_mission_notify_payload(
            &mid, &w_name, &ws_alias_label, &ws_mode_label, final_status, duration_ms,
            &artifacts, &diff_summary, &preview, &assumptions_line, audit.passed, critic_st,
        );
        let _ = notify_owner_via_gateway(&st.autonomy_cfg.gateway_notify_url, &notify_text, Some(&st.control_token), Some(rows));
        if auto_deliver && final_status == "completed" && !artifacts.is_empty() {
            for art in artifacts.iter().take(3) {
                if let Some(rel) = art.get("path").and_then(|v| v.as_str()) {
                    if let Ok(info) = crate::mission_workspace::validate_artifact_for_telegram(&wd, rel) {
                        if let Some(abs) = info.get("abs_path").and_then(|v| v.as_str()) {
                            let _ = crate::autonomy_gates::deliver_file_via_gateway(
                                &st.autonomy_cfg.gateway_notify_url,
                                abs,
                                &format!("{mid} · {rel}"),
                                Some(&st.control_token),
                            );
                        }
                    }
                }
            }
        }
    });

    Ok(json!({
        "accepted": true,
        "mission": mission_record_to_json(&rec),
        "workspace_alias": ws_alias_resp,
        "workspace_mode": ws_mode_resp,
        "reference_workspaces": ref_aliases_resp,
        "review_enabled": review_enabled,
        "memory_brief_chars": mem_chars,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_only_hermes_agy_or_local_4090() {
        assert_eq!(select_worker("auto", "纯本地: 总结机密备忘录"), "local-4090");
        assert_eq!(select_worker("hermes", "fix rust compiler error"), "hermes");
        assert_eq!(select_worker("agy", "写一份旅行计划"), "agy");
        assert_eq!(select_worker("auto", "请重构这个 Rust 函数并跑单元测试"), "agy");
        assert_eq!(select_worker("auto", "整理本周要做的三件家务"), "hermes");
    }

    #[test]
    fn blocks_destructive_and_finance_prompts_fail_closed() {
        assert!(validate_mission_constitution("rm -rf /tmp/foo").is_err());
        assert!(validate_mission_constitution("transfer $500 to bob").is_err());
        assert!(validate_mission_constitution("read .ga-data/control.token").is_err());
        assert!(validate_mission_constitution("   ").is_err());
        assert!(validate_mission_constitution("Write hello.txt with 'hi'").is_ok());
    }

    #[test]
    fn snapshots_and_diffs_artifacts_with_sha256() {
        let dir = std::env::temp_dir().join(format!("ga-msn-snap-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let before = snapshot_dir(&dir);
        fs::write(dir.join("hello.txt"), "hello world").unwrap();
        let diff = diff_snapshots(&before, &snapshot_dir(&dir));
        assert_eq!(diff.len(), 1);
        assert_eq!(diff[0]["path"], "hello.txt");
        assert_eq!(diff[0]["change"], "created");
        assert_eq!(diff[0]["size_bytes"], 11);
        assert_eq!(diff[0]["sha256"].as_str().unwrap().len(), 64);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_stub_and_permission_denied_replies() {
        assert!(is_stub_reply("completed", true, "How can I help you today?"));
        assert!(is_stub_reply("completed", true, "What would you like to work on?"));
        assert!(is_stub_reply("completed", true, "I am ready. Please provide a task or question."));
        assert!(is_stub_reply("completed", true, "I am ready to assist. Please provide your request."));
        assert!(is_stub_reply("completed", true, "agy: no output produced — permission denied"));
        assert!(!is_stub_reply("completed", false, "How can I help you today?"));
        assert!(!is_stub_reply("completed", true, "已完成 RAG 评测简报，关键指标包括忠实度与召回率。"));
        let long_summary = format!("Added stub detection (e.g., \"How can I help?\") and verified changes. {}", "x".repeat(200));
        assert!(!is_stub_reply("completed", true, &long_summary));
    }
}
