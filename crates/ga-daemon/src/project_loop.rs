//! Persistent-branch Project Delivery Loop (v2.4.0).
//! Reads `PLAN.md` + `STATE.json` from a registered `branch`/`worktree` workspace,
//! executes milestones sequentially inside a persistent `feat/*` git worktree,
//! enforces deterministic verify-fix loops and Security Scope Lock, runs optional
//! read-only `agy` review, and commits verified milestones locally.

use crate::autonomy::notify_owner_via_gateway;
use crate::ipc::ControlState;
use crate::mission_runner::validate_mission_constitution;
use crate::mission_workers::{resolve_agy_bin, sanitize_effort, strip_ansi};
use crate::mission_workspace::{
    ensure_project_branch_worktree, load_workspace_aliases, validate_alias_path,
    validate_project_branch_name,
};
use crate::project_loop_checks::{
    find_next_runnable_milestone, parse_cmd_tokens, validate_lab_scope_text, validate_verify_command,
    ProjectMilestone, ProjectStateFile,
};
use crate::project_loop_helpers::{
    append_test_report, archive_assumptions_before_commit, build_milestone_kb_brief,
    build_readonly_review_prompt, build_review_fix_prompt, check_worktree_porcelain_safety,
    parse_review_verdict, run_project_review_with_fallback, run_project_worker_with_fallback,
    truncate_chars, ProjectRunProgress, ReviewVerdict,
};
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

const MAX_VERIFY_SECS: u64 = 300;
const MAX_REVIEW_ROUNDS: usize = 2;
const MAX_EXCERPT_CHARS: usize = 2_500;
const MAX_AGENTS_CHARS: usize = 1_500;

#[derive(Clone)]
struct ActiveProjectRun {
    milestone_id: String,
    cancel: Arc<AtomicBool>,
    progress: Arc<Mutex<ProjectRunProgress>>,
}

fn update_progress(progress: &Arc<Mutex<ProjectRunProgress>>, milestone_id: &str, stage: &str, round: usize, review_round: usize) {
    if let Ok(mut p) = progress.lock() {
        p.milestone_id = milestone_id.to_string();
        p.stage = stage.to_string();
        p.round = round;
        p.review_round = review_round;
    }
}

fn active_project_runs() -> &'static Mutex<HashMap<String, ActiveProjectRun>> {
    static REG: OnceLock<Mutex<HashMap<String, ActiveProjectRun>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

fn branch_dir_slug(branch: &str) -> String {
    branch
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

fn run_verify_cmd(
    cmd_str: &str,
    workdir: &Path,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
) -> (bool, String) {
    let trimmed = cmd_str.trim();
    if trimmed.is_empty() {
        return (true, "no verify_cmd configured".into());
    }
    let tokens = match parse_cmd_tokens(trimmed) {
        Ok(t) if !t.is_empty() => t,
        Ok(_) => return (true, "empty verify_cmd".into()),
        Err(e) => return (false, e),
    };
    const KEEP: &[&str] = &[
        "PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP", "USERPROFILE",
        "HOME", "LOCALAPPDATA", "APPDATA", "PATHEXT", "COMSPEC", "USERNAME",
        "PROGRAMFILES", "PROGRAMFILES(X86)", "CARGO_HOME", "RUSTUP_HOME", "GOPATH",
    ];
    let mut cmd = Command::new(&tokens[0]);
    crate::no_window(&mut cmd);
    cmd.args(&tokens[1..])
        .current_dir(workdir)
        .env_clear()
        .envs(KEEP.iter().filter_map(|k| env::var(k).ok().map(|v| ((*k).to_string(), v))))
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return (false, format!("spawn verify_cmd failed: {e}")),
    };
    let out_h = child.stdout.take().map(|mut p| {
        thread::spawn(move || { let mut b = Vec::new(); let _ = p.read_to_end(&mut b); String::from_utf8_lossy(&b).into_owned() })
    });
    let err_h = child.stderr.take().map(|mut p| {
        thread::spawn(move || { let mut b = Vec::new(); let _ = p.read_to_end(&mut b); String::from_utf8_lossy(&b).into_owned() })
    });
    let t0 = Instant::now();
    let (ok, reason) = loop {
        if cancel_flag.load(Ordering::SeqCst) || halted_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            break (false, "verification cancelled".to_string());
        }
        if t0.elapsed() >= Duration::from_secs(MAX_VERIFY_SECS) {
            let _ = child.kill();
            let _ = child.wait();
            break (false, format!("verify_cmd timed out after {MAX_VERIFY_SECS}s"));
        }
        match child.try_wait() {
            Ok(Some(es)) => break (es.success(), format!("exit {:?}", es.code())),
            Ok(None) => thread::sleep(Duration::from_millis(200)),
            Err(e) => { let _ = child.kill(); break (false, format!("wait error: {e}")); }
        }
    };
    let stdout = out_h.and_then(|h| h.join().ok()).unwrap_or_default();
    let stderr = err_h.and_then(|h| h.join().ok()).unwrap_or_default();
    let combined = strip_ansi(&format!("{stdout}\n{stderr}")).trim().to_string();
    let tail: String = if combined.chars().count() > MAX_EXCERPT_CHARS {
        combined.chars().skip(combined.chars().count() - MAX_EXCERPT_CHARS).collect()
    } else {
        combined
    };
    if ok {
        (true, if tail.is_empty() { reason } else { tail })
    } else {
        (false, format!("{reason}\n{tail}").trim().to_string())
    }
}

fn read_state_file(path: &Path) -> Result<ProjectStateFile, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    let parsed: ProjectStateFile =
        serde_json::from_str(&raw).map_err(|e| format!("invalid STATE.json: {e}"))?;
    if parsed.schema_version != 1 {
        return Err(format!("unsupported STATE.json schema_version: {}", parsed.schema_version));
    }
    Ok(parsed)
}

fn write_state_file(path: &Path, sf: &ProjectStateFile) -> Result<(), String> {
    let body = serde_json::to_string_pretty(sf).map_err(|e| e.to_string())?;
    fs::write(path, format!("{body}\n")).map_err(|e| format!("write STATE.json: {e}"))
}

fn resolve_project_alias(
    state: &ControlState,
    alias: &str,
) -> Result<(String, String, PathBuf), (u16, String)> {
    let clean = alias.trim().trim_start_matches('@').to_ascii_lowercase();
    if clean.is_empty() {
        return Err((400, "alias required".into()));
    }
    let entry = load_workspace_aliases(&state.data_dir, &state.repo_root)
        .into_iter()
        .find(|a| a.alias == clean)
        .ok_or_else(|| (404, format!("unknown workspace alias '@{clean}'")))?;
    let src_canon = validate_alias_path(&entry.path, &state.data_dir).map_err(|e| (403, e))?;
    Ok((clean, entry.mode, src_canon))
}

fn load_effective_state(
    data_dir: &Path,
    alias: &str,
    repo_root: &Path,
) -> Result<(ProjectStateFile, PathBuf, bool), String> {
    let root_state_path = repo_root.join("STATE.json");
    let root_sf = read_state_file(&root_state_path)?;
    if !root_sf.active_branch.trim().is_empty() {
        let wt_state_path = data_dir
            .join("projects")
            .join(alias)
            .join(branch_dir_slug(&root_sf.active_branch))
            .join("worktree")
            .join("STATE.json");
        if wt_state_path.is_file() {
            if let Ok(wt_sf) = read_state_file(&wt_state_path) {
                return Ok((wt_sf, wt_state_path, true));
            }
        }
    }
    Ok((root_sf, root_state_path, false))
}

pub fn inspect_project_status(state: &ControlState, alias: &str) -> Result<Value, (u16, String)> {
    let (clean, mode, repo_root) = resolve_project_alias(state, alias)?;
    let (sf, state_path, using_worktree) =
        load_effective_state(&state.data_dir, &clean, &repo_root).map_err(|e| (404, e))?;
    let completed = sf.milestones.iter().filter(|m| m.status == "done").count();
    let total = sf.milestones.len();
    let (running, running_progress) = active_project_runs()
        .lock()
        .ok()
        .and_then(|m| {
            m.get(&clean).map(|r| {
                let p = r.progress.lock().ok().map(|g| g.to_status_json()).unwrap_or(Value::Null);
                (Some(r.milestone_id.clone()), p)
            })
        })
        .unwrap_or((None, Value::Null));
    let next_ms = find_next_runnable_milestone(&sf).cloned();
    Ok(json!({
        "project": sf.project,
        "alias": clean,
        "workspace_mode": mode,
        "repo_path": repo_root.display().to_string(),
        "state_path": state_path.display().to_string(),
        "using_persistent_worktree": using_worktree,
        "default_branch": sf.default_branch,
        "active_branch": sf.active_branch,
        "security_scope_lock": sf.security_scope_lock,
        "completed_count": completed,
        "total_count": total,
        "running_milestone": running,
        "running_progress": running_progress,
        "next_milestone": next_ms,
        "milestones": sf.milestones,
        "reviewers_available": {
            "agy": resolve_agy_bin().is_some(),
        }
    }))
}

pub fn cancel_project_step(alias: &str) -> Result<Value, (u16, String)> {
    let clean = alias.trim().trim_start_matches('@').to_ascii_lowercase();
    let reg = active_project_runs().lock().map_err(|_| (500, "registry poisoned".to_string()))?;
    if let Some(run) = reg.get(&clean) {
        run.cancel.store(true, Ordering::SeqCst);
        return Ok(json!({"alias": clean, "milestone_id": run.milestone_id, "cancelling": true}));
    }
    Err((404, format!("no active project run for '@{clean}'")))
}

fn build_milestone_prompt(data_dir: &Path, workdir: &Path, ms: &ProjectMilestone, round: usize, prev_error: &str) -> String {
    let agents = fs::read_to_string(workdir.join("AGENTS.md"))
        .map(|s| truncate_chars(&s, MAX_AGENTS_CHARS))
        .unwrap_or_default();
    let plan = fs::read_to_string(workdir.join("PLAN.md"))
        .map(|s| truncate_chars(&s, MAX_EXCERPT_CHARS))
        .unwrap_or_default();
    let kb_brief = build_milestone_kb_brief(data_dir, &ms.title, &ms.prompt);
    let mut parts = vec![
        format!("Execute milestone {} — {} inside the current persistent git worktree.", ms.id, ms.title),
        format!("Milestone specification:\n{}", ms.prompt),
    ];
    if !ms.verify_cmd.trim().is_empty() {
        parts.push(format!("Verification command that must pass: {}", ms.verify_cmd.trim()));
    }
    if round > 1 && !prev_error.trim().is_empty() {
        parts.push(format!("Fix round {round}. Prior verification failed with:\n{}", truncate_chars(prev_error, MAX_EXCERPT_CHARS)));
    }
    if !kb_brief.is_empty() {
        parts.push(kb_brief);
    }
    if !agents.is_empty() {
        parts.push(format!("Project rules excerpt (AGENTS.md):\n{agents}"));
    }
    if !plan.is_empty() {
        parts.push(format!("Plan excerpt (PLAN.md):\n{plan}"));
    }
    parts.push("Keep changes focused, strictly English, <=700 lines per file, record any non-obvious assumptions in assumptions.json as [{\"facet\":\"...\",\"choice\":\"...\",\"precedent\":\"...\",\"severity\":\"S1\"}], do not touch eval/ or delete historical files, and do not push to git remotes.".into());
    parts.join("\n\n")
}

fn git_commit_all(workdir: &Path, message: &str) -> Result<String, String> {
    let add = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(workdir).args(["add", "-A"])
        .output().map_err(|e| format!("git add failed: {e}"))?;
    if !add.status.success() {
        return Err(String::from_utf8_lossy(&add.stderr).trim().to_string());
    }
    let cm = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(workdir)
        .args(["-c", "user.name=GeneralAgent", "-c", "user.email=generalagent@local", "commit", "-m", message])
        .output().map_err(|e| format!("git commit failed: {e}"))?;
    if !cm.status.success() {
        return Err(String::from_utf8_lossy(&cm.stderr).trim().to_string());
    }
    let rev = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(workdir).args(["rev-parse", "--short", "HEAD"])
        .output().map_err(|e| format!("git rev-parse failed: {e}"))?;
    Ok(String::from_utf8_lossy(&rev.stdout).trim().to_string())
}

pub fn start_project_step(state: &Arc<ControlState>, payload: &Value) -> Result<Value, (u16, String)> {
    if state.halted.load(Ordering::SeqCst) {
        return Err((409, "daemon is halted; send /resume first".into()));
    }
    let alias_raw = payload.get("alias").and_then(|v| v.as_str()).unwrap_or("");
    let (alias, mode, repo_root) = resolve_project_alias(state, alias_raw)?;
    if mode != "branch" && mode != "worktree" {
        return Err((403, format!("workspace '@{alias}' must use mode 'branch' or 'worktree' for Project Loop")));
    }
    let (sf, _, _) = load_effective_state(&state.data_dir, &alias, &repo_root).map_err(|e| (404, e))?;
    let branch = validate_project_branch_name(&sf.active_branch).map_err(|e| (403, e))?;
    let requested_id = payload.get("milestone_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    let ms = if let Some(mid) = requested_id {
        let done_ids: HashSet<&str> = sf.milestones.iter().filter(|m| m.status == "done").map(|m| m.id.as_str()).collect();
        let found = sf.milestones.iter().find(|m| m.id == mid)
            .ok_or_else(|| (404, format!("milestone '{mid}' not found")))?;
        if let Some(missing) = found.depends_on.iter().find(|d| !done_ids.contains(d.as_str())) {
            return Err((409, format!("milestone '{mid}' blocked by unfinished dependency '{missing}'")));
        }
        found.clone()
    } else {
        find_next_runnable_milestone(&sf)
            .cloned()
            .ok_or_else(|| (409, "no runnable milestone available".into()))?
    };

    validate_mission_constitution(&ms.prompt).map_err(|e| (403, e))?;
    validate_verify_command(&ms.verify_cmd, sf.security_scope_lock).map_err(|e| (403, e))?;
    if sf.security_scope_lock {
        validate_lab_scope_text(&ms.prompt).map_err(|e| (403, e))?;
    }
    let effort = payload
        .get("effort")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&ms.effort);
    let effort_san = sanitize_effort(effort).to_string();
    let reviewer = payload.get("reviewer").and_then(|v| v.as_str()).unwrap_or("none").trim().to_ascii_lowercase();
    let reviewer = if reviewer.is_empty() { "none".to_string() } else { reviewer };
    if reviewer != "none" && reviewer != "agy" {
        return Err((400, "only 'none' or 'agy' reviewer is supported".into()));
    }
    let dry_run = payload.get("dry_run").and_then(|v| v.as_bool()).unwrap_or(false);
    let auto_chain = payload.get("auto_chain").and_then(|v| v.as_bool()).unwrap_or(false);
    let max_chain = payload.get("max_chain").and_then(|v| v.as_u64()).unwrap_or(4).clamp(1, 6) as usize;
    let approved_gate_id = payload.get("approved_gate_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());

    if !dry_run && approved_gate_id.is_none() {
        let assessment = crate::decision_boundary::assess_decision_boundary(&state.data_dir, &alias, &ms.prompt);
        if assessment.should_gate {
            let cat = if assessment.severity.is_s3() { "s3_decision" } else { "conflict_decision" };
            let (gate, notified) = crate::autonomy_gates::create_gate_and_notify(
                state,
                &alias,
                cat,
                &format!("{} · {} 需确认决策边界", sf.project, ms.id),
                &assessment.reasons.join("; "),
                "选 A 按新契约执行；选 B 沿用现有先例。确认后再继续运行。",
                json!({
                    "facet": ms.id,
                    "severity": assessment.severity.as_str(),
                    "default_key": "A",
                    "asked_before_acting": true,
                    "options": assessment.default_options,
                    "project_resume": {
                        "alias": alias,
                        "milestone_id": ms.id,
                        "effort": effort_san,
                        "reviewer": reviewer,
                    },
                }),
            )
            .map_err(|e| (500, e))?;
            return Ok(json!({
                "paused_by_gate": true,
                "gate_id": gate.id,
                "notified": notified,
                "severity": assessment.severity.as_str(),
                "reasons": assessment.reasons,
                "brier_tripped": assessment.brier_tripped,
            }));
        }
    }

    if dry_run {
        return Ok(json!({
            "dry_run": true,
            "alias": alias,
            "project": sf.project,
            "branch": branch,
            "milestone": ms,
            "verify_cmd": ms.verify_cmd,
            "effort": effort_san,
            "reviewer": reviewer,
            "auto_chain": auto_chain,
            "max_chain": max_chain,
            "scope_lock_ok": true,
            "will_modify_files": false,
        }));
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    let progress = Arc::new(Mutex::new(ProjectRunProgress::new(ms.id.clone(), auto_chain)));
    {
        let mut reg = active_project_runs().lock().map_err(|_| (500, "registry poisoned".to_string()))?;
        if reg.contains_key(&alias) {
            return Err((409, format!("project '@{alias}' already has an active milestone run")));
        }
        reg.insert(alias.clone(), ActiveProjectRun { milestone_id: ms.id.clone(), cancel: Arc::clone(&cancel_flag), progress: Arc::clone(&progress) });
    }

    let st = Arc::clone(state);
    let ms_initial = ms.clone();
    let alias_t = alias.clone();
    let branch_t = branch.clone();
    let effort_t = effort_san.clone();
    let reviewer_t = reviewer.clone();
    let project_name = sf.project.clone();
    let security_scope_lock = sf.security_scope_lock;
    thread::spawn(move || {
        let mut cur_ms = ms_initial;
        let mut chain_count = 0usize;
        let wt_res = ensure_project_branch_worktree(&st.data_dir, &repo_root, &alias_t, &branch_t);
        if let Ok(wt_dir) = wt_res {
            let state_path = wt_dir.join("STATE.json");
            loop {
                chain_count += 1;
                if let Ok(mut reg) = active_project_runs().lock() {
                    if let Some(r) = reg.get_mut(&alias_t) { r.milestone_id = cur_ms.id.clone(); }
                }
                let eff = if cur_ms.effort.trim().is_empty() { effort_t.as_str() } else { sanitize_effort(&cur_ms.effort) };
                let (verified, run_error, rounds_used, commit_sha) = execute_single_milestone(
                    &st, &wt_dir, &state_path, &alias_t, &branch_t, &project_name,
                    &cur_ms, eff, &reviewer_t, &cancel_flag, &progress,
                );
                {
                    let _lg = st.ledger_lock.lock();
                    if let Ok(mut lr) = FlightRecorder::open(&st.ledger_path) {
                        let _ = lr.append(&format!("proj-{alias_t}"), "project_milestone_finished", "project_loop", json!({
                            "project": project_name, "milestone": cur_ms.id, "branch": branch_t,
                            "verified": verified, "rounds": rounds_used, "commit": commit_sha,
                            "error": truncate_chars(&run_error, 200), "auto_chain": auto_chain,
                        }));
                    }
                }
                let msg = if verified {
                    format!("✅ 项目里程碑完成：{project_name} · {}（{branch_t}）\n标题：{}\n轮次：{rounds_used} | 提交：{commit_sha}\n验证与审查：已通过", cur_ms.id, cur_ms.title)
                } else {
                    format!("❌ 项目里程碑失败：{project_name} · {}（{branch_t}）\n标题：{}\n轮次：{rounds_used}\n原因：{}", cur_ms.id, cur_ms.title, truncate_chars(&run_error, 400))
                };
                let _ = notify_owner_via_gateway(&st.autonomy_cfg.gateway_notify_url, &msg, Some(&st.control_token), None);
                if !verified || !auto_chain || chain_count >= max_chain || cancel_flag.load(Ordering::SeqCst) || st.halted.load(Ordering::SeqCst) {
                    break;
                }
                if let Ok(mut p) = progress.lock() { p.chained_completed.push(cur_ms.id.clone()); }
                let Ok(cur_sf) = read_state_file(&state_path) else { break; };
                let Some(next_ms) = find_next_runnable_milestone(&cur_sf).cloned() else { break; };
                if validate_mission_constitution(&next_ms.prompt).is_err()
                    || validate_verify_command(&next_ms.verify_cmd, security_scope_lock).is_err()
                    || (security_scope_lock && validate_lab_scope_text(&next_ms.prompt).is_err())
                {
                    break;
                }
                let assessment = crate::decision_boundary::assess_decision_boundary(&st.data_dir, &alias_t, &next_ms.prompt);
                if assessment.should_gate {
                    let cat = if assessment.severity.is_s3() { "s3_decision" } else { "conflict_decision" };
                    let _ = crate::autonomy_gates::create_gate_and_notify(
                        &st, &alias_t, cat, &format!("{project_name} · {} 需确认决策边界", next_ms.id),
                        &assessment.reasons.join("; "), "选 A 按新契约执行；选 B 沿用现有先例。",
                        json!({"facet": next_ms.id, "severity": assessment.severity.as_str(), "default_key": "A", "asked_before_acting": true, "options": assessment.default_options}),
                    );
                    break;
                }
                cur_ms = next_ms;
            }
        } else if let Err(e) = wt_res {
            let msg = format!("❌ 项目里程碑失败：{project_name} · {}（{branch_t}）\n原因：{e}", cur_ms.id);
            let _ = notify_owner_via_gateway(&st.autonomy_cfg.gateway_notify_url, &msg, Some(&st.control_token), None);
        }
        if let Ok(mut reg) = active_project_runs().lock() { reg.remove(&alias_t); }
    });

    Ok(json!({
        "accepted": true,
        "alias": alias,
        "project": sf.project,
        "branch": branch,
        "milestone_id": ms.id,
        "effort": effort_san,
        "reviewer": reviewer,
        "auto_chain": auto_chain,
        "max_chain": max_chain,
    }))
}

#[allow(clippy::too_many_arguments)]
fn execute_single_milestone(
    st: &Arc<ControlState>,
    wt_dir: &Path,
    state_path: &Path,
    alias_t: &str,
    _branch_t: &str,
    _project_name: &str,
    ms_clone: &ProjectMilestone,
    effort_t: &str,
    reviewer_t: &str,
    cancel_flag: &AtomicBool,
    progress: &Arc<Mutex<ProjectRunProgress>>,
) -> (bool, String, usize, String) {
    let mut run_error = String::new();
    let mut verified = false;
    let mut verify_out = String::new();
    let mut rounds_used = 0usize;
    let mut commit_sha = String::new();
    let mut review_note = String::new();
    let max_rounds = ms_clone.max_fix_rounds.clamp(1, 5);
    for round in 1..=max_rounds {
        rounds_used = round;
        update_progress(progress, &ms_clone.id, "working", round, 0);
        let prompt = build_milestone_prompt(&st.data_dir, wt_dir, ms_clone, round, &verify_out);
        let (out, _fb) = run_project_worker_with_fallback(st, alias_t, &ms_clone.id, &prompt, wt_dir, effort_t, 900, cancel_flag, || {
            update_progress(progress, &ms_clone.id, "working_ollama_fallback", round, 0);
        });
        if out.status != "completed" {
            run_error = format!("worker {} on round {round}: {}", out.status, strip_ansi(&out.error));
            verify_out = run_error.clone();
            if cancel_flag.load(Ordering::SeqCst) || st.halted.load(Ordering::SeqCst) { break; }
            continue;
        }
        update_progress(progress, &ms_clone.id, "verifying", round, 0);
        let (v_ok, v_tail) = run_verify_cmd(&ms_clone.verify_cmd, wt_dir, cancel_flag, &st.halted);
        verify_out = v_tail;
        if v_ok { verified = true; break; }
        run_error = format!("verify_cmd failed on round {round}: {verify_out}");
    }
    let mut assumptions = archive_assumptions_before_commit(&st.data_dir, wt_dir, alias_t, &ms_clone.id);
    if verified {
        if let Err(e) = check_worktree_porcelain_safety(wt_dir) {
            verified = false;
            run_error = format!("safety guard blocked commit: {e}");
        }
    }
    if verified && reviewer_t == "agy" {
        let mut review_passed = false;
        for rev_round in 1..=MAX_REVIEW_ROUNDS {
            update_progress(progress, &ms_clone.id, "reviewing", rounds_used, rev_round);
            let rev_prompt = build_readonly_review_prompt(&ms_clone.id, &ms_clone.title);
            let (rev, rev_fb) = run_project_review_with_fallback(st, alias_t, &ms_clone.id, &rev_prompt, wt_dir, cancel_flag);
            let clean_rev = strip_ansi(&rev.stdout).trim().to_string();
            let (verdict, summary) = parse_review_verdict(rev.status, &clean_rev);
            let engine_tag = if rev_fb.is_some() { "ollama-fallback" } else { "agy" };
            review_note = format!("[{engine_tag} round {rev_round}: {} / {}] {}", rev.status, verdict.as_str(), truncate_chars(&clean_rev, 3000));
            if verdict == ReviewVerdict::Pass { review_passed = true; break; }
            if rev_round >= MAX_REVIEW_ROUNDS || cancel_flag.load(Ordering::SeqCst) || st.halted.load(Ordering::SeqCst) {
                run_error = format!("readonly review blocked commit (round {rev_round}): {summary}");
                break;
            }
            update_progress(progress, &ms_clone.id, "review_fixing", rounds_used, rev_round);
            let fix_prompt = build_review_fix_prompt(&ms_clone.id, &ms_clone.title, &ms_clone.verify_cmd, &clean_rev, rev_round);
            let (fix_out, _fix_fb) = run_project_worker_with_fallback(st, alias_t, &ms_clone.id, &fix_prompt, wt_dir, effort_t, 900, cancel_flag, || {
                update_progress(progress, &ms_clone.id, "review_fixing_ollama_fallback", rounds_used, rev_round);
            });
            let extra_assump = archive_assumptions_before_commit(&st.data_dir, wt_dir, alias_t, &ms_clone.id);
            if !extra_assump.is_empty() { assumptions = extra_assump; }
            if fix_out.status != "completed" {
                run_error = format!("review_fix worker {} on round {rev_round}: {}", fix_out.status, strip_ansi(&fix_out.error));
                break;
            }
            update_progress(progress, &ms_clone.id, "verifying", rounds_used, rev_round);
            let (mut v_ok, mut v_tail) = run_verify_cmd(&ms_clone.verify_cmd, wt_dir, cancel_flag, &st.halted);
            if !v_ok && !cancel_flag.load(Ordering::SeqCst) && !st.halted.load(Ordering::SeqCst) {
                let retry_p = build_milestone_prompt(&st.data_dir, wt_dir, ms_clone, 2, &v_tail);
                let _ = run_project_worker_with_fallback(st, alias_t, &ms_clone.id, &retry_p, wt_dir, effort_t, 900, cancel_flag, || {
                    update_progress(progress, &ms_clone.id, "working_ollama_fallback", rounds_used, rev_round);
                });
                let _ = archive_assumptions_before_commit(&st.data_dir, wt_dir, alias_t, &ms_clone.id);
                let (v2_ok, v2_tail) = run_verify_cmd(&ms_clone.verify_cmd, wt_dir, cancel_flag, &st.halted);
                v_ok = v2_ok; v_tail = v2_tail;
            }
            verify_out = v_tail;
            if !v_ok { run_error = format!("verify_cmd failed after review_fix round {rev_round}: {verify_out}"); break; }
            if let Err(e) = check_worktree_porcelain_safety(wt_dir) { run_error = format!("safety guard blocked commit after review_fix: {e}"); break; }
        }
        if !review_passed { verified = false; }
    }
    let now_rfc = Utc::now().to_rfc3339();
    append_test_report(wt_dir, ms_clone, rounds_used, &verify_out, &review_note);
    if verified {
        if let Ok(mut cur_sf) = read_state_file(state_path) {
            if let Some(m) = cur_sf.milestones.iter_mut().find(|x| x.id == ms_clone.id) {
                m.status = "done".into(); m.last_run_at = now_rfc.clone(); m.last_error.clear();
            }
            let _ = write_state_file(state_path, &cur_sf);
        }
        match git_commit_all(wt_dir, &format!("milestone({}): {}", ms_clone.id, ms_clone.title)) {
            Ok(sha) => {
                commit_sha = sha.clone();
                if let Ok(mut cur_sf) = read_state_file(state_path) {
                    if let Some(m) = cur_sf.milestones.iter_mut().find(|x| x.id == ms_clone.id) { m.last_commit = sha.clone(); }
                    if write_state_file(state_path, &cur_sf).is_ok() {
                        let _ = git_commit_all(wt_dir, &format!("chore(state): record {} commit {sha}", ms_clone.id));
                    }
                }
            }
            Err(e) => { verified = false; run_error = format!("commit failed: {e}"); }
        }
    }
    let _ = crate::decision_feedback::run_shadow_cluster_checks(st, alias_t, &verify_out);
    let _ = crate::decision_feedback::record_decision_replay(
        &st.data_dir, &ms_clone.id, alias_t, &ms_clone.title, 0.75, verified,
        if verified { "milestone verified" } else { &run_error },
    );
    if !assumptions.is_empty() {
        if let Ok(store) = ga_core::durable::DurableStore::open(&st.data_dir.join("control.sqlite")) {
            let _ = store.upsert_task_state_card(&ga_core::durable::TaskStateCard {
                task_id: format!("proj-{alias_t}-{}", ms_clone.id),
                goal: truncate_chars(&ms_clone.title, 200),
                constraints_json: json!([format!("workspace={alias_t}")]).to_string(),
                completed_steps_json: json!([format!("verified={verified}")]).to_string(),
                active_decisions_json: serde_json::to_string(&assumptions).unwrap_or_else(|_| "[]".into()),
                refuted_hypotheses_json: "[]".into(),
                blockers_json: "[]".into(),
                acceptance_criteria_json: json!([ms_clone.verify_cmd.trim()]).to_string(),
                revision: 1,
                updated_at: Utc::now().to_rfc3339(),
            });
        }
    }
    if !verified {
        if let Ok(mut cur_sf) = read_state_file(state_path) {
            if let Some(m) = cur_sf.milestones.iter_mut().find(|x| x.id == ms_clone.id) {
                m.status = "failed".into(); m.last_run_at = now_rfc; m.last_error = truncate_chars(&run_error, 600);
            }
            let _ = write_state_file(state_path, &cur_sf);
        }
    }
    (verified, run_error, rounds_used, commit_sha)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persistent_branch_worktree_preserves_files_across_steps() {
        let dir = std::env::temp_dir().join(format!("ga-proj-wt-{}", uuid::Uuid::new_v4()));
        let repo = dir.join("repo");
        let data = dir.join(".ga-data");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&data).unwrap();
        let _ = Command::new("git").args(["init", "-b", "main"]).arg(&repo).output().unwrap();
        fs::write(repo.join("README.md"), "init\n").unwrap();
        let _ = git_commit_all(&repo, "init").unwrap();

        let wt1 = ensure_project_branch_worktree(&data, &repo, "demo", "feat/csa-mvp").unwrap();
        fs::write(wt1.join("step1.txt"), "from m1\n").unwrap();
        let sha1 = git_commit_all(&wt1, "m1").unwrap();
        assert!(!sha1.is_empty());

        let wt2 = ensure_project_branch_worktree(&data, &repo, "demo", "feat/csa-mvp").unwrap();
        assert_eq!(wt1, wt2);
        assert_eq!(fs::read_to_string(wt2.join("step1.txt")).unwrap(), "from m1\n");
        let _ = fs::remove_dir_all(&dir);
    }
}
