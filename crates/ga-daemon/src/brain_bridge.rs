//! Loose-coupled Rust daemon bridge to `my-agent-brain` (resolved via
//! `ecosystem_topology::resolve_brain_root()`) and `scripts/ga_brain_bridge.py`
//! (preserves MacBook/work-laptop P2P sync and independent zero-knowledge backups
//! without modifying `my-agent-brain`).

use crate::autonomy::notify_owner_via_gateway;
use crate::ipc::ControlState;
use chrono::Timelike;
use ga_core::ledger::FlightRecorder;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, OnceLock};

pub fn default_brain_root() -> String {
    crate::ecosystem_topology::resolve_brain_root()
}

fn notified_keys() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn brain_repo_exists(cfg_val: Option<&Value>) -> bool {
    let fallback = default_brain_root();
    let root = cfg_val
        .and_then(|c| c.get("brain_root"))
        .and_then(|v| v.as_str())
        .unwrap_or(&fallback);
    Path::new(root).join("brain.py").is_file()
}

pub fn run_bridge_subcommand(state: &ControlState, args: &[String]) -> Value {
    if std::env::var("GA_ISOLATED_TEST_MODE").as_deref() == Ok("1") {
        let sub = args.first().map(|s| s.as_str()).unwrap_or("");
        if !matches!(sub, "status" | "proposals" | "recall") {
            return json!({
                "ok": true,
                "isolated_noop": true,
                "message": "mutating brain action skipped in GA_ISOLATED_TEST_MODE"
            });
        }
    }
    let script = state.repo_root.join("scripts").join("ga_brain_bridge.py");
    if !script.is_file() {
        return json!({"ok": false, "available": false, "error": "scripts/ga_brain_bridge.py not found"});
    }
    let mut cmd = Command::new("python");
    crate::no_window(&mut cmd);
    let out = cmd
        .arg("-X")
        .arg("utf8")
        .arg(&script)
        .args(args)
        .current_dir(&state.repo_root)
        .output();
    match out {
        Ok(o) => {
            let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&o.stderr).trim().to_string();
            serde_json::from_str::<Value>(&stdout).unwrap_or_else(|_| {
                json!({
                    "ok": o.status.success(),
                    "exit_code": o.status.code(),
                    "stdout_tail": stdout.chars().rev().take(300).collect::<String>().chars().rev().collect::<String>(),
                    "stderr_tail": stderr.chars().rev().take(300).collect::<String>().chars().rev().collect::<String>(),
                })
            })
        }
        Err(e) => json!({"ok": false, "available": false, "error": e.to_string()}),
    }
}

pub fn get_brain_status(state: &ControlState) -> Value {
    let args = vec![
        "status".into(),
        "--brain-root".into(),
        default_brain_root(),
    ];
    run_bridge_subcommand(state, &args)
}

fn is_quiet_now(cfg_val: &Value) -> bool {
    let qs = cfg_val.get("quiet_start_hour").and_then(|v| v.as_u64()).unwrap_or(23) as u32;
    let qe = cfg_val.get("quiet_end_hour").and_then(|v| v.as_u64()).unwrap_or(8) as u32;
    let h = chrono::Local::now().hour();
    if qs > qe { h >= qs || h < qe } else { h >= qs && h < qe }
}

fn clip_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let head: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{head}…")
}

/// Format an untruncated, plain-Chinese brain proposal decision card for Telegram.
pub fn format_brain_proposal_card(p: &Value, pending: u64) -> String {
    let get = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("").trim();
    let title = get("title");
    let scope = {
        let s = get("scope");
        if s.is_empty() { "global" } else { s }
    };
    let kind_zh = {
        let k = get("kind_zh");
        if !k.is_empty() { k } else { get("kind") }
    };
    let rec = get("recommendation_zh");
    let source = get("source_zh");
    let why = {
        let w = get("why_paused_zh");
        if !w.is_empty() { w } else { get("reason") }
    };
    let conf_gene = get("conflicting_gene_id");
    let existing = get("existing_text");
    let incoming = get("incoming_text");
    let rationale = get("proposal_rationale");

    let mut lines = vec![format!("🧠 大脑待审提案（共 {pending} 条）")];
    if !rec.is_empty() {
        lines.push(format!("📌 {rec}"));
    }
    lines.push(format!("🏷️ 状态：{kind_zh} | 作用范围：{scope}"));
    if !source.is_empty() {
        lines.push(format!("📍 来源：{source}"));
    }
    if !title.is_empty() {
        lines.push(format!("标题：{title}"));
    }
    if !why.is_empty() {
        lines.push(format!("⚠️ 暂停原因：{}", clip_chars(why, 240)));
    }
    if !conf_gene.is_empty() {
        lines.push(format!("⚔️ 冲突旧规（{conf_gene}）：{}", clip_chars(existing, 260)));
    }
    lines.push(format!("📝 完整规则：\n{}", clip_chars(incoming, 900)));
    if !rationale.is_empty() {
        lines.push(format!("🔎 触发实证：{}", clip_chars(rationale, 260)));
    }
    lines.join("\n")
}

fn push_new_alerts_and_proposal(state: &ControlState, status: &Value) {
    let mut fresh_alert_lines = Vec::new();
    let mut fresh_proposal: Option<Value> = None;
    if let Ok(mut seen) = notified_keys().lock() {
        if let Some(alerts) = status.get("peer_alerts").and_then(|v| v.as_array()) {
            for a in alerts {
                let key = format!(
                    "alert:{}:{}:{}",
                    a.get("machine").and_then(|v| v.as_str()).unwrap_or(""),
                    a.get("code").and_then(|v| v.as_str()).unwrap_or(""),
                    a.get("ts").and_then(|v| v.as_str()).unwrap_or("")
                );
                if seen.insert(key) {
                    fresh_alert_lines.push(format!(
                        "⚠️ [{}] {}",
                        a.get("machine").and_then(|v| v.as_str()).unwrap_or("peer"),
                        a.get("message").and_then(|v| v.as_str()).unwrap_or("")
                    ));
                }
            }
        }
        if let Some(props) = status.get("proposals").and_then(|v| v.as_array()) {
            for p in props {
                let sid = p.get("short_id").and_then(|v| v.as_str()).unwrap_or("");
                if !sid.is_empty() && seen.insert(format!("prop:{sid}")) {
                    fresh_proposal = Some(p.clone());
                    break;
                }
            }
        }
    }

    if !fresh_alert_lines.is_empty() {
        let msg = format!(
            "【my-agent-brain 节点提醒】\n{}",
            fresh_alert_lines.join("\n")
        );
        let _ = notify_owner_via_gateway(
            &state.autonomy_cfg.gateway_notify_url,
            &msg,
            Some(&state.control_token),
            None,
        );
    }

    if let Some(p) = fresh_proposal {
        let sid = p.get("short_id").and_then(|v| v.as_str()).unwrap_or("");
        let is_adv = p.get("is_advisory").and_then(|v| v.as_bool()).unwrap_or(false);
        let pending = status.get("pending_proposals").and_then(|v| v.as_u64()).unwrap_or(1);
        let approve_label = if is_adv { "✅ 确认知晓" } else { "✅ 批准" };
        let msg = format_brain_proposal_card(&p, pending);
        let mut row2 = vec![json!({"text": "⏳ 推迟7天", "callback_data": format!("br:d:{sid}")})];
        if pending > 1 {
            row2.push(json!({"text": "⏭️ 下一条", "callback_data": "br:n:1"}));
        }
        let buttons = json!([
            [
                {"text": approve_label, "callback_data": format!("br:a:{sid}")},
                {"text": "❌ 拒绝", "callback_data": format!("br:r:{sid}")}
            ],
            row2
        ]);
        let _ = notify_owner_via_gateway(
            &state.autonomy_cfg.gateway_notify_url,
            &msg,
            Some(&state.control_token),
            Some(buttons),
        );
    }
}

pub fn run_brain_sync_job(state: &ControlState, cfg_val: &Value, dry_run: bool) -> Value {
    let fallback = default_brain_root();
    let root = cfg_val
        .get("brain_root")
        .and_then(|v| v.as_str())
        .unwrap_or(&fallback);
    let mut args = vec!["sync".into(), "--brain-root".into(), root.into()];
    if dry_run {
        args.push("--dry-run".into());
    }
    let res = run_bridge_subcommand(state, &args);
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                "brain-sync-distill",
                "brain_sync_completed",
                "brain_bridge",
                json!({
                    "ok": res.get("ok"),
                    "manifest_version": res.get("manifest_version"),
                    "pending_proposals": res.get("pending_proposals"),
                    "exit_code": res.get("exit_code"),
                }),
            );
        }
    }
    if !dry_run && !is_quiet_now(cfg_val) {
        push_new_alerts_and_proposal(state, &res);
    }
    res
}

pub fn run_brain_dream_job(state: &ControlState, cfg_val: &Value, dry_run: bool) -> Value {
    let fallback = default_brain_root();
    let root = cfg_val
        .get("brain_root")
        .and_then(|v| v.as_str())
        .unwrap_or(&fallback);
    let mut args = vec!["dream".into(), "--brain-root".into(), root.into()];
    if dry_run {
        args.push("--dry-run".into());
    }
    let res = run_bridge_subcommand(state, &args);
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                "brain-daily-dream",
                "brain_dream_completed",
                "brain_bridge",
                json!({
                    "ok": res.get("ok"),
                    "manifest_version": res.get("manifest_version"),
                    "pending_proposals": res.get("pending_proposals"),
                    "exit_code": res.get("exit_code"),
                }),
            );
        }
    }
    res
}

pub fn handle_brain_review(state: &ControlState, payload: &Value) -> Result<Value, String> {
    let pid = payload
        .get("proposal_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let decision = payload
        .get("decision")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let note = payload.get("note").and_then(|v| v.as_str()).unwrap_or("").trim();
    if pid.is_empty() {
        return Err("proposal_id is required".into());
    }
    if !matches!(decision.as_str(), "approve" | "reject" | "defer") {
        return Err("decision must be approve, reject, or defer".into());
    }
    let args = vec![
        "review".into(),
        "--brain-root".into(),
        default_brain_root(),
        "--proposal-id".into(),
        pid.into(),
        "--decision".into(),
        decision.clone(),
        "--note".into(),
        note.into(),
    ];
    let res = run_bridge_subcommand(state, &args);
    if res.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                pid,
                "brain_proposal_reviewed",
                "owner",
                json!({"decision": decision, "action": res.get("action")}),
            );
        }
        Ok(res)
    } else {
        Err(res
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("brain review failed")
            .to_string())
    }
}

pub fn handle_brain_export_lesson(state: &ControlState, payload: &Value) -> Result<Value, String> {
    let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
    let rule = payload
        .get("rule_text")
        .or_else(|| payload.get("rule"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let scope = payload.get("scope").and_then(|v| v.as_str()).unwrap_or("global").trim();
    let evidence = payload
        .get("evidence")
        .and_then(|v| v.as_str())
        .unwrap_or("GeneralAgent owner correction")
        .trim();
    let dry_run = payload.get("dry_run").and_then(|v| v.as_bool()).unwrap_or(false);
    if title.is_empty() || rule.is_empty() {
        return Err("title and rule_text are required".into());
    }
    let mut args = vec![
        "export-card".into(),
        "--brain-root".into(),
        default_brain_root(),
        "--title".into(),
        title.into(),
        "--rule".into(),
        rule.into(),
        "--scope".into(),
        scope.into(),
        "--evidence".into(),
        evidence.into(),
    ];
    if dry_run {
        args.push("--dry-run".into());
    }
    let res = run_bridge_subcommand(state, &args);
    if res.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                res.get("card_id").and_then(|v| v.as_str()).unwrap_or("brain-export"),
                "brain_lesson_exported",
                "brain_bridge",
                json!({"dry_run": dry_run, "scope": scope, "path": res.get("path")}),
            );
        }
        Ok(res)
    } else {
        Err(res
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("brain export failed")
            .to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_rich_untruncated_brain_proposal_card() {
        let full_rule = "**Wrap /usr/bin/python3 Instead of Symlinking**: Apple's stub dispatches on argv[0] and fails with \"xcode-select: Failed to locate 'python'\". Use exec /usr/bin/python3 \"$@\".";
        let p = json!({
            "title": "Paused card '2026-12-29-macos-002' (os:macos)",
            "kind": "conflict",
            "kind_zh": "容量受限暂停（非规则打架）",
            "scope": "os:macos",
            "source_zh": "macos/codex · 已实测修复硬错",
            "why_paused_zh": "技能数量/索引已达上限（非内容矛盾）",
            "recommendation_zh": "建议按近期需要批准或推迟7天",
            "incoming_text": full_rule,
            "proposal_rationale": "Passed 31/31 test files (161/161 tests)."
        });
        let card = format_brain_proposal_card(&p, 19);
        assert!(card.contains("共 19 条"));
        assert!(card.contains("容量受限暂停"));
        assert!(card.contains("建议按近期需要批准"));
        assert!(card.contains("暂停原因"));
        assert!(card.contains(full_rule));
        assert!(card.contains("31/31 test files"));
    }

    #[test]
    fn isolated_test_mode_skips_mutating_brain_subcommands() {
        let tmp = std::env::temp_dir().join(format!("ga-iso-brain-{}", uuid::Uuid::new_v4()));
        let state = ControlState::new(&tmp, &tmp);
        std::env::set_var("GA_ISOLATED_TEST_MODE", "1");
        let res = run_bridge_subcommand(&state, &["decide".to_string(), "x".to_string()]);
        std::env::remove_var("GA_ISOLATED_TEST_MODE");
        assert_eq!(res.get("ok").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(res.get("isolated_noop").and_then(|v| v.as_bool()), Some(true));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
