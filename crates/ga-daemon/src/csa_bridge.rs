//! Bridge connecting GeneralAgent v2.5 to CybersecurityAgent (`csa` CLI).
//! Enforces strict passive-by-default white-box audits, fail-closed Scope Lock
//! on active-lab requests, one-time in-memory HMAC approval secrets via Telegram,
//! and append-only FlightRecorder logging.

use crate::autonomy_gates::{deliver_file_via_gateway, notify_owner_via_gateway};
use crate::ipc::ControlState;
use crate::mission_workspace::{load_workspace_aliases, validate_alias_path};
use crate::project_loop_checks::validate_lab_scope_text;
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

const DEFAULT_CSA_REPO: &str = r"C:\Users\lilin\CybersecurityAgent";
const APPROVAL_TTL_SECS: u64 = 600;
const MAX_PENDING_APPROVALS: usize = 32;

#[derive(Debug, Clone)]
struct PendingCsaApproval {
    target: String,
    probes_path: String,
    autonomous: bool,
    created_at: Instant,
}

fn pending_approvals() -> &'static Mutex<HashMap<String, PendingCsaApproval>> {
    static MAP: OnceLock<Mutex<HashMap<String, PendingCsaApproval>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn prune_expired(map: &mut HashMap<String, PendingCsaApproval>) {
    let ttl = Duration::from_secs(APPROVAL_TTL_SECS);
    map.retain(|_, v| v.created_at.elapsed() < ttl);
    if map.len() > MAX_PENDING_APPROVALS {
        let mut keys: Vec<(String, Instant)> = map.iter().map(|(k, v)| (k.clone(), v.created_at)).collect();
        keys.sort_by_key(|(_, t)| *t);
        for (k, _) in keys.into_iter().take(map.len() - MAX_PENDING_APPROVALS) {
            map.remove(&k);
        }
    }
}

fn new_id(prefix: &str) -> String {
    let mut b = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut b);
    format!("{prefix}-{}", hex::encode(b))
}

fn mint_ephemeral_hmac_secret() -> String {
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn resolve_csa_bin() -> Option<PathBuf> {
    if let Ok(custom) = env::var("GA_CSA_BIN") {
        let p = PathBuf::from(custom.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    let mut w = Command::new("where.exe");
    crate::no_window(&mut w);
    let out = w.arg("csa.exe").output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

pub fn resolve_csa_repo() -> PathBuf {
    if let Ok(custom) = env::var("GA_CSA_REPO") {
        let p = PathBuf::from(custom.trim());
        if p.is_dir() {
            return p;
        }
    }
    PathBuf::from(DEFAULT_CSA_REPO)
}

fn safe_csa_env() -> Vec<(String, String)> {
    const KEEP: &[&str] = &[
        "PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP",
        "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "PATHEXT", "USERNAME",
    ];
    let mut vars: Vec<(String, String)> = KEEP
        .iter()
        .filter_map(|k| env::var(k).ok().map(|v| ((*k).to_string(), v)))
        .collect();
    vars.push(("PYTHONUTF8".into(), "1".into()));
    vars.push(("PYTHONIOENCODING".into(), "utf-8".into()));
    vars
}

pub fn build_passive_scope_yaml() -> &'static str {
    "allowed_hosts:\n  - 127.0.0.1\n  - localhost\nlab_cidrs:\n  - 127.0.0.0/8\nallowed_ports:\n  - 8088\nmode: passive\nrate_limit_rps: 5.0\nmax_concurrent_scans: 2\n"
}

fn list_recent_audits(data_dir: &Path) -> Vec<Value> {
    let dir = data_dir.join("csa-audits");
    let Ok(rd) = fs::read_dir(&dir) else { return Vec::new() };
    let mut rows: Vec<(String, Value)> = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path().join("summary.json");
        if let Ok(raw) = fs::read_to_string(&p) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                let ts = v.get("finished_at").and_then(|x| x.as_str()).unwrap_or("").to_string();
                rows.push((ts, v));
            }
        }
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    rows.into_iter().take(10).map(|(_, v)| v).collect()
}

pub fn build_csa_status(state: &ControlState) -> Value {
    let bin = resolve_csa_bin();
    let repo = resolve_csa_repo();
    let pending_count = pending_approvals()
        .lock()
        .map(|mut m| {
            prune_expired(&mut m);
            m.len()
        })
        .unwrap_or(0);
    json!({
        "available": bin.is_some() && repo.is_dir(),
        "csa_bin": bin.map(|p| p.display().to_string()),
        "csa_repo": repo.display().to_string(),
        "pending_approvals": pending_count,
        "recent_audits": list_recent_audits(&state.data_dir),
    })
}

pub fn start_whitebox_audit(state: &Arc<ControlState>, alias_raw: &str) -> Result<Value, (u16, String)> {
    let Some(csa_bin) = resolve_csa_bin() else {
        return Err((503, "csa.exe not found on PATH".into()));
    };
    let alias = {
        let clean = alias_raw.trim().trim_start_matches('@').to_ascii_lowercase();
        if clean.is_empty() { "generalagent".to_string() } else { clean }
    };
    let aliases = load_workspace_aliases(&state.data_dir, &state.repo_root);
    let entry = aliases
        .into_iter()
        .find(|a| a.alias == alias)
        .ok_or_else(|| (404, format!("unknown workspace alias '@{alias}'")))?;
    let target_path = validate_alias_path(&entry.path, &state.data_dir).map_err(|e| (403, e))?;
    let run_id = new_id("audit");
    let out_dir = state.data_dir.join("csa-audits").join(&run_id);
    fs::create_dir_all(&out_dir).map_err(|e| (500, format!("create audit dir: {e}")))?;
    let scope_file = out_dir.join("scope.passive.yaml");
    fs::write(&scope_file, build_passive_scope_yaml()).map_err(|e| (500, format!("write scope: {e}")))?;

    let st = Arc::clone(state);
    let run_id_t = run_id.clone();
    let alias_t = alias.clone();
    thread::spawn(move || {
        let mut cmd = Command::new(&csa_bin);
        crate::no_window(&mut cmd);
        cmd.env_clear()
            .envs(safe_csa_env())
            .args([
                "scan",
                "--scope",
                &scope_file.to_string_lossy(),
                "--target",
                "http://127.0.0.1:8088",
                "--source-dir",
                &target_path.to_string_lossy(),
                "--iac-dir",
                &target_path.to_string_lossy(),
                "--out-dir",
                &out_dir.to_string_lossy(),
                "--campaign-name",
                &format!("ga-audit-{alias_t}"),
                "--json",
            ]);
        let res = cmd.output();
        let finished_at = Utc::now().to_rfc3339();
        let (ok, summary_val, report_md) = match res {
            Ok(out) => {
                let parsed: Value = serde_json::from_slice(&out.stdout).unwrap_or_else(|_| {
                    json!({"allowed": false, "stderr": String::from_utf8_lossy(&out.stderr).trim()})
                });
                let md = parsed
                    .get("markdown_report_path")
                    .and_then(|v| v.as_str())
                    .map(PathBuf::from);
                (out.status.success(), parsed, md)
            }
            Err(e) => (false, json!({"error": e.to_string()}), None),
        };
        let record = json!({
            "run_id": run_id_t,
            "alias": alias_t,
            "mode": "passive",
            "ok": ok,
            "finished_at": finished_at,
            "result": summary_val,
        });
        let _ = fs::write(
            out_dir.join("summary.json"),
            serde_json::to_string_pretty(&record).unwrap_or_default(),
        );
        {
            let _lg = st.ledger_lock.lock();
            if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                let _ = lr.append(&run_id_t, "csa_whitebox_audit_finished", "csa_bridge", record.clone());
            }
        }
        let src_n = summary_val.get("source_findings").and_then(|v| v.as_u64()).unwrap_or(0);
        let iac_n = summary_val.get("iac_findings").and_then(|v| v.as_u64()).unwrap_or(0);
        let led_ok = summary_val.get("ledger_valid").and_then(|v| v.as_bool()).unwrap_or(false);
        let icon = if ok { "🛡️" } else { "❌" };
        let msg = format!(
            "{icon} 只读白盒安全审计完成（@{alias_t} · {run_id_t}）\n静态线索：{src_n} | IaC 配置线索：{iac_n} | 账本校验：{led_ok}\n（纯被动只读，未修改任何代码，未发起主动探测）"
        );
        let _ = notify_owner_via_gateway(&st.autonomy_cfg.gateway_notify_url, &msg, Some(&st.control_token), None);
        if ok {
            if let Some(md) = report_md {
                if md.is_file() {
                    let _ = deliver_file_via_gateway(
                        &st.autonomy_cfg.gateway_notify_url,
                        &md.to_string_lossy(),
                        &format!("{run_id_t} · @{alias_t} 安全审计报告"),
                        Some(&st.control_token),
                    );
                }
            }
        }
    });

    Ok(json!({
        "accepted": true,
        "run_id": run_id,
        "alias": alias,
        "mode": "passive",
    }))
}

pub fn request_active_lab_approval(state: &ControlState, payload: &Value) -> Result<Value, (u16, String)> {
    let target = payload.get("target").and_then(|v| v.as_str()).unwrap_or("").trim();
    if target.is_empty() {
        return Err((400, "target URL required".into()));
    }
    validate_lab_scope_text(target).map_err(|e| (403, e))?;
    let probes_path = payload.get("probes_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let autonomous = payload.get("autonomous").and_then(|v| v.as_bool()).unwrap_or(false);
    let approval_id = new_id("csa");

    {
        let mut map = pending_approvals().lock().map_err(|_| (500, "approval lock poisoned".to_string()))?;
        prune_expired(&mut map);
        map.insert(
            approval_id.clone(),
            PendingCsaApproval {
                target: target.to_string(),
                probes_path,
                autonomous,
                created_at: Instant::now(),
            },
        );
    }

    let card = format!(
        "🔐 请求主动靶场验证审批（{approval_id}）\n目标：{target}\n模式：active_lab（仅限本机/隔离靶场 · 一次性 HMAC 令牌）\n自主推理：{autonomous}\n10 分钟内有效，请确认："
    );
    let buttons = json!([[
        {"text": "✅ 批准（签发一次性HMAC）", "callback_data": format!("csa:approve:{approval_id}")},
        {"text": "❌ 拒绝", "callback_data": format!("csa:reject:{approval_id}")}
    ]]);
    let _ = notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &card, Some(&state.control_token), Some(buttons));
    Ok(json!({"approval_id": approval_id, "target": target, "status": "pending_owner_approval"}))
}

pub fn resolve_active_lab_approval(
    state: &Arc<ControlState>,
    approval_id: &str,
    decision: &str,
) -> Result<Value, (u16, String)> {
    let id = approval_id.trim();
    if id.is_empty() {
        return Err((400, "approval_id required".into()));
    }
    let pending = {
        let mut map = pending_approvals().lock().map_err(|_| (500, "approval lock poisoned".to_string()))?;
        prune_expired(&mut map);
        map.remove(id)
    }
    .ok_or_else(|| (404, format!("approval '{id}' not found or expired")))?;

    if decision.trim().eq_ignore_ascii_case("reject") {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
            let _ = lr.append(id, "csa_active_rejected", "csa_bridge", json!({"target": pending.target}));
        }
        return Ok(json!({"approval_id": id, "decision": "rejected"}));
    }
    if !decision.trim().eq_ignore_ascii_case("approve") {
        return Err((400, "decision must be 'approve' or 'reject'".into()));
    }
    let Some(csa_bin) = resolve_csa_bin() else {
        return Err((503, "csa.exe not found on PATH".into()));
    };
    let repo = resolve_csa_repo();
    let scope_file = repo.join("lab").join("scope.active-lab.example.yaml");
    if !scope_file.is_file() {
        return Err((500, format!("missing active-lab scope file: {}", scope_file.display())));
    }
    let out_dir = state.data_dir.join("csa-audits").join(id);
    fs::create_dir_all(&out_dir).map_err(|e| (500, format!("create audit dir: {e}")))?;
    let ephemeral_secret = mint_ephemeral_hmac_secret();

    let st = Arc::clone(state);
    let id_t = id.to_string();
    let target_t = pending.target.clone();
    thread::spawn(move || {
        let mut cmd = Command::new(&csa_bin);
        crate::no_window(&mut cmd);
        cmd.env_clear()
            .envs(safe_csa_env())
            .env("CSA_APPROVAL_SECRET", &ephemeral_secret)
            .args([
                "scan",
                "--scope",
                &scope_file.to_string_lossy(),
                "--target",
                &target_t,
                "--out-dir",
                &out_dir.to_string_lossy(),
                "--active",
                "--campaign-name",
                &format!("ga-active-{id_t}"),
                "--json",
            ]);
        if !pending.probes_path.is_empty() {
            cmd.args(["--probes", &pending.probes_path]);
        }
        if pending.autonomous {
            cmd.arg("--autonomous");
        }
        let res = cmd.output();
        let (ok, val) = match res {
            Ok(out) => (out.status.success(), serde_json::from_slice(&out.stdout).unwrap_or_else(|_| json!({}))),
            Err(e) => (false, json!({"error": e.to_string()})),
        };
        let _lg = st.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
            let _ = lr.append(&id_t, "csa_active_finished", "csa_bridge", json!({"ok": ok, "target": target_t, "confirmed": val.get("confirmed_count")}));
        }
        let confirmed = val.get("confirmed_count").and_then(|v| v.as_u64()).unwrap_or(0);
        let viol = val.get("scope_violations").and_then(|v| v.as_u64()).unwrap_or(0);
        let msg = format!(
            "{} 主动靶场验证结束（{id_t}）\n目标：{target_t}\n确认漏洞：{confirmed} | 越界：{viol}",
            if ok { "✅" } else { "❌" }
        );
        let _ = notify_owner_via_gateway(&st.autonomy_cfg.gateway_notify_url, &msg, Some(&st.control_token), None);
    });

    Ok(json!({"approval_id": id, "decision": "approved", "status": "dispatched"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passive_scope_forces_passive_and_loopback_only() {
        let y = build_passive_scope_yaml();
        assert!(y.contains("mode: passive"));
        assert!(y.contains("127.0.0.1"));
        assert!(!y.contains("active_lab"));
    }

    #[test]
    fn active_approval_blocks_public_target_and_handles_reject() {
        let dir = std::env::temp_dir().join(format!("ga-csa-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let state = Arc::new(ControlState::new(&dir, &dir));
        let err = request_active_lab_approval(&state, &json!({"target": "http://8.8.8.8"})).unwrap_err();
        assert_eq!(err.0, 403);
        let ok = request_active_lab_approval(&state, &json!({"target": "http://127.0.0.1:8088"})).unwrap();
        let aid = ok["approval_id"].as_str().unwrap();
        let rej = resolve_active_lab_approval(&state, aid, "reject").unwrap();
        assert_eq!(rej["decision"], "rejected");
        let _ = fs::remove_dir_all(&dir);
    }
}
