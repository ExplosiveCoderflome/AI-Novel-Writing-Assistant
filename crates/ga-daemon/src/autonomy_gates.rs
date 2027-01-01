//! Telegram `T` decision gate lifecycle, owner notifications, and autonomy status builder.

use crate::autonomy::{is_quiet_hours, now_unix};
use crate::ipc::ControlState;
use ga_core::durable::{DecisionGate, DurableStore};
use ga_core::ledger::FlightRecorder;
use ga_core::memory::MemoryStore;
use serde_json::{json, Value};
use std::path::Path;
use std::process::Command;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

pub(crate) fn ping_machine_b(bridge_script: &Path, runner_root: &str) -> Value {
    let mut cmd = Command::new("python");
    crate::no_window(&mut cmd);
    let output = cmd
        .arg(bridge_script)
        .args(["ping", "--runner-root", runner_root])
        .output();
    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            serde_json::from_str::<Value>(stdout.trim()).unwrap_or_else(|_| {
                json!({
                    "live": false,
                    "exit_code": out.status.code(),
                    "reason": "non_json_output",
                })
            })
        }
        Err(e) => json!({"live": false, "reason": e.to_string()}),
    }
}

/// Create a deduplicated plain-Chinese `T` decision gate with 1-tap Telegram inline buttons.
pub fn create_gate_and_notify(
    state: &ControlState,
    target_id: &str,
    category: &str,
    title: &str,
    rationale: &str,
    impact: &str,
    payload: Value,
) -> Result<(DecisionGate, bool), String> {
    let store =
        DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let pending = store
        .list_decision_gates(Some("pending"))
        .map_err(|e| e.to_string())?;
    if let Some(existing) = pending
        .into_iter()
        .find(|g| g.target_id == target_id && g.category == category)
    {
        return Ok((existing, false));
    }

    let gate = store
        .create_decision_gate(
            target_id,
            category,
            title,
            rationale,
            impact,
            &payload.to_string(),
        )
        .map_err(|e| e.to_string())?;

    let is_emergency = category == "security_emergency";
    let defer_for_quiet = !is_emergency && is_quiet_hours(23, 8);
    let _ = store.mark_target_run(target_id, now_unix(), "awaiting_gate", Some(&gate.id));
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &gate.id,
                "t_gate_created",
                "autonomy",
                json!({
                    "target_id": target_id,
                    "category": category,
                    "title": title,
                    "telegram_deferred_quiet_hours": defer_for_quiet,
                }),
            );
        }
    }

    if defer_for_quiet {
        return Ok((gate, false));
    }

    let severity = payload
        .get("severity")
        .and_then(|v| v.as_str())
        .unwrap_or("S2");
    let mut custom_buttons: Option<Value> = None;
    if let Some(opts_val) = payload.get("options") {
        let parsed_opts: Vec<crate::decision_boundary::DecisionOption> =
            serde_json::from_value(opts_val.clone())
                .map_err(|e| format!("invalid decision options payload: {e}"))?;
        crate::decision_boundary::validate_decision_options(&parsed_opts, severity)?;
        let mut opt_row = Vec::new();
        for opt in &parsed_opts {
            opt_row.push(json!({
                "text": format!("选{}: {}", opt.key, opt.label),
                "callback_data": format!("gate:opt:{}:{}", gate.id, opt.key),
            }));
        }
        let mut second_row = Vec::new();
        if !severity.eq_ignore_ascii_case("S3") {
            let first_key = &parsed_opts[0].key;
            second_row.push(json!({
                "text": format!("📌 选{first_key}并记住默认"),
                "callback_data": format!("gate:opt_remember:{}:{}", gate.id, first_key),
            }));
        }
        second_row.push(json!({
            "text": "❌ 拒绝 / 保持暂停",
            "callback_data": format!("gate:reject:{}", gate.id),
        }));
        custom_buttons = Some(json!([opt_row, second_row]));
    }

    let card = format!(
        "【需要你确认】{title}\n原因：{rationale}\n影响：{impact}\n直接点下面按钮即可（也可直接回复“同意”或“拒绝 原因”）。"
    );
    let buttons = custom_buttons.unwrap_or_else(|| {
        json!([
            [
                {"text": "✅ 批准并恢复", "callback_data": format!("gate:approve:{}", gate.id)},
                {"text": "❌ 拒绝 / 保持暂停", "callback_data": format!("gate:reject:{}", gate.id)}
            ]
        ])
    });
    let notified = notify_owner_via_gateway(
        &state.autonomy_cfg.gateway_notify_url,
        &card,
        Some(&state.control_token),
        Some(buttons),
    );
    Ok((gate, notified))
}

/// Resolve a `T` decision gate; rejections with a note automatically become L2 `LessonCard`s,
/// and approvals execute follow-up patch checks/applies via `autonomy_evolve`.
pub fn decide_gate(
    state: &Arc<ControlState>,
    gate_id: &str,
    decision: &str,
    note: &str,
) -> Result<(DecisionGate, Value), String> {
    let norm = decision.trim().to_ascii_lowercase();
    let mut chosen_opt: Option<(String, bool)> = None;
    let status = if let Some(key) = decision.trim().strip_prefix("opt_remember:") {
        chosen_opt = Some((key.trim().to_ascii_uppercase(), true));
        "approved"
    } else if let Some(key) = decision.trim().strip_prefix("opt:") {
        chosen_opt = Some((key.trim().to_ascii_uppercase(), false));
        "approved"
    } else {
        match norm.as_str() {
            "approve" | "approved" => "approved",
            "reject" | "rejected" => "rejected",
            other => return Err(format!("invalid decision '{other}': use approved, rejected, or opt:<key>")),
        }
    };
    let effective_note = if let Some((ref k, _)) = chosen_opt {
        format!("opt:{k} | {note}")
    } else {
        note.to_string()
    };
    let store =
        DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let resolved = store
        .resolve_decision_gate(gate_id, status, &effective_note)
        .map_err(|e| e.to_string())?;

    let mut action_result = Value::Null;
    if status == "approved" {
        if let Some((ref k, force_rem)) = chosen_opt {
            let payload: Value = serde_json::from_str(&resolved.payload_json).unwrap_or_else(|_| json!({}));
            let facet = payload.get("facet").and_then(|v| v.as_str()).unwrap_or(&resolved.title);
            let sev = payload.get("severity").and_then(|v| v.as_str()).unwrap_or("S2");
            let def_key = payload.get("default_key").and_then(|v| v.as_str()).unwrap_or("A");
            let asked_before_acting = payload
                .get("asked_before_acting")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let label = payload
                .get("options")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.iter().find(|o| o.get("key").and_then(|x| x.as_str()).map(|s| s.eq_ignore_ascii_case(k)).unwrap_or(false)))
                .and_then(|o| o.get("label").and_then(|x| x.as_str()))
                .unwrap_or(k);
            let matched_default = k.eq_ignore_ascii_case(def_key);
            // Calibrated asked gates must not penalize BrierBrake when the owner picks either option.
            let (prior_conf, succeeded) = if asked_before_acting {
                (0.50, true)
            } else {
                (0.80, matched_default)
            };
            let _ = crate::decision_feedback::record_decision_replay(
                &state.data_dir, &resolved.id, &resolved.target_id, facet, prior_conf, succeeded,
                &format!("owner selected {k} ({label})"),
            );
            let solidified = crate::decision_feedback::maybe_solidify_preference(
                state, &resolved.target_id, facet, k, label, sev, force_rem,
            );
            let mut obj = json!({
                "selected_option": k,
                "matched_default": matched_default,
                "asked_before_acting": asked_before_acting,
                "solidified": solidified,
            });
            if let Some(resume) = payload.get("project_resume").and_then(|v| v.as_object()) {
                let alias_ok = resume
                    .get("alias")
                    .and_then(|v| v.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if alias_ok {
                    let mut r_val = Value::Object(resume.clone());
                    if let Some(m) = r_val.as_object_mut() {
                        m.insert("approved_gate_id".into(), Value::String(resolved.id.clone()));
                    }
                    match crate::project_loop::start_project_step(state, &r_val) {
                        Ok(res) => {
                            obj["project_resumed"] = res;
                        }
                        Err((code, msg)) => {
                            obj["resume_error"] = json!({"status": code, "error": msg});
                        }
                    }
                }
            }
            action_result = obj;
        } else if resolved.category == "eval_case_proposal" {
            action_result = crate::decision_feedback::apply_approved_eval_proposal(&state.repo_root, &resolved);
        } else {
            action_result = crate::autonomy_evolve::execute_approved_gate_action(state, &resolved);
        }
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &resolved.id,
                "gate_action_executed",
                "autonomy_evolve",
                action_result.clone(),
            );
        }
    } else {
        let _ = crate::decision_feedback::record_decision_replay(
            &state.data_dir, &resolved.id, &resolved.target_id, &resolved.title, 0.80, false, note,
        );
        if !note.trim().is_empty() {
            if let Ok(mem) = MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
                let _ = mem.add_lesson_card(
                    &resolved.category,
                    &format!("Rejected: {}", resolved.title),
                    note,
                    &resolved.id,
                    0.9,
                );
            }
        }
    }

    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &resolved.id,
                "t_gate_resolved",
                "owner",
                json!({"status": status, "note": note, "target_id": resolved.target_id}),
            );
        }
    }
    Ok((resolved, action_result))
}

/// Best-effort loopback push to `ga-gateway /notify/owner` (Constitution 3: owner-only).
pub fn notify_owner_via_gateway(
    url: &str,
    text: &str,
    control_token: Option<&str>,
    buttons: Option<Value>,
) -> bool {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(3))
        .build();
    let payload = if let Some(b) = buttons {
        json!({"text": text, "buttons": b})
    } else {
        json!({"text": text})
    };
    let mut req = agent.post(url);
    if let Some(tok) = control_token {
        if !tok.is_empty() {
            req = req.set("X-GA-Token", tok);
        }
    }
    req.send_json(payload).is_ok()
}

/// Best-effort loopback call to `ga-gateway /deliver/file` (owner-only DLP-cleared artifact push).
pub fn deliver_file_via_gateway(
    gateway_notify_url: &str,
    abs_path: &str,
    caption: &str,
    control_token: Option<&str>,
) -> Result<(), String> {
    if std::env::var("GA_ISOLATED_TEST_MODE").as_deref() == Ok("1") {
        return Ok(());
    }
    let url = if let Some(base) = gateway_notify_url.strip_suffix("/notify/owner") {
        format!("{base}/deliver/file")
    } else {
        "http://127.0.0.1:18792/deliver/file".to_string()
    };
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .build();
    let mut req = agent.post(&url);
    if let Some(tok) = control_token {
        if !tok.is_empty() {
            req = req.set("X-GA-Token", tok);
        }
    }
    req.send_json(json!({"abs_path": abs_path, "caption": caption}))
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn build_autonomy_status(state: &ControlState) -> Value {
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).ok();
    let targets = store
        .as_ref()
        .and_then(|s| s.list_autonomy_targets().ok())
        .unwrap_or_default();
    let pending_gates = store
        .as_ref()
        .and_then(|s| s.list_decision_gates(Some("pending")).ok())
        .unwrap_or_default();
    let recent_gates = store
        .as_ref()
        .and_then(|s| s.list_decision_gates(None).ok())
        .unwrap_or_default();
    let last_tick = state
        .autonomy
        .last_tick_utc
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let last_backup = state
        .autonomy
        .last_backup_utc
        .lock()
        .ok()
        .and_then(|g| g.clone());

    json!({
        "paused": state.autonomy.paused.load(Ordering::SeqCst),
        "halted": state.halted.load(Ordering::SeqCst),
        "cycles_completed": state.autonomy.cycles_completed.load(Ordering::SeqCst),
        "last_tick_utc": last_tick,
        "last_backup_utc": last_backup,
        "targets": targets,
        "pending_gates": pending_gates,
        "recent_gates": recent_gates.into_iter().take(10).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::decision_boundary::assess_decision_boundary;

    struct TempDir(std::path::PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
            let p = std::env::temp_dir().join(format!("ga-ag-{tag}-{nanos}-{}", std::process::id()));
            let _ = std::fs::create_dir_all(&p);
            Self(p)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn asked_gate_opt_a_does_not_trip_brier_brake() {
        let repo = TempDir::new("repo");
        let data = TempDir::new("data");
        let state = Arc::new(ControlState::new(repo.path(), data.path()));
        let store = DurableStore::open(&data.path().join("control.sqlite")).unwrap();
        let gate = store
            .create_decision_gate(
                "ws-ask",
                "s3_decision",
                "ws-ask · M1 gate",
                "Check",
                "Pick A or B",
                &json!({
                    "facet": "M1",
                    "severity": "S3",
                    "default_key": "B",
                    "asked_before_acting": true,
                    "options": [
                        {"key": "A", "label": "Opt A", "behavior": "New contract", "basis": "spec"},
                        {"key": "B", "label": "Opt B", "behavior": "Keep legacy", "basis": "precedent"}
                    ]
                })
                .to_string(),
            )
            .unwrap();

        let (_resolved, act) = decide_gate(&state, &gate.id, "opt:A", "owner chose A").unwrap();
        assert_eq!(act["asked_before_acting"], true);
        let a = assess_decision_boundary(data.path(), "ws-ask", "Add comment doc");
        assert!(!a.brier_tripped, "asked_before_acting gate approval must not trip BrierBrake");
    }
}
