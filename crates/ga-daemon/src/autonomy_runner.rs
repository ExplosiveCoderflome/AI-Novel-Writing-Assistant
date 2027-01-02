//! Execution dispatcher for individual scheduled autonomy targets (`job_runs` recorded).

use crate::autonomy::{is_quiet_hours, now_unix};
use crate::autonomy_gates::{notify_owner_via_gateway, ping_machine_b};
use crate::backup::run_encrypted_backup;
use crate::ipc::ControlState;
use chrono::Utc;
use ga_core::durable::DurableStore;
use ga_core::ledger::FlightRecorder;
use ga_core::memory::{BenchCard, MemoryStore};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

fn clip_card_text(s: &str, max_chars: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max_chars {
        return t.to_string();
    }
    let head: String = t.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{head}…")
}

/// Format a decision-ready daily curator card listing item titles, categories, and scores.
pub fn format_curator_digest_card(parsed: &Value) -> String {
    let added = parsed.get("added_total").and_then(|v| v.as_u64()).unwrap_or(0);
    let rejected = parsed.get("rejected_count").and_then(|v| v.as_u64()).unwrap_or(0);
    let by = parsed.get("added_by_source").cloned().unwrap_or_else(|| json!({}));
    let a = by.get("arxiv").and_then(|v| v.as_u64()).unwrap_or(0);
    let hf = by.get("huggingface").and_then(|v| v.as_u64()).unwrap_or(0);
    let gh = by.get("github").and_then(|v| v.as_u64()).unwrap_or(0);
    let x = by.get("x").and_then(|v| v.as_u64()).unwrap_or(0);
    let dur = parsed
        .get("stage_ms")
        .and_then(|s| s.get("total_ms"))
        .and_then(|v| v.as_f64())
        .map(|ms| format!(" · 耗时 {:.1}s", ms / 1000.0))
        .unwrap_or_default();

    let mut lines = vec![
        format!("📚 每日知识库精选入库（新增 {added} 条 · 4090 拒收 {rejected} 条）"),
        format!("来源：arXiv {a} | HF {hf} | GitHub {gh} | X {x}{dur}"),
    ];
    if let Some(items) = parsed.get("added_items").and_then(|v| v.as_array()) {
        for (i, it) in items.iter().take(8).enumerate() {
            let plat_label = match it.get("platform").and_then(|v| v.as_str()).unwrap_or("") {
                "arxiv" => "arXiv",
                "huggingface" => "HF",
                "github" => "GitHub",
                "x" => "X",
                other => other,
            };
            let score_tag = it
                .get("score")
                .and_then(|v| v.as_u64())
                .map(|s| format!("·{s}分"))
                .unwrap_or_default();
            let title = clip_card_text(it.get("title").and_then(|v| v.as_str()).unwrap_or(""), 72);
            let cat = it.get("category").and_then(|v| v.as_str()).unwrap_or("未分类");
            lines.push(format!("{}. [{plat_label}{score_tag}] {title}\n   分类：{cat}", i + 1));
        }
        if items.len() > 8 {
            lines.push(format!("…其余 {} 条已同步至 xagent/kb。", items.len() - 8));
        }
    }
    lines.push("看完上面清单再点按钮反馈本轮质量：".into());
    clip_card_text(&lines.join("\n"), 1800)
}

/// Run a single bounded cycle for `target_id` (default trigger source: `"manual"`).
pub fn run_target_cycle(state: &Arc<ControlState>, target_id: &str, dry_run: bool) -> Result<Value, String> {
    let source = if dry_run { "dry_run" } else { "manual" };
    run_target_cycle_with_source(state, target_id, dry_run, source)
}

/// Run a single bounded cycle for `target_id` and persist the outcome in `job_runs`.
pub fn run_target_cycle_with_source(
    state: &Arc<ControlState>,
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

    let mark_run = |status: &str| {
        if !dry_run {
            let _ = store.mark_target_run(&target.id, now, status, None);
        }
    };
    let mut run_status = "ok".to_string();
    let outcome = match target.kind.as_str() {
        "machine_b_health" => {
            let default_runner = crate::ecosystem_topology::resolve_cats_runner_root();
            let runner_root = cfg_val
                .get("runner_root")
                .and_then(|v| v.as_str())
                .unwrap_or(&default_runner);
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
            mark_run(status_str);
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
                let _ = rec.append(target_id, "autonomy_machine_b_ping", "autonomy", res.clone());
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
                        mark_run("error");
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
                mark_run("backup_ok");
                serde_json::to_value(manifest).unwrap_or_else(|_| json!({"ok": true}))
            }
        }
        "seed_evolve" => {
            if !dry_run {
                let used = store.sum_quota_usage_since("evolve_cycle", now - 86_400).unwrap_or(0);
                if used >= 24 {
                    mark_run("quota_paused");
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
                    mark_run("quota_paused");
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
            let default_kb = PathBuf::from(crate::ecosystem_topology::resolve_xagent_root())
                .join("kb")
                .display()
                .to_string();
            let xagent_dir = cfg_val
                .get("xagent_dir")
                .and_then(|v| v.as_str())
                .unwrap_or(&default_kb);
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
            let brain_core_dir = Path::new(&crate::brain_bridge::default_brain_root()).join("core");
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
            mark_run("ok");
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
                mark_run("quiet_hours_deferred");
                let res = json!({"deferred": true, "reason": "quiet_hours"});
                crate::jobs_view::record_run_outcome(
                    state, target_id, &target.kind, trigger_source, started_at,
                    t0.elapsed().as_millis() as i64, "quiet_hours_deferred", &res,
                );
                return Ok(res);
            }
            let (sent, res) = crate::morning_brief::run_morning_brief(state, &cfg_val, dry_run);
            run_status = if sent { "sent" } else { "dry_or_offline" }.into();
            mark_run(&run_status);
            res
        }
        "web_kb_curator" => {
            let qs = cfg_val.get("quiet_start_hour").and_then(|v| v.as_u64()).unwrap_or(23) as u32;
            let qe = cfg_val.get("quiet_end_hour").and_then(|v| v.as_u64()).unwrap_or(8) as u32;
            if !dry_run && is_quiet_hours(qs, qe) {
                mark_run("quiet_hours_deferred");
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
            let gh_binding = crate::secretless_proxy::ensure_github_secretless_binding(state);
            let mut extra_env: Vec<(&str, &str)> = Vec::new();
            if let Some((ref gw_url, ref ph)) = gh_binding {
                extra_env.push(("GA_GITHUB_PROXY_URL", gw_url.as_str()));
                extra_env.push(("GA_GITHUB_PLACEHOLDER", ph.as_str()));
            }
            let parsed: Value = match crate::security_sandbox::run_command_in_hardened_job_with_env(
                "python",
                &args,
                Some(&state.repo_root),
                &extra_env,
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
            mark_run(status);
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(target_id, "web_kb_curator_completed", "autonomy", parsed.clone());
                }
            }
            if !dry_run && added > 0 && !is_quiet_hours(qs, qe) {
                let msg = format_curator_digest_card(&parsed);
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
            mark_run(&run_status);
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
            mark_run(&run_status);
            parsed
        }
        "security_rsi" => {
            let parsed = crate::security_ops::run_security_rsi_script(state, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            mark_run(&run_status);
            parsed
        }
        "brain_sync" => {
            let parsed = crate::brain_bridge::run_brain_sync_job(state, &cfg_val, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            mark_run(&run_status);
            parsed
        }
        "brain_dream" => {
            let parsed = crate::brain_bridge::run_brain_dream_job(state, &cfg_val, dry_run);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            mark_run(&run_status);
            parsed
        }
        "z_cache_sync" => {
            let script = state.repo_root.join(
                cfg_val
                    .get("script")
                    .and_then(|v| v.as_str())
                    .unwrap_or("scripts/sync_z_cache.ps1"),
            );
            let mut ps_args = vec![
                "-ExecutionPolicy".into(),
                "Bypass".into(),
                "-File".into(),
                script.to_string_lossy().to_string(),
            ];
            if dry_run {
                ps_args.push("-DryRun".into());
            }
            let mut ps_cmd = std::process::Command::new("powershell");
            crate::no_window(&mut ps_cmd);
            let parsed: Value = match ps_cmd
                .args(&ps_args)
                .current_dir(&state.repo_root)
                .output()
            {
                Ok(out) => {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    serde_json::from_str(stdout.trim()).unwrap_or_else(|_| {
                        json!({"ok": out.status.success(), "exit_code": out.status.code()})
                    })
                }
                Err(e) => json!({"ok": false, "error": e.to_string()}),
            };
            let z_online = parsed.get("z_online").and_then(|v| v.as_bool()).unwrap_or(false);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if !z_online {
                "offline_skipped"
            } else if ok {
                "ok"
            } else {
                "error"
            }
            .into();
            mark_run(&run_status);
            let _lg = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append(target_id, "z_cache_sync_completed", "autonomy", parsed.clone());
            }
            parsed
        }
        "ecosystem_rsi_sync" => {
            let parsed = crate::ecosystem_rsi::run_ecosystem_rsi_sync(
                &state.data_dir,
                &state.repo_root,
                dry_run,
            );
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "degraded" }.into();
            mark_run(&run_status);
            let _lg = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append(
                    target_id,
                    "ecosystem_rsi_sync_completed",
                    "autonomy",
                    parsed.clone(),
                );
            }
            parsed
        }
        "ecosystem_weekly_ablation" => {
            let parsed = crate::ecosystem_governance::run_weekly_ecosystem_ablation(
                &state.data_dir,
                &state.repo_root,
                dry_run,
            )
            .unwrap_or_else(|e| json!({"ok": false, "error": e}));
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            run_status = if ok { "ok" } else { "error" }.into();
            mark_run(&run_status);
            parsed
        }
        "recipe_mission" => {
            let qs = cfg_val.get("quiet_start_hour").and_then(|v| v.as_u64()).unwrap_or(23) as u32;
            let qe = cfg_val.get("quiet_end_hour").and_then(|v| v.as_u64()).unwrap_or(8) as u32;
            if trigger_source == "scheduled" && is_quiet_hours(qs, qe) {
                run_status = "deferred_quiet_hours".into();
                mark_run(&run_status);
                json!({"deferred": true, "reason": "quiet_hours"})
            } else {
                let rname = cfg_val.get("recipe_name").and_then(|v| v.as_str()).unwrap_or("").trim();
                let auto_deliver = cfg_val.get("auto_deliver_artifacts").and_then(|v| v.as_bool()).unwrap_or(true);
                if dry_run {
                    let exists = store.get_mission_recipe_by_name(rname).ok().flatten().is_some();
                    run_status = if exists { "ok" } else { "error" }.into();
                    json!({"dry_run": true, "recipe_name": rname, "exists": exists, "auto_deliver_artifacts": auto_deliver})
                } else {
                    match crate::mission_recipes::run_recipe(state, &json!({
                        "name": rname,
                        "source": "scheduled_recipe",
                        "auto_deliver_artifacts": auto_deliver
                    })) {
                        Ok(out) => {
                            run_status = "dispatched".into();
                            mark_run(&run_status);
                            out
                        }
                        Err((_, msg)) => {
                            run_status = "error".into();
                            mark_run(&run_status);
                            json!({"ok": false, "error": msg})
                        }
                    }
                }
            }
        }
        "csa_weekly_audit" => {
            let alias = cfg_val.get("alias").and_then(|v| v.as_str()).unwrap_or("generalagent");
            if dry_run {
                run_status = "ok".into();
                json!({"dry_run": true, "alias": alias, "mode": "passive"})
            } else {
                match crate::csa_bridge::start_whitebox_audit(state, alias) {
                    Ok(out) => {
                        run_status = "dispatched".into();
                        mark_run(&run_status);
                        out
                    }
                    Err((_, msg)) => {
                        run_status = "error".into();
                        mark_run(&run_status);
                        json!({"ok": false, "error": msg})
                    }
                }
            }
        }
        other => {
            mark_run("unsupported_kind");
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_curator_digest_card_with_items_scores_and_overflow() {
        let items: Vec<Value> = (1..=10)
            .map(|i| json!({
                "platform": if i % 2 == 0 { "huggingface" } else { "arxiv" },
                "score": 8,
                "title": format!("Paper Title #{i} on Agent Context"),
                "category": "01-AI-Agents-与工作流"
            }))
            .collect();
        let card = format_curator_digest_card(&json!({
            "added_total": 10,
            "rejected_count": 3,
            "added_by_source": {"arxiv": 5, "huggingface": 5, "github": 0, "x": 0},
            "stage_ms": {"total_ms": 84841},
            "added_items": items
        }));
        assert!(card.contains("新增 10 条 · 4090 拒收 3 条"));
        assert!(card.contains("耗时 84.8s"));
        assert!(card.contains("[arXiv·8分] Paper Title #1"));
        assert!(card.contains("[HF·8分] Paper Title #2"));
        assert!(card.contains("分类：01-AI-Agents-与工作流"));
        assert!(card.contains("…其余 2 条已同步至 xagent/kb。"));
    }
}
