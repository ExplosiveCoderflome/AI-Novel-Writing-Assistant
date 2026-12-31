//! Data types, fail-closed Scope Lock, and verify-command allowlist for Project Loop (v2.4.0).

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::net::Ipv4Addr;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectMilestone {
    pub id: String,
    pub title: String,
    #[serde(default = "default_pending")]
    pub status: String,
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub verify_cmd: String,
    #[serde(default)]
    pub qa_gate: bool,
    #[serde(default = "default_effort")]
    pub effort: String,
    #[serde(default = "default_fix_rounds")]
    pub max_fix_rounds: usize,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub last_commit: String,
    #[serde(default)]
    pub last_run_at: String,
    #[serde(default)]
    pub last_error: String,
}

fn default_pending() -> String { "pending".into() }
fn default_effort() -> String { "medium".into() }
fn default_fix_rounds() -> usize { 3 }
fn default_main() -> String { "main".into() }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectStateFile {
    pub schema_version: u32,
    pub project: String,
    #[serde(default = "default_main")]
    pub default_branch: String,
    #[serde(default)]
    pub active_branch: String,
    #[serde(default)]
    pub security_scope_lock: bool,
    #[serde(default)]
    pub milestones: Vec<ProjectMilestone>,
}

fn is_allowed_lab_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 127 || a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168)
}

fn strip_token_punct(tok: &str) -> &str {
    tok.trim_matches(|c: char| matches!(c, ',' | ';' | ')' | '(' | '[' | ']' | '\'' | '"' | '`' | '>' | '<' | ':'))
}

/// Fail-closed check blocking non-loopback / non-RFC1918 IPv4 targets and external HTTP URLs.
pub fn validate_lab_scope_text(text: &str) -> Result<(), String> {
    for raw in text.split_whitespace() {
        let tok = strip_token_punct(raw);
        if tok.is_empty() {
            continue;
        }
        let lc = tok.to_ascii_lowercase();
        if lc.starts_with("http://") || lc.starts_with("https://") {
            let after_scheme = lc.split_once("://").map(|(_, r)| r).unwrap_or("");
            let host_port = after_scheme.split('/').next().unwrap_or("");
            let host = host_port.split(':').next().unwrap_or("").trim_matches(['[', ']']);
            if host == "localhost" {
                continue;
            }
            if let Ok(ip) = host.parse::<Ipv4Addr>() {
                if !is_allowed_lab_ipv4(ip) {
                    return Err(format!("security_scope_lock blocked non-lab URL host '{host}'"));
                }
                continue;
            }
            return Err(format!("security_scope_lock blocked external URL host '{host}'"));
        }
        let candidate = tok.split('/').next().unwrap_or(tok).split(':').next().unwrap_or(tok);
        if candidate.bytes().filter(|&b| b == b'.').count() == 3 {
            if let Ok(ip) = candidate.parse::<Ipv4Addr>() {
                if !is_allowed_lab_ipv4(ip) {
                    return Err(format!("security_scope_lock blocked non-lab IPv4 target '{ip}'"));
                }
            }
        }
    }
    Ok(())
}

/// Deterministic allowlist validator for milestone verification commands (no shell chaining).
pub fn validate_verify_command(cmd: &str, security_scope_lock: bool) -> Result<(), String> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("verify_cmd must be a single line".into());
    }
    for bad in [";", "&", "&&", "||", "|", "`", "$(", ">", "<"] {
        if trimmed.contains(bad) {
            return Err(format!("verify_cmd contains forbidden shell operator '{bad}'"));
        }
    }
    let lc = trimmed.to_ascii_lowercase();
    for bad in ["rm -rf", "rm -fr", "remove-item", "del /f", "format ", "eval/", "eval\\", ".ga-data"] {
        if lc.contains(bad) {
            return Err(format!("verify_cmd contains forbidden token '{bad}'"));
        }
    }
    const ALLOW_PREFIXES: &[&str] = &[
        "pytest",
        "python -m pytest",
        "cargo test",
        "cargo check",
        "go test",
        "npm test",
        "ruff check",
        "docker compose -f lab/docker-compose.lab.yml",
    ];
    let ok = ALLOW_PREFIXES.iter().any(|p| lc == *p || lc.starts_with(&format!("{p} ")));
    if !ok {
        return Err(format!("verify_cmd prefix not in deterministic allowlist: '{trimmed}'"));
    }
    if security_scope_lock {
        validate_lab_scope_text(trimmed)?;
    }
    Ok(())
}

/// Split command string into argv tokens without invoking a shell interpreter.
pub fn parse_cmd_tokens(cmd: &str) -> Result<Vec<String>, String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in cmd.chars() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => cur.push(ch),
            None if ch == '\'' || ch == '"' => quote = Some(ch),
            None if ch.is_whitespace() => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            None => cur.push(ch),
        }
    }
    if quote.is_some() {
        return Err("verify_cmd has unclosed quote".into());
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    Ok(tokens)
}

pub fn find_next_runnable_milestone(state_file: &ProjectStateFile) -> Option<&ProjectMilestone> {
    let done_ids: HashSet<&str> = state_file
        .milestones
        .iter()
        .filter(|m| m.status == "done")
        .map(|m| m.id.as_str())
        .collect();
    state_file.milestones.iter().find(|m| {
        (m.status == "pending" || m.status == "failed")
            && m.depends_on.iter().all(|dep| done_ids.contains(dep.as_str()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_state() -> ProjectStateFile {
        ProjectStateFile {
            schema_version: 1,
            project: "Demo".into(),
            default_branch: "main".into(),
            active_branch: "feat/demo".into(),
            security_scope_lock: true,
            milestones: vec![
                ProjectMilestone { id: "M0".into(), title: "Init".into(), status: "done".into(), prompt: "ok".into(), verify_cmd: "".into(), qa_gate: false, effort: "medium".into(), max_fix_rounds: 1, depends_on: vec![], last_commit: "".into(), last_run_at: "".into(), last_error: "".into() },
                ProjectMilestone { id: "M1".into(), title: "Core".into(), status: "pending".into(), prompt: "ok".into(), verify_cmd: "python -m pytest -q".into(), qa_gate: false, effort: "medium".into(), max_fix_rounds: 3, depends_on: vec!["M0".into()], last_commit: "".into(), last_run_at: "".into(), last_error: "".into() },
                ProjectMilestone { id: "M2".into(), title: "API".into(), status: "pending".into(), prompt: "ok".into(), verify_cmd: "python -m pytest -q".into(), qa_gate: false, effort: "high".into(), max_fix_rounds: 3, depends_on: vec!["M1".into()], last_commit: "".into(), last_run_at: "".into(), last_error: "".into() },
            ],
        }
    }

    #[test]
    fn resolves_next_runnable_milestone_respecting_dependencies() {
        let mut sf = sample_state();
        assert_eq!(find_next_runnable_milestone(&sf).unwrap().id, "M1");
        sf.milestones[1].status = "done".into();
        assert_eq!(find_next_runnable_milestone(&sf).unwrap().id, "M2");
        sf.milestones[2].status = "done".into();
        assert!(find_next_runnable_milestone(&sf).is_none());
    }

    #[test]
    fn validates_verify_commands_and_security_scope_lock() {
        assert!(validate_verify_command("python -m pytest tests/test_a.py -q", true).is_ok());
        assert!(validate_verify_command("cargo test --workspace", true).is_ok());
        assert!(validate_verify_command("pytest && whoami", true).is_err());
        assert!(validate_verify_command("pytest & whoami", true).is_err());
        assert!(validate_verify_command("powershell -Command Get-Process", true).is_err());
        assert!(validate_verify_command("python -m pytest http://127.0.0.1:8000", true).is_ok());
        assert!(validate_verify_command("python -m pytest http://10.0.0.5:8080", true).is_ok());
        assert!(validate_verify_command("python -m pytest http://8.8.8.8", true).is_err());
        assert!(validate_verify_command("python -m pytest --target https://example.com", true).is_err());
        assert!(validate_lab_scope_text("scan 1.1.1.1 now").is_err());
        assert!(validate_lab_scope_text("scan 192.168.1.10 and localhost").is_ok());
    }
}
