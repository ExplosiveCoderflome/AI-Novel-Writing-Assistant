//! Full-stack Always-On v1.1 supervisor for `ga-tray.exe`:
//! - Single-instance Win32 named mutex (`Local\GeneralAgentTraySingleton`)
//! - User-scope env loader (`GA_TELEGRAM_*`, `GA_IMAP_*`, `GA_FEED_URLS`, Ollama pool flags)
//! - Windowless (`CREATE_NO_WINDOW`) supervision of `presidio-worker`, `ga-daemon.exe`, and
//!   `ga-gateway.exe` inside a single Win32 Job Object (`KILL_ON_JOB_CLOSE`)
//! - Auto-snapshot of `ga-daemon.lkg.exe` after `/health` passes for >=10s
//! - 3-crash-in-30s rollback to `ga-daemon.lkg.exe` + `<10ms` `Ctrl+Alt+Shift+H` halt
//! - Periodic foreground telemetry push to `POST /telemetry/mode`

use crate::autostart::{sample_foreground_telemetry, TelemetryMode};
use crate::tray_icon::{TrayIconGuard, TrayMenuAction};
use crate::watchdog::{append_watchdog_log, trigger_instant_halt, CrashWindow, JobGuard};
use chrono::Utc;
use serde_json::json;
use std::collections::HashMap;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE};
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, PeekMessageW, TranslateMessage, MSG, PM_REMOVE, WM_HOTKEY,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const HOTKEY_ID_HALT: i32 = 1;
const VK_H: u32 = 0x48;

pub struct StackConfig {
    pub repo_root: PathBuf,
    pub data_dir: PathBuf,
    pub daemon_bin: PathBuf,
    pub lkg_bin: PathBuf,
    pub gateway_bin: PathBuf,
    pub presidio_python: PathBuf,
    pub presidio_script: PathBuf,
    pub daemon_addr: String,
    pub presidio_port: u16,
    pub observer_addr: String,
    pub enable_presidio: bool,
    pub enable_gateway: bool,
}

impl StackConfig {
    pub fn from_root(repo_root: PathBuf, data_dir: PathBuf, daemon_addr: String) -> Self {
        let daemon_bin = repo_root.join("target").join("release").join("ga-daemon.exe");
        let lkg_bin = repo_root.join("target").join("release").join("ga-daemon.lkg.exe");
        let gateway_bin = repo_root
            .join("services")
            .join("ga-gateway")
            .join("ga-gateway.exe");
        let presidio_python = repo_root
            .join("services")
            .join("presidio-worker")
            .join(".venv")
            .join("Scripts")
            .join("python.exe");
        let presidio_script = repo_root
            .join("services")
            .join("presidio-worker")
            .join("worker.py");
        Self {
            repo_root,
            data_dir,
            daemon_bin,
            lkg_bin,
            gateway_bin,
            presidio_python,
            presidio_script,
            daemon_addr,
            presidio_port: 18791,
            observer_addr: "127.0.0.1:18792".into(),
            enable_presidio: true,
            enable_gateway: true,
        }
    }
}

struct SingletonGuard(HANDLE);

impl SingletonGuard {
    fn acquire(name: &str) -> Result<Option<Self>, String> {
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: valid null-terminated UTF-16 mutex name.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, wide.as_ptr()) };
        if handle.is_null() {
            return Err("CreateMutexW returned null".into());
        }
        // SAFETY: immediate error check after CreateMutexW.
        let err = unsafe { GetLastError() };
        if err == ERROR_ALREADY_EXISTS {
            unsafe { CloseHandle(handle) };
            return Ok(None);
        }
        Ok(Some(Self(handle)))
    }
}

impl Drop for SingletonGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CloseHandle(self.0) };
        }
    }
}

fn load_stack_env() -> HashMap<String, String> {
    let mut map = HashMap::new();
    map.insert("OLLAMA_FLASH_ATTENTION".into(), "1".into());
    map.insert("OLLAMA_KV_CACHE_TYPE".into(), "q8_0".into());

    let keys = [
        "GA_TELEGRAM_BOT_TOKEN",
        "GA_TELEGRAM_OWNER_CHAT_ID",
        "GA_IMAP_HOST",
        "GA_IMAP_PORT",
        "GA_IMAP_USER",
        "GA_IMAP_PASS",
        "GA_IMAP_MAILBOX",
        "GA_IMAP_DRAFTS_FOLDER",
        "GA_IMAP_POLL_SECS",
        "GA_FEED_URLS",
    ];
    let mut missing = Vec::new();
    for k in keys {
        if let Ok(v) = env::var(k) {
            if !v.trim().is_empty() {
                map.insert(k.into(), v);
                continue;
            }
        }
        missing.push(k);
    }

    if !missing.is_empty() {
        let ps_list = missing
            .iter()
            .map(|k| format!("'{k}'"))
            .collect::<Vec<_>>()
            .join(",");
        let script = format!(
            "$h=@{{}}; foreach($k in @({ps_list})) {{ $v=[Environment]::GetEnvironmentVariable($k,'User'); if($v) {{ $h[$k]=$v }} }}; $h | ConvertTo-Json -Compress"
        );
        if let Ok(out) = Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Ok(serde_json::Value::Object(obj)) = serde_json::from_str(text.trim()) {
                for (k, v) in obj {
                    if let Some(s) = v.as_str() {
                        if !s.is_empty() {
                            map.insert(k, s.to_string());
                        }
                    }
                }
            }
        }
    }
    map
}

fn spawn_hidden_in_job(
    exe: &Path,
    args: &[String],
    cwd: &Path,
    env_map: &HashMap<String, String>,
    out_log: &Path,
    err_log: &Path,
    job: &JobGuard,
) -> Result<Child, String> {
    if let Some(p) = out_log.parent() {
        let _ = fs::create_dir_all(p);
    }
    let stdout = OpenOptions::new()
        .create(true)
        .append(true)
        .open(out_log)
        .map_err(|e| format!("open out log {}: {e}", out_log.display()))?;
    let stderr = OpenOptions::new()
        .create(true)
        .append(true)
        .open(err_log)
        .map_err(|e| format!("open err log {}: {e}", err_log.display()))?;

    let child = Command::new(exe)
        .args(args)
        .current_dir(cwd)
        .envs(env_map)
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr))
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| format!("spawn {} failed: {e}", exe.display()))?;
    let _ = job.assign_pid(child.id());
    Ok(child)
}

fn http_health_ok(addr: &str) -> bool {
    let Ok(sock) = addr.parse::<SocketAddr>() else {
        return false;
    };
    let Ok(mut s) = TcpStream::connect_timeout(&sock, Duration::from_millis(250)) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(250)));
    let req = format!("GET /health HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    if s.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = String::new();
    let _ = s.read_to_string(&mut buf);
    buf.contains("\"ok\":true") || buf.contains("\"ok\": true")
}

fn read_control_token_header(data_dir: &Path) -> String {
    match fs::read_to_string(data_dir.join("control.token")) {
        Ok(raw) if !raw.trim().is_empty() => format!("X-GA-Token: {}\r\n", raw.trim()),
        _ => String::new(),
    }
}

fn push_telemetry_mode(addr: &str, data_dir: &Path, mode: TelemetryMode) {
    let Ok(sock) = addr.parse::<SocketAddr>() else {
        return;
    };
    if let Ok(mut s) = TcpStream::connect_timeout(&sock, Duration::from_millis(200)) {
        let mode_str = match mode {
            TelemetryMode::Normal => "Normal",
            TelemetryMode::Light => "Light",
            TelemetryMode::Stop => "Stop",
        };
        let tok_hdr = read_control_token_header(data_dir);
        let body = format!("{{\"mode\":\"{mode_str}\"}}");
        let req = format!(
            "POST /telemetry/mode HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\n{tok_hdr}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = s.write_all(req.as_bytes());
    }
}

fn write_stack_pids(
    data_dir: &Path,
    presidio: Option<&Child>,
    daemon: Option<&Child>,
    gateway: Option<&Child>,
) {
    let payload = json!({
        "ga_tray": std::process::id(),
        "presidio_worker": presidio.map(|c| c.id()),
        "ga_daemon": daemon.map(|c| c.id()),
        "ga_gateway": gateway.map(|c| c.id()),
        "updated_at_utc": Utc::now().to_rfc3339(),
    });
    let _ = fs::write(
        data_dir.join("tray_stack.pids.json"),
        serde_json::to_string_pretty(&payload).unwrap_or_default(),
    );
}

fn maybe_snapshot_lkg(daemon_bin: &Path, lkg_bin: &Path, log_path: &Path) {
    let Ok(src_meta) = fs::metadata(daemon_bin) else {
        return;
    };
    let should_copy = match fs::metadata(lkg_bin) {
        Ok(dst_meta) => {
            src_meta.len() != dst_meta.len()
                || src_meta.modified().ok() != dst_meta.modified().ok()
        }
        Err(_) => true,
    };
    if !should_copy {
        return;
    }
    let tmp = lkg_bin.with_extension("lkg.tmp");
    if fs::copy(daemon_bin, &tmp).is_ok() {
        let _ = fs::rename(&tmp, lkg_bin);
        append_watchdog_log(
            log_path,
            &format!("LKG_SNAPSHOT_UPDATED path={}", lkg_bin.display()),
        );
    }
}

fn backoff_duration(attempt: u32) -> Duration {
    match attempt {
        0 => Duration::from_secs(1),
        1 => Duration::from_secs(2),
        2 => Duration::from_secs(5),
        _ => Duration::from_secs(15),
    }
}

fn push_empty_post(addr: &str, data_dir: &Path, path: &str) {
    let Ok(sock) = addr.parse::<SocketAddr>() else {
        return;
    };
    if let Ok(mut s) = TcpStream::connect_timeout(&sock, Duration::from_millis(500)) {
        let tok_hdr = read_control_token_header(data_dir);
        let req = format!(
            "POST {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\n{tok_hdr}Content-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        );
        let _ = s.write_all(req.as_bytes());
    }
}

fn open_control_room_url(addr: &str) {
    let url = format!("http://{addr}");
    let _ = Command::new("cmd")
        .args(["/C", "start", "", &url])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

pub fn run_full_stack_supervisor(cfg: StackConfig) {
    let _ = fs::create_dir_all(cfg.data_dir.join("logs"));
    let log_path = cfg.data_dir.join("tray_watchdog.log");

    let _singleton = match SingletonGuard::acquire("Local\\GeneralAgentTraySingleton") {
        Ok(Some(g)) => g,
        Ok(None) => {
            append_watchdog_log(&log_path, "tray_already_running_exiting");
            return;
        }
        Err(e) => {
            append_watchdog_log(&log_path, &format!("mutex_error={e}"));
            return;
        }
    };

    let job = match JobGuard::new() {
        Ok(j) => j,
        Err(e) => {
            append_watchdog_log(&log_path, &format!("job_init_error={e}"));
            std::process::exit(1);
        }
    };

    let env_map = load_stack_env();
    let hotkey_ok = unsafe {
        RegisterHotKey(
            std::ptr::null_mut(),
            HOTKEY_ID_HALT,
            MOD_CONTROL | MOD_ALT | MOD_SHIFT,
            VK_H,
        ) != 0
    };
    let tray_icon = TrayIconGuard::try_create("GeneralAgent Always-On v1.1 (Ctrl+Alt+Shift+H)").ok();
    let tray_icon_added = tray_icon.as_ref().map(|t| t.added).unwrap_or(false);
    append_watchdog_log(
        &log_path,
        &format!(
            "tray_v11_started hotkey={hotkey_ok} tray_icon_added={tray_icon_added} daemon={} tg_token_loaded={}",
            cfg.daemon_addr,
            env_map.contains_key("GA_TELEGRAM_BOT_TOKEN")
        ),
    );

    let log_dir = cfg.data_dir.join("logs");
    let mut active_daemon = cfg.daemon_bin.clone();
    let mut crash_window = CrashWindow::new(3, Duration::from_secs(30));

    let mut presidio_child: Option<Child> = None;
    let mut daemon_child: Option<Child> = None;
    let mut gateway_child: Option<Child> = None;

    let mut daemon_started_at = Instant::now();
    let mut lkg_updated_for_run = false;
    let mut last_health_check = Instant::now() - Duration::from_secs(10);
    let mut last_telemetry = Instant::now();
    let mut last_mode = TelemetryMode::Normal;
    let mut presidio_retries: u32 = 0;
    let mut gateway_retries: u32 = 0;
    let mut presidio_next_try = Instant::now();
    let mut gateway_next_try = Instant::now();

    loop {
        // Pump global kill-switch hotkey (Ctrl+Alt+Shift+H) and tray icon menu messages.
        let mut msg: MSG = unsafe { std::mem::zeroed() };
        while unsafe { PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) } != 0 {
            if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID_HALT as usize {
                let elapsed = trigger_instant_halt(&cfg.daemon_addr, Some(&job));
                append_watchdog_log(
                    &log_path,
                    &format!("HOTKEY_HALT ms={:.3}", elapsed.as_secs_f64() * 1000.0),
                );
                if hotkey_ok {
                    unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID_HALT) };
                }
                return;
            }
            unsafe {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        if let Some(ref icon) = tray_icon {
            for act in icon.drain_actions() {
                match act {
                    TrayMenuAction::OpenControlRoom => open_control_room_url(&cfg.daemon_addr),
                    TrayMenuAction::RunBackup => {
                        append_watchdog_log(&log_path, "TRAY_MENU_BACKUP");
                        push_empty_post(&cfg.daemon_addr, &cfg.data_dir, "/backup/run");
                    }
                    TrayMenuAction::EmergencyHalt => {
                        let elapsed = trigger_instant_halt(&cfg.daemon_addr, Some(&job));
                        append_watchdog_log(
                            &log_path,
                            &format!("TRAY_MENU_HALT ms={:.3}", elapsed.as_secs_f64() * 1000.0),
                        );
                        if hotkey_ok {
                            unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID_HALT) };
                        }
                        return;
                    }
                    TrayMenuAction::QuitSupervisor => {
                        append_watchdog_log(&log_path, "TRAY_MENU_QUIT");
                        job.terminate_all(0);
                        if hotkey_ok {
                            unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID_HALT) };
                        }
                        return;
                    }
                }
            }
        }

        // 1. Supervise presidio-worker.
        if cfg.enable_presidio && presidio_child.is_none() && Instant::now() >= presidio_next_try {
            if cfg.presidio_python.is_file() && cfg.presidio_script.is_file() {
                let args = vec![
                    cfg.presidio_script.display().to_string(),
                    "--host".into(),
                    "127.0.0.1".into(),
                    "--port".into(),
                    cfg.presidio_port.to_string(),
                ];
                match spawn_hidden_in_job(
                    &cfg.presidio_python,
                    &args,
                    &cfg.repo_root,
                    &env_map,
                    &log_dir.join("presidio.out.log"),
                    &log_dir.join("presidio.err.log"),
                    &job,
                ) {
                    Ok(c) => {
                        append_watchdog_log(&log_path, &format!("presidio_started pid={}", c.id()));
                        presidio_child = Some(c);
                        presidio_retries = 0;
                        write_stack_pids(&cfg.data_dir, presidio_child.as_ref(), daemon_child.as_ref(), gateway_child.as_ref());
                    }
                    Err(e) => {
                        append_watchdog_log(&log_path, &format!("presidio_spawn_err={e}"));
                        presidio_next_try = Instant::now() + backoff_duration(presidio_retries);
                        presidio_retries = presidio_retries.saturating_add(1);
                    }
                }
            }
        }

        // 2. Supervise ga-daemon.exe.
        if daemon_child.is_none() {
            let args = vec![
                "serve".into(),
                "--repo-root".into(),
                cfg.repo_root.display().to_string(),
                "--data-dir".into(),
                cfg.data_dir.display().to_string(),
                "--listen".into(),
                cfg.daemon_addr.clone(),
            ];
            match spawn_hidden_in_job(
                &active_daemon,
                &args,
                &cfg.repo_root,
                &env_map,
                &log_dir.join("ga-daemon.out.log"),
                &log_dir.join("ga-daemon.err.log"),
                &job,
            ) {
                Ok(c) => {
                    append_watchdog_log(
                        &log_path,
                        &format!("daemon_started pid={} bin={}", c.id(), active_daemon.display()),
                    );
                    daemon_child = Some(c);
                    daemon_started_at = Instant::now();
                    lkg_updated_for_run = false;
                    write_stack_pids(&cfg.data_dir, presidio_child.as_ref(), daemon_child.as_ref(), gateway_child.as_ref());
                }
                Err(e) => {
                    append_watchdog_log(&log_path, &format!("daemon_spawn_err={e}"));
                    std::thread::sleep(Duration::from_secs(2));
                }
            }
        }

        // 3. Supervise ga-gateway.exe (only when Telegram env is present).
        if cfg.enable_gateway
            && gateway_child.is_none()
            && Instant::now() >= gateway_next_try
            && cfg.gateway_bin.is_file()
            && env_map.contains_key("GA_TELEGRAM_BOT_TOKEN")
        {
            let args = vec![
                "--daemon-addr".into(),
                cfg.daemon_addr.clone(),
                "--observer-addr".into(),
                cfg.observer_addr.clone(),
                "--data-dir".into(),
                cfg.data_dir.display().to_string(),
            ];
            match spawn_hidden_in_job(
                &cfg.gateway_bin,
                &args,
                &cfg.repo_root,
                &env_map,
                &log_dir.join("ga-gateway.out.log"),
                &log_dir.join("ga-gateway.err.log"),
                &job,
            ) {
                Ok(c) => {
                    append_watchdog_log(&log_path, &format!("gateway_started pid={}", c.id()));
                    gateway_child = Some(c);
                    gateway_retries = 0;
                    write_stack_pids(&cfg.data_dir, presidio_child.as_ref(), daemon_child.as_ref(), gateway_child.as_ref());
                }
                Err(e) => {
                    append_watchdog_log(&log_path, &format!("gateway_spawn_err={e}"));
                    gateway_next_try = Instant::now() + backoff_duration(gateway_retries);
                    gateway_retries = gateway_retries.saturating_add(1);
                }
            }
        }

        // Poll child exits every loop tick.
        if let Some(ref mut ch) = presidio_child {
            if let Ok(Some(st)) = ch.try_wait() {
                append_watchdog_log(&log_path, &format!("presidio_exited status={st}"));
                presidio_child = None;
                presidio_next_try = Instant::now() + backoff_duration(presidio_retries);
                presidio_retries = presidio_retries.saturating_add(1);
            }
        }
        if let Some(ref mut ch) = daemon_child {
            if let Ok(Some(st)) = ch.try_wait() {
                append_watchdog_log(
                    &log_path,
                    &format!("daemon_exited bin={} status={st}", active_daemon.display()),
                );
                daemon_child = None;
                if !st.success() && crash_window.record_crash(Instant::now()) && cfg.lkg_bin.is_file() {
                    active_daemon = cfg.lkg_bin.clone();
                    append_watchdog_log(
                        &log_path,
                        &format!("ROLLBACK_TO_LKG path={}", active_daemon.display()),
                    );
                }
            }
        }
        if let Some(ref mut ch) = gateway_child {
            if let Ok(Some(st)) = ch.try_wait() {
                append_watchdog_log(&log_path, &format!("gateway_exited status={st}"));
                gateway_child = None;
                gateway_next_try = Instant::now() + backoff_duration(gateway_retries);
                gateway_retries = gateway_retries.saturating_add(1);
            }
        }

        // Periodic auto-LKG snapshot once healthy >= 10s.
        if !lkg_updated_for_run
            && daemon_child.is_some()
            && daemon_started_at.elapsed() >= Duration::from_secs(10)
            && last_health_check.elapsed() >= Duration::from_secs(2)
        {
            last_health_check = Instant::now();
            if active_daemon == cfg.daemon_bin && http_health_ok(&cfg.daemon_addr) {
                maybe_snapshot_lkg(&cfg.daemon_bin, &cfg.lkg_bin, &log_path);
                lkg_updated_for_run = true;
            }
        }

        // Foreground window telemetry throttle every 10s.
        if last_telemetry.elapsed() >= Duration::from_secs(10) {
            last_telemetry = Instant::now();
            let snap = sample_foreground_telemetry();
            if snap.suggested_mode != last_mode {
                last_mode = snap.suggested_mode;
                push_telemetry_mode(&cfg.daemon_addr, &cfg.data_dir, last_mode);
            }
        }

        std::thread::sleep(Duration::from_millis(50));
    }
}
