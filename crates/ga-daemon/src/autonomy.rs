//! Always-On 24x7 autonomous scheduler and Telegram `T` Decision Gate coordinator.
//!
//! Owns engineering-optimal (`O`) periodic checks (Machine B health, cold backup, bounded
//! evolution runs) and escalates ONLY high-leverage `T` decisions to the owner via Telegram.

use crate::backup::DEFAULT_BACKUP_DEST;
use crate::ipc::ControlState;
use crate::rsi_flywheel::build_rsi_report;
use chrono::Utc;
use ga_core::durable::DurableStore;
use ga_core::ledger::FlightRecorder;
use ga_core::memory::MemoryStore;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub use crate::autonomy_gates::{
    build_autonomy_status, create_gate_and_notify, decide_gate, notify_owner_via_gateway,
};
pub use crate::autonomy_runner::{run_target_cycle, run_target_cycle_with_source};

#[derive(Debug, Clone)]
pub struct AutonomyConfig {
    pub tick_secs: u64,
    pub gateway_notify_url: String,
    pub backup_dest: PathBuf,
    pub backup_interval_secs: u64,
}

impl Default for AutonomyConfig {
    fn default() -> Self {
        let gateway_notify_url = std::env::var("GA_GATEWAY_NOTIFY_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:18792/notify/owner".to_string());
        let backup_dest = std::env::var("GA_BACKUP_DIR")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(DEFAULT_BACKUP_DEST));
        Self {
            tick_secs: 30,
            gateway_notify_url,
            backup_dest,
            backup_interval_secs: 86_400,
        }
    }
}

pub struct AutonomyHandle {
    pub paused: AtomicBool,
    pub last_tick_utc: Mutex<Option<String>>,
    pub cycles_completed: AtomicU64,
    pub last_backup_utc: Mutex<Option<String>>,
    pub active_workers: AtomicUsize,
}

impl Default for AutonomyHandle {
    fn default() -> Self {
        Self {
            paused: AtomicBool::new(false),
            last_tick_utc: Mutex::new(None),
            cycles_completed: AtomicU64::new(0),
            last_backup_utc: Mutex::new(None),
            active_workers: AtomicUsize::new(0),
        }
    }
}

pub(crate) fn now_unix() -> i64 {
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

    // Retire external evaluation fixture targets (`ca-ts-*`) without deleting history (Constitution 1).
    for t in &existing {
        if (t.id == "ca-ts-machine-b" || t.id == "ca-ts-evolve")
            && (t.enabled || t.paused_by_gate_id.is_some() || t.last_status != "archived_test_fixture")
        {
            let _ = store.upsert_autonomy_target(&t.id, &t.kind, &t.config_json, false, t.cadence_secs);
            let _ = store.mark_target_run(&t.id, t.last_run_unix, "archived_test_fixture", None);
        }
    }
    if let Ok(pending) = store.list_decision_gates(Some("pending")) {
        for g in pending {
            if g.target_id == "ca-ts-machine-b" || g.target_id == "ca-ts-evolve" {
                let _ = store.resolve_decision_gate(
                    &g.id,
                    "expired",
                    "archived: ca-ts is an external evaluation fixture, not a built-in daemon job",
                );
            }
        }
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
    if !has_id("nightly-memory-maintenance") {
        store
            .upsert_autonomy_target(
                "nightly-memory-maintenance",
                "memory_maintenance",
                &json!({
                    "xagent_dir": PathBuf::from(crate::ecosystem_topology::resolve_xagent_root()).join("kb").display().to_string(),
                    "hot_ttl_days": 7
                }).to_string(),
                true,
                43_200,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("daily-owner-brief") {
        store
            .upsert_autonomy_target(
                "daily-owner-brief",
                "daily_brief",
                &json!({"quiet_start_hour": 23, "quiet_end_hour": 8}).to_string(),
                true,
                86_400,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("daily-web-kb-curator") {
        store
            .upsert_autonomy_target(
                "daily-web-kb-curator",
                "web_kb_curator",
                &json!({
                    "script": "scripts/ga_web_curator.py",
                    "per_source": 6,
                    "quiet_start_hour": 23,
                    "quiet_end_hour": 8
                })
                .to_string(),
                true,
                86_400,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("weekly-knowledge-rsi") {
        store
            .upsert_autonomy_target(
                "weekly-knowledge-rsi",
                "knowledge_rsi",
                &json!({"script": "scripts/ga_knowledge_rsi.py"}).to_string(),
                true,
                604_800,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("daily-supply-chain-guard") {
        store
            .upsert_autonomy_target(
                "daily-supply-chain-guard",
                "supply_chain_guard",
                &json!({"script": "scripts/ga_supply_chain_guard.py"}).to_string(),
                true,
                86_400,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("weekly-security-rsi") {
        store
            .upsert_autonomy_target(
                "weekly-security-rsi",
                "security_rsi",
                &json!({"script": "scripts/ga_security_rsi.py"}).to_string(),
                true,
                604_800,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("weekly-csa-whitebox-audit") {
        store
            .upsert_autonomy_target(
                "weekly-csa-whitebox-audit",
                "csa_weekly_audit",
                &json!({"alias": "generalagent"}).to_string(),
                true,
                604_800,
            )
            .map_err(|e| e.to_string())?;
    }
    if crate::brain_bridge::brain_repo_exists(None) {
        if !has_id("brain-sync-distill") {
            store
                .upsert_autonomy_target(
                    "brain-sync-distill",
                    "brain_sync",
                    &json!({
                        "brain_root": crate::brain_bridge::default_brain_root(),
                        "quiet_start_hour": 23,
                        "quiet_end_hour": 8
                    })
                    .to_string(),
                    true,
                    14_400,
                )
                .map_err(|e| e.to_string())?;
        }
        if !has_id("brain-daily-dream") {
            store
                .upsert_autonomy_target(
                    "brain-daily-dream",
                    "brain_dream",
                    &json!({"brain_root": crate::brain_bridge::default_brain_root()}).to_string(),
                    true,
                    86_400,
                )
                .map_err(|e| e.to_string())?;
        }
    }
    if !has_id("z-drive-cache-sync") {
        store
            .upsert_autonomy_target(
                "z-drive-cache-sync",
                "z_cache_sync",
                &json!({
                    "script": "scripts/sync_z_cache.ps1",
                    "cache_root": crate::ecosystem_topology::resolve_z_cache_root()
                })
                .to_string(),
                true,
                14_400,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("ecosystem-rsi-sync") {
        store
            .upsert_autonomy_target(
                "ecosystem-rsi-sync",
                "ecosystem_rsi_sync",
                &json!({"record_failures": true}).to_string(),
                true,
                14_400,
            )
            .map_err(|e| e.to_string())?;
    }
    if !has_id("ecosystem-weekly-ablation") {
        store
            .upsert_autonomy_target(
                "ecosystem-weekly-ablation",
                "ecosystem_weekly_ablation",
                &json!({"zero_deletion": true}).to_string(),
                true,
                604_800,
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn process_queued_inbox_events(state: &ControlState) {
    let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) else {
        return;
    };
    let queued = store.list_events(Some("queued"), 5).unwrap_or_default();
    for ev in queued {
        let _ = store.mark_event_status(&ev.id, "processing", None);
        let payload: Value = serde_json::from_str(&ev.payload_json).unwrap_or_else(|_| json!({}));
        if ev.kind == "steer" {
            let msg = payload.get("message").and_then(|v| v.as_str()).unwrap_or("").trim();
            if let Ok(mem) = MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
                let tok = (msg.chars().count() / 4).max(1) as i64;
                let _ = mem.append_raw_turn(&format!("{}-steer", ev.id), msg, tok);
            }
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(
                        &ev.id,
                        "inbox_steer_consumed",
                        "autonomy",
                        json!({"source": ev.source, "chars": msg.chars().count()}),
                    );
                }
            }
            let _ = store.mark_event_status(&ev.id, "done", Some("{\"consumed\":true}"));
        } else {
            let _ = store.mark_event_status(&ev.id, "done", Some("{\"ignored_kind\":true}"));
        }
    }
}

pub(crate) fn is_quiet_hours(start_hour: u32, end_hour: u32) -> bool {
    use chrono::Timelike;
    let h = chrono::Local::now().hour();
    if start_hour > end_hour {
        h >= start_hour || h < end_hour
    } else {
        h >= start_hour && h < end_hour
    }
}

/// Spawn the background 24x7 scheduler thread guarded by `state.halted` and `autonomy.paused`.
pub fn spawn_autonomy_thread(state: Arc<ControlState>, cfg: AutonomyConfig) {
    let _ = ensure_default_targets(&state.data_dir, &cfg);
    // Recover any `processing` inbox events orphaned by an abrupt crash or power loss (>10m old).
    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        let cutoff = (Utc::now() - chrono::Duration::minutes(10)).to_rfc3339();
        if let Ok(n) = store.recover_orphaned_processing_events(&cutoff) {
            if n > 0 {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(
                        "startup",
                        "orphaned_inbox_recovered",
                        "autonomy",
                        json!({"recovered_count": n}),
                    );
                }
            }
        }
    }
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
        if store
            .acquire_or_renew_lease("autonomy_scheduler", "ga-daemon", None, now)
            .is_err()
        {
            continue;
        }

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

        // 1. Drain persistent event_inbox (e.g. Telegram /steer surviving restarts).
        process_queued_inbox_events(&state);

        let in_boot_grace = state.started_at.elapsed() < Duration::from_secs(120);
        let targets = store.list_autonomy_targets().unwrap_or_default();
        for t in targets {
            if !t.enabled || t.paused_by_gate_id.is_some() {
                continue;
            }
            if in_boot_grace && (t.kind == "machine_b_health" || t.kind == "ca_ts_evolve") {
                continue;
            }
            if t.last_run_unix == 0
                && (t.kind == "cold_backup"
                    || t.kind == "daily_brief"
                    || t.kind == "web_kb_curator"
                    || t.kind == "knowledge_rsi"
                    || t.kind == "brain_sync"
                    || t.kind == "brain_dream")
            {
                let _ = store.mark_target_run(&t.id, now, "scheduled", None);
                continue;
            }
            if now.saturating_sub(t.last_run_unix) >= t.cadence_secs {
                // Async bounded worker pool (max 2) so slow targets never block the scheduler.
                if state.autonomy.active_workers.load(Ordering::SeqCst) >= 2 {
                    break;
                }
                let _ = store.mark_target_run(&t.id, now, "running", None);
                let st_bg = Arc::clone(&state);
                let tid = t.id.clone();
                st_bg.autonomy.active_workers.fetch_add(1, Ordering::SeqCst);
                std::thread::spawn(move || {
                    let _ = run_target_cycle_with_source(&st_bg, &tid, false, "scheduled");
                    st_bg.autonomy.active_workers.fetch_sub(1, Ordering::SeqCst);
                });
            }
        }
    });
}
