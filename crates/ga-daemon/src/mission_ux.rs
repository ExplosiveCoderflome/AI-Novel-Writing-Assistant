//! Daily-driver Mission UX helpers (v1.9.0):
//! - Local Ollama natural-language intent classifier + 1-tap pending proposals
//! - Long-task progress heartbeats with 1-tap cancel button
//! - Detached worktree diff preview and safe local `mission/*` branch export

use crate::autonomy::notify_owner_via_gateway;
use crate::ipc::ControlState;
use crate::mission_runner::{snapshot_dir_count, start_mission, validate_mission_constitution};
use crate::mission_workspace::load_workspace_aliases;
use ga_core::durable::DurableStore;
use ga_core::ledger::FlightRecorder;
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const PROPOSAL_TTL_SECS: u64 = 600;
const MAX_PENDING_PROPOSALS: usize = 50;
const MAX_HEARTBEATS: usize = 6;
const MAX_PATCH_PREVIEW_CHARS: usize = 2_400;

#[derive(Debug, Clone)]
struct PendingProposal {
    prompt: String,
    original_text: String,
    worker: String,
    workspace_alias: String,
    reason_zh: String,
    created_at: Instant,
}

fn pending_proposals() -> &'static Mutex<HashMap<String, PendingProposal>> {
    static MAP: OnceLock<Mutex<HashMap<String, PendingProposal>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn new_proposal_id() -> String {
    let mut buf = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut buf);
    format!("mp-{}", hex::encode(buf))
}

fn prune_expired_proposals(map: &mut HashMap<String, PendingProposal>) {
    let ttl = Duration::from_secs(PROPOSAL_TTL_SECS);
    map.retain(|_, v| v.created_at.elapsed() < ttl);
    if map.len() > MAX_PENDING_PROPOSALS {
        let mut entries: Vec<(String, Instant)> =
            map.iter().map(|(k, v)| (k.clone(), v.created_at)).collect();
        entries.sort_by_key(|(_, t)| *t);
        let drop_n = map.len().saturating_sub(MAX_PENDING_PROPOSALS);
        for (k, _) in entries.into_iter().take(drop_n) {
            map.remove(&k);
        }
    }
}

/// Fast deterministic pre-filter: avoids calling Ollama for slash commands, confidential chat, or casual greetings.
pub fn has_mission_cue(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return false;
    }
    let lc = trimmed.to_ascii_lowercase();
    if trimmed.starts_with("纯本地:") || trimmed.starts_with("纯本地：") || lc.starts_with("local:") {
        return false;
    }
    const CUES: &[&str] = &[
        "帮我", "整理", "生成", "写份", "写一个", "导出", "体检", "扫描", "修复", "改动",
        "分析", "总结", "查一下", "对比", "巡检", "xagent", "generalagent", "ca-ts",
        "z-qa", "代码", "报告", "简报", "脚本", "audit", "summarize", "write", "fix",
        "generate", "report", "转账", "付款", "支付", "wire money", "transfer $",
    ];
    CUES.iter().any(|cue| lc.contains(cue) || trimmed.contains(cue))
}

fn classifier_model() -> String {
    env::var("GA_CLASSIFIER_MODEL")
        .ok()
        .or_else(|| env::var("GA_HERMES_MODEL").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "gemma4:26b".into())
}

/// Classify a plain natural-language owner message using local Ollama JSON mode.
pub fn classify_natural_intent(state: &ControlState, text: &str) -> Value {
    let trimmed = text.trim();
    if !has_mission_cue(trimmed) {
        return json!({
            "is_mission": false,
            "auto_execute": false,
            "needs_confirm": false,
            "reason": "no_mission_cue"
        });
    }
    if let Err(reason) = validate_mission_constitution(trimmed) {
        return json!({
            "is_mission": false,
            "blocked": true,
            "auto_execute": false,
            "needs_confirm": false,
            "reason": reason
        });
    }

    let aliases = load_workspace_aliases(&state.data_dir, &state.repo_root);
    if let Some(mut v) = crate::reflex_runtime::try_classify_via_reflex(state, trimmed, &aliases) {
        if v.get("needs_confirm").and_then(|b| b.as_bool()) == Some(true) {
            let pid = new_proposal_id();
            if let Ok(mut map) = pending_proposals().lock() {
                prune_expired_proposals(&mut map);
                map.insert(pid.clone(), PendingProposal {
                    prompt: v["clean_prompt"].as_str().unwrap_or(trimmed).into(),
                    original_text: trimmed.into(),
                    worker: v["worker"].as_str().unwrap_or("auto").into(),
                    workspace_alias: v["workspace_alias"].as_str().unwrap_or("").into(),
                    reason_zh: v["reason_zh"].as_str().unwrap_or("").into(),
                    created_at: Instant::now(),
                });
            }
            v["proposal_id"] = json!(pid);
        } else { v["proposal_id"] = json!(""); }
        return v;
    }
    let alias_summary: Vec<String> = aliases
        .iter()
        .map(|a| format!("{} (mode={}, desc={})", a.alias, a.mode, a.description))
        .collect();
    let sys_prompt = format!(
        "You are a strict intent classifier for GeneralAgent. Decide whether the user wants to dispatch a multi-step background file/research/code mission (is_mission=true) versus normal chat/Q&A (is_mission=false).\n\
         Allowed workspace aliases:\n{}\n\
         Return ONLY strict JSON with keys:\n\
         {{\"is_mission\": bool, \"confidence\": number (0..1), \"worker\": \"hermes\"|\"agy\"|\"auto\", \"workspace_alias\": string (exact allowed alias or \"\"), \"clean_prompt\": string, \"reason_zh\": string (<=40 Chinese chars)}}.\n\
         Rules:\n\
         - Use \"agy\" for code editing/refactoring/tests/scripts; \"hermes\" for research/notes/reports/briefings; \"auto\" if unsure.\n\
         - Set workspace_alias only if clearly referenced.\n\
         - For simple greetings or casual questions set is_mission=false.",
        alias_summary.join("\n")
    );

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .build();
    let req_body = json!({
        "model": classifier_model(),
        "stream": false,
        "think": false,
        "format": "json",
        "options": {"temperature": 0, "num_predict": 220},
        "messages": [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": trimmed}
        ]
    });

    let raw_content = match agent.post("http://127.0.0.1:11434/api/chat").send_json(req_body) {
        Ok(resp) => match resp.into_json::<Value>() {
            Ok(v) => v
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_str())
                .unwrap_or("")
                .trim()
                .to_string(),
            Err(_) => {
                return json!({"is_mission": false, "auto_execute": false, "needs_confirm": false, "fallback": "classifier_bad_json"});
            }
        },
        Err(_) => {
            return json!({"is_mission": false, "auto_execute": false, "needs_confirm": false, "fallback": "classifier_unavailable"});
        }
    };

    let parsed: Value = match serde_json::from_str(&raw_content) {
        Ok(v) => v,
        Err(_) => {
            return json!({"is_mission": false, "auto_execute": false, "needs_confirm": false, "fallback": "classifier_parse_error"});
        }
    };

    let is_mission = parsed.get("is_mission").and_then(|v| v.as_bool()).unwrap_or(false);
    let confidence = parsed
        .get("confidence")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
        .clamp(0.0, 1.0);
    let worker_raw = parsed.get("worker").and_then(|v| v.as_str()).unwrap_or("auto");
    let worker = match worker_raw.trim().to_ascii_lowercase().as_str() {
        "hermes" => "hermes",
        "agy" => "agy",
        _ => "auto",
    };
    let ws_raw = parsed
        .get("workspace_alias")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .trim_start_matches('@')
        .to_ascii_lowercase();
    let matched_alias = aliases.iter().find(|a| a.alias == ws_raw);
    let workspace_alias = matched_alias.map(|a| a.alias.clone()).unwrap_or_default();
    let alias_mode = matched_alias.map(|a| a.mode.as_str()).unwrap_or("isolated");
    let clean_prompt = parsed
        .get("clean_prompt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(trimmed)
        .to_string();
    let reason_zh = parsed
        .get("reason_zh")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .take(60)
        .collect::<String>();

    if let Err(reason) = validate_mission_constitution(&clean_prompt) {
        return json!({
            "is_mission": false,
            "blocked": true,
            "auto_execute": false,
            "needs_confirm": false,
            "reason": reason
        });
    }

    if !is_mission || confidence < 0.60 {
        return json!({
            "is_mission": false,
            "confidence": confidence,
            "auto_execute": false,
            "needs_confirm": false,
            "reason_zh": reason_zh
        });
    }

    let auto_execute = confidence >= 0.80 && alias_mode != "worktree";
    let mut proposal_id = String::new();
    if !auto_execute {
        proposal_id = new_proposal_id();
        if let Ok(mut map) = pending_proposals().lock() {
            prune_expired_proposals(&mut map);
            map.insert(
                proposal_id.clone(),
                PendingProposal {
                    prompt: clean_prompt.clone(),
                    original_text: trimmed.to_string(),
                    worker: worker.to_string(),
                    workspace_alias: workspace_alias.clone(),
                    reason_zh: reason_zh.clone(),
                    created_at: Instant::now(),
                },
            );
        }
    }

    json!({
        "is_mission": true,
        "confidence": confidence,
        "worker": worker,
        "workspace_alias": workspace_alias,
        "workspace_mode": alias_mode,
        "clean_prompt": clean_prompt,
        "reason_zh": reason_zh,
        "auto_execute": auto_execute,
        "needs_confirm": !auto_execute,
        "proposal_id": proposal_id,
    })
}

/// Confirm or dismiss a pending natural-language mission proposal.
pub fn confirm_pending_proposal(
    state: &Arc<ControlState>,
    proposal_id: &str,
    action: &str,
) -> Result<Value, (u16, String)> {
    let pid = proposal_id.trim();
    if pid.is_empty() {
        return Err((400, "proposal_id required".into()));
    }
    let prop = {
        let mut map = pending_proposals()
            .lock()
            .map_err(|_| (500, "proposal registry poisoned".to_string()))?;
        prune_expired_proposals(&mut map);
        map.remove(pid)
    }
    .ok_or_else(|| (404, format!("proposal not found or expired: {pid}")))?;

    if action.trim().eq_ignore_ascii_case("chat") {
        return Ok(json!({
            "dismissed": true,
            "proposal_id": pid,
            "original_prompt": prop.original_text,
            "reason_zh": prop.reason_zh,
        }));
    }
    let req = json!({
        "prompt": prop.prompt,
        "worker": prop.worker,
        "workspace_alias": prop.workspace_alias,
        "source": "telegram_nl",
    });
    start_mission(state, &req)
}

/// Validate a target branch name for local worktree export (fail-closed: `mission/*` only).
pub fn validate_export_branch_name(branch: &str) -> Result<String, String> {
    let b = branch.trim();
    if !b.starts_with("mission/") || b.len() <= "mission/".len() || b.len() > 80 {
        return Err("branch name must start with 'mission/' and be 9..80 chars".into());
    }
    if b.contains("..") || b.contains("@{") || b.ends_with('/') || b.ends_with('.') || b.contains("//") {
        return Err("branch name contains invalid git ref syntax".into());
    }
    if !b.bytes().all(|c| c.is_ascii_alphanumeric() || b"._/-".contains(&c)) {
        return Err("branch name must contain only ASCII [A-Za-z0-9._/-]".into());
    }
    let lc = b.to_ascii_lowercase();
    for forbidden in ["main", "master", "beta", "head"] {
        if lc == forbidden || lc.split('/').any(|seg| seg == forbidden) {
            return Err(format!("exporting to protected branch segment '{forbidden}' is forbidden"));
        }
    }
    Ok(b.to_string())
}

/// Check a porcelain path line against protected/sensitive patterns (fail-closed).
pub fn validate_porcelain_export_path(rel_path: &str) -> Result<(), String> {
    let norm = rel_path.trim().replace('\\', "/").to_ascii_lowercase();
    let trimmed = norm.trim_matches('"').trim_start_matches("./");
    if trimmed.is_empty() {
        return Err("empty changed file path".into());
    }
    if trimmed == "eval" || trimmed.starts_with("eval/") || trimmed.contains("/eval/") {
        return Err(format!("export blocked: path touches read-only eval/ ({rel_path})"));
    }
    if trimmed == ".ga-data" || trimmed.starts_with(".ga-data/") || trimmed.contains("/.ga-data/") {
        return Err(format!("export blocked: path touches .ga-data/ ({rel_path})"));
    }
    const SENSITIVE: &[&str] = &[
        ".env", ".pem", ".key", "id_rsa", "credentials", "secret", "token",
    ];
    for pat in SENSITIVE {
        if trimmed.contains(pat) {
            return Err(format!("export blocked: sensitive filename pattern '{pat}' ({rel_path})"));
        }
    }
    Ok(())
}

fn parse_porcelain_paths(output: &str) -> Vec<String> {
    output
        .lines()
        .filter(|l| l.len() >= 4)
        .map(|l| {
            let path_part = l[3..].trim();
            if let Some((_, dest)) = path_part.split_once(" -> ") {
                dest.trim().to_string()
            } else {
                path_part.to_string()
            }
        })
        .collect()
}

/// Read compact diff preview and changed file list for a mission worktree.
pub fn get_mission_diff(state: &ControlState, mission_id: &str) -> Result<Value, (u16, String)> {
    let mid = mission_id.trim();
    let store = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .map_err(|e| (500, e.to_string()))?;
    let rec = store
        .get_mission_run(mid)
        .map_err(|e| (500, e.to_string()))?
        .ok_or_else(|| (404, format!("mission not found: {mid}")))?;
    let meta = store.get_mission_meta(mid).ok().flatten();
    let (ws_alias, diff_summary) = meta.map(|m| (m.0, m.1)).unwrap_or_default();
    let workdir = PathBuf::from(&rec.workdir);
    let expected_wt = state.data_dir.join("missions").join(mid).join("worktree");
    let ws_mode = if workdir == expected_wt || workdir.ends_with("worktree") {
        "worktree"
    } else if !ws_alias.is_empty() {
        "ro"
    } else {
        "isolated"
    };

    let mut changed_files = Vec::new();
    if workdir.join(".git").exists() {
        if let Ok(out) = crate::no_window(&mut Command::new("git")).arg("-C").arg(&workdir).args(["status", "--porcelain"]).output() {
            if out.status.success() {
                changed_files = parse_porcelain_paths(&String::from_utf8_lossy(&out.stdout));
            }
        }
    }
    let patch_path = state.data_dir.join("missions").join(mid).join("diff.patch");
    let patch_preview: String = fs::read_to_string(&patch_path)
        .unwrap_or_default()
        .chars()
        .take(MAX_PATCH_PREVIEW_CHARS)
        .collect();
    let has_changes = !changed_files.is_empty() || (!diff_summary.is_empty() && diff_summary != "clean");

    Ok(json!({
        "mission_id": mid,
        "workspace_alias": ws_alias,
        "workspace_mode": ws_mode,
        "has_changes": has_changes,
        "changed_files": changed_files,
        "diff_summary": diff_summary,
        "patch_preview": patch_preview,
    }))
}

fn export_worktree_inner(
    workdir: &Path,
    expected_worktree_root: &Path,
    branch_name: &str,
    mission_id: &str,
    prompt_preview: &str,
) -> Result<(String, usize), (u16, String)> {
    let branch = validate_export_branch_name(branch_name).map_err(|e| (403, e))?;
    if !workdir.join(".git").exists() {
        return Err((400, "mission workdir is not a git worktree".into()));
    }
    let wd_canon = fs::canonicalize(workdir).map_err(|e| (403, format!("cannot canonicalize workdir: {e}")))?;
    let exp_canon = fs::canonicalize(expected_worktree_root)
        .map_err(|e| (403, format!("cannot canonicalize expected worktree root: {e}")))?;
    if !wd_canon.starts_with(&exp_canon) {
        return Err((403, "mission workdir escaped isolated worktree boundary".into()));
    }

    let st = crate::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(&wd_canon)
        .args(["status", "--porcelain"])
        .output()
        .map_err(|e| (500, format!("git status failed: {e}")))?;
    if !st.status.success() {
        return Err((500, String::from_utf8_lossy(&st.stderr).trim().to_string()));
    }
    let paths = parse_porcelain_paths(&String::from_utf8_lossy(&st.stdout));
    if paths.is_empty() {
        return Err((400, "no changes to export".into()));
    }
    for p in &paths {
        validate_porcelain_export_path(p).map_err(|e| (403, e))?;
    }
    crate::artifact_dlp::validate_worktree_export_safety(&wd_canon, &paths).map_err(|e| (403, e))?;

    let co = crate::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(&wd_canon)
        .args(["checkout", "-B", &branch])
        .output()
        .map_err(|e| (500, format!("git checkout -B failed: {e}")))?;
    if !co.status.success() {
        return Err((500, format!("git checkout -B error: {}", String::from_utf8_lossy(&co.stderr).trim())));
    }
    let add = crate::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(&wd_canon)
        .args(["add", "-A"])
        .output()
        .map_err(|e| (500, format!("git add failed: {e}")))?;
    if !add.status.success() {
        return Err((500, format!("git add error: {}", String::from_utf8_lossy(&add.stderr).trim())));
    }
    let msg = format!("mission({mission_id}): {}", prompt_preview.replace('\n', " "));
    let cm = crate::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(&wd_canon)
        .args([
            "-c", "user.name=GeneralAgent",
            "-c", "user.email=generalagent@local",
            "commit", "-m", &msg,
        ])
        .output()
        .map_err(|e| (500, format!("git commit failed: {e}")))?;
    if !cm.status.success() {
        return Err((500, format!("git commit error: {}", String::from_utf8_lossy(&cm.stderr).trim())));
    }
    let rev = crate::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(&wd_canon)
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .map_err(|e| (500, format!("git rev-parse failed: {e}")))?;
    let sha = String::from_utf8_lossy(&rev.stdout).trim().to_string();
    Ok((sha, paths.len()))
}

/// Export changes from a detached mission worktree onto a local `mission/*` branch (never pushes).
pub fn export_mission_worktree_branch(
    state: &ControlState,
    mission_id: &str,
    requested_branch: Option<&str>,
) -> Result<Value, (u16, String)> {
    let mid = mission_id.trim();
    if mid.is_empty() {
        return Err((400, "mission_id required".into()));
    }
    let default_branch = format!("mission/{mid}");
    let branch_raw = requested_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_branch);
    let branch = validate_export_branch_name(branch_raw).map_err(|e| (403, e))?;

    let store = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .map_err(|e| (500, e.to_string()))?;
    let rec = store
        .get_mission_run(mid)
        .map_err(|e| (500, e.to_string()))?
        .ok_or_else(|| (404, format!("mission not found: {mid}")))?;

    let expected_wt = state.data_dir.join("missions").join(mid).join("worktree");
    let preview: String = rec.prompt.chars().take(72).collect();
    let (sha, files_changed) =
        export_worktree_inner(Path::new(&rec.workdir), &expected_wt, &branch, mid, &preview)?;

    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
            let _ = lr.append(
                mid,
                "mission_branch_exported",
                "mission_ux",
                json!({"branch": branch, "commit_sha": sha, "files_changed": files_changed, "pushed": false}),
            );
        }
    }
    Ok(json!({
        "exported": true,
        "mission_id": mid,
        "branch": branch,
        "commit_sha": sha,
        "files_changed": files_changed,
        "pushed": false,
    }))
}

fn heartbeat_interval_secs() -> u64 {
    env::var("GA_MISSION_HEARTBEAT_SECS")
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(45)
        .clamp(5, 300)
}

/// Spawn a lightweight progress heartbeat thread that notifies the owner while a mission runs.
pub fn spawn_progress_heartbeat(
    mission_id: String,
    worker: String,
    ws_alias: String,
    workdir: PathBuf,
    baseline_files: usize,
    notify_url: String,
    control_token: String,
    finished: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
    state: Arc<ControlState>,
) -> JoinHandle<()> {
    let interval = Duration::from_secs(heartbeat_interval_secs());
    let started = Instant::now();
    let ws_tag = if ws_alias.is_empty() {
        String::new()
    } else {
        format!(" · @{ws_alias}")
    };
    thread::spawn(move || {
        let mut sent = 0usize;
        let mut next_tick = interval;
        while !finished.load(Ordering::SeqCst)
            && !cancelled.load(Ordering::SeqCst)
            && !state.halted.load(Ordering::SeqCst)
            && sent < MAX_HEARTBEATS
        {
            thread::sleep(Duration::from_millis(500));
            if finished.load(Ordering::SeqCst)
                || cancelled.load(Ordering::SeqCst)
                || state.halted.load(Ordering::SeqCst)
            {
                break;
            }
            let elapsed = started.elapsed();
            if elapsed >= next_tick {
                let current_files = snapshot_dir_count(&workdir);
                let delta = current_files.abs_diff(baseline_files);
                let text = format!(
                    "⏳ 任务进行中（{mission_id} · {worker}{ws_tag} · 已运行 {}秒）\n当前文件变更：{} 个",
                    elapsed.as_secs(),
                    delta
                );
                let btns = json!([[{"text": "🛑 取消任务", "callback_data": format!("msn:cancel:{mission_id}")}]]);
                let _ = notify_owner_via_gateway(&notify_url, &text, Some(&control_token), Some(btns));
                sent += 1;
                next_tick += interval;
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_name_validator_enforces_mission_prefix_and_safety() {
        assert!(validate_export_branch_name("mission/msn-1234abcd").is_ok());
        assert!(validate_export_branch_name("mission/fix-docs_v1.9").is_ok());
        for bad in ["main", "master", "beta", "HEAD", "feat/x", "mission/main", "mission/../evil", "mission/a@{1}", "mission/"] {
            assert!(validate_export_branch_name(bad).is_err(), "should reject {bad}");
        }
    }

    #[test]
    fn porcelain_path_guard_blocks_eval_and_secrets() {
        assert!(validate_porcelain_export_path("src/lib.rs").is_ok());
        assert!(validate_porcelain_export_path("docs/report.md").is_ok());
        for bad in ["eval/test.py", "a/eval/b.json", ".ga-data/control.sqlite", ".env", "keys/id_rsa", "app_secret.txt", "my.pem"] {
            assert!(validate_porcelain_export_path(bad).is_err(), "should reject {bad}");
        }
    }

    #[test]
    fn prefilter_skips_commands_confidential_and_casual_chat() {
        assert!(!has_mission_cue(""));
        assert!(!has_mission_cue("/status"));
        assert!(!has_mission_cue("纯本地: 帮我写个报告"));
        assert!(!has_mission_cue("你好"));
        assert!(has_mission_cue("帮我翻翻 xagent 笔记整理一份简报"));
        assert!(has_mission_cue("请修复这个脚本 bug"));
        assert!(has_mission_cue("帮我转账100美元"));
    }

    #[test]
    fn worktree_export_commits_local_branch_and_blocks_eval() {
        let tmp = std::env::temp_dir().join(format!("ga-v19-wt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let repo = tmp.join("repo");
        let wt = tmp.join("missions").join("msn-test01").join("worktree");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(wt.parent().unwrap()).unwrap();

        let run = |args: &[&str], dir: &Path| {
            let out = Command::new("git").args(args).current_dir(dir).output().unwrap();
            assert!(out.status.success(), "git {:?} failed: {}", args, String::from_utf8_lossy(&out.stderr));
        };
        run(&["init"], &repo);
        run(&["config", "user.name", "Test"], &repo);
        run(&["config", "user.email", "test@local"], &repo);
        fs::write(repo.join("README.md"), "hello\n").unwrap();
        run(&["add", "."], &repo);
        run(&["commit", "-m", "init"], &repo);
        let orig_head = String::from_utf8_lossy(&Command::new("git").args(["rev-parse", "HEAD"]).current_dir(&repo).output().unwrap().stdout).trim().to_string();

        run(&["worktree", "add", "--detach", wt.to_str().unwrap(), "HEAD"], &repo);
        fs::write(wt.join("notes.md"), "mission output\n").unwrap();

        // Happy path: export onto mission/msn-test01 without altering parent repo HEAD.
        let (sha, n) = export_worktree_inner(&wt, &wt, "mission/msn-test01", "msn-test01", "write notes").unwrap();
        assert!(!sha.is_empty());
        assert_eq!(n, 1);
        let parent_head = String::from_utf8_lossy(&Command::new("git").args(["rev-parse", "HEAD"]).current_dir(&repo).output().unwrap().stdout).trim().to_string();
        assert_eq!(orig_head, parent_head);
        let branch_chk = Command::new("git").args(["show-ref", "--verify", "refs/heads/mission/msn-test01"]).current_dir(&repo).output().unwrap();
        assert!(branch_chk.status.success());

        // Fail-closed path: eval/ touch must be blocked with 403.
        fs::create_dir_all(wt.join("eval")).unwrap();
        fs::write(wt.join("eval").join("gold.json"), "{}").unwrap();
        let blocked = export_worktree_inner(&wt, &wt, "mission/msn-bad", "msn-bad", "bad eval edit");
        assert!(matches!(blocked, Err((403, _))));

        let _ = fs::remove_dir_all(&tmp);
    }
}
