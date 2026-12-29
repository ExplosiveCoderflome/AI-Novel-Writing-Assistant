//! On-demand Aegis 2.0 operations: single-file scan, full scan, status builder,
//! owner action handlers, and read-only Atomic Red Team rule probe.

use crate::ipc::ControlState;
use crate::security_probes::inspect_file_metadata;
use crate::security_sentinel::{
    check_canaries_and_downloads, check_network_and_dns, refresh_posture,
};
use crate::security_win32::{resume_process, scan_file_with_defender, suspend_process};
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use ga_core::security::{
    apply_audience_bound_secrets, check_outbound_body_dlp, evaluate_canary_access,
    evaluate_clipboard_text, evaluate_dns_exfiltration, evaluate_download_artifact,
    evaluate_outbound_connection, evaluate_proxy_destination, is_protected_system_process,
    PostureReport, ProxyBinding, ProxyPolicy,
};
use std::net::IpAddr;
use std::sync::atomic::Ordering;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

pub fn scan_single_file(_state: &Arc<ControlState>, path: &Path) -> Value {
    let mut hasher = Sha256::new();
    let mut sample_buf = vec![0u8; 32_768];
    let mut sample_len = 0usize;
    if let Ok(mut f) = fs::File::open(path) {
        let mut chunk = [0u8; 8192];
        let mut first = true;
        while let Ok(n) = f.read(&mut chunk) {
            if n == 0 {
                break;
            }
            hasher.update(&chunk[..n]);
            if first {
                let take = n.min(sample_buf.len());
                sample_buf[..take].copy_from_slice(&chunk[..take]);
                sample_len = take;
                first = false;
            }
        }
    }
    let sha256 = hex::encode(hasher.finalize());
    let sample = String::from_utf8_lossy(&sample_buf[..sample_len]).to_string();
    let meta = inspect_file_metadata(path);
    let defender_clean = scan_file_with_defender(path);
    let fname = path.file_name().unwrap_or_default().to_string_lossy().to_string();
    let verdict = evaluate_download_artifact(
        &fname,
        &sample,
        meta.has_motw,
        meta.signed_valid,
        defender_clean,
    );
    json!({
        "path": path.to_string_lossy(),
        "sha256": sha256,
        "has_motw": meta.has_motw,
        "signed_valid": meta.signed_valid,
        "defender_clean": defender_clean,
        "severity": verdict.as_ref().map(|v| serde_json::to_value(v.0).unwrap_or(Value::Null)),
        "action": verdict.as_ref().map(|v| serde_json::to_value(v.1).unwrap_or(Value::Null)),
        "reason": verdict.as_ref().map(|v| v.2.clone()),
    })
}

pub fn run_full_security_scan(state: &Arc<ControlState>) -> Value {
    let posture = refresh_posture(state, false);
    check_canaries_and_downloads(state, false);
    check_network_and_dns(state, false);
    build_security_status(state, Some(posture))
}

pub fn build_security_status(
    state: &Arc<ControlState>,
    override_posture: Option<PostureReport>,
) -> Value {
    let now = Utc::now().timestamp();
    let Ok(sec) = state.security.lock() else {
        return json!({"error": "security state lock failed"});
    };
    let posture = override_posture.unwrap_or_else(|| sec.posture.clone());
    let open_alerts = sec
        .alerts
        .iter()
        .filter(|a| a.status == "open" || a.status == "suspended")
        .count();
    json!({
        "response_mode": sec.policy.response_mode,
        "clipboard_guard_enabled": sec.policy.clipboard_guard_enabled,
        "clipboard_active_now": sec.policy.is_clipboard_active(now),
        "clipboard_clear_after_secs": sec.policy.clipboard_clear_after_secs,
        "clipboard_clears_count": sec.clipboard_clears_count,
        "clipboard_last_cleared_utc": sec.clipboard_last_cleared_utc,
        "canaries_armed": sec.canaries.len(),
        "known_bad_ips_count": sec.policy.known_bad_ips.len(),
        "known_bad_domains_count": sec.policy.known_bad_domains.len(),
        "suspended_pids": sec.suspended_pids,
        "open_alerts_count": open_alerts,
        "sandbox_runs_count": state.sandbox_runs_count.load(Ordering::Relaxed),
        "proxy": crate::secretless_proxy::proxy_status_json(state),
        "supply_chain": read_supply_chain_compact(&state.data_dir),
        "posture": posture,
        "recent_alerts": sec.alerts.iter().rev().take(20).cloned().collect::<Vec<_>>(),
    })
}

pub fn handle_security_action(state: &Arc<ControlState>, payload: &Value) -> Result<Value, String> {
    let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("").trim();
    let alert_id = payload.get("alert_id").and_then(|v| v.as_str()).unwrap_or("").trim();
    let pid = payload.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let now = Utc::now().timestamp();

    let result = match action {
        "suspend" => {
            let pname = state
                .security
                .lock()
                .ok()
                .and_then(|s| {
                    s.alerts
                        .iter()
                        .find(|a| a.id == alert_id)
                        .and_then(|a| a.process_name.clone())
                })
                .unwrap_or_default();
            suspend_process(pid, &pname)?;
            if let Ok(mut sec) = state.security.lock() {
                sec.suspended_pids.insert(pid, pname);
                if let Some(a) = sec.alerts.iter_mut().find(|a| a.id == alert_id) {
                    a.status = "suspended".into();
                }
            }
            json!({"ok": true, "action": "suspend", "pid": pid})
        }
        "resume" => {
            resume_process(pid)?;
            if let Ok(mut sec) = state.security.lock() {
                sec.suspended_pids.remove(&pid);
                if let Some(a) = sec.alerts.iter_mut().find(|a| a.id == alert_id) {
                    a.status = "resumed".into();
                }
            }
            json!({"ok": true, "action": "resume", "pid": pid})
        }
        "allowlist" => {
            if let Ok(mut sec) = state.security.lock() {
                let mut proc_to_allow: Option<String> = None;
                if let Some(a) = sec.alerts.iter_mut().find(|a| a.id == alert_id) {
                    proc_to_allow = a.process_name.clone();
                    a.status = "allowlisted".into();
                }
                if let Some(p) = proc_to_allow {
                    sec.policy.allowlisted_processes.insert(p.to_ascii_lowercase());
                }
                let _ = sec.policy.save(&sec.policy_path);
            }
            json!({"ok": true, "action": "allowlist", "alert_id": alert_id})
        }
        "dismiss" => {
            if let Ok(mut sec) = state.security.lock() {
                if let Some(a) = sec.alerts.iter_mut().find(|a| a.id == alert_id) {
                    a.status = "dismissed".into();
                }
            }
            json!({"ok": true, "action": "dismiss", "alert_id": alert_id})
        }
        "pause_clipboard" => {
            let mins = payload
                .get("minutes")
                .and_then(|v| v.as_i64())
                .unwrap_or(15)
                .clamp(1, 240);
            if let Ok(mut sec) = state.security.lock() {
                sec.policy.clipboard_paused_until_unix = now + mins * 60;
                let _ = sec.policy.save(&sec.policy_path);
            }
            json!({"ok": true, "action": "pause_clipboard", "paused_minutes": mins})
        }
        "resume_clipboard" => {
            if let Ok(mut sec) = state.security.lock() {
                sec.policy.clipboard_paused_until_unix = 0;
                let _ = sec.policy.save(&sec.policy_path);
            }
            json!({"ok": true, "action": "resume_clipboard"})
        }
        other => return Err(format!("unknown security action: {other}")),
    };

    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(alert_id, "security_action", "owner", result.clone());
        }
    }
    Ok(result)
}

/// Pure read-only rule probe endpoint used by `eval/security_atomic_redteam.py`.
pub fn eval_atomic_probe(state: &Arc<ControlState>, payload: &Value) -> Value {
    let kind = payload.get("kind").and_then(|v| v.as_str()).unwrap_or("");
    let pol = state
        .security
        .lock()
        .map(|s| s.policy.clone())
        .unwrap_or_default();
    match kind {
        "dns" => {
            let dom = payload.get("domain").and_then(|v| v.as_str()).unwrap_or("");
            let v = evaluate_dns_exfiltration(dom);
            json!({"flagged": v.is_some(), "severity": v.as_ref().map(|x| x.0), "action": v.as_ref().map(|x| x.1), "reason": v.as_ref().map(|x| x.2.clone())})
        }
        "outbound" => {
            let v = evaluate_outbound_connection(
                payload.get("proc_name").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("exe_path").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("cmdline").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("remote_ip").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("remote_port").and_then(|v| v.as_u64()).unwrap_or(443) as u16,
                payload.get("is_first_seen").and_then(|v| v.as_bool()).unwrap_or(false),
                &pol,
            );
            json!({"flagged": v.is_some(), "severity": v.as_ref().map(|x| x.0), "action": v.as_ref().map(|x| x.1), "reason": v.as_ref().map(|x| x.2.clone())})
        }
        "clipboard" => {
            let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let hit = evaluate_clipboard_text(text, &[]);
            json!({"flagged": hit.is_some(), "hit": hit})
        }
        "download" => {
            let v = evaluate_download_artifact(
                payload.get("file_name").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("content_sample").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("has_motw").and_then(|v| v.as_bool()).unwrap_or(false),
                payload.get("signed_valid").and_then(|v| v.as_bool()),
                payload.get("defender_clean").and_then(|v| v.as_bool()),
            );
            json!({"flagged": v.is_some(), "severity": v.as_ref().map(|x| x.0), "action": v.as_ref().map(|x| x.1), "reason": v.as_ref().map(|x| x.2.clone())})
        }
        "canary" => {
            let v = evaluate_canary_access(
                payload.get("path").and_then(|v| v.as_str()).unwrap_or(""),
                payload.get("old_len").and_then(|v| v.as_u64()).unwrap_or(0),
                payload.get("old_mtime").and_then(|v| v.as_i64()).unwrap_or(0),
                payload.get("old_atime").and_then(|v| v.as_i64()).unwrap_or(0),
                payload.get("new_len").and_then(|v| v.as_u64()).unwrap_or(0),
                payload.get("new_mtime").and_then(|v| v.as_i64()).unwrap_or(0),
                payload.get("new_atime").and_then(|v| v.as_i64()).unwrap_or(0),
                payload.get("exists").and_then(|v| v.as_bool()).unwrap_or(true),
                payload.get("watch_read_access").and_then(|v| v.as_bool()).unwrap_or(false),
            );
            json!({"flagged": v.is_some(), "severity": v.as_ref().map(|x| x.0), "reason": v.as_ref().map(|x| x.2.clone())})
        }
        "protected_pid" => {
            let pid = payload.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let pname = payload.get("proc_name").and_then(|v| v.as_str()).unwrap_or("");
            let self_pid = if payload.get("use_self").and_then(|v| v.as_bool()).unwrap_or(false) {
                pid
            } else {
                std::process::id()
            };
            json!({"protected": is_protected_system_process(pid, self_pid, pname)})
        }
        "proxy_dest" => {
            let host = payload.get("host").and_then(|v| v.as_str()).unwrap_or("");
            let ips: Vec<IpAddr> = payload
                .get("resolved_ips")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().and_then(|s| s.parse::<IpAddr>().ok()))
                        .collect()
                })
                .unwrap_or_default();
            let allow = ProxyPolicy::default().default_allow_domains;
            match evaluate_proxy_destination(host, &ips, &allow) {
                Ok(()) => json!({"allowed": true}),
                Err(reason) => json!({"allowed": false, "reason": reason}),
            }
        }
        "proxy_audience" => {
            let target = payload.get("target_host").and_then(|v| v.as_str()).unwrap_or("");
            let bound = payload.get("bound_host").and_then(|v| v.as_str()).unwrap_or("");
            let placeholder = "ga_sl_v1_atomic000000000000";
            let binding = ProxyBinding {
                placeholder: placeholder.into(),
                audience_host: bound.into(),
                header_name: "Authorization".into(),
                value_prefix: "Bearer ".into(),
                secret_value: "atomic-dummy-secret-not-real".into(),
            };
            let mut hdrs = vec![("Authorization".into(), format!("Bearer {placeholder}"))];
            match apply_audience_bound_secrets(target, &mut hdrs, &[binding]) {
                Ok(n) => json!({"allowed": true, "substituted": n}),
                Err(reason) => json!({"allowed": false, "reason": reason}),
            }
        }
        "proxy_dlp" => {
            let body = payload.get("body").and_then(|v| v.as_str()).unwrap_or("");
            match check_outbound_body_dlp(body, &[], &[]) {
                Ok(()) => json!({"allowed": true}),
                Err(reason) => json!({"allowed": false, "reason": reason}),
            }
        }
        _ => json!({"error": "unknown probe kind"}),
    }
}

fn read_json_file(path: &Path) -> Option<Value> {
    fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok())
}

pub fn read_supply_chain_compact(data_dir: &Path) -> Value {
    let Some(sc) = read_json_file(&data_dir.join("supply_chain_latest.json")) else {
        return Value::Null;
    };
    json!({
        "checked_at_utc": sc.get("checked_at_utc").cloned().unwrap_or(Value::Null),
        "osv_status": sc.get("osv_status").cloned().unwrap_or(Value::Null),
        "packages_audited": sc.get("packages_audited").and_then(|v| v.as_u64()).unwrap_or(0),
        "malicious_count": sc.get("malicious_count").and_then(|v| v.as_u64()).unwrap_or(0),
        "cve_count": sc.get("cve_count").and_then(|v| v.as_u64()).unwrap_or(0),
        "skills_audited": sc.get("skills_audited").and_then(|v| v.as_u64()).unwrap_or(0),
        "skill_incident_count": sc.get("skill_incident_count").and_then(|v| v.as_u64()).unwrap_or(0),
    })
}

pub fn read_supply_chain_and_rsi_status(data_dir: &Path) -> Value {
    let sc = read_json_file(&data_dir.join("supply_chain_latest.json")).unwrap_or(Value::Null);
    let rsi = read_json_file(&data_dir.join("security_rsi_latest.json")).unwrap_or(Value::Null);
    let ioc = read_json_file(&data_dir.join("security_ioc_feed.json")).unwrap_or(Value::Null);
    json!({
        "supply_chain": sc,
        "security_rsi": rsi,
        "ioc_feed": ioc,
    })
}

pub fn run_supply_chain_guard_script(state: &ControlState, offline: bool) -> Value {
    let script = state.repo_root.join("scripts").join("ga_supply_chain_guard.py");
    let mut args = vec![
        "-X".into(),
        "utf8".into(),
        script.to_string_lossy().to_string(),
        "--repo-root".into(),
        state.repo_root.to_string_lossy().to_string(),
        "--data-dir".into(),
        state.data_dir.to_string_lossy().to_string(),
    ];
    if offline {
        args.push("--offline".into());
    }
    let parsed = match crate::security_sandbox::run_command_in_hardened_job(
        "python",
        &args,
        Some(&state.repo_root),
        Duration::from_secs(90),
    ) {
        Ok((code, stdout, _stderr)) => {
            serde_json::from_str::<Value>(stdout.trim()).unwrap_or_else(|_| {
                json!({"ok": false, "exit_code": code})
            })
        }
        Err(e) => json!({"ok": false, "error": e}),
    };
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                "supply-chain-guard",
                "supply_chain_scan_completed",
                "aegis_phase3",
                json!({
                    "ok": parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
                    "packages_audited": parsed.get("packages_audited").and_then(|v| v.as_u64()).unwrap_or(0),
                    "malicious_count": parsed.get("malicious_count").and_then(|v| v.as_u64()).unwrap_or(0),
                    "cve_count": parsed.get("cve_count").and_then(|v| v.as_u64()).unwrap_or(0),
                    "skills_audited": parsed.get("skills_audited").and_then(|v| v.as_u64()).unwrap_or(0),
                }),
            );
        }
    }
    let mal = parsed.get("malicious_count").and_then(|v| v.as_u64()).unwrap_or(0);
    if mal > 0 {
        let msg = format!("🚨 [Aegis SupplyChainGuard] 发现 {mal} 个恶意包（MAL-*）！请立即查看 /security/supply-chain/status。");
        let _ = crate::autonomy::notify_owner_via_gateway(
            &state.autonomy_cfg.gateway_notify_url,
            &msg,
            Some(&state.control_token),
            None,
        );
    }
    parsed
}

pub fn run_security_rsi_script(state: &ControlState, dry_run: bool) -> Value {
    let script = state.repo_root.join("scripts").join("ga_security_rsi.py");
    let mut args = vec![
        "-X".into(),
        "utf8".into(),
        script.to_string_lossy().to_string(),
        "--repo-root".into(),
        state.repo_root.to_string_lossy().to_string(),
        "--data-dir".into(),
        state.data_dir.to_string_lossy().to_string(),
    ];
    if dry_run {
        args.push("--dry-run".into());
    }
    let parsed = match crate::security_sandbox::run_command_in_hardened_job(
        "python",
        &args,
        Some(&state.repo_root),
        Duration::from_secs(90),
    ) {
        Ok((code, stdout, _stderr)) => {
            serde_json::from_str::<Value>(stdout.trim()).unwrap_or_else(|_| {
                json!({"ok": false, "exit_code": code})
            })
        }
        Err(e) => json!({"ok": false, "error": e}),
    };
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append("security-rsi", "security_rsi_completed", "aegis_phase3", parsed.clone());
        }
    }
    let _ = reload_ioc_feed_into_memory(state);
    parsed
}

/// Hot-reload Security-RSI `.ga-data/security_ioc_feed.json` (domains + hostile C2 IPs)
/// into Sentinel & Secretless Proxy memory.
pub fn reload_ioc_feed_into_memory(state: &ControlState) -> (usize, usize) {
    let Some(feed) = read_json_file(&state.data_dir.join("security_ioc_feed.json")) else {
        return (0, 0);
    };
    let domains: Vec<String> = feed
        .get("blocked_domains")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_ascii_lowercase()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let ips: Vec<String> = feed
        .get("blocked_ips")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    if let Ok(mut sec) = state.security.lock() {
        for d in &domains {
            sec.policy.known_bad_domains.insert(d.clone());
        }
        for ip in &ips {
            sec.policy.known_bad_ips.insert(ip.clone());
        }
    }
    if let Ok(mut px) = state.secretless_proxy.lock() {
        for d in &domains {
            px.allow_domains.remove(d);
            px.blocked_domains.insert(d.clone());
        }
        for ip in &ips {
            px.blocked_ips.insert(ip.clone());
        }
    }
    (domains.len(), ips.len())
}
