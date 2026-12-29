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
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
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
                &json!({"xagent_dir": r"C:\Users\lilin\xagent\kb", "hot_ttl_days": 7}).to_string(),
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
    if crate::brain_bridge::brain_repo_exists(None) {
        if !has_id("brain-sync-distill") {
            store
                .upsert_autonomy_target(
                    "brain-sync-distill",
                    "brain_sync",
                    &json!({
                        "brain_root": crate::brain_bridge::DEFAULT_BRAIN_ROOT,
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
                    &json!({"brain_root": crate::brain_bridge::DEFAULT_BRAIN_ROOT}).to_string(),
                    true,
                    86_400,
                )
                .map_err(|e| e.to_string())?;
        }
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

fn is_quiet_hours(start_hour: u32, end_hour: u32) -> bool {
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

/// Run a single bounded cycle for `target_id` (default trigger source: `"manual"`).
pub fn run_target_cycle(state: &ControlState, target_id: &str, dry_run: bool) -> Result<Value, String> {
    let source = if dry_run { "dry_run" } else { "manual" };
    run_target_cycle_with_source(state, target_id, dry_run, source)
}

/// Run a single bounded cycle for `target_id` and persist the outcome in `job_runs`.
pub fn run_target_cycle_with_source(
    state: &ControlState,
    target_id: &str,
    dry_run: bool,
    trigger_source: &str,
) -> Result<Value, String> {
    let started_at = Utc::now().to_rfc3339();
    let t0 = std::time::Instant::now();
    let store =
        DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let targets = store.list_autonomy_targets().map_err(|e| e.to_string())?;
    let target = targets
        .into_iter()
        .find(|t| t.id == target_id)
        .ok_or_else(|| format!("autonomy target not found: {target_id}"))?;

    let now = now_unix();
    let cfg_val: Value = serde_json::from_str(&target.config_json).unwrap_or_else(|_| json!({}));

    let mut run_status = "ok".to_string();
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
            run_status = status_str.into();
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
                let manifest = match run_encrypted_backup(&state.data_dir, &dest) {
                    Ok(m) => m,
                    Err(e) => {
                        let msg = e.to_string();
                        let _ = store.mark_target_run(&target.id, now, "error", None);
                        crate::jobs_view::record_run_outcome(
                            state, target_id, &target.kind, trigger_source, started_at,
                            t0.elapsed().as_millis() as i64, "error", &json!({"error": msg}),
                        );
                        return Err(msg);
                    }
                };
                if let Ok(mut g) = state.autonomy.last_backup_utc.lock() {
                    *g = Some(manifest.created_at_utc.clone());
                }
                run_status = "backup_ok".into();
                let _ = store.mark_target_run(&target.id, now, "backup_ok", None);
                serde_json::to_value(manifest).unwrap_or_else(|_| json!({"ok": true}))
            }
        }
        "seed_evolve" => {
            if !dry_run {
                let used = store.sum_quota_usage_since("evolve_cycle", now - 86_400).unwrap_or(0);
                if used >= 24 {
                    let _ = store.mark_target_run(&target.id, now, "quota_paused", None);
                    let res = json!({"deferred": true, "reason": "daily_evolve_quota_exceeded", "used": used});
                    crate::jobs_view::record_run_outcome(
                        state, target_id, &target.kind, trigger_source, started_at,
                        t0.elapsed().as_millis() as i64, "quota_paused", &res,
                    );
                    return Ok(res);
                }
                let _ = store.record_quota_usage("evolve_cycle", 1, now);
            }
            match crate::autonomy_evolve::run_seed_evolve_target(state, target_id, &cfg_val, dry_run) {
                Ok(v) => v,
                Err(e) => {
                    crate::jobs_view::record_run_outcome(
                        state, target_id, &target.kind, trigger_source, started_at,
                        t0.elapsed().as_millis() as i64, "error", &json!({"error": e}),
                    );
                    return Err(e);
                }
            }
        }
        "ca_ts_evolve" => {
            if !dry_run {
                let used = store.sum_quota_usage_since("evolve_cycle", now - 86_400).unwrap_or(0);
                if used >= 24 {
                    let _ = store.mark_target_run(&target.id, now, "quota_paused", None);
                    let res = json!({"deferred": true, "reason": "daily_evolve_quota_exceeded", "used": used});
                    crate::jobs_view::record_run_outcome(
                        state, target_id, &target.kind, trigger_source, started_at,
                        t0.elapsed().as_millis() as i64, "quota_paused", &res,
                    );
                    return Ok(res);
                }
                let _ = store.record_quota_usage("evolve_cycle", 1, now);
            }
            match crate::autonomy_evolve::run_ca_ts_evolve_target(state, target_id, &cfg_val, dry_run) {
                Ok(v) => v,
                Err(e) => {
                    crate::jobs_view::record_run_outcome(
                        state, target_id, &target.kind, trigger_source, started_at,
                        t0.elapsed().as_millis() as i64, "error", &json!({"error": e}),
                    );
                    return Err(e);
                }
            }
        }
        "memory_maintenance" => {
            let xagent_dir = cfg_val
                .get("xagent_dir")
                .and_then(|v| v.as_str())
                .unwrap_or(r"C:\Users\lilin\xagent\kb");
            let ttl_days = cfg_val.get("hot_ttl_days").and_then(|v| v.as_i64()).unwrap_or(7);
            let mut decayed = 0usize;
            let mut consolidated = 0usize;
            if let Ok(mem) = MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
                decayed = mem.run_decay_sweep(now, ttl_days * 86_400).unwrap_or(0);
                consolidated = mem.consolidate_duplicate_lessons().unwrap_or(0);
            }
            let kb_stats = if !dry_run && Path::new(xagent_dir).is_dir() {
                ga_core::memory::LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
                    .and_then(|idx| idx.sync_markdown_root(Path::new(xagent_dir)))
                    .ok()
            } else {
                None
            };
            let brain_core_dir = Path::new(crate::brain_bridge::DEFAULT_BRAIN_ROOT).join("core");
            let brain_kb_stats = if !dry_run && brain_core_dir.is_dir() {
                ga_core::memory::LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
                    .and_then(|idx| idx.sync_markdown_root_with_prefix(&brain_core_dir, "brain/"))
                    .ok()
            } else {
                None
            };
            let compacted_vaults = if dry_run {
                0
            } else {
                crate::backup::compact_old_vault_maps(&state.data_dir, 30).unwrap_or(0)
            };
            let res = json!({
                "decayed_issues": decayed,
                "consolidated_lessons": consolidated,
                "compacted_vault_maps": compacted_vaults,
                "kb_sync": kb_stats,
                "brain_kb_sync": brain_kb_stats,
            });
            let _ = store.mark_target_run(&target.id, now, "ok", None);
            let _lg = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append(target_id, "memory_maintenance_completed", "autonomy", res.clone());
            }
            res
        }
        "daily_brief" => {
            let qs = cfg_val.get("quiet_start_hour").and_then(|v| v.as_u64()).unwrap_or(23) as u32;
            let qe = cfg_val.get("quiet_end_hour").and_then(|v| v.as_u64()).unwrap_or(8) as u32;
            if !dry_run && is_quiet_hours(qs, qe) {
                let _ = store.mark_target_run(&target.id, now, "quiet_hours_deferred", None);
                let res = json!({"deferred": true, "reason": "quiet_hours"});
                crate::jobs_view::record_run_outcome(
                    state, target_id, &target.kind, trigger_source, started_at,
                    t0.elapsed().as_millis() as i64, "quiet_hours_deferred", &res,
                );
                return Ok(res);
            }
            let kb_docs = ga_core::memory::LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
                .ok()
                .and_then(|i| i.active_doc_count().ok())
                .unwrap_or(0);
            let pending = store.list_decision_gates(Some("pending")).unwrap_or_default().len();
            let digest = format!(
                "【GeneralAgent 每日简报】\n运行状态：正常 | 待确认事项：{pending} 项\n记忆知识库：xagent {kb_docs} 篇\n累计自主巡检：{} 轮\n（免打扰时段 {qs}:00-{qe}:00 不打扰）",
                state.autonomy.cycles_completed.load(Ordering::SeqCst)
            );
            let sent = if dry_run {
                false
            } else {
                notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &digest, Some(&state.control_token), None)
            };
            run_status = if sent { "sent" } else { "dry_or_offline" }.into();
            let _ = store.mark_target_run(&target.id, now, &run_status, None);
            json!({"sent": sent, "digest": digest})
        }
        "web_kb_curator" => {
            let qs = cfg_val.get("quiet_start_hour").and_then(|v| v.as_u64()).unwrap_or(23) as u32;
            let qe = cfg_val.get("quiet_end_hour").and_then(|v| v.as_u64()).unwrap_or(8) as u32;
            if !dry_run && is_quiet_hours(qs, qe) {
                let _ = store.mark_target_run(&target.id, now, "quiet_hours_deferred", None);
                let res = json!({"deferred": true, "reason": "quiet_hours"});
                crate::jobs_view::record_run_outcome(
                    state, target_id, &target.kind, trigger_source, started_at,
                    t0.elapsed().as_millis() as i64, "quiet_hours_deferred", &res,
                );
                return Ok(res);
            }
            let script = state.repo_root.join(
                cfg_val
                    .get("script")
                    .and_then(|v| v.as_str())
                    .unwrap_or("scripts/ga_web_curator.py"),
            );
            let per_source = cfg_val.get("per_source").and_then(|v| v.as_u64()).unwrap_or(6).clamp(1, 20);
            let mut args = vec![
                "-X".into(),
                "utf8".into(),
                script.to_string_lossy().to_string(),
                "--per-source".into(),
                per_source.to_string(),
                "--data-dir".into(),
                state.data_dir.to_string_lossy().to_string(),
            ];
            if dry_run {
                args.push("--dry-run".into());
            }
            let parsed: Value = match crate::security_sandbox::run_command_in_hardened_job(
                "python",
                &args,
                Some(&state.repo_root),
                Duration::from_secs(300),
            ) {
                Ok((code, stdout, _stderr)) => serde_json::from_str(stdout.trim()).unwrap_or_else(|_| {
                    json!({"ok": false, "exit_code": code, "raw_tail": stdout.chars().rev().take(240).collect::<String>().chars().rev().collect::<String>()})
                }),
                Err(e) => json!({"ok": false, "error": e}),
            };
            let added = parsed.get("added_total").and_then(|v| v.as_u64()).unwrap_or(0);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            let status = if !ok { "error" } else if added > 0 { "ok" } else { "empty" };
            run_status = status.into();
            let _ = store.mark_target_run(&target.id, now, status, None);
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(target_id, "web_kb_curator_completed", "autonomy", parsed.clone());
                }
            }
            if !dry_run && added > 0 && !is_quiet_hours(qs, qe) {
                let by = parsed.get("added_by_source").cloned().unwrap_or_else(|| json!({}));
                let msg = format!(
                    "【每日知识库精选入库】新增 {added} 条\narXiv={} | HF={} | GitHub={} | X={}\n已自动分类并经本地 4090 提纯，同步至 xagent/kb。",
                    by.get("arxiv").and_then(|v| v.as_u64()).unwrap_or(0),
                    by.get("huggingface").and_then(|v| v.as_u64()).unwrap_or(0),
                    by.get("github").and_then(|v| v.as_u64()).unwrap_or(0),
                    by.get("x").and_then(|v| v.as_u64()).unwrap_or(0),
                );
                let batch_id = format!("batch-{now}");
                let buttons = json!([[
                    {"text": "👍 本轮质量好", "callback_data": format!("kb:up:{batch_id}")},
                    {"text": "👎 本轮噪音多", "callback_data": format!("kb:down:{batch_id}")}
                ]]);
                let _ = notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &msg, Some(&state.control_token), Some(buttons));
            }
            parsed
        }
        "knowledge_rsi" => {
            let script = state.repo_root.join(
                cfg_val
                    .get("script")
                    .and_then(|v| v.as_str())
                    .unwrap_or("scripts/ga_knowledge_rsi.py"),
            );
            let mut args = vec![
                "-X".into(),
                "utf8".into(),
                script.to_string_lossy().to_string(),
                "--data-dir".into(),
                state.data_dir.to_string_lossy().to_string(),
                "--repo-root".into(),
                state.repo_root.to_string_lossy().to_string(),
            ];
            if dry_run {
                args.push("--no-ollama".into());
            }
            let parsed: Value = match crate::security_sandbox::run_command_in_hardened_job(
                "python",
                &args,
                Some(&state.repo_root),
                Duration::from_secs(180),
            ) {
                Ok((code, stdout, _stderr)) => serde_json::from_str(stdout.trim()).unwrap_or_else(|_| {
                    json!({"ok": false, "exit_code": code})
                }),
                Err(e) => json!({"ok": false, "error": e}),
            };
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            let _ = store.mark_target_run(&target.id, now, &run_status, None);
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(target_id, "knowledge_rsi_completed", "autonomy", parsed.clone());
                }
            }
            parsed
        }
        "supply_chain_guard" => {
            let parsed = crate::security_ops::run_supply_chain_guard_script(state, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            let _ = store.mark_target_run(&target.id, now, &run_status, None);
            parsed
        }
        "security_rsi" => {
            let parsed = crate::security_ops::run_security_rsi_script(state, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            let _ = store.mark_target_run(&target.id, now, &run_status, None);
            parsed
        }
        "brain_sync" => {
            let parsed = crate::brain_bridge::run_brain_sync_job(state, &cfg_val, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            let _ = store.mark_target_run(&target.id, now, &run_status, None);
            parsed
        }
        "brain_dream" => {
            let parsed = crate::brain_bridge::run_brain_dream_job(state, &cfg_val, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            let _ = store.mark_target_run(&target.id, now, &run_status, None);
            parsed
        }
        other => {
            let _ = store.mark_target_run(&target.id, now, "unsupported_kind", None);
            let err_msg = format!("unsupported target kind: {other}");
            crate::jobs_view::record_run_outcome(
                state, target_id, &target.kind, trigger_source, started_at,
                t0.elapsed().as_millis() as i64, "unsupported_kind", &json!({"error": err_msg}),
            );
            return Err(err_msg);
        }
    };

    crate::jobs_view::record_run_outcome(
        state,
        target_id,
        &target.kind,
        trigger_source,
        started_at,
        t0.elapsed().as_millis() as i64,
        &run_status,
        &outcome,
    );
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

    let card = format!(
        "【需要你确认】{title}\n原因：{rationale}\n影响：{impact}\n直接点下面按钮即可（也可直接回复“同意”或“拒绝 原因”）。"
    );
    let buttons = json!([
        [
            {"text": "✅ 批准并恢复", "callback_data": format!("gate:approve:{}", gate.id)},
            {"text": "❌ 拒绝 / 保持暂停", "callback_data": format!("gate:reject:{}", gate.id)}
        ]
    ]);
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
