//! Actionable Morning Briefing & Safe Idempotent Auto-Drafting (v2.2.0).
//!
//! Combines:
//!   1. Read-only Gmail triage via the `gmail-triage-digest` reflex + idempotent
//!      draft-only reply preparation (`sent: false` strictly enforced; Constitution 3).
//!   2. Top 5 recent high-signal curated items from `xagent/data/web_intel_raw.json`.
//!   3. Concise runtime, Aegis security score, KB count, gates & brain queue summary.
//! Writes a full clickable-link Markdown archive under `.ga-data/briefings/` and
//! delivers both a scannable Telegram summary card and the `.md` attachment.

use crate::autonomy_gates::{deliver_file_via_gateway, notify_owner_via_gateway};
use crate::ipc::ControlState;
use crate::reflex_runtime::{try_execute_active_reflex, ReflexExecOutcome};
use chrono::Local;
use ga_core::durable::DurableStore;
use ga_core::memory::LocalKbIndex;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

fn default_web_intel_path() -> PathBuf {
    PathBuf::from(crate::ecosystem_topology::resolve_xagent_root())
        .join("data")
        .join("web_intel_raw.json")
}
const MAX_AUTO_DRAFTS_PER_RUN: usize = 2;

#[derive(Clone, Debug)]
pub struct TriagedMail {
    pub sender: String,
    pub subject: String,
    pub category: String,
    pub urgent: bool,
    pub drafted: bool,
    pub noreply: bool,
}

#[derive(Clone, Debug)]
pub struct IntelHighlight {
    pub platform: String,
    pub score: u64,
    pub title: String,
    pub url: String,
    pub highlight: String,
}

fn clip(s: &str, max_chars: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max_chars {
        return t.to_string();
    }
    let head: String = t.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{head}…")
}

pub fn is_noreply_sender(sender: &str) -> bool {
    let lc = sender.to_ascii_lowercase();
    ["noreply", "no-reply", "donotreply", "do-not-reply", "mailer-daemon", "notifications@"]
        .iter()
        .any(|pat| lc.contains(pat))
}

fn extract_email_addr(sender: &str) -> String {
    if let (Some(a), Some(b)) = (sender.find('<'), sender.find('>')) {
        if b > a + 1 {
            return sender[a + 1..b].trim().to_string();
        }
    }
    sender.trim().to_string()
}

pub fn load_drafted_ids(path: &Path) -> BTreeSet<String> {
    let Ok(raw) = fs::read_to_string(path) else {
        return BTreeSet::new();
    };
    serde_json::from_str::<Vec<String>>(&raw)
        .unwrap_or_default()
        .into_iter()
        .filter(|s| !s.trim().is_empty())
        .collect()
}

pub fn save_drafted_ids(path: &Path, ids: &BTreeSet<String>) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let list: Vec<&String> = ids.iter().collect();
    if let Ok(json_s) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(path, json_s);
    }
}

fn extract_one_line_highlight(text: &str) -> String {
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.contains("核心痛点") {
            let after = trimmed
                .split_once('：')
                .or_else(|| trimmed.split_once(':'))
                .map(|(_, rhs)| rhs.trim())
                .unwrap_or(trimmed);
            let clean = after.trim_matches('*').trim();
            if !clean.is_empty() {
                return clip(clean, 66);
            }
        }
    }
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with('#')
            || trimmed.starts_with("**")
            || trimmed.starts_with("- **")
        {
            continue;
        }
        return clip(trimmed, 66);
    }
    String::new()
}

pub fn pick_top_web_intel(path: &Path, limit: usize) -> Vec<IntelHighlight> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let Some(items) = val.get("items").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let start = items.len().saturating_sub(24);
    let mut scored: Vec<(u64, usize, IntelHighlight)> = items[start..]
        .iter()
        .enumerate()
        .filter_map(|(idx, it)| {
            let title = it.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
            if title.is_empty() {
                return None;
            }
            let platform = it.get("platform").and_then(|v| v.as_str()).unwrap_or("web").to_string();
            let score = it.get("distill_score").and_then(|v| v.as_u64()).unwrap_or(0);
            let url = it.get("url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let text = it.get("text").and_then(|v| v.as_str()).unwrap_or("");
            Some((
                score,
                idx,
                IntelHighlight {
                    platform,
                    score,
                    title: clip(title, 76),
                    url,
                    highlight: extract_one_line_highlight(text),
                },
            ))
        })
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    scored.into_iter().take(limit).map(|(_, _, h)| h).collect()
}

fn platform_label(p: &str) -> &str {
    match p {
        "arxiv" => "arXiv",
        "huggingface" => "HF",
        "github" => "GitHub",
        "x" => "X",
        other => other,
    }
}

fn mail_badge(cat: &str) -> &str {
    match cat {
        "cloud_billing_alert" => "💰[云账单]",
        "action_required" => "🔴[需处理]",
        "self_noise" => "🤖[系统]",
        _ => "📰[资讯]",
    }
}

fn generate_draft_body_local(sender: &str, subject: &str, snippet: &str) -> String {
    let prompt = format!(
        "Draft a brief, polite reply (3-4 sentences max, plain text, no subject line, matching the language of the email) acknowledging receipt and saying we will review carefully and follow up if needed.\nFrom: {sender}\nSubject: {subject}\nSnippet: {}",
        clip(snippet, 300)
    );
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).build();
    let payload = json!({
        "model": "gemma4:e4b",
        "messages": [{"role": "user", "content": prompt}],
        "stream": false,
        "think": false,
        "options": {"temperature": 0.2, "num_predict": 220}
    });
    if let Ok(resp) = agent.post("http://127.0.0.1:11434/api/chat").send_json(payload) {
        if let Ok(val) = resp.into_json::<Value>() {
            let text = val
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if !text.is_empty() {
                return text;
            }
        }
    }
    "Hi,\n\nThank you for your message. I have received it and will review the details shortly, then follow up with any questions or next steps.\n\nBest regards".to_string()
}

fn triage_and_optionally_draft_mail(
    state: &ControlState,
    auto_draft: bool,
    dry_run: bool,
) -> (bool, Vec<TriagedMail>, usize) {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(5)).build();
    let mut req = agent.get("http://127.0.0.1:18792/mail/recent?limit=8");
    if !state.control_token.is_empty() {
        req = req.set("X-GA-Token", &state.control_token);
    }
    let Some(v) = req.call().ok().and_then(|r| r.into_json::<Value>().ok()) else {
        return (false, Vec::new(), 0);
    };
    let imap_enabled = v.get("imap_enabled").and_then(|b| b.as_bool()).unwrap_or(false);
    let self_addr = v.get("account").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let raw_items = v.get("items").and_then(|a| a.as_array()).cloned().unwrap_or_default();
    if !imap_enabled || raw_items.is_empty() {
        return (imap_enabled, Vec::new(), 0);
    }

    let triage_input: Vec<Value> = raw_items
        .iter()
        .map(|it| {
            json!({
                "sender": it.get("sender").and_then(|x| x.as_str()).unwrap_or(""),
                "subject": it.get("subject").and_then(|x| x.as_str()).unwrap_or(""),
                "snippet": it.get("snippet").and_then(|x| x.as_str()).unwrap_or(""),
                "self_addr": self_addr,
            })
        })
        .collect();
    let triaged_rows = match try_execute_active_reflex(
        state,
        "gmail-triage-digest",
        &json!({"items": triage_input}),
        "active",
    ) {
        ReflexExecOutcome::Hit { output, .. } => {
            output.get("items").and_then(|a| a.as_array()).cloned().unwrap_or_default()
        }
        _ => Vec::new(),
    };

    let ledger_path = state.data_dir.join("briefings").join("drafted_mail_ids.json");
    let mut drafted_ids = load_drafted_ids(&ledger_path);
    let mut drafts_created = 0usize;
    let mut out = Vec::with_capacity(raw_items.len());

    for (idx, it) in raw_items.iter().enumerate() {
        let short_id = it.get("short_id").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let sender = it.get("sender").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let raw_subj = it.get("subject").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let snippet = it.get("snippet").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let t_row = triaged_rows.get(idx);
        let subject = t_row
            .and_then(|r| r.get("subject"))
            .and_then(|x| x.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&raw_subj)
            .to_string();
        let category = t_row
            .and_then(|r| r.get("category"))
            .and_then(|x| x.as_str())
            .unwrap_or("newsletter")
            .to_string();
        let urgent = t_row.and_then(|r| r.get("urgent")).and_then(|x| x.as_bool()).unwrap_or(false);
        let noreply = is_noreply_sender(&sender);
        let mut drafted = !short_id.is_empty() && drafted_ids.contains(&short_id);

        if !dry_run
            && auto_draft
            && urgent
            && !noreply
            && !drafted
            && !short_id.is_empty()
            && drafts_created < MAX_AUTO_DRAFTS_PER_RUN
        {
            let to_addr = extract_email_addr(&sender);
            let reply_subj = if subject.to_ascii_lowercase().starts_with("re:") {
                subject.clone()
            } else {
                format!("Re: {subject}")
            };
            let body = generate_draft_body_local(&sender, &subject, &snippet);
            let d_agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(12)).build();
            let mut d_req = d_agent.post("http://127.0.0.1:18792/draft/email");
            if !state.control_token.is_empty() {
                d_req = d_req.set("X-GA-Token", &state.control_token);
            }
            if let Ok(resp) = d_req.send_json(json!({
                "to": to_addr,
                "subject": reply_subj,
                "body": body,
            })) {
                if resp.status() < 300 {
                    drafted = true;
                    drafts_created += 1;
                    drafted_ids.insert(short_id.clone());
                }
            }
        }

        out.push(TriagedMail { sender, subject, category, urgent, drafted, noreply });
    }
    if drafts_created > 0 {
        save_drafted_ids(&ledger_path, &drafted_ids);
    }
    (true, out, drafts_created)
}

pub fn format_morning_brief_telegram(
    date: &str,
    mails: &[TriagedMail],
    intel: &[IntelHighlight],
    posture_score: u32,
    kb_docs: usize,
    pending_gates: usize,
    brain_pending: u64,
    cycles: u64,
) -> String {
    let urgent_mails: Vec<&TriagedMail> = mails.iter().filter(|m| m.urgent).collect();
    let mut lines = vec![format!("☀️ 今日重点早报（{date}）"), String::new()];
    lines.push(format!("📬 需你关注邮件（{} 封 · 绝不自动发送）：", urgent_mails.len()));
    if urgent_mails.is_empty() {
        lines.push("• 今日暂无紧急或云账单邮件。".into());
    } else {
        for m in urgent_mails.iter().take(4) {
            let tag = if m.drafted {
                "✍️ 已存草稿"
            } else if m.noreply {
                "仅查看/noreply"
            } else {
                "待查阅"
            };
            lines.push(format!(
                "• {} {} — {}（{tag}）",
                mail_badge(&m.category),
                clip(&m.sender, 22),
                clip(&m.subject, 42)
            ));
        }
    }

    lines.push(String::new());
    lines.push(format!("📚 近期精选知识 Top {}（xagent/kb）：", intel.len()));
    if intel.is_empty() {
        lines.push("• 暂无近期新增精选条目。".into());
    } else {
        for (i, h) in intel.iter().enumerate() {
            let score = if h.score > 0 { format!("·{}分", h.score) } else { String::new() };
            let hl = if h.highlight.is_empty() { String::new() } else { format!(" — {}", h.highlight) };
            lines.push(format!("{}. [{}{score}] {}{hl}", i + 1, platform_label(&h.platform), clip(&h.title, 48)));
        }
    }

    lines.push(String::new());
    let sec_label = if posture_score == 0 {
        "体检中".to_string()
    } else {
        format!("{posture_score}/100")
    };
    lines.push(format!(
        "🛡️ 系统：安全 {sec_label} · 知识库 {kb_docs} 篇 · 待拍板 {pending_gates} 项 · 大脑待审 {brain_pending} 条 · 巡检 {cycles} 轮"
    ));
    lines.push("（完整带链接 Markdown 版已作为附件发在下方）".into());
    clip(&lines.join("\n"), 1600)
}

pub fn format_morning_brief_markdown(
    date: &str,
    mails: &[TriagedMail],
    intel: &[IntelHighlight],
    posture_score: u32,
    kb_docs: usize,
    pending_gates: usize,
    completed_missions: usize,
    brain_pending: u64,
    cycles: u64,
) -> String {
    let mut out = vec![
        format!("# GeneralAgent 每日早报（{date}）"),
        String::new(),
        "## 1. 邮件分诊（只读 · 草稿绝不自动发送）".into(),
        String::new(),
    ];
    if mails.is_empty() {
        out.push("今日暂无外部新邮件。".into());
    } else {
        out.push("| 级别 | 发件人 | 主题 | 状态 |".into());
        out.push("| :--- | :--- | :--- | :--- |".into());
        for m in mails {
            let st = if m.drafted { "已存草稿" } else if m.noreply { "noreply/仅查看" } else { "已读览" };
            out.push(format!(
                "| {} | {} | {} | {} |",
                mail_badge(&m.category),
                m.sender.replace('|', " "),
                m.subject.replace('|', " "),
                st
            ));
        }
    }
    out.push(String::new());
    out.push("## 2. xagent 近期精选知识 Top 5".into());
    out.push(String::new());
    if intel.is_empty() {
        out.push("暂无精选条目。".into());
    } else {
        for (i, h) in intel.iter().enumerate() {
            let link = if h.url.is_empty() { h.title.clone() } else { format!("[{}]({})", h.title, h.url) };
            out.push(format!("{}. **[{} · {}分]** {}", i + 1, platform_label(&h.platform), h.score, link));
            if !h.highlight.is_empty() {
                out.push(format!("   - 看点：{}", h.highlight));
            }
        }
    }
    out.push(String::new());
    out.push("## 3. 系统与跨机状态".into());
    out.push(String::new());
    out.push(format!(
        "- 安全评分：**{posture_score}/100**\n- 本地知识库：**{kb_docs}** 篇\n- 待拍板门禁：**{pending_gates}** 项\n- 已完成多步任务：**{completed_missions}** 项\n- 大脑待审提案：**{brain_pending}** 条\n- 累计自主巡检：**{cycles}** 轮"
    ));
    out.join("\n") + "\n"
}

pub fn run_morning_brief(state: &ControlState, cfg_val: &Value, dry_run: bool) -> (bool, Value) {
    let date = Local::now().format("%Y-%m-%d").to_string();
    let auto_draft = cfg_val.get("auto_draft_urgent").and_then(|v| v.as_bool()).unwrap_or(true);
    let intel_path = cfg_val
        .get("web_intel_path")
        .and_then(|v| v.as_str())
        .map(PathBuf::from)
        .unwrap_or_else(default_web_intel_path);

    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).ok();
    let kb_docs = LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
        .ok()
        .and_then(|i| i.active_doc_count().ok())
        .unwrap_or(0);
    let pending_gates = store
        .as_ref()
        .and_then(|s| s.list_decision_gates(Some("pending")).ok())
        .map(|g| g.len())
        .unwrap_or(0);
    let completed_missions = store
        .as_ref()
        .and_then(|s| s.list_mission_runs(30).ok())
        .map(|rows| rows.iter().filter(|m| m.status == "completed").count())
        .unwrap_or(0);
    let posture_score = state.security.lock().map(|sec| sec.posture.score as u32).unwrap_or(0);
    let cycles = state.autonomy.cycles_completed.load(Ordering::SeqCst);
    let brain_pending = crate::brain_bridge::get_brain_status(state)
        .get("pending_proposals")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let (imap_on, mails, drafts_created) = triage_and_optionally_draft_mail(state, auto_draft, dry_run);
    let intel = pick_top_web_intel(&intel_path, 5);
    let digest = format_morning_brief_telegram(
        &date, &mails, &intel, posture_score, kb_docs, pending_gates, brain_pending, cycles,
    );
    let md = format_morning_brief_markdown(
        &date, &mails, &intel, posture_score, kb_docs, pending_gates, completed_missions, brain_pending, cycles,
    );

    let brief_dir = state.data_dir.join("briefings");
    let md_path = brief_dir.join(format!("daily_brief_{date}.md"));
    let _ = fs::create_dir_all(&brief_dir);
    let _ = fs::write(&md_path, md.as_bytes());

    let buttons = json!([[
        {"text": "🔄 刷新邮件", "callback_data": "mail:poll"},
        {"text": "🧠 看待审提案", "callback_data": "br:n:0"}
    ]]);
    let sent = if dry_run {
        false
    } else {
        notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &digest, Some(&state.control_token), Some(buttons))
    };
    let file_delivered = if !dry_run && md_path.is_file() {
        deliver_file_via_gateway(
            &state.autonomy_cfg.gateway_notify_url,
            &md_path.display().to_string(),
            &format!("☀️ 今日早报完整版（{date}）"),
            Some(&state.control_token),
        )
        .is_ok()
    } else {
        false
    };
    let urgent_count = mails.iter().filter(|m| m.urgent).count();
    (
        sent,
        json!({
            "sent": sent,
            "file_delivered": file_delivered,
            "markdown_path": md_path.display().to_string(),
            "imap_enabled": imap_on,
            "mail_total": mails.len(),
            "urgent_mails": urgent_count,
            "drafts_created": drafts_created,
            "sent_emails": 0,
            "intel_count": intel.len(),
            "brain_pending": brain_pending,
            "digest": digest
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_noreply_senders_and_tracks_drafted_ids_idempotently() {
        assert!(is_noreply_sender("Google Cloud <CloudPlatform-noreply@google.com>"));
        assert!(is_noreply_sender("no-reply@github.com"));
        assert!(!is_noreply_sender("Alice <alice@example.com>"));

        let dir = std::env::temp_dir().join(format!("ga-mb-test-{}", uuid::Uuid::new_v4()));
        let p = dir.join("drafted_mail_ids.json");
        let mut ids = load_drafted_ids(&p);
        assert!(ids.is_empty());
        ids.insert("m1".into());
        ids.insert("m2".into());
        save_drafted_ids(&p, &ids);
        let reloaded = load_drafted_ids(&p);
        assert!(reloaded.contains("m1") && reloaded.contains("m2"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extracts_top5_web_intel_sorted_by_score_and_highlight() {
        let dir = std::env::temp_dir().join(format!("ga-mb-intel-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("web_intel_raw.json");
        let items: Vec<Value> = (1..=7)
            .map(|i| json!({
                "platform": if i % 2 == 0 { "huggingface" } else { "arxiv" },
                "distill_score": if i == 6 { 10 } else { i },
                "title": format!("Intel {i}"),
                "url": format!("https://example.com/{i}"),
                "text": format!("- **核心痛点**：Pain point #{i}\nBody")
            }))
            .collect();
        fs::write(&p, serde_json::to_string(&json!({"items": items})).unwrap()).unwrap();
        let top = pick_top_web_intel(&p, 5);
        assert_eq!(top.len(), 5);
        assert_eq!(top[0].title, "Intel 6");
        assert_eq!(top[0].score, 10);
        assert_eq!(top[0].highlight, "Pain point #6");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn formats_morning_brief_telegram_and_markdown_cleanly() {
        let mails = vec![TriagedMail {
            sender: "Google Cloud <billing-noreply@google.com>".into(),
            subject: "[Pricing Update] API quota".into(),
            category: "cloud_billing_alert".into(),
            urgent: true,
            drafted: false,
            noreply: true,
        }];
        let intel = vec![IntelHighlight {
            platform: "huggingface".into(),
            score: 9,
            title: "When Agents Can Rewrite Model Weights".into(),
            url: "https://huggingface.co/papers/2612.44245".into(),
            highlight: "解决模型权重静态无法自进化的痛点".into(),
        }];
        let tg = format_morning_brief_telegram("2026-12-30", &mails, &intel, 100, 4884, 0, 18, 5);
        assert!(tg.contains("今日重点早报（2026-12-30）"));
        assert!(tg.contains("💰[云账单]"));
        assert!(tg.contains("仅查看/noreply"));
        assert!(tg.contains("[HF·9分]"));
        let md = format_morning_brief_markdown("2026-12-30", &mails, &intel, 100, 4884, 0, 3, 18, 5);
        assert!(md.contains("https://huggingface.co/papers/2612.44245"));
    }
}
