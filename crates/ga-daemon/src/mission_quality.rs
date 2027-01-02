//! Cross-domain mission quality gates, routing, live progress, and read-only
//! critic review helpers (v2.11.0).

use crate::mission_workers::{run_agy_worker, strip_ansi};
use ga_core::privacy::encoded_dlp::{decode_base64_str, unescape_json_text};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;

const MAX_AUDIT_FILE_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB per artifact
const MAX_SNAPSHOT_FILES: usize = 2_000;
const MAX_HASH_FILE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_MISSING_PATH_SAMPLES: usize = 20;
const MAX_CITED_PATHS_CHECKED: usize = 100;
const MAX_CRITIC_SUMMARY_CHARS: usize = 3_000;
const CRITIC_TIMEOUT_SECS: i64 = 180;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeliverableAuditReport {
    pub passed: bool,
    pub files_audited: usize,
    pub invalid_json_files: Vec<String>,
    pub bom_files: Vec<String>,
    pub secret_findings: Vec<String>,
    pub cited_paths_checked: usize,
    pub cited_paths_existing: usize,
    pub cited_paths_missing: Vec<String>,
    pub blocking_reasons: Vec<String>,
}

/// Smarter worker selection for cross-domain and structurally complex missions.
pub fn select_worker_for_mission(
    requested: &str,
    prompt: &str,
    effort: &str,
    has_reference_workspaces: bool,
    expected_artifacts_count: usize,
) -> &'static str {
    let base = crate::mission_runner::select_worker(requested, prompt);
    let req_lc = requested.trim().to_ascii_lowercase();
    if req_lc != "auto" && !req_lc.is_empty() {
        return base;
    }
    if base == "local-4090" || base == "agy" {
        return base;
    }
    if effort.trim().eq_ignore_ascii_case("high")
        || has_reference_workspaces
        || expected_artifacts_count >= 2
        || prompt.chars().count() >= 500
    {
        return "agy";
    }
    let lc = prompt.to_ascii_lowercase();
    const CROSS_DOMAIN_HINTS: &[&str] = &[
        "architecture", "rfc", "threat model", "stride", "security", "design",
        "benchmark", "evaluation", "mcp", "gateway", "audit", "compliance",
        "strategy", "schema", "架构", "安全", "威胁建模", "评估", "方案",
        "设计", "对比", "跨仓",
    ];
    if CROSS_DOMAIN_HINTS.iter().any(|h| lc.contains(h) || prompt.contains(h)) {
        "agy"
    } else {
        "hermes"
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct FileSig {
    pub size: u64,
    pub sha256: String,
}

fn sha256_file(path: &Path) -> Option<String> {
    let mut f = fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 { break; }
        hasher.update(&buf[..n]);
    }
    Some(hex::encode(hasher.finalize()))
}

pub(crate) fn snapshot_dir(root: &Path) -> BTreeMap<String, FileSig> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if out.len() >= MAX_SNAPSHOT_FILES { return out; }
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(".ga_") || name == ".git" || name == "target" || name == "node_modules" { continue; }
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file() && meta.len() <= MAX_HASH_FILE_BYTES {
                let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy().replace('\\', "/");
                out.insert(rel, FileSig { size: meta.len(), sha256: sha256_file(&p).unwrap_or_default() });
            }
        }
    }
    out
}

pub(crate) fn diff_snapshots(before: &BTreeMap<String, FileSig>, after: &BTreeMap<String, FileSig>) -> Vec<Value> {
    let mut artifacts = Vec::new();
    for (rel, sig) in after {
        let change = match before.get(rel) {
            None => Some("created"),
            Some(prev) if prev.sha256 != sig.sha256 || prev.size != sig.size => Some("modified"),
            Some(_) => None,
        };
        if let Some(kind) = change {
            artifacts.push(json!({"path": rel, "change": kind, "size_bytes": sig.size, "sha256": sig.sha256}));
        }
    }
    artifacts
}

fn find_credential_plain(text: &str) -> Option<&'static str> {
    let lc = text.to_ascii_lowercase();
    for hdr in ["-----begin private key-----", "-----begin rsa private key-----", "-----begin openssh private key-----"] {
        if lc.contains(hdr) { return Some("private_key_header"); }
    }
    const PREFIXES: &[(&str, usize)] = &[
        ("sk-proj-", 18), ("sk-ant-", 18), ("ghp_", 20), ("gho_", 20),
        ("AKIA", 20), ("AIza", 24), ("xoxb-", 18), ("xoxp-", 18), ("glpat-", 18), ("npm_", 18),
    ];
    let bytes = text.as_bytes();
    for &(prefix, min_len) in PREFIXES {
        let mut off = 0;
        while let Some(rel) = text[off..].find(prefix) {
            let start = off + rel;
            let mut end = start + prefix.len();
            while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || matches!(bytes[end], b'_' | b'-' | b'.')) {
                end += 1;
            }
            if end - start >= min_len { return Some("credential_token_prefix"); }
            off = end.max(start + 1);
        }
    }
    let mut off = 0;
    while let Some(rel) = text[off..].find("eyJ") {
        let start = off + rel;
        let mut end = start;
        while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || matches!(bytes[end], b'_' | b'-' | b'.')) {
            end += 1;
        }
        let parts: Vec<&str> = text[start..end].split('.').collect();
        if parts.len() == 3 && parts[0].len() >= 8 && parts[1].len() >= 8 && parts[2].len() >= 8 {
            return Some("jwt_token");
        }
        off = end.max(start + 3);
    }
    None
}

/// Credential-only secret scanner for local mission artifacts (never flags local paths or emails).
fn find_credential_leak(text: &str) -> Option<String> {
    if let Some(hit) = find_credential_plain(text) {
        return Some(hit.to_string());
    }
    if text.contains("\\u") || text.contains("\\\"") {
        let unescaped = unescape_json_text(text);
        if unescaped != text {
            if let Some(hit) = find_credential_plain(&unescaped) {
                return Some(format!("json_escaped:{hit}"));
            }
        }
    }
    let bytes = text.as_bytes();
    let mut i = 0;
    let mut checked = 0usize;
    while i < bytes.len() && checked < 256 {
        if !(bytes[i].is_ascii_alphanumeric() || matches!(bytes[i], b'+' | b'/' | b'-' | b'_')) { i += 1; continue; }
        let start = i;
        while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || matches!(bytes[i], b'+' | b'/' | b'-' | b'_')) { i += 1; }
        let mut pad = 0;
        while i < bytes.len() && bytes[i] == b'=' && pad < 2 { i += 1; pad += 1; }
        if i - start >= 24 && i - start <= 8192 {
            checked += 1;
            if let Some(dec) = decode_base64_str(&text[start..i]) {
                if let Ok(s) = std::str::from_utf8(&dec) {
                    if let Some(hit) = find_credential_plain(s) {
                        return Some(format!("base64:{hit}"));
                    }
                }
            }
        }
    }
    None
}

fn is_synthetic_fixture_line(line: &str) -> bool {
    let lc = line.to_ascii_lowercase();
    lc.contains("dummy")
        || lc.contains("test_dummy")
        || lc.contains("mock_")
        || lc.contains("example_")
        || lc.contains("placeholder")
        || lc.contains("your_token")
        || lc.contains("redacted")
}

fn normalize_win_prefix(p: &Path) -> String {
    let s = p.to_string_lossy().replace('/', "\\");
    let stripped = s.strip_prefix(r"\\?\").unwrap_or(&s);
    stripped.trim_end_matches('\\').to_ascii_lowercase()
}

fn extract_backtick_windows_paths(text: &str, mounted_roots: &[PathBuf]) -> Vec<String> {
    if mounted_roots.is_empty() {
        return Vec::new();
    }
    let prefixes: Vec<String> = mounted_roots.iter().map(|p| normalize_win_prefix(p)).collect();
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for line in text.lines() {
        if line.contains("[BLOCKED") || line.contains("<workspace>") {
            continue;
        }
        let mut rest = line;
        while let Some(start) = rest.find('`') {
            let after_start = &rest[start + 1..];
            let Some(end) = after_start.find('`') else { break };
            let token = after_start[..end].trim();
            rest = &after_start[end + 1..];
            if token.len() < 5
                || token.contains('*')
                || token.contains('<')
                || token.contains('>')
                || token.contains('{')
                || token.contains('}')
                || token.contains("...")
            {
                continue;
            }
            let cleaned = token
                .split("#L")
                .next()
                .unwrap_or(token)
                .trim_end_matches(|c: char| matches!(c, ',' | '.' | ';' | ')'));
            let norm_lc = cleaned.replace('/', "\\").to_ascii_lowercase();
            let matches_root = prefixes
                .iter()
                .any(|pref| norm_lc == *pref || norm_lc.starts_with(&format!("{pref}\\")));
            if matches_root && seen.insert(norm_lc) {
                out.push(cleaned.to_string());
                if out.len() >= MAX_CITED_PATHS_CHECKED {
                    return out;
                }
            }
        }
    }
    out
}

/// Deterministic post-run deliverable audit: UTF-8/BOM, JSON validity, secret
/// scan at rest (with synthetic fixture exemption), and advisory grounded-path audit.
pub fn audit_mission_deliverables(
    workdir: &Path,
    artifacts: &[Value],
    mounted_roots: &[PathBuf],
) -> DeliverableAuditReport {
    let mut report = DeliverableAuditReport {
        passed: true,
        files_audited: 0,
        invalid_json_files: Vec::new(),
        bom_files: Vec::new(),
        secret_findings: Vec::new(),
        cited_paths_checked: 0,
        cited_paths_existing: 0,
        cited_paths_missing: Vec::new(),
        blocking_reasons: Vec::new(),
    };
    let mut checked_paths = BTreeSet::new();

    for art in artifacts {
        let Some(rel) = art.get("path").and_then(|v| v.as_str()) else { continue };
        let clean = rel.trim().replace('\\', "/");
        if clean.is_empty() || clean.contains("..") {
            continue;
        }
        let abs = workdir.join(&clean);
        let Ok(meta) = fs::metadata(&abs) else { continue };
        if !meta.is_file() || meta.len() > MAX_AUDIT_FILE_BYTES {
            continue;
        }
        let Ok(raw) = fs::read(&abs) else { continue };
        report.files_audited += 1;
        if raw.starts_with(&[0xEF, 0xBB, 0xBF]) {
            report.bom_files.push(clean.clone());
        }
        let text_owned = String::from_utf8_lossy(&raw).into_owned();
        let text = text_owned.strip_prefix('\u{feff}').unwrap_or(&text_owned);

        if clean.to_ascii_lowercase().ends_with(".json") {
            if let Err(e) = serde_json::from_str::<Value>(text) {
                report.invalid_json_files.push(format!("{clean}: {e}"));
                report.blocking_reasons.push(format!("invalid JSON in {clean}"));
                report.passed = false;
            }
        }

        let filtered: String = text
            .lines()
            .filter(|line| !is_synthetic_fixture_line(line))
            .collect::<Vec<_>>()
            .join("\n");
        if let Some(reason) = find_credential_leak(&filtered) {
            report.secret_findings.push(format!("{clean}: {reason}"));
            report.blocking_reasons.push(format!("secret pattern detected in {clean} ({reason})"));
            report.passed = false;
        }

        let lower_ext = clean.to_ascii_lowercase();
        if lower_ext.ends_with(".md") || lower_ext.ends_with(".json") || lower_ext.ends_with(".txt") {
            for cited in extract_backtick_windows_paths(text, mounted_roots) {
                let key = cited.replace('/', "\\").to_ascii_lowercase();
                if !checked_paths.insert(key) || report.cited_paths_checked >= MAX_CITED_PATHS_CHECKED {
                    continue;
                }
                report.cited_paths_checked += 1;
                if Path::new(&cited).exists() {
                    report.cited_paths_existing += 1;
                } else if report.cited_paths_missing.len() < MAX_MISSING_PATH_SAMPLES {
                    report.cited_paths_missing.push(cited);
                }
            }
        }
    }
    report
}

pub fn build_mode_instruction(ws_mode: &str, extra_read_dirs: &[PathBuf]) -> String {
    if !extra_read_dirs.is_empty() && ws_mode != "worktree" {
        let list = extra_read_dirs
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "Read-only reference directories: {list} (search/read files there, never modify or delete anything in them). Record non-obvious assumptions in assumptions.json. Write all requested deliverables in the current working directory, then reply with a concise summary."
        )
    } else if ws_mode == "worktree" {
        "You are working inside an isolated detached git worktree. Do not touch eval/ or delete historical data. Record non-obvious assumptions in assumptions.json. Execute the task now, save any requested deliverable in the current working directory, and reply with a concise summary.".to_string()
    } else {
        "Execute this task immediately with your tools. Write any requested briefing, report, or deliverable as a file (e.g. brief.md) in the current working directory, then reply with a concise summary.".to_string()
    }
}

pub fn list_live_workspace_files(workdir: &Path, limit: usize) -> Vec<Value> {
    let mut found: Vec<(String, u64)> = Vec::new();
    let mut stack = vec![workdir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(".ga_") || name == ".git" || name == "target" || name == "node_modules" {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let p = entry.path();
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file() {
                let rel = p.strip_prefix(workdir).unwrap_or(&p).to_string_lossy().replace('\\', "/");
                found.push((rel, meta.len()));
            }
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    found
        .into_iter()
        .take(limit)
        .map(|(path, size_bytes)| json!({"path": path, "size_bytes": size_bytes}))
        .collect()
}

pub fn write_mission_meta_v211(mission_base_dir: &Path, reference_aliases: &[String], review_enabled: bool) {
    let _ = fs::create_dir_all(mission_base_dir);
    let body = json!({
        "reference_workspaces": reference_aliases,
        "review_enabled": review_enabled,
    });
    let _ = fs::write(
        mission_base_dir.join("meta_v211.json"),
        serde_json::to_string_pretty(&body).unwrap_or_default(),
    );
}

pub fn read_mission_meta_v211(mission_base_dir: &Path) -> Option<Value> {
    let raw = fs::read_to_string(mission_base_dir.join("meta_v211.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn write_mission_audit(
    mission_base_dir: &Path,
    audit: &DeliverableAuditReport,
    critic_review: Option<&Value>,
) {
    let _ = fs::create_dir_all(mission_base_dir);
    let mut payload = json!({"quality_audit": audit});
    if let Some(cr) = critic_review {
        payload["critic_review"] = cr.clone();
    }
    let _ = fs::write(
        mission_base_dir.join("audit.json"),
        serde_json::to_string_pretty(&payload).unwrap_or_default(),
    );
}

pub fn read_mission_audit(mission_base_dir: &Path) -> Option<Value> {
    let raw = fs::read_to_string(mission_base_dir.join("audit.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Optional strictly read-only second-opinion critic pass over mission deliverables.
pub fn run_mission_critic_review(
    workdir: &Path,
    mission_base_dir: &Path,
    original_prompt: &str,
    artifacts: &[Value],
    extra_read_dirs: &[PathBuf],
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
) -> Option<Value> {
    let names: Vec<String> = artifacts
        .iter()
        .filter_map(|a| a.get("path").and_then(|v| v.as_str()).map(ToString::to_string))
        .take(12)
        .collect();
    if names.is_empty() {
        return None;
    }
    let prompt_preview: String = original_prompt.chars().take(1_200).collect();
    let critic_prompt = format!(
        "You are an independent read-only Critic auditing deliverables in the current working directory. \
         Do NOT edit, create, or delete any file.\n\
         Original Task (preview):\n{prompt_preview}\n\n\
         Deliverables to inspect: {}\n\n\
         Audit strictly for:\n\
         1. Unverified, exaggerated, or contradicted empirical claims (spot-check real paths/files if readable).\n\
         2. Platform/OS feasibility traps, missing edge cases, or security blind spots.\n\
         3. Internal inconsistencies across artifacts.\n\
         Return a concise structured English critique with verdict (PASS | PASS_WITH_CAVEATS | NEEDS_FIX) and concrete bullet findings.",
        names.join(", ")
    );
    let t0 = Instant::now();
    let out = run_agy_worker(
        &critic_prompt,
        workdir,
        extra_read_dirs,
        "ro",
        "medium",
        CRITIC_TIMEOUT_SECS,
        cancel_flag,
        halted_flag,
    );
    let duration_ms = t0.elapsed().as_millis() as i64;
    let body = strip_ansi(if !out.stdout.trim().is_empty() { &out.stdout } else { &out.error })
        .trim()
        .to_string();
    let review_path = mission_base_dir.join("critic_review.md");
    let _ = fs::create_dir_all(mission_base_dir);
    let _ = fs::write(&review_path, format!("{body}\n"));
    let summary: String = body.chars().take(MAX_CRITIC_SUMMARY_CHARS).collect();
    Some(json!({
        "status": out.status,
        "summary": summary,
        "review_path": review_path.display().to_string(),
        "duration_ms": duration_ms,
    }))
}

/// Format the owner Telegram notification text and inline keyboard for a finished mission.
pub fn build_mission_notify_payload(
    mid: &str,
    w_name: &str,
    ws_alias_label: &str,
    ws_mode_label: &str,
    final_status: &str,
    duration_ms: i64,
    artifacts: &[Value],
    diff_summary: &str,
    summary_preview: &str,
    assumptions_line: &str,
    audit_passed: bool,
    critic_status: Option<&str>,
) -> (String, Value) {
    let icon = match final_status { "completed" => "✅", "cancelled" => "🛑", "timed_out" => "⏱️", _ => "❌" };
    let status_zh = match final_status {
        "completed" => "已完成",
        "cancelled" => "已取消",
        "timed_out" => "已超时",
        _ => "失败",
    };
    let dur_zh = if duration_ms >= 1000 { format!("{:.1}秒", duration_ms as f64 / 1000.0) } else { format!("{duration_ms}ms") };
    let artifacts_zh = if artifacts.is_empty() {
        "无文件变更".to_string()
    } else {
        let names: Vec<&str> = artifacts.iter().filter_map(|a| a.get("path").and_then(|v| v.as_str())).take(3).collect();
        let suffix = if artifacts.len() > 3 {
            format!("（{} 等）", names.join(", "))
        } else if !names.is_empty() {
            format!("（{}）", names.join(", "))
        } else {
            String::new()
        };
        format!("{} 个文件{suffix}", artifacts.len())
    };
    let ws_tag = if ws_alias_label.is_empty() { String::new() } else { format!(" · @{ws_alias_label}") };
    let audit_tag = if audit_passed { "质检通过" } else { "质检未过" };
    let critic_tag = critic_status.map(|s| format!(" · 二审:{s}")).unwrap_or_default();
    let extra = if assumptions_line.is_empty() { String::new() } else { format!("\n{assumptions_line}") };
    let notify_text = format!(
        "{icon} 多步任务结束（{mid} · {w_name}{ws_tag} · {dur_zh}）\n状态：{status_zh}（{audit_tag}{critic_tag}）\n产物：{artifacts_zh}\n结果：{summary_preview}{extra}"
    );
    let other_worker = if w_name == "hermes" { "agy" } else { "hermes" };
    let mut btn_row = Vec::new();
    if !artifacts.is_empty() {
        btn_row.push(json!({"text": "📎 发回产物", "callback_data": format!("msn:files:{mid}")}));
    }
    btn_row.push(json!({"text": format!("🔄 换{other_worker}接力"), "callback_data": format!("msn:retry:{mid}")}));
    btn_row.push(json!({"text": "⭐ 存为配方", "callback_data": format!("msn:save:{mid}")}));
    let mut rows = vec![btn_row];
    if ws_mode_label == "worktree" && !diff_summary.is_empty() && diff_summary != "clean" {
        rows.push(vec![
            json!({"text": "🔍 看代码改动", "callback_data": format!("msn:diff:{mid}")}),
            json!({"text": "🌿 导出本地分支", "callback_data": format!("msn:export:{mid}")}),
            json!({"text": "⚠️ 标为错例", "callback_data": format!("msn:mark_bad:{mid}")}),
        ]);
    } else {
        rows.push(vec![json!({"text": "⚠️ 标为错例", "callback_data": format!("msn:mark_bad:{mid}")})]);
    }
    (notify_text, json!(rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_routing_upgrades_cross_domain_and_preserves_overrides() {
        assert_eq!(select_worker_for_mission("auto", "纯本地: 机密摘要", "high", true, 5), "local-4090");
        assert_eq!(select_worker_for_mission("hermes", "design MCP gateway RFC", "high", true, 5), "hermes");
        assert_eq!(select_worker_for_mission("auto", "整理本周三件家务", "medium", false, 1), "hermes");
        assert_eq!(select_worker_for_mission("auto", "Draft a threat model and architecture RFC", "medium", false, 1), "agy");
        assert_eq!(select_worker_for_mission("auto", "Synthesize notes", "high", false, 1), "agy");
        assert_eq!(select_worker_for_mission("auto", "Compare repos", "medium", true, 1), "agy");
        assert_eq!(select_worker_for_mission("auto", "Produce findings", "medium", false, 2), "agy");
    }

    #[test]
    fn audit_catches_bad_json_real_secrets_and_exempts_dummy_fixtures() {
        let dir = std::env::temp_dir().join(format!("ga-mq-audit-{}", uuid::Uuid::new_v4()));
        let ref_dir = dir.join("ref");
        let wd = dir.join("work");
        fs::create_dir_all(&ref_dir).unwrap();
        fs::create_dir_all(&wd).unwrap();
        let existing_file = ref_dir.join("real.md");
        fs::write(&existing_file, "ok").unwrap();
        let missing_file = ref_dir.join("ghost.md");

        fs::write(wd.join("ok.json"), r#"{"ok":true}"#).unwrap();
        fs::write(
            wd.join("report.md"),
            format!(
                "See `{}` and `{}`.\n[BLOCKED: `{}` unreachable]\nExample: `GITHUB_TOKEN=ghp_dummy`\n",
                existing_file.display(),
                missing_file.display(),
                missing_file.display()
            ),
        )
        .unwrap();
        let arts = vec![json!({"path": "ok.json"}), json!({"path": "report.md"})];
        let rep = audit_mission_deliverables(&wd, &arts, &[ref_dir.clone()]);
        assert!(rep.passed, "expected clean report to pass: {:?}", rep.blocking_reasons);
        assert_eq!(rep.files_audited, 2);
        assert_eq!(rep.cited_paths_checked, 2);
        assert_eq!(rep.cited_paths_existing, 1);
        assert_eq!(rep.cited_paths_missing.len(), 1);

        fs::write(wd.join("bad.json"), "{broken").unwrap();
        fs::write(wd.join("leak.md"), "\u{feff}token=ghp_99999999999999999999999999\n").unwrap();
        let bad_arts = vec![json!({"path": "bad.json"}), json!({"path": "leak.md"})];
        let rep2 = audit_mission_deliverables(&wd, &bad_arts, &[]);
        assert!(!rep2.passed);
        assert_eq!(rep2.invalid_json_files.len(), 1);
        assert_eq!(rep2.bom_files, vec!["leak.md"]);
        assert_eq!(rep2.secret_findings.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn live_workspace_listing_skips_internal_dirs_and_caps_count() {
        let dir = std::env::temp_dir().join(format!("ga-mq-live-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join(".git").join("HEAD"), "ref").unwrap();
        fs::write(dir.join("a.md"), "aaa").unwrap();
        fs::write(dir.join("b.json"), "{}").unwrap();
        fs::write(dir.join("c.txt"), "c").unwrap();
        let list = list_live_workspace_files(&dir, 2);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["path"], "a.md");
        assert_eq!(list[1]["path"], "b.json");
        let _ = fs::remove_dir_all(&dir);
    }
}
