//! Lightweight native Win32 watchdog & kill-switch host (`ga-tray.exe`).
//!
//! Supports:
//! - Default mode: Win32 Job Object watchdog + global hotkey `Ctrl+Alt+Shift+H` (`<10ms` halt)
//! - `--install-autostart` / `--check-autostart` (non-admin `.lnk` shortcut)
//! - `--smoke-test-rollback <bad_exe> <lkg_exe> <log_path>`
//! - `--telemetry-once`

mod autostart;
mod watchdog;

use autostart::{install_autostart_shortcut, sample_foreground_telemetry, startup_shortcut_path};
use std::env;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use watchdog::{
    append_watchdog_log, run_rollback_smoke_test, spawn_in_job, trigger_instant_halt, CrashWindow,
    JobGuard,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY,
};

const HOTKEY_ID_HALT: i32 = 1;
const VK_H: u32 = 0x48;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.iter().any(|a| a == "--check-autostart") {
        match startup_shortcut_path() {
            Ok(p) => println!("autostart_path={} exists={}", p.display(), p.is_file()),
            Err(e) => {
                eprintln!("autostart check error: {e}");
                std::process::exit(1);
            }
        }
        return;
    }

    if args.iter().any(|a| a == "--install-autostart") {
        let exe = env::current_exe().unwrap_or_else(|_| PathBuf::from("ga-tray.exe"));
        match install_autostart_shortcut(&exe) {
            Ok(p) => println!("installed_autostart={}", p.display()),
            Err(e) => {
                eprintln!("install autostart failed: {e}");
                std::process::exit(1);
            }
        }
        return;
    }

    if args.iter().any(|a| a == "--telemetry-once") {
        let snap = sample_foreground_telemetry();
        println!("{}", serde_json::to_string(&snap).unwrap_or_default());
        return;
    }

    if let Some(pos) = args.iter().position(|a| a == "--smoke-test-rollback") {
        let bad = args.get(pos + 1).map(PathBuf::from);
        let lkg = args.get(pos + 2).map(PathBuf::from);
        let log = args.get(pos + 3).map(PathBuf::from);
        match (bad, lkg, log) {
            (Some(b), Some(l), Some(lp)) => {
                if let Err(e) = run_rollback_smoke_test(&b, &l, &lp) {
                    eprintln!("rollback smoke test failed: {e}");
                    std::process::exit(1);
                }
            }
            _ => {
                eprintln!("usage: ga-tray --smoke-test-rollback <bad_exe> <lkg_exe> <log_path>");
                std::process::exit(2);
            }
        }
        return;
    }

    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!(
            "ga-tray v{}\n\
             Usage:\n\
               ga-tray [--daemon <path>] [--lkg <path>] [--addr 127.0.0.1:18790] [--data-dir .ga-data]\n\
               ga-tray --install-autostart | --check-autostart | --telemetry-once\n\
               ga-tray --smoke-test-rollback <bad_exe> <lkg_exe> <log_path>",
            env!("CARGO_PKG_VERSION")
        );
        return;
    }

    let daemon_path = flag_value(&args, "--daemon")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("ga-daemon.exe"));
    let lkg_path = flag_value(&args, "--lkg")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("ga-daemon.lkg.exe"));
    let control_addr = flag_value(&args, "--addr").unwrap_or_else(|| "127.0.0.1:18790".into());
    let data_dir = flag_value(&args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    let log_path = data_dir.join("tray_watchdog.log");

    run_watchdog_loop(&daemon_path, &lkg_path, &control_addr, &log_path);
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    let mut i = 0;
    while i < args.len() {
        if args[i] == flag {
            return args.get(i + 1).cloned();
        }
        i += 1;
    }
    None
}

fn run_watchdog_loop(
    daemon_path: &PathBuf,
    lkg_path: &PathBuf,
    control_addr: &str,
    log_path: &PathBuf,
) {
    let job = match JobGuard::new() {
        Ok(j) => j,
        Err(e) => {
            eprintln!("failed to initialize Job Object: {e}");
            std::process::exit(1);
        }
    };

    // Global kill-switch hotkey: Ctrl+Alt+Shift+H.
    let hotkey_ok = unsafe {
        RegisterHotKey(
            std::ptr::null_mut(),
            HOTKEY_ID_HALT,
            MOD_CONTROL | MOD_ALT | MOD_SHIFT,
            VK_H,
        ) != 0
    };
    append_watchdog_log(
        log_path,
        &format!("tray_started hotkey_registered={hotkey_ok} addr={control_addr}"),
    );

    let mut active_bin = daemon_path.clone();
    let mut window = CrashWindow::new(3, Duration::from_secs(30));

    loop {
        let mut child = match spawn_in_job(&active_bin, &["serve", "--listen", control_addr], &job) {
            Ok(c) => c,
            Err(e) => {
                append_watchdog_log(log_path, &format!("spawn_error={e}"));
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
        };

        loop {
            let mut msg: MSG = unsafe { std::mem::zeroed() };
            while unsafe { PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) } != 0 {
                if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID_HALT as usize {
                    let elapsed = trigger_instant_halt(control_addr, Some(&job));
                    append_watchdog_log(
                        log_path,
                        &format!("HOTKEY_HALT ms={:.3}", elapsed.as_secs_f64() * 1000.0),
                    );
                    if hotkey_ok {
                        unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID_HALT) };
                    }
                    return;
                }
            }
            match child.try_wait() {
                Ok(Some(status)) => {
                    append_watchdog_log(
                        log_path,
                        &format!("daemon_exited bin={} status={status}", active_bin.display()),
                    );
                    if !status.success() && window.record_crash(Instant::now()) && lkg_path.is_file() {
                        active_bin = lkg_path.clone();
                        append_watchdog_log(
                            log_path,
                            &format!("ROLLBACK_TO_LKG path={}", active_bin.display()),
                        );
                    }
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                Err(e) => {
                    append_watchdog_log(log_path, &format!("try_wait_error={e}"));
                    break;
                }
            }
        }
    }
}
