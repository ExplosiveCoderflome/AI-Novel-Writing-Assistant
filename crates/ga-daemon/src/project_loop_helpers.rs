//! Cohesive helpers for Project Delivery Loop v2.19:
//! - Fail-closed Review-to-Fix verdict parsing & prompt builders.
//! - Zero-deletion `assumptions.json` archiving before `git add -A`.
//! - Read-only `xagent` FTS5 KB context injection (`<= 1,500` chars).
//! - Live per-stage `ProjectRunProgress` telemetry payload.

use crate::decision_boundary::{parse_assumptions_file, AssumptionEntry};
use crate::ipc::ControlState;
use crate::mission_ux::validate_porcelain_export_path;
use crate::mission_workers::{
    run_agy_worker, run_hermes_refusal_fallback, run_local_4090_refusal_fallback,
    run_readonly_review_worker, should_fallback_agy_mission, strip_ansi, ProcOutcome,
};
use crate::project_loop_checks::ProjectMilestone;
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use ga_core::memory::LocalKbIndex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub const MAX_KB_BRIEF_CHARS: usize = 1_500;
const MAX_REVIEW_FEEDBACK_CHARS: usize = 3_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewVerdict {
    Pass,
    Block,
    Error,
}

impl ReviewVerdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pass => "PASS",
            Self::Block => "BLOCK",
            Self::Error => "ERROR",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ProjectRunProgress {
    pub milestone_id: String,
    pub stage: String,
    pub round: usize,
    pub review_round: usize,
    pub started_at: String,
    pub started_unix: i64,
    pub auto_chain: bool,
    pub chained_completed: Vec<String>,
}

impl ProjectRunProgress {
    pub fn new(milestone_id: String, auto_chain: bool) -> Self {
        let now = Utc::now();
        Self {
            milestone_id,
            stage: "starting".into(),
            round: 0,
            review_round: 0,
            started_at: now.to_rfc3339(),
            started_unix: now.timestamp(),
            auto_chain,
            chained_completed: Vec::new(),
        }
    }

    pub fn to_status_json(&self) -> Value {
        let elapsed = (Utc::now().timestamp() - self.started_unix).max(0);
        json!({
            "milestone_id": self.milestone_id,
            "stage": self.stage,
            "round": self.round,
            "review_round": self.review_round,
            "started_at": self.started_at,
            "elapsed_secs": elapsed,
            "auto_chain": self.auto_chain,
            "chained_completed": self.chained_completed,
        })
    }
}

pub fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= max_chars {
            out.push_str("...");
            break;
        }
        out.push(ch);
    }
    out
}

pub fn append_test_report(workdir: &Path, ms: &ProjectMilestone, round: usize, verify_out: &str, review_note: &str) {
    let path = workdir.join("TEST_REPORT.md");
    let now = Utc::now().to_rfc3339();
    let mut entry = format!(
        "\n## {} — {} ({now})\n- Rounds: {round}\n- Verify command: `{}`\n- Output tail:\n```text\n{}\n```\n",
        ms.id,
        ms.title,
        ms.verify_cmd.trim(),
        truncate_chars(verify_out, 800)
    );
    if !review_note.is_empty() {
        entry.push_str(&format!("- Read-only review:\n{}\n", truncate_chars(review_note, 3000)));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(entry.as_bytes());
    }
}

pub fn check_worktree_porcelain_safety(workdir: &Path) -> Result<Vec<String>, String> {
    let out = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(workdir).args(["status", "--porcelain"])
        .output().map_err(|e| format!("git status failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let paths: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| l.len() >= 4)
        .map(|l| {
            let p = l[3..].trim();
            p.split_once(" -> ").map(|(_, d)| d.trim()).unwrap_or(p).to_string()
        })
        .collect();
    for p in &paths {
        validate_porcelain_export_path(p)?;
    }
    Ok(paths)
}

fn capture_inline_diff_for_review(workdir: &Path) -> String {
    let st = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(workdir).args(["status", "--short"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let diff = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(workdir).args(["diff", "HEAD"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    let combined = format!("git status --short:\n{st}\n\ngit diff HEAD:\n{diff}");
    truncate_chars(&combined, 20_000)
}

/// Run `agy` worktree worker; on online safety/policy refusal, auto-fallback to local Ollama via Hermes.
#[allow(clippy::too_many_arguments)]
pub fn run_project_worker_with_fallback(
    st: &Arc<ControlState>,
    alias: &str,
    milestone_id: &str,
    prompt: &str,
    wt_dir: &Path,
    effort: &str,
    timeout_secs: i64,
    cancel_flag: &AtomicBool,
    on_fallback: impl FnOnce(),
) -> (ProcOutcome, Option<&'static str>) {
    let out = run_agy_worker(prompt, wt_dir, &[], "worktree", effort, timeout_secs, cancel_flag, &st.halted);
    if !cancel_flag.load(Ordering::SeqCst) && !st.halted.load(Ordering::SeqCst) {
        if let Some(reason) = should_fallback_agy_mission(&out) {
            on_fallback();
            {
                let _lg = st.ledger_lock.lock();
                if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                    let _ = lr.append(
                        &format!("proj-{alias}"),
                        "project_refusal_local_fallback",
                        "project_loop",
                        json!({"milestone": milestone_id, "reason": reason}),
                    );
                }
            }
            let fb = run_hermes_refusal_fallback(prompt, wt_dir, "worktree", 24, timeout_secs, cancel_flag, &st.halted);
            return (fb, Some(reason));
        }
    }
    (out, None)
}

/// Run read-only `agy` review; on online safety/policy refusal, auto-fallback to local Ollama `/api/chat`.
pub fn run_project_review_with_fallback(
    st: &Arc<ControlState>,
    alias: &str,
    milestone_id: &str,
    rev_prompt: &str,
    wt_dir: &Path,
    cancel_flag: &AtomicBool,
) -> (ProcOutcome, Option<&'static str>) {
    let rev = run_readonly_review_worker("agy", rev_prompt, wt_dir, 240, cancel_flag, &st.halted);
    if !cancel_flag.load(Ordering::SeqCst) && !st.halted.load(Ordering::SeqCst) {
        if let Some(reason) = should_fallback_agy_mission(&rev) {
            {
                let _lg = st.ledger_lock.lock();
                if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                    let _ = lr.append(
                        &format!("proj-{alias}"),
                        "project_review_refusal_local_fallback",
                        "project_loop",
                        json!({"milestone": milestone_id, "reason": reason}),
                    );
                }
            }
            let diff_ctx = capture_inline_diff_for_review(wt_dir);
            let inline_prompt = format!("{rev_prompt}\n\nDiff snapshot for review:\n{diff_ctx}");
            let fb = run_local_4090_refusal_fallback(&inline_prompt, 240);
            return (fb, Some(reason));
        }
    }
    (rev, None)
}

fn clip_chars(s: &str, max_chars: usize) -> String {
    truncate_chars(s, max_chars)
}

fn normalize_verdict_line(line: &str) -> String {
    line.trim()
        .trim_matches(|c: char| matches!(c, '*' | '`' | '#' | '>' | '-' | '_' | ' ' | '\t' | '\r'))
        .to_ascii_uppercase()
}

/// Fail-closed parser for read-only code review output.
/// Explicit `VERDICT: BLOCK` wins over `VERDICT: PASS`; ambiguous output defaults to `Block`.
pub fn parse_review_verdict(status: &str, review_text: &str) -> (ReviewVerdict, String) {
    if status != "completed" {
        return (
            ReviewVerdict::Error,
            format!("review worker status={status}"),
        );
    }
    let clean = strip_ansi(review_text).trim().to_string();
    let excerpt = clip_chars(&clean, 600);
    if clean.is_empty() {
        return (
            ReviewVerdict::Block,
            "ambiguous review output lacking VERDICT: PASS (fail-closed)".into(),
        );
    }

    let mut saw_pass = false;
    let mut saw_block = false;
    for line in clean.lines() {
        let norm = normalize_verdict_line(line);
        if norm == "VERDICT: BLOCK" || norm.starts_with("VERDICT: BLOCK ") || norm.starts_with("VERDICT:BLOCK") {
            saw_block = true;
        } else if norm == "VERDICT: PASS" || norm.starts_with("VERDICT: PASS ") || norm.starts_with("VERDICT:PASS") {
            saw_pass = true;
        }
    }
    if saw_block {
        return (ReviewVerdict::Block, excerpt);
    }
    if saw_pass {
        return (ReviewVerdict::Pass, excerpt);
    }

    let lc = clean.to_ascii_lowercase();
    const BLOCK_MARKERS: &[&str] = &[
        "fail-open",
        "security risk",
        "critical",
        "high severity",
        "concrete bug",
        "vulnerability",
        "bypass",
        "secret leak",
        "credential leak",
        "exposes the first",
        "silently suppresses",
        "silently drops",
    ];
    if let Some(hit) = BLOCK_MARKERS.iter().find(|m| lc.contains(**m)) {
        return (
            ReviewVerdict::Block,
            format!("heuristic block ({hit}): {excerpt}"),
        );
    }
    const PASS_MARKERS: &[&str] = &[
        "no blocking issues",
        "no concrete bugs",
        "no bugs or security risks",
        "lgtm",
    ];
    if PASS_MARKERS.iter().any(|m| lc.contains(*m)) {
        return (ReviewVerdict::Pass, excerpt);
    }
    (
        ReviewVerdict::Block,
        "ambiguous review output lacking VERDICT: PASS (fail-closed)".into(),
    )
}

pub fn build_readonly_review_prompt(ms_id: &str, ms_title: &str) -> String {
    format!(
        "Read-only security and correctness review of milestone {ms_id} ({ms_title}).\n\
         Inspect all staged, unstaged, and untracked changes in git status/git diff.\n\
         Check specifically for: concrete bugs, fail-open safety/boolean/regex flaws, secret or credential leaks, \
         edits under eval/ or readme.txt, accidental scratch files (e.g. assumptions.json), or source files exceeding 700 lines.\n\
         List any blocking issues concisely with file paths and line numbers.\n\
         End your response with a final standalone line containing exactly one of:\n\
         VERDICT: PASS\n\
         VERDICT: BLOCK"
    )
}

pub fn build_review_fix_prompt(
    ms_id: &str,
    ms_title: &str,
    verify_cmd: &str,
    review_text: &str,
    review_round: usize,
) -> String {
    let feedback = clip_chars(review_text.trim(), MAX_REVIEW_FEEDBACK_CHARS);
    let verify_line = if verify_cmd.trim().is_empty() {
        String::new()
    } else {
        format!("\n\nRe-run and pass verification command: {}", verify_cmd.trim())
    };
    format!(
        "Review-fix round {review_round} for milestone {ms_id} ({ms_title}).\n\
         The independent read-only review BLOCKED commit with these findings:\n\n\
         {feedback}\n\n\
         Fix every blocking security and correctness finding completely, add deterministic regression tests covering the fixed flaws, \
         keep every file <= 700 lines, do not modify eval/ or readme.txt, and do not leave scratch files such as assumptions.json in git.{verify_line}"
    )
}

/// Parse `assumptions.json`, archive a copy under `.ga-data/projects/<alias>/assumptions/`,
/// and remove it from the worktree only when untracked so `git add -A` never commits scratch files.
pub fn archive_assumptions_before_commit(
    data_dir: &Path,
    workdir: &Path,
    alias: &str,
    milestone_id: &str,
) -> Vec<AssumptionEntry> {
    let parsed = parse_assumptions_file(workdir);
    let src = workdir.join("assumptions.json");
    if src.is_file() {
        let archive_dir = data_dir.join("projects").join(alias).join("assumptions");
        if fs::create_dir_all(&archive_dir).is_ok() {
            let stamp = Utc::now().format("%Y%m%d_%H%M%SZ");
            let dest = archive_dir.join(format!("{milestone_id}_{stamp}.json"));
            let _ = fs::copy(&src, &dest);
        }
        let is_tracked = crate::no_window(&mut Command::new("git"))
            .arg("-C")
            .arg(workdir)
            .args(["ls-files", "--error-unmatch", "assumptions.json"])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(true);
        if !is_tracked {
            let _ = fs::remove_file(&src);
        }
    }
    parsed
}

fn extract_kb_keywords(title: &str, prompt: &str) -> Vec<String> {
    const STOP: &[&str] = &[
        "with", "from", "that", "this", "into", "keep", "every", "file", "files", "line", "lines",
        "code", "test", "tests", "unit", "pass", "passes", "passing", "verify", "existing",
        "modify", "touch", "readme", "eval", "python", "pytest", "none", "only", "when", "where",
        "will", "must", "should", "such", "also", "add", "implement", "create", "wire", "clean",
        "optional", "hooks", "modules", "cohesive", "without", "exceeding", "deterministic",
        "comprehensive", "thorough", "strictly", "unchanged", "zero", "network", "calls",
        "local", "pack", "domain", "register", "profile", "manifest", "gateway", "adapter",
        "models", "static", "checks", "rules", "grounded", "covering", "ensure", "bytes",
        "json", "yaml", "jsonl", "text", "true", "false", "main", "init", "packs", "src",
    ];
    let stop_set: HashSet<&str> = STOP.iter().copied().collect();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let combined = format!("{title} {prompt}");
    for raw in combined.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')) {
        let tok = raw.trim_matches('-');
        let lc = tok.to_ascii_lowercase();
        if lc.len() < 4 || lc.len() > 36 || lc.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if stop_set.contains(lc.as_str()) || !seen.insert(lc.clone()) {
            continue;
        }
        out.push(tok.to_string());
        if out.len() >= 10 {
            break;
        }
    }
    out
}

/// Build a compact read-only `xagent` KB brief (`<= 1,500` chars) for milestone prompts.
pub fn build_milestone_kb_brief(data_dir: &Path, title: &str, prompt: &str) -> String {
    let kb_path = data_dir.join("kb_index.sqlite");
    if !kb_path.is_file() {
        return String::new();
    }
    let Ok(idx) = LocalKbIndex::open(&kb_path) else {
        return String::new();
    };
    let keywords = extract_kb_keywords(title, prompt);
    if keywords.is_empty() {
        return String::new();
    }
    let mut hits = idx.search(&keywords.iter().take(6).cloned().collect::<Vec<_>>().join(" "), 5).unwrap_or_default();
    if hits.is_empty() {
        let mut seen = HashSet::new();
        for kw in keywords.iter().take(6) {
            if let Ok(found) = idx.search(kw, 2) {
                for h in found {
                    if seen.insert(h.rel_path.clone()) {
                        hits.push(h);
                        if hits.len() >= 5 {
                            break;
                        }
                    }
                }
            }
            if hits.len() >= 5 {
                break;
            }
        }
    }
    if hits.is_empty() {
        return String::new();
    }
    let lines: Vec<String> = hits
        .into_iter()
        .take(5)
        .map(|h| {
            let snip = clip_chars(&h.snippet.replace('\n', " "), 160);
            format!("- [{}] {} — {}", h.rel_path, clip_chars(&h.title, 80), snip)
        })
        .collect();
    let header = "xagent Knowledge Base Context:\n";
    let body = format!("{header}{}", lines.join("\n"));
    clip_chars(&body, MAX_KB_BRIEF_CHARS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_review_verdict_handles_explicit_and_fail_closed_cases() {
        assert_eq!(parse_review_verdict("completed", "Looks solid.\nVERDICT: PASS").0, ReviewVerdict::Pass);
        assert_eq!(parse_review_verdict("completed", "Issue found.\n**VERDICT: BLOCK**").0, ReviewVerdict::Block);
        assert_eq!(parse_review_verdict("completed", "VERDICT: PASS\nVERDICT: BLOCK").0, ReviewVerdict::Block);
        let m7_excerpt = "Concrete bugs and security risks:\n1. Fail-open boolean coercion silently suppresses GARAK checks.";
        assert_eq!(parse_review_verdict("completed", m7_excerpt).0, ReviewVerdict::Block);
        assert_eq!(parse_review_verdict("completed", "Checked diff; nothing special noted.").0, ReviewVerdict::Block);
        assert_eq!(parse_review_verdict("completed", "No blocking issues found.").0, ReviewVerdict::Pass);
        assert_eq!(parse_review_verdict("failed", "timeout").0, ReviewVerdict::Error);
    }

    #[test]
    fn archive_assumptions_copies_and_cleans_untracked_file() {
        let dir = std::env::temp_dir().join(format!("ga-assump-{}", uuid::Uuid::new_v4()));
        let data = dir.join(".ga-data");
        let repo = dir.join("repo");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&repo).unwrap();
        let _ = Command::new("git").args(["init", "-b", "main"]).arg(&repo).output().unwrap();
        let body = r#"[{"facet":"toast","choice":"per-section","precedent":"M7","severity":"S1"}]"#;
        fs::write(repo.join("assumptions.json"), body).unwrap();

        let parsed = archive_assumptions_before_commit(&data, &repo, "demo", "M7_FIX");
        assert_eq!(parsed.len(), 1);
        assert!(!repo.join("assumptions.json").exists());
        let archived: Vec<_> = fs::read_dir(data.join("projects/demo/assumptions")).unwrap().collect();
        assert_eq!(archived.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn build_milestone_kb_brief_queries_fts_and_caps_length() {
        let dir = std::env::temp_dir().join(format!("ga-kbbrief-{}", uuid::Uuid::new_v4()));
        let data = dir.join(".ga-data");
        let kb = dir.join("kb");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&kb).unwrap();
        let long_body = format!("# Xalgorix Dual Verifier\n{} ", "independent secondary replay ".repeat(80));
        fs::write(kb.join("xalgorix.md"), long_body).unwrap();
        let idx = LocalKbIndex::open(&data.join("kb_index.sqlite")).unwrap();
        idx.sync_markdown_root(&kb).unwrap();

        let brief = build_milestone_kb_brief(&data, "Xalgorix Secondary Verifier", "Add independent replay check.");
        assert!(brief.contains("xagent Knowledge Base Context:"));
        assert!(brief.contains("Xalgorix"));
        assert!(brief.chars().count() <= MAX_KB_BRIEF_CHARS);
        let _ = fs::remove_dir_all(&dir);
    }
}
