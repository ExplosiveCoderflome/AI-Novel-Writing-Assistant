#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
//! Lightweight native Win32 full-stack supervisor & kill-switch host (`ga-tray.exe`).
//!
//! Supports:
//! - Default mode: supervises `presidio-worker`, `ga-daemon.exe`, and `ga-gateway.exe` inside a
//!   Win32 Job Object with global hotkey `Ctrl+Alt+Shift+H` (`<10ms` halt) + auto `.lkg.exe` rollback
//! - `--install-autostart` / `--check-autostart` (non-admin `.lnk` shortcut)
//! - `--smoke-test-rollback <bad_exe> <lkg_exe> <log_path>`
//! - `--telemetry-once`

mod autostart;
mod supervisor;
mod tray_icon;
mod watchdog;

use autostart::{install_autostart_shortcut, sample_foreground_telemetry, startup_shortcut_path};
use std::env;
use std::path::PathBuf;
use supervisor::{run_full_stack_supervisor, StackConfig};
use watchdog::run_rollback_smoke_test;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let repo_root = flag_value(&args, "--repo-root")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let data_dir = flag_value(&args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join(".ga-data"));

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
        match install_autostart_shortcut(&exe, &repo_root, &data_dir) {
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
               ga-tray [--repo-root <dir>] [--data-dir <dir>] [--addr 127.0.0.1:18790] [--presidio-port 18791] [--observer-addr 127.0.0.1:18792] [--no-presidio] [--no-gateway]\n\
               ga-tray --install-autostart [--repo-root <dir>] [--data-dir <dir>]\n\
               ga-tray --check-autostart | --telemetry-once\n\
               ga-tray --smoke-test-rollback <bad_exe> <lkg_exe> <log_path>",
            env!("CARGO_PKG_VERSION")
        );
        return;
    }

    let control_addr = flag_value(&args, "--addr").unwrap_or_else(|| "127.0.0.1:18790".into());
    let mut cfg = StackConfig::from_root(repo_root, data_dir, control_addr);
    if let Some(d) = flag_value(&args, "--daemon") {
        cfg.daemon_bin = PathBuf::from(d);
    }
    if let Some(l) = flag_value(&args, "--lkg") {
        cfg.lkg_bin = PathBuf::from(l);
    }
    if let Some(p) = flag_value(&args, "--presidio-port").and_then(|s| s.parse::<u16>().ok()) {
        cfg.presidio_port = p;
    }
    if let Some(o) = flag_value(&args, "--observer-addr") {
        cfg.observer_addr = o;
    }
    cfg.enable_presidio = !args.iter().any(|a| a == "--no-presidio");
    cfg.enable_gateway = !args.iter().any(|a| a == "--no-gateway");

    run_full_stack_supervisor(cfg);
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
