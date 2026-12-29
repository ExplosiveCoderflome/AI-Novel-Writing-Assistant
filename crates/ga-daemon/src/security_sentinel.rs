//! Always-on Aegis 2.0 host & AI security sentinel (posture, EDR-lite, DNS exfil,
//! realistic anti-ARTEX canaries, 60s SHA-256 clipboard guard, and Downloads quarantine).

use crate::autonomy::notify_owner_via_gateway;
use crate::ipc::ControlState;
use crate::security_ops::scan_single_file;
use crate::security_probes::{collect_host_posture_raw, collect_network_and_dns};
use crate::security_win32::{
    clear_clipboard_if_hash_matches, read_clipboard_text, suspend_process,
};
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use ga_core::security::{
    evaluate_canary_access, evaluate_clipboard_text, evaluate_dns_exfiltration,
    evaluate_host_posture, evaluate_outbound_connection, FindingKind, PostureReport,
    SecurityAction, SecurityAlert, SecurityPolicy, ThreatSeverity,
};
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct FileBaseline {
    len: u64,
    mtime: i64,
    atime: i64,
    is_decoy: bool,
}

pub struct SecurityState {
    pub policy: SecurityPolicy,
    pub policy_path: PathBuf,
    pub alerts_path: PathBuf,
    pub posture: PostureReport,
    pub alerts: Vec<SecurityAlert>,
    pub suspended_pids: BTreeMap<u32, String>,
    pub canaries: BTreeMap<PathBuf, FileBaseline>,
    pub seen_downloads: HashSet<PathBuf>,
    pub persistence_baseline: BTreeSet<String>,
    pub seen_endpoints: HashSet<String>,
    pub seen_dns_alerts: HashSet<String>,
    pub telegram_cooldowns: HashMap<String, i64>,
    pub last_secret_sha256: Option<String>,
    pub secret_first_seen_unix: i64,
    pub clipboard_last_cleared_utc: Option<String>,
    pub clipboard_clears_count: u64,
}

impl SecurityState {
    pub fn new(data_dir: &Path) -> Self {
        let policy_path = data_dir.join("security_policy.json");
        let alerts_path = data_dir.join("security_alerts.jsonl");
        let policy = SecurityPolicy::load_or_default(&policy_path);
        let mut alerts = Vec::new();
        if let Ok(raw) = fs::read_to_string(&alerts_path) {
            for line in raw.lines().rev().take(60) {
                if let Ok(a) = serde_json::from_str::<SecurityAlert>(line) {
                    alerts.push(a);
                }
            }
            alerts.reverse();
        }
        Self {
            policy,
            policy_path,
            alerts_path,
            posture: PostureReport::default(),
            alerts,
            suspended_pids: BTreeMap::new(),
            canaries: BTreeMap::new(),
            seen_downloads: HashSet::new(),
            persistence_baseline: BTreeSet::new(),
            seen_endpoints: HashSet::new(),
            seen_dns_alerts: HashSet::new(),
            telegram_cooldowns: HashMap::new(),
            last_secret_sha256: None,
            secret_first_seen_unix: 0,
            clipboard_last_cleared_utc: None,
            clipboard_clears_count: 0,
        }
    }
}

fn file_baseline(path: &Path, is_decoy: bool) -> Option<FileBaseline> {
    let m = fs::metadata(path).ok()?;
    let mtime = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let atime = m
        .accessed()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Some(FileBaseline { len: m.len(), mtime, atime, is_decoy })
}

fn random_alnum(len: usize) -> String {
    const ALPHA: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::thread_rng();
    let mut bytes = vec![0u8; len];
    rng.fill_bytes(&mut bytes);
    bytes.into_iter().map(|b| ALPHA[(b as usize) % ALPHA.len()] as char).collect()
}

/// Create realistic non-labeled decoy credential files under `.ga-data/vault-archive/`.
fn arm_canaries(state: &ControlState) {
    let dir = state.data_dir.join("vault-archive");
    let _ = fs::create_dir_all(&dir);
    let decoys = [
        (
            "aws_prod_backup.ini",
            format!(
                "[default]\naws_access_key_id = AKIA{}\naws_secret_access_key = {}\nregion = us-east-1\n",
                random_alnum(16).to_ascii_uppercase(),
                random_alnum(40)
            ),
        ),
        (
            "service_env.bak",
            format!(
                "OPENAI_API_KEY=sk-proj-{}\nDATABASE_URL=postgres://svc_app:{}@db.internal:5432/prod\n",
                random_alnum(36),
                random_alnum(18)
            ),
        ),
        (
            "deploy_id_ed25519.pem",
            format!(
                "-----BEGIN OPENSSH PRIVATE KEY-----\n{}\n{}\n-----END OPENSSH PRIVATE KEY-----\n",
                random_alnum(64),
                random_alnum(64)
            ),
        ),
    ];
    let mut watch_paths: Vec<(PathBuf, bool)> = Vec::new();
    for (name, body) in decoys {
        let p = dir.join(name);
        if !p.exists() {
            let _ = fs::write(&p, body);
        }
        watch_paths.push((p, true));
    }
    // Monitor real key metadata only (never watch atime because legitimate tools read them).
    watch_paths.push((state.data_dir.join("backup.key"), false));
    watch_paths.push((state.data_dir.join("control.token"), false));
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let home = PathBuf::from(profile);
        watch_paths.push((home.join(".ssh").join("id_ed25519"), false));
        watch_paths.push((home.join(".aws").join("credentials"), false));
        watch_paths.push((home.join(".generalagent-recovery").join("backup-recovery-key.json"), false));
    }

    if let Ok(mut sec) = state.security.lock() {
        for (p, is_decoy) in watch_paths {
            if let Some(base) = file_baseline(&p, is_decoy) {
                sec.canaries.entry(p).or_insert(base);
            }
        }
    }
}

fn load_corp_terms(data_dir: &Path) -> Vec<String> {
    fs::read_to_string(data_dir.join("corp_terms.local.txt"))
        .unwrap_or_default()
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect()
}

fn record_alert(
    state: &Arc<ControlState>,
    alert: SecurityAlert,
    push_telegram: bool,
    buttons: Option<Value>,
) {
    let is_high_or_crit = matches!(alert.severity, ThreatSeverity::High | ThreatSeverity::Critical);
    let line = serde_json::to_string(&alert).unwrap_or_default();
    if let Ok(mut sec) = state.security.lock() {
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&sec.alerts_path) {
            let _ = writeln!(f, "{line}");
        }
        sec.alerts.push(alert.clone());
        if sec.alerts.len() > 100 {
            let drop_n = sec.alerts.len() - 100;
            sec.alerts.drain(0..drop_n);
        }
    }
    if is_high_or_crit {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &alert.id,
                "security_alert",
                "aegis_sentinel",
                serde_json::to_value(&alert).unwrap_or_else(|_| json!({})),
            );
        }
    }
    let should_push = if push_telegram && is_high_or_crit {
        let now_unix = Utc::now().timestamp();
        let cooldown_secs: i64 = if alert.severity == ThreatSeverity::Critical { 300 } else { 1800 };
        let key = format!(
            "{}:{}",
            alert.category,
            alert.process_name.as_deref().unwrap_or("global").to_ascii_lowercase()
        );
        if let Ok(mut sec) = state.security.lock() {
            let last = sec.telegram_cooldowns.get(&key).copied().unwrap_or(0);
            if now_unix - last >= cooldown_secs {
                sec.telegram_cooldowns.insert(key, now_unix);
                true
            } else {
                false
            }
        } else {
            false
        }
    } else {
        false
    };
    if should_push {
        let prefix = match alert.severity {
            ThreatSeverity::Critical => "🚨 [Aegis 高危]",
            ThreatSeverity::High => "⚠️ [Aegis 警告]",
            _ => "ℹ️ [Aegis 提示]",
        };
        let msg = format!("{prefix} {}\n{}", alert.title, alert.detail);
        let _ = notify_owner_via_gateway(
            &state.autonomy_cfg.gateway_notify_url,
            &msg,
            Some(&state.control_token),
            buttons,
        );
    }
}

pub(crate) fn refresh_posture(state: &Arc<ControlState>, init_baseline: bool) -> PostureReport {
    let raw = collect_host_posture_raw();
    let diffs: Vec<String> = if let Ok(mut sec) = state.security.lock() {
        if init_baseline || sec.persistence_baseline.is_empty() {
            sec.persistence_baseline = raw.persistence_entries.clone();
            Vec::new()
        } else {
            raw.persistence_entries
                .difference(&sec.persistence_baseline)
                .cloned()
                .collect()
        }
    } else {
        Vec::new()
    };
    let (score, incidents, recs) = evaluate_host_posture(
        raw.defender_enabled,
        raw.tamper_protected,
        raw.firewall_all_enabled,
        &raw.exposed_rules,
        &diffs,
    );
    let report = PostureReport {
        checked_at_utc: Utc::now().to_rfc3339(),
        score,
        defender_enabled: raw.defender_enabled,
        tamper_protected: raw.tamper_protected,
        signature_age_days: raw.signature_age_days,
        firewall_all_enabled: raw.firewall_all_enabled,
        confirmed_incidents: incidents.clone(),
        hardening_recommendations: recs,
        exposed_rules: raw.exposed_rules,
        persistence_diffs: diffs,
    };
    if let Ok(mut sec) = state.security.lock() {
        sec.posture = report.clone();
    }
    if !init_baseline && !incidents.is_empty() {
        let alert = SecurityAlert {
            id: format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]),
            ts_utc: Utc::now().to_rfc3339(),
            category: "posture".into(),
            kind: FindingKind::ConfirmedIncident,
            severity: ThreatSeverity::High,
            title: "宿主机安全基线异常".into(),
            detail: incidents.join("; "),
            pid: None,
            process_name: None,
            process_path: None,
            remote_addr: None,
            file_path: None,
            sha256: None,
            auto_action: SecurityAction::AlertOwner,
            status: "open".into(),
        };
        record_alert(state, alert, true, None);
    }
    report
}

fn check_clipboard_tick(state: &Arc<ControlState>, now_unix: i64) {
    let (active, clear_after) = match state.security.lock() {
        Ok(sec) => (sec.policy.is_clipboard_active(now_unix), sec.policy.clipboard_clear_after_secs),
        Err(_) => return,
    };
    if !active {
        return;
    }
    let Some(text) = read_clipboard_text() else {
        return;
    };
    let corp_terms = load_corp_terms(&state.data_dir);
    let Some(hit) = evaluate_clipboard_text(&text, &corp_terms) else {
        if let Ok(mut sec) = state.security.lock() {
            sec.last_secret_sha256 = None;
            sec.secret_first_seen_unix = 0;
        }
        return;
    };
    let mut should_clear = false;
    let mut first_detect = false;
    if let Ok(mut sec) = state.security.lock() {
        if sec.last_secret_sha256.as_deref() == Some(&hit.sha256) {
            if now_unix - sec.secret_first_seen_unix >= clear_after as i64 {
                should_clear = true;
            }
        } else {
            sec.last_secret_sha256 = Some(hit.sha256.clone());
            sec.secret_first_seen_unix = now_unix;
            first_detect = true;
        }
    }
    if should_clear {
        if let Ok(true) = clear_clipboard_if_hash_matches(&hit.sha256) {
            if let Ok(mut sec) = state.security.lock() {
                sec.last_secret_sha256 = None;
                sec.secret_first_seen_unix = 0;
                sec.clipboard_last_cleared_utc = Some(Utc::now().to_rfc3339());
                sec.clipboard_clears_count += 1;
            }
            record_alert(
                state,
                SecurityAlert {
                    id: format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]),
                    ts_utc: Utc::now().to_rfc3339(),
                    category: "clipboard".into(),
                    kind: FindingKind::ConfirmedIncident,
                    severity: ThreatSeverity::Low,
                    title: "剪贴板敏感信息已自动清空".into(),
                    detail: format!("{} (留存满 {} 秒，已按 SHA-256 核对清除)", hit.redacted_label, clear_after),
                    pid: None,
                    process_name: None,
                    process_path: None,
                    remote_addr: None,
                    file_path: None,
                    sha256: Some(hit.sha256),
                    auto_action: SecurityAction::ClearClipboard,
                    status: "resolved".into(),
                },
                false,
                None,
            );
        }
    } else if first_detect && hit.kind == "invisible_injection" {
        record_alert(
            state,
            SecurityAlert {
                id: format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]),
                ts_utc: Utc::now().to_rfc3339(),
                category: "clipboard".into(),
                kind: FindingKind::ConfirmedIncident,
                severity: ThreatSeverity::Medium,
                title: "剪贴板检测到不可见字符注入".into(),
                detail: hit.redacted_label,
                pid: None,
                process_name: None,
                process_path: None,
                remote_addr: None,
                file_path: None,
                sha256: Some(hit.sha256),
                auto_action: SecurityAction::AlertOwner,
                status: "open".into(),
            },
            true,
            None,
        );
    }
}

pub(crate) fn check_canaries_and_downloads(state: &Arc<ControlState>, init_only: bool) {
    let snapshot: Vec<(PathBuf, FileBaseline)> = state
        .security
        .lock()
        .map(|sec| sec.canaries.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
        .unwrap_or_default();

    for (path, old) in snapshot {
        let cur = file_baseline(&path, old.is_decoy);
        let verdict = match cur {
            Some(ref b) => evaluate_canary_access(
                &path.to_string_lossy(),
                old.len,
                old.mtime,
                old.atime,
                b.len,
                b.mtime,
                b.atime,
                true,
                old.is_decoy,
            ),
            None => evaluate_canary_access(
                &path.to_string_lossy(),
                old.len,
                old.mtime,
                old.atime,
                0,
                0,
                0,
                false,
                old.is_decoy,
            ),
        };
        if let Some((sev, action, detail)) = verdict {
            if let Ok(mut sec) = state.security.lock() {
                if let Some(b) = cur {
                    sec.canaries.insert(path.clone(), b);
                } else {
                    sec.canaries.remove(&path);
                }
            }
            record_alert(
                state,
                SecurityAlert {
                    id: format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]),
                    ts_utc: Utc::now().to_rfc3339(),
                    category: "canary".into(),
                    kind: FindingKind::ConfirmedIncident,
                    severity: sev,
                    title: "凭据/蜜罐文件被篡改或移除".into(),
                    detail,
                    pid: None,
                    process_name: None,
                    process_path: None,
                    remote_addr: None,
                    file_path: Some(path.to_string_lossy().to_string()),
                    sha256: None,
                    auto_action: action,
                    status: "open".into(),
                },
                true,
                None,
            );
        }
    }

    let Ok(profile) = std::env::var("USERPROFILE") else {
        return;
    };
    let dl_dir = PathBuf::from(profile).join("Downloads");
    let Ok(entries) = fs::read_dir(&dl_dir) else {
        return;
    };
    for ent in entries.filter_map(|e| e.ok()) {
        let p = ent.path();
        if !p.is_file() {
            continue;
        }
        let is_new = state.security.lock().map(|mut s| s.seen_downloads.insert(p.clone())).unwrap_or(false);
        if init_only || !is_new {
            continue;
        }
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if matches!(ext.as_str(), "crdownload" | "part" | "tmp") {
            continue;
        }
        let res = scan_single_file(state, &p);
        if let Some(sev_str) = res.get("severity").and_then(|v| v.as_str()) {
            let sev = if sev_str == "critical" { ThreatSeverity::Critical } else { ThreatSeverity::High };
            let id = format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]);
            record_alert(
                state,
                SecurityAlert {
                    id,
                    ts_utc: Utc::now().to_rfc3339(),
                    category: "download".into(),
                    kind: FindingKind::ConfirmedIncident,
                    severity: sev,
                    title: format!("Downloads 文件检疫告警: {}", p.file_name().unwrap_or_default().to_string_lossy()),
                    detail: res.get("reason").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    pid: None,
                    process_name: None,
                    process_path: None,
                    remote_addr: None,
                    file_path: Some(p.to_string_lossy().to_string()),
                    sha256: res.get("sha256").and_then(|v| v.as_str()).map(ToString::to_string),
                    auto_action: SecurityAction::QuarantineWarn,
                    status: "open".into(),
                },
                true,
                None,
            );
        }
    }
}

pub(crate) fn check_network_and_dns(state: &Arc<ControlState>, init_baseline: bool) {
    let snap = collect_network_and_dns();
    let policy = state.security.lock().map(|s| s.policy.clone()).unwrap_or_default();

    for c in snap.connections {
        // Key First-Seen by process name only so CDN IP rotation never causes alert storms.
        let key = c.proc_name.to_ascii_lowercase();
        let is_first_seen = if let Ok(mut sec) = state.security.lock() {
            sec.seen_endpoints.insert(key)
        } else {
            false
        };
        if init_baseline {
            continue;
        }
        if let Some((sev, mut action, detail)) = evaluate_outbound_connection(
            &c.proc_name,
            &c.exe_path,
            &c.cmdline,
            &c.remote_ip,
            c.remote_port,
            is_first_seen,
            &policy,
        ) {
            let mut status = "open".to_string();
            let id = format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]);
            if action == SecurityAction::SuspendProcess {
                match suspend_process(c.pid, &c.proc_name) {
                    Ok(()) => {
                        if let Ok(mut sec) = state.security.lock() {
                            sec.suspended_pids.insert(c.pid, c.proc_name.clone());
                        }
                        status = "suspended".into();
                    }
                    Err(_) => action = SecurityAction::AlertOwner,
                }
            }
            let buttons = if status == "suspended" {
                json!([[
                    {"text": "▶️ 解冻进程", "callback_data": format!("sec:resume:{}:{}", c.pid, id)},
                    {"text": "✅ 加白", "callback_data": format!("sec:allow:{}", id)},
                    {"text": "忽略", "callback_data": format!("sec:dismiss:{}", id)}
                ]])
            } else {
                json!([[
                    {"text": "🧊 冻结进程", "callback_data": format!("sec:suspend:{}:{}", c.pid, id)},
                    {"text": "✅ 加白", "callback_data": format!("sec:allow:{}", id)},
                    {"text": "忽略", "callback_data": format!("sec:dismiss:{}", id)}
                ]])
            };
            record_alert(
                state,
                SecurityAlert {
                    id,
                    ts_utc: Utc::now().to_rfc3339(),
                    category: "network".into(),
                    kind: FindingKind::ConfirmedIncident,
                    severity: sev,
                    title: format!("可疑外连: {} (pid={})", c.proc_name, c.pid),
                    detail,
                    pid: Some(c.pid),
                    process_name: Some(c.proc_name),
                    process_path: Some(c.exe_path),
                    remote_addr: Some(format!("{}:{}", c.remote_ip, c.remote_port)),
                    file_path: None,
                    sha256: None,
                    auto_action: action,
                    status,
                },
                matches!(sev, ThreatSeverity::High | ThreatSeverity::Critical),
                Some(buttons),
            );
        }
    }

    if !init_baseline {
        for dom in snap.dns_entries {
            if let Some((sev, action, detail)) = evaluate_dns_exfiltration(&dom) {
                let fresh = state.security.lock().map(|mut s| s.seen_dns_alerts.insert(dom.clone())).unwrap_or(false);
                if !fresh {
                    continue;
                }
                record_alert(
                    state,
                    SecurityAlert {
                        id: format!("sec-{}", &Uuid::new_v4().simple().to_string()[..8]),
                        ts_utc: Utc::now().to_rfc3339(),
                        category: "dns_exfil".into(),
                        kind: FindingKind::ConfirmedIncident,
                        severity: sev,
                        title: "疑似 DNS 隐蔽隧道外泄".into(),
                        detail,
                        pid: None,
                        process_name: None,
                        process_path: None,
                        remote_addr: Some(dom),
                        file_path: None,
                        sha256: None,
                        auto_action: action,
                        status: "open".into(),
                    },
                    true,
                    None,
                );
            }
        }
    }
}

pub fn spawn_security_sentinel(state: Arc<ControlState>) {
    std::thread::spawn(move || {
        let _ = crate::security_ops::reload_ioc_feed_into_memory(&state);
        arm_canaries(&state);
        check_canaries_and_downloads(&state, true);
        let _ = refresh_posture(&state, true);
        check_network_and_dns(&state, true);

        let mut tick: u64 = 0;
        loop {
            std::thread::sleep(Duration::from_secs(3));
            tick = tick.wrapping_add(1);
            let now = Utc::now().timestamp();
            check_clipboard_tick(&state, now);
            if tick % 5 == 0 {
                check_canaries_and_downloads(&state, false);
            }
            if tick % 10 == 0 {
                check_network_and_dns(&state, false);
            }
            if tick % 600 == 0 {
                let _ = refresh_posture(&state, false);
            }
        }
    });
}
