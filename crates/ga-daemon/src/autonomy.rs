//! Always-On 24x7 autonomous scheduler and Telegram `T` Decision Gate coordinator.
//!
//! Owns engineering-optimal (`O`) periodic checks (Machine B health, cold backup, bounded
//! evolution runs) and escalates ONLY high-leverage `T` decisions to the owner via Telegram.

use crate::backup::{run_encrypted_backup, DEFAULT_BACKUP_DEST};
use crate::ipc::ControlState;
use crate::rsi_flywheel::build_rsi_report;
use chrono::Utc;
use ga_core::durable::{DecisionGate, DurableStore};
use ga_core::ledger::FlightRecorder;
use ga_core::memory::{BenchCard, MemoryStore};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct AutonomyConfig {
    pub tick_secs: u64,
    pub gateway_notify_url: String,
    pub backup_dest: PathBuf,
    pub backup_interval_secs: u64,
}

impl Default for AutonomyConfig {
    fn default() -> Self {
        Self {
            tick_secs: 30,
            gateway_notify_url: "http://127.0.0.1:18792/notify/owner".to_string(),
            backup_dest: PathBuf::from(DEFAULT_BACKUP_DEST),
            backup_interval_secs: 86_400,
        }
    }
}

pub struct AutonomyHandle {
    pub paused: AtomicBool,
    pub last_tick_utc: Mutex<Option<String>>,
    pub cycles_completed: AtomicU64,
    pub last_backup_utc: Mutex<Option<String>>,
}

impl Default for AutonomyHandle {
    fn default() -> Self {
        Self {
            paused: AtomicBool::new(false),
            last_tick_utc: Mutex::new(None),
            cycles_completed: AtomicU64::new(0),
            last_backup_utc: Mutex::new(None),
        }
    }
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Seed missing default autonomous targets idempotently (safe on existing databases).
pub fn ensure_default_targets(data_dir: &Path, cfg: &AutonomyConfig) -> Result<(), String> {
    let store = DurableStore::open(&data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let existing = store.list_autonomy_targets().map_err(|e| e.to_string())?;
    let has_id = |id: &str| existing.iter().any(|t| t.id == id);

    if !has_id("ca-ts-machine-b") {
        store
            .upsert_autonomy_target(
                "ca-ts-machine-b",
                "machine_b_health",
                &json!({"runner_root": r"Z:\ca-ts\.runner", "bridge": "scripts/ga_ca_ts_bridge.py"}).to_string(),
                true,
                1800,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("ca-ts-evolve") {
        store
            .upsert_autonomy_target(
                "ca-ts-evolve",
                "ca_ts_evolve",
                &json!({
                    "runner_root": r"Z:\ca-ts\.runner",
                    "mirror_dir": r".ga-data\workspaces\ca-ts",
                    "dispatch_action": "test",
                    "skip_excel_com": false,
                    "target_score": 100.0
                })
                .to_string(),
                true,
                3600,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("daily-cold-backup") {
        store
            .upsert_autonomy_target(
                "daily-cold-backup",
                "cold_backup",
                &json!({"dest": cfg.backup_dest.display().to_string()}).to_string(),
                true,
                cfg.backup_interval_secs as i64,
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Spawn the background 24x7 scheduler thread guarded by `state.halted` and `autonomy.paused`.
pub fn spawn_autonomy_thread(state: Arc<ControlState>, cfg: AutonomyConfig) {
    let _ = ensure_default_targets(&state.data_dir, &cfg);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(cfg.tick_secs.max(5)));
        if state.halted.load(Ordering::SeqCst) || state.autonomy.paused.load(Ordering::SeqCst) {
            continue;
        }
        if let Ok(mut guard) = state.autonomy.last_tick_utc.lock() {
            *guard = Some(Utc::now().to_rfc3339());
        }
        let now = now_unix();
        let db_path = state.data_dir.join("control.sqlite");
        let Ok(store) = DurableStore::open(&db_path) else {
            continue;
        };
        let _ = store.acquire_or_renew_lease("autonomy_scheduler", "ga-daemon", None, now);

        // Escalate BrierBrake trip as a deduplicated plain-Chinese T decision gate.
        if let Ok(rep) = build_rsi_report(&state.data_dir) {
            if rep.brier_verdict.is_tripped() {
                let pending = store.list_decision_gates(Some("pending")).unwrap_or_default();
                if !pending.iter().any(|g| g.category == "brier_brake_reset") {
                    let _ = create_gate_and_notify(
                        &state,
                        "rsi-flywheel",
                        "brier_brake_reset",
                        "自我进化已自动刹车，等待人工复核",
                        "最近几次高置信度预测连续未达标，系统主动刹车防止盲目试错。",
                        "点「批准并恢复」解除刹车继续低风险迭代；点「拒绝」保持暂停。",
                        json!({"brier": rep.brier_verdict}),
                    );
                }
            }
        }

        let in_boot_grace = state.started_at.elapsed() < Duration::from_secs(120);
        let targets = store.list_autonomy_targets().unwrap_or_default();
        for t in targets {
            if !t.enabled || t.paused_by_gate_id.is_some() {
                continue;
            }
            if in_boot_grace && (t.kind == "machine_b_health" || t.kind == "ca_ts_evolve") {
                continue;
            }
            if t.last_run_unix == 0 && t.kind == "cold_backup" {
                // Defer initial backup slightly until owner triggers or interval elapses after boot.
                let _ = store.mark_target_run(&t.id, now, "scheduled", None);
                continue;
            }
            if now.saturating_sub(t.last_run_unix) >= t.cadence_secs {
                let _ = run_target_cycle(&state, &t.id, false);
            }
        }
    });
}

/// Run a single bounded cycle for `target_id`.
pub fn run_target_cycle(state: &ControlState, target_id: &str, dry_run: bool) -> Result<Value, String> {
    let store =
        DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let targets = store.list_autonomy_targets().map_err(|e| e.to_string())?;
    let target = targets
        .into_iter()
        .find(|t| t.id == target_id)
        .ok_or_else(|| format!("autonomy target not found: {target_id}"))?;

    let now = now_unix();
    let cfg_val: Value = serde_json::from_str(&target.config_json).unwrap_or_else(|_| json!({}));

    let outcome = match target.kind.as_str() {
        "machine_b_health" => {
            let runner_root = cfg_val
                .get("runner_root")
                .and_then(|v| v.as_str())
                .unwrap_or(r"Z:\ca-ts\.runner");
            let bridge = state.repo_root.join(
                cfg_val
                    .get("bridge")
                    .and_then(|v| v.as_str())
                    .unwrap_or("scripts/ga_ca_ts_bridge.py"),
            );
            let res = if dry_run {
                json!({"dry_run": true, "runner_root": runner_root, "live": false})
            } else {
                ping_machine_b(&bridge, runner_root)
            };
            let live = res.get("live").and_then(|v| v.as_bool()).unwrap_or(false);
            let status_str = if live { "live" } else { "offline" };
            let _ = store.mark_target_run(&target.id, now, status_str, None);
            if let Ok(mem) = MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
                let _ = mem.record_bench_card(&BenchCard {
                    id: format!("bc-{}", Uuid::new_v4().simple()),
                    asset_kind: "worker".into(),
                    asset_name: "machine_b_runner".into(),
                    metric_name: "live".into(),
                    score: if live { 1.0 } else { 0.0 },
                    latency_ms: res.get("age_secs").and_then(|v| v.as_f64()).unwrap_or(-1.0),
                    recorded_at: Utc::now().to_rfc3339(),
                });
            }
            let _lg = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append(
                    target_id,
                    "autonomy_machine_b_ping",
                    "autonomy",
                    res.clone(),
                );
            }
            res
        }
        "cold_backup" => {
            let dest = cfg_val
                .get("dest")
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
                .unwrap_or_else(|| state.autonomy_cfg.backup_dest.clone());
            if dry_run {
                json!({"dry_run": true, "dest": dest.display().to_string(), "dest_exists": dest.parent().map(|p| p.exists()).unwrap_or(false)})
            } else {
                let manifest = run_encrypted_backup(&state.data_dir, &dest)
                    .map_err(|e| e.to_string())?;
                if let Ok(mut g) = state.autonomy.last_backup_utc.lock() {
                    *g = Some(manifest.created_at_utc.clone());
                }
                let _ = store.mark_target_run(&target.id, now, "backup_ok", None);
                serde_json::to_value(manifest).unwrap_or_else(|_| json!({"ok": true}))
            }
        }
        "seed_evolve" => crate::autonomy_evolve::run_seed_evolve_target(state, target_id, &cfg_val, dry_run)?,
        "ca_ts_evolve" => crate::autonomy_evolve::run_ca_ts_evolve_target(state, target_id, &cfg_val, dry_run)?,
        other => {
            let _ = store.mark_target_run(&target.id, now, "unsupported_kind", None);
            return Err(format!("unsupported target kind: {other}"));
        }
    };

    state.autonomy.cycles_completed.fetch_add(1, Ordering::SeqCst);
    Ok(outcome)
}

fn ping_machine_b(bridge_script: &Path, runner_root: &str) -> Value {
    let output = Command::new("python")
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

    let _ = store.mark_target_run(target_id, now_unix(), "awaiting_gate", Some(&gate.id));
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &gate.id,
                "t_gate_created",
                "autonomy",
                json!({"target_id": target_id, "category": category, "title": title}),
            );
        }
    }

    let card = format!(
        "【需要你确认】{title}\n原因：{rationale}\n影响：{impact}\n直接点下面按钮即可（也可直接回复“同意”或“拒绝 原因”）。"
    );
    let buttons = json!([
        [
            {"text": "✅ 批准并恢复", "callback_data": format!("gate:approve:{}", gate.id)},
            {"text": "❌ 拒绝 / 保持暂停", "callback_data": format!("gate:reject:{}", gate.id)}
        ]
    ]);
    let notified =
        notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &card, Some(buttons));
    Ok((gate, notified))
}

/// Resolve a `T` decision gate; rejections with a note automatically become L2 `LessonCard`s,
/// and approvals execute follow-up patch checks/applies via `autonomy_evolve`.
pub fn decide_gate(
    state: &ControlState,
    gate_id: &str,
    decision: &str,
    note: &str,
) -> Result<(DecisionGate, Value), String> {
    let norm = decision.trim().to_ascii_lowercase();
    let status = match norm.as_str() {
        "approve" | "approved" => "approved",
        "reject" | "rejected" => "rejected",
        other => return Err(format!("invalid decision '{other}': use approved or rejected")),
    };
    let store =
        DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let resolved = store
        .resolve_decision_gate(gate_id, status, note)
        .map_err(|e| e.to_string())?;

    let mut action_result = Value::Null;
    if status == "approved" {
        action_result = crate::autonomy_evolve::execute_approved_gate_action(state, &resolved);
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &resolved.id,
                "gate_action_executed",
                "autonomy_evolve",
                action_result.clone(),
            );
        }
    } else if !note.trim().is_empty() {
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
pub fn notify_owner_via_gateway(url: &str, text: &str, buttons: Option<Value>) -> bool {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(3))
        .build();
    let payload = if let Some(b) = buttons {
        json!({"text": text, "buttons": b})
    } else {
        json!({"text": text})
    };
    agent.post(url).send_json(payload).is_ok()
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
