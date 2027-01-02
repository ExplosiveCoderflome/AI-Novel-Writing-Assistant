//! Worker process adapters for GeneralAgent v1.7.0 Mission Runner.
//! Strictly supports two external workers (`hermes` and `agy`) plus the local
//! RTX 4090 confidential lane (`local-4090`).
//!
//! Safety note: `hermes.exe` is invoked strictly as an isolated, stateless one-shot
//! CLI worker (`--cli --ignore-rules --ignore-user-config ... --oneshot -Q --format text
//! --source tool --in <workdir> --query-file <tmp>`), never touching the user's running
//! Hermes WeChat gateway or walking up into parent `AGENTS.md` files.

use serde_json::{json, Value};
use std::env;
use std::path::{Path, PathBuf};
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

pub struct ProcOutcome {
    pub status: &'static str, // "completed" | "failed" | "cancelled" | "timed_out"
    pub exit_code: Option<i64>,
    pub stdout: String,
    pub stderr: String,
    pub error: String,
}

fn which_binary(name: &str) -> Option<PathBuf> {
    let mut wcmd = Command::new("where.exe");
    crate::no_window(&mut wcmd);
    let out = wcmd.arg(name).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

pub fn resolve_hermes_bin() -> Option<PathBuf> {
    if let Ok(custom) = env::var("HERMES_BIN") {
        let p = PathBuf::from(custom.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(local_app) = env::var("LOCALAPPDATA") {
        let p = Path::new(&local_app).join("hermes").join("bin").join("hermes.exe");
        if p.is_file() {
            return Some(p);
        }
    }
    which_binary("hermes.exe")
}

pub fn resolve_agy_bin() -> Option<PathBuf> {
    for var in ["AGY_BIN", "GA_AGY_BIN"] {
        if let Ok(custom) = env::var(var) {
            let p = PathBuf::from(custom.trim());
            if p.is_file() {
                return Some(p);
            }
        }
    }
    if let Ok(local_app) = env::var("LOCALAPPDATA") {
        let p = Path::new(&local_app).join("agy").join("bin").join("agy.EXE");
        if p.is_file() {
            return Some(p);
        }
    }
    which_binary("agy.EXE")
}

fn safe_worker_env() -> Vec<(String, String)> {
    const KEEP: &[&str] = &[
        "PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP",
        "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA",
        "APPDATA", "PATHEXT", "COMSPEC", "USERNAME", "PROGRAMDATA",
        "PROGRAMFILES", "PROGRAMFILES(X86)", "HTTP_PROXY", "HTTPS_PROXY",
        "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy",
    ];
    let mut vars: Vec<(String, String)> = KEEP
        .iter()
        .filter_map(|k| env::var(k).ok().map(|v| ((*k).to_string(), v)))
        .collect();
    vars.push(("PYTHONUTF8".into(), "1".into()));
    vars.push(("PYTHONIOENCODING".into(), "utf-8".into()));
    vars.push(("NO_COLOR".into(), "1".into()));
    vars.push(("CLICOLOR".into(), "0".into()));
    vars.push(("FORCE_COLOR".into(), "0".into()));
    vars.push(("TERM".into(), "dumb".into()));
    vars
}

/// Deterministically strip ANSI CSI/OSC escape sequences and CR characters from worker output.
pub fn strip_ansi(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == 0x1B {
            i += 1;
            if i >= bytes.len() {
                break;
            }
            match bytes[i] {
                b'[' => {
                    // CSI sequence: skip until final byte in 0x40..=0x7E.
                    i += 1;
                    while i < bytes.len() {
                        let c = bytes[i];
                        i += 1;
                        if (0x40..=0x7E).contains(&c) {
                            break;
                        }
                    }
                }
                b']' => {
                    // OSC sequence: skip until BEL (0x07) or ST (ESC \).
                    i += 1;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1B && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                }
                _ => {
                    i += 1;
                }
            }
            continue;
        }
        if b != b'\r' {
            out.push(b);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn run_monitored_process(
    mut cmd: Command,
    stdin_bytes: Option<Vec<u8>>,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
    timeout: Duration,
) -> ProcOutcome {
    cmd.stdin(if stdin_bytes.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return ProcOutcome {
                status: "failed",
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                error: format!("spawn failed: {e}"),
            };
        }
    };

    if let Some(bytes) = stdin_bytes {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(&bytes);
            let _ = stdin.flush();
            drop(stdin);
        }
    }

    let out_handle = child.stdout.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        })
    });
    let err_handle = child.stderr.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        })
    });

    let started = Instant::now();
    let (status, exit_code, error) = loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            break ("cancelled", None, "cancelled by owner".to_string());
        }
        if halted_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            break ("cancelled", None, "halted by global /halt switch".to_string());
        }
        if started.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            break ("timed_out", None, format!("timed out after {}s", timeout.as_secs()));
        }
        match child.try_wait() {
            Ok(Some(es)) => {
                let code = es.code().map(|c| c as i64);
                if es.success() {
                    break ("completed", code, String::new());
                }
                break ("failed", code, format!("exited with code {:?}", es.code()));
            }
            Ok(None) => thread::sleep(Duration::from_millis(250)),
            Err(e) => {
                let _ = child.kill();
                break ("failed", None, format!("wait error: {e}"));
            }
        }
    };

    let stdout = out_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    let stderr = err_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    ProcOutcome { status, exit_code, stdout, stderr, error }
}

/// Prevent `git` from walking upward out of isolated/ro/custom mission dirs into the live repo.
fn git_ceiling_for_non_worktree(workdir: &Path, workspace_mode: &str) -> Option<String> {
    if workspace_mode == "worktree" {
        return None;
    }
    let mut dirs = Vec::new();
    if let Some(p1) = workdir.parent() {
        dirs.push(p1.to_string_lossy().into_owned());
        if let Some(p2) = p1.parent() {
            dirs.push(p2.to_string_lossy().into_owned());
        }
    }
    if dirs.is_empty() {
        None
    } else {
        let sep = if cfg!(windows) { ";" } else { ":" };
        Some(dirs.join(sep))
    }
}

/// Least-privilege default Hermes toolsets by workspace mode.
fn default_hermes_toolsets(workspace_mode: &str) -> &'static str {
    match workspace_mode {
        "ro" => "file",
        "isolated" => "file,web",
        _ => "file,terminal",
    }
}

pub fn run_hermes_worker(
    prompt: &str,
    workdir: &Path,
    workspace_mode: &str,
    max_turns: i64,
    timeout_secs: i64,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
) -> ProcOutcome {
    run_hermes_worker_inner(prompt, workdir, workspace_mode, max_turns, timeout_secs, cancel_flag, halted_flag, false)
}

/// Hermes CLI worker using the GPU Governor refusal ladder (prioritizes `gemma4-31b-heretic:latest`).
pub fn run_hermes_refusal_fallback(
    prompt: &str,
    workdir: &Path,
    workspace_mode: &str,
    max_turns: i64,
    timeout_secs: i64,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
) -> ProcOutcome {
    run_hermes_worker_inner(prompt, workdir, workspace_mode, max_turns, timeout_secs, cancel_flag, halted_flag, true)
}

#[allow(clippy::too_many_arguments)]
fn run_hermes_worker_inner(
    prompt: &str,
    workdir: &Path,
    workspace_mode: &str,
    max_turns: i64,
    timeout_secs: i64,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
    use_refusal_ladder: bool,
) -> ProcOutcome {
    let Some(bin) = resolve_hermes_bin() else {
        return ProcOutcome {
            status: "failed",
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            error: "hermes.exe not found".into(),
        };
    };
    let hermes_model = env::var("GA_HERMES_MODEL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "gemma4:26b".to_string());
    let hermes_toolsets = env::var("GA_HERMES_TOOLSETS")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let hermes_provider = env::var("GA_HERMES_PROVIDER")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "custom".to_string());
    let ollama_base = env::var("GA_OLLAMA_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:11434".into());
    let ollama_trimmed = ollama_base.trim().trim_end_matches('/');
    let ollama_v1 = if ollama_trimmed.ends_with("/v1") {
        ollama_trimmed.to_string()
    } else {
        format!("{ollama_trimmed}/v1")
    };
    let plan = if use_refusal_ladder {
        let ladder = crate::gpu_governor::default_refusal_ladder();
        crate::gpu_governor::prepare_vram_for_ladder(&ollama_base, &ladder)
    } else {
        crate::gpu_governor::prepare_vram_for_model(&ollama_base, &hermes_model)
    };
    let selected_hermes_model = plan.selected_model;
    let mut cmd = Command::new(bin);
    crate::no_window(&mut cmd);
    cmd.current_dir(workdir)
        .env_clear()
        .envs(safe_worker_env());
    if let Some(ceiling) = git_ceiling_for_non_worktree(workdir, workspace_mode) {
        cmd.env("GIT_CEILING_DIRECTORIES", ceiling);
    }
    cmd.args(["chat", "--cli", "--ignore-rules", "--ignore-user-config"]);
    if hermes_provider.eq_ignore_ascii_case("custom") {
        cmd.args(["--provider", "custom", "--base-url", &ollama_v1, "--api-key", "ollama"]);
    } else {
        cmd.args(["--provider", &hermes_provider]);
    }
    if !hermes_model.eq_ignore_ascii_case("default") {
        cmd.arg("-m").arg(&selected_hermes_model);
    }
    let toolsets = hermes_toolsets
        .as_deref()
        .unwrap_or_else(|| default_hermes_toolsets(workspace_mode));
    cmd.arg("-t").arg(toolsets);
    let qpath = env::temp_dir().join(format!("ga-hermes-q-{}.txt", uuid::Uuid::new_v4()));
    let qpath_ok = std::fs::write(&qpath, prompt.as_bytes()).is_ok();
    let qfile_arg = if qpath_ok {
        qpath.to_string_lossy().to_string()
    } else {
        "-".to_string()
    };
    cmd.args([
        "--oneshot",
        "-Q",
        "--format",
        "text",
        "--source",
        "tool",
        "--in",
        &workdir.to_string_lossy(),
        "--max-turns",
        &max_turns.to_string(),
        "--query-file",
        &qfile_arg,
    ]);
    let stdin_data = if qpath_ok { None } else { Some(prompt.as_bytes().to_vec()) };
    let mut out = run_monitored_process(
        cmd,
        stdin_data,
        cancel_flag,
        halted_flag,
        Duration::from_secs(timeout_secs.max(15) as u64),
    );
    if qpath_ok {
        let _ = std::fs::remove_file(&qpath);
    }
    if !out.stdout.is_empty() {
        let cleaned: Vec<&str> = out
            .stdout
            .lines()
            .filter(|l| !l.trim_start().starts_with("session_id:"))
            .collect();
        out.stdout = cleaned.join("\n").trim().to_string();
    }
    out
}

pub fn parse_agy_stdout(raw: &str) -> (bool, String) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (false, "agy returned empty output".into());
    }
    if trimmed.contains("agy: no output produced") {
        return (false, trimmed.to_string());
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        let st = val.get("status").and_then(|v| v.as_str()).unwrap_or("SUCCESS");
        let denied_nonempty = val
            .get("denied_actions")
            .and_then(|v| v.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false);
        let resp_str = val
            .get("response")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if denied_nonempty || (st.eq_ignore_ascii_case("SUCCESS") && resp_str.is_empty()) {
            let reason = if denied_nonempty {
                let names: Vec<String> = val["denied_actions"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|d| d.get("action").and_then(|v| v.as_str()).map(ToString::to_string))
                    .collect();
                format!("agy denied actions in headless mode: {}", names.join(", "))
            } else {
                "agy returned SUCCESS with empty response".into()
            };
            return (false, reason);
        }
        let ok = st.eq_ignore_ascii_case("SUCCESS");
        let body = if !resp_str.is_empty() {
            resp_str
        } else {
            val.get("error").and_then(|v| v.as_str()).unwrap_or(trimmed)
        };
        return (ok, body.trim().to_string());
    }
    (true, trimmed.to_string())
}

pub fn sanitize_effort(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "low" => "low",
        "high" => "high",
        _ => "medium",
    }
}

/// Optional strictly read-only second-opinion code review via `agy.EXE` only.
pub fn run_readonly_review_worker(
    reviewer: &str,
    prompt: &str,
    workdir: &Path,
    timeout_secs: i64,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
) -> ProcOutcome {
    let kind = reviewer.trim().to_ascii_lowercase();
    if kind != "agy" {
        return ProcOutcome {
            status: "skipped",
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            error: "only agy reviewer is supported".into(),
        };
    }
    run_agy_worker(prompt, workdir, &[], "ro", "medium", timeout_secs, cancel_flag, halted_flag)
}

pub fn run_agy_worker(
    prompt: &str,
    workdir: &Path,
    extra_read_dirs: &[PathBuf],
    workspace_mode: &str,
    effort: &str,
    timeout_secs: i64,
    cancel_flag: &AtomicBool,
    halted_flag: &AtomicBool,
) -> ProcOutcome {
    let Some(bin) = resolve_agy_bin() else {
        return ProcOutcome {
            status: "failed",
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            error: "agy.EXE not found".into(),
        };
    };
    let mut cmd = Command::new(bin);
    crate::no_window(&mut cmd);
    cmd.current_dir(workdir)
        .env_clear()
        .envs(safe_worker_env());
    if let Some(ceiling) = git_ceiling_for_non_worktree(workdir, workspace_mode) {
        cmd.env("GIT_CEILING_DIRECTORIES", ceiling);
    }
    cmd.arg("--disable-slash-commands")
        .arg("--output-format")
        .arg("json")
        .arg("--effort")
        .arg(sanitize_effort(effort))
        .arg("--sandbox")
        .arg("--dangerously-skip-permissions")
        .arg("--print-timeout")
        .arg(format!("{}s", timeout_secs.max(15)))
        .arg("--add-dir")
        .arg(workdir);
    let mut seen_dirs = std::collections::HashSet::new();
    let wd_canon = std::fs::canonicalize(workdir).unwrap_or_else(|_| workdir.to_path_buf());
    seen_dirs.insert(wd_canon);
    for ro in extra_read_dirs {
        if ro.is_dir() {
            let ro_canon = std::fs::canonicalize(ro).unwrap_or_else(|_| ro.clone());
            if seen_dirs.insert(ro_canon) {
                cmd.arg("--add-dir").arg(ro);
            }
        }
    }
    cmd.arg(format!("--print={prompt}"));
    let mut out = run_monitored_process(
        cmd,
        None,
        cancel_flag,
        halted_flag,
        Duration::from_secs(timeout_secs.max(15) as u64 + 10),
    );
    if out.status == "completed" {
        let (ok, text) = parse_agy_stdout(&out.stdout);
        out.stdout = text;
        if !ok {
            out.status = "failed";
            out.error = "agy returned non-SUCCESS status".into();
        }
    }
    out
}

/// Check whether an `agy` mission outcome reflects an online refusal/filter worthy of local fallback.
pub fn should_fallback_agy_mission(out: &ProcOutcome) -> Option<&'static str> {
    crate::model_adapter::detect_online_refusal(&out.stdout, &out.stderr, &out.error)
}

fn local_4090_think_enabled() -> bool {
    matches!(
        env::var("GA_OLLAMA_THINK")
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase()
            .as_str(),
        "1" | "true" | "yes"
    )
}

fn build_local_4090_payload(model: &str, prompt: &str, keep_alive: &str, think: bool) -> Value {
    json!({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": false,
        "think": think,
        "keep_alive": keep_alive,
        "options": {"temperature": 0.2},
    })
}

pub fn run_local_4090_worker(prompt: &str, timeout_secs: i64) -> ProcOutcome {
    run_local_4090_worker_inner(prompt, timeout_secs, false)
}

/// Direct local RTX 4090 Ollama `/api/chat` fallback using the unrestricted refusal ladder.
pub fn run_local_4090_refusal_fallback(prompt: &str, timeout_secs: i64) -> ProcOutcome {
    run_local_4090_worker_inner(prompt, timeout_secs, true)
}

fn run_local_4090_worker_inner(prompt: &str, timeout_secs: i64, use_refusal_ladder: bool) -> ProcOutcome {
    let base_url = env::var("GA_OLLAMA_URL").unwrap_or_else(|_| "http://127.0.0.1:11434".into());
    let plan = if use_refusal_ladder {
        let ladder = crate::gpu_governor::default_refusal_ladder();
        crate::gpu_governor::prepare_vram_for_ladder(&base_url, &ladder)
    } else {
        let preferred = env::var("GA_LOCAL_MODEL").unwrap_or_else(|_| "gemma4:e4b".into());
        crate::gpu_governor::prepare_vram_for_model(&base_url, &preferred)
    };
    let url = format!("{}/api/chat", base_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_secs.max(15) as u64))
        .build();
    let payload = build_local_4090_payload(
        &plan.selected_model,
        prompt,
        &plan.keep_alive,
        local_4090_think_enabled(),
    );
    match agent.post(&url).send_json(payload) {
        Ok(resp) => match resp.into_json::<Value>() {
            Ok(val) => {
                let text = val
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(|c| c.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                ProcOutcome {
                    status: "completed",
                    exit_code: Some(0),
                    stdout: text,
                    stderr: String::new(),
                    error: String::new(),
                }
            }
            Err(e) => ProcOutcome {
                status: "failed",
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                error: format!("invalid ollama JSON: {e}"),
            },
        },
        Err(e) => ProcOutcome {
            status: "failed",
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            error: format!("local-4090 HTTP error: {e}"),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_agy_json_envelope_and_handles_errors() {
        let (ok, body) = parse_agy_stdout(r#"{"status":"SUCCESS","response":"ready"}"#);
        assert!(ok);
        assert_eq!(body, "ready");
        let (ok2, body2) = parse_agy_stdout(r#"{"status":"ERROR","error":"boom"}"#);
        assert!(!ok2);
        assert_eq!(body2, "boom");
        let (ok3, body3) = parse_agy_stdout(r#"{"status":"SUCCESS","response":"","denied_actions":[{"action":"command"}]}"#);
        assert!(!ok3);
        assert!(body3.contains("denied actions"));
        let (ok4, _) = parse_agy_stdout("agy: no output produced — permission denied");
        assert!(!ok4);
    }

    #[test]
    fn strips_ansi_csi_and_osc_codes() {
        let raw = "\x1b[2m│ \x1b[0m\x1b[38;2;255;255;255;48;2;19;87;20m+hermes_ok_v17 \x1b[0m\r\nhello_hermes.txt written.";
        assert_eq!(strip_ansi(raw), "│ +hermes_ok_v17 \nhello_hermes.txt written.");
        let osc = "\x1b]0;Window Title\x07\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\";
        assert_eq!(strip_ansi(osc), "link");
    }

    #[test]
    fn enforces_toolset_and_git_ceiling_boundaries() {
        assert_eq!(default_hermes_toolsets("ro"), "file");
        assert_eq!(default_hermes_toolsets("isolated"), "file,web");
        assert_eq!(default_hermes_toolsets("worktree"), "file,terminal");
        assert_eq!(default_hermes_toolsets("custom"), "file,terminal");

        let wd = Path::new(r"C:\repo\.ga-data\missions\msn-123\workspace");
        assert_eq!(git_ceiling_for_non_worktree(wd, "worktree"), None);
        let ceiling = git_ceiling_for_non_worktree(wd, "ro").expect("ro ceiling");
        assert!(ceiling.contains("msn-123"));
        assert!(ceiling.contains("missions"));
    }

    #[test]
    fn local_4090_payload_disables_thinking_by_default() {
        env::remove_var("GA_OLLAMA_THINK");
        assert!(!local_4090_think_enabled());
        let p = build_local_4090_payload("bonsai-2:27b", "hello", "15m", local_4090_think_enabled());
        assert_eq!(p["think"], json!(false));
        assert_eq!(p["model"], json!("bonsai-2:27b"));
        let err_out = ProcOutcome { status: "failed", exit_code: Some(1), stdout: String::new(), stderr: "HTTP 400 SECURITY_POLICY_VIOLATION".into(), error: String::new() };
        assert!(should_fallback_agy_mission(&err_out).is_some());
    }
}
