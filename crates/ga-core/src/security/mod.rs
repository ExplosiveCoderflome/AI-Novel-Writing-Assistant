//! Deterministic Aegis host and AI security primitives, policy, and data types.

pub mod proxy_rules;
pub mod rules;

pub use proxy_rules::{
    apply_audience_bound_secrets, check_outbound_body_dlp, evaluate_proxy_destination,
    is_domain_blocked, is_ip_blocked, is_ssrf_blocked_ip, scrub_secret_echo, ProxyBinding,
    ProxyPolicy, PLACEHOLDER_PREFIX,
};

pub use rules::{
    detect_invisible_prompt_injection, evaluate_canary_access, evaluate_canary_change,
    evaluate_clipboard_text, evaluate_dns_exfiltration, evaluate_download_artifact,
    evaluate_host_posture, evaluate_outbound_connection, shannon_entropy,
};

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

/// Severity levels for security findings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThreatSeverity {
    Info,
    Low,
    Medium,
    High,
    Critical,
}

/// Separation between confirmed threats and posture hardening advice (Cloudflare rule).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FindingKind {
    ConfirmedIncident,
    HardeningRecommendation,
}

/// Deterministic action chosen by the policy engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecurityAction {
    LogOnly,
    AlertOwner,
    SuspendProcess,
    ClearClipboard,
    QuarantineWarn,
}

/// Append-only alert record persisted to `.ga-data/security_alerts.jsonl`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecurityAlert {
    pub id: String,
    pub ts_utc: String,
    pub category: String,
    pub kind: FindingKind,
    pub severity: ThreatSeverity,
    pub title: String,
    pub detail: String,
    #[serde(default)]
    pub pid: Option<u32>,
    #[serde(default)]
    pub process_name: Option<String>,
    #[serde(default)]
    pub process_path: Option<String>,
    #[serde(default)]
    pub remote_addr: Option<String>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    pub auto_action: SecurityAction,
    pub status: String,
}

/// Broad inbound Windows Firewall rule surfaced during read-only exposure audits.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExposedRule {
    pub name: String,
    pub display_name: String,
    pub profile: String,
    pub local_port: String,
    pub remote_address: String,
    pub recommendation: String,
}

/// Latest host posture snapshot exposed via `GET /security/status`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PostureReport {
    pub checked_at_utc: String,
    pub score: u8,
    pub defender_enabled: bool,
    pub tamper_protected: bool,
    pub signature_age_days: i64,
    pub firewall_all_enabled: bool,
    pub confirmed_incidents: Vec<String>,
    pub hardening_recommendations: Vec<String>,
    pub exposed_rules: Vec<ExposedRule>,
    pub persistence_diffs: Vec<String>,
}

/// Redacted clipboard detection summary — never contains raw secret text.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ClipboardHit {
    pub kind: String,
    pub sha256: String,
    pub redacted_label: String,
    pub invisible_chars_count: usize,
}

/// Owner-tunable security policy persisted at `.ga-data/security_policy.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecurityPolicy {
    /// `"graded"` (auto-suspend on Critical) or `"monitor"` (alert only).
    pub response_mode: String,
    pub clipboard_guard_enabled: bool,
    pub clipboard_clear_after_secs: u64,
    pub clipboard_paused_until_unix: i64,
    pub allowlisted_processes: BTreeSet<String>,
    pub allowlisted_remote_ips: BTreeSet<String>,
    pub known_bad_ips: BTreeSet<String>,
    pub known_bad_domains: BTreeSet<String>,
}

impl Default for SecurityPolicy {
    fn default() -> Self {
        let allow_procs = [
            "chrome.exe",
            "msedge.exe",
            "firefox.exe",
            "brave.exe",
            "code.exe",
            "cursor.exe",
            "antigravity.exe",
            "agy.exe",
            "claude.exe",
            "codex.exe",
            "telegram.exe",
            "tailscaled.exe",
            "tailscale.exe",
            "syncthing.exe",
            "onedrive.exe",
            "googledrivefs.exe",
            "ollama.exe",
            "ollama app.exe",
            "svchost.exe",
            "lsass.exe",
            "system",
            "msmpeng.exe",
            "ga-daemon.exe",
            "ga-gateway.exe",
            "ga-tray.exe",
            "git.exe",
            "git-remote-https.exe",
            "cargo.exe",
            "rustc.exe",
            "wechat.exe",
            "weixin.exe",
            "slack.exe",
            "discord.exe",
            "teams.exe",
            "ms-teams.exe",
            "zoom.exe",
            "whatsapp.root.exe",
            "whatsapp.exe",
            "msedgewebview2.exe",
            "webview2.exe",
            "feishu.exe",
            "lark.exe",
            "dingtalk.exe",
            "notion.exe",
            "obsidian.exe",
            "spotify.exe",
            "steam.exe",
            "steamwebhelper.exe",
            "nvcontainer.exe",
            "nvidia share.exe",
            "microsoftedgeupdate.exe",
            "searchhost.exe",
            "widgets.exe",
            "phoneexperiencehost.exe",
        ]
        .into_iter()
        .map(|s| s.to_string())
        .collect();

        Self {
            response_mode: "graded".to_string(),
            clipboard_guard_enabled: true,
            clipboard_clear_after_secs: 60,
            clipboard_paused_until_unix: 0,
            allowlisted_processes: allow_procs,
            allowlisted_remote_ips: BTreeSet::new(),
            known_bad_ips: BTreeSet::new(),
            known_bad_domains: BTreeSet::new(),
        }
    }
}

impl SecurityPolicy {
    pub fn load_or_default(path: &Path) -> Self {
        let defaults = Self::default();
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(mut parsed) = serde_json::from_str::<Self>(&raw) {
                for proc_name in defaults.allowlisted_processes {
                    parsed.allowlisted_processes.insert(proc_name);
                }
                return parsed;
            }
        }
        defaults
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create_dir_all failed: {e}"))?;
        }
        let tmp = path.with_extension("json.tmp");
        let body =
            serde_json::to_string_pretty(self).map_err(|e| format!("serialize failed: {e}"))?;
        fs::write(&tmp, body).map_err(|e| format!("write tmp failed: {e}"))?;
        fs::rename(&tmp, path).map_err(|e| format!("rename failed: {e}"))?;
        Ok(())
    }

    pub fn is_process_allowlisted(&self, proc_name: &str) -> bool {
        let lower = proc_name.trim().to_ascii_lowercase();
        self.allowlisted_processes.contains(&lower)
    }

    pub fn is_clipboard_active(&self, now_unix: i64) -> bool {
        self.clipboard_guard_enabled && now_unix >= self.clipboard_paused_until_unix
    }
}

/// Fail-closed guard refusing suspension of kernel, Windows core, or GeneralAgent processes.
pub fn is_protected_system_process(pid: u32, self_pid: u32, proc_name: &str) -> bool {
    if pid < 100 || pid == self_pid {
        return true;
    }
    let lower = proc_name.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        ""
            | "system"
            | "idle"
            | "registry"
            | "smss.exe"
            | "csrss.exe"
            | "wininit.exe"
            | "services.exe"
            | "lsass.exe"
            | "winlogon.exe"
            | "svchost.exe"
            | "explorer.exe"
            | "dwm.exe"
            | "fontdrvhost.exe"
            | "msmpeng.exe"
            | "securityhealthservice.exe"
            | "ga-daemon.exe"
            | "ga-tray.exe"
            | "ga-gateway.exe"
    )
}
