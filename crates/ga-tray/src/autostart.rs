//! Non-admin Windows logon autostart (`.lnk` shortcut in Startup folder, no elevation, no `.vbs`)
//! and foreground window telemetry governor stub.

use serde::{Deserialize, Serialize};
use std::env;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TelemetryMode {
    Normal,
    Light,
    Stop,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForegroundTelemetry {
    pub hwnd: isize,
    pub pid: u32,
    pub window_title: String,
    pub suggested_mode: TelemetryMode,
}

pub fn startup_shortcut_path() -> Result<PathBuf, String> {
    let appdata = env::var("APPDATA").map_err(|_| "APPDATA env var missing".to_string())?;
    Ok(PathBuf::from(appdata)
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs")
        .join("Startup")
        .join("GeneralAgent.lnk"))
}

/// Create a non-admin `.lnk` logon shortcut pointing to `target_exe` with repo/data args.
pub fn install_autostart_shortcut(
    target_exe: &Path,
    repo_root: &Path,
    data_dir: &Path,
) -> Result<PathBuf, String> {
    let lnk = startup_shortcut_path()?;
    let args = format!(
        "--repo-root \"{}\" --data-dir \"{}\"",
        repo_root.display(),
        data_dir.display()
    );
    let script = format!(
        "$ws = New-Object -ComObject WScript.Shell; \
         $s = $ws.CreateShortcut('{}'); \
         $s.TargetPath = '{}'; \
         $s.Arguments = '{}'; \
         $s.WorkingDirectory = '{}'; \
         $s.WindowStyle = 7; \
         $s.Description = 'GeneralAgent Always-On v1.1 Tray Supervisor'; \
         $s.Save();",
        escape_ps_single(&lnk.display().to_string()),
        escape_ps_single(&target_exe.display().to_string()),
        escape_ps_single(&args),
        escape_ps_single(&repo_root.display().to_string()),
    );
    let out = Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("powershell shortcut creation failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(lnk)
}

fn escape_ps_single(s: &str) -> String {
    s.replace('\'', "''")
}

/// Capture lightweight foreground window metadata for Normal / Light / Stop throttling.
pub fn sample_foreground_telemetry() -> ForegroundTelemetry {
    // SAFETY: read-only Win32 calls with stack buffer.
    let hwnd = unsafe { GetForegroundWindow() };
    let mut pid: u32 = 0;
    let mut title = String::new();
    if !hwnd.is_null() {
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
        }
        let mut buf = [0u16; 256];
        let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if len > 0 {
            title = String::from_utf16_lossy(&buf[..len as usize]);
        }
    }
    let title_lc = title.to_ascii_lowercase();
    let suggested_mode = if title_lc.contains("fullscreen") || title_lc.contains("cyberpunk") {
        TelemetryMode::Stop
    } else if title_lc.contains("zoom") || title_lc.contains("teams") || title_lc.contains("obs") {
        TelemetryMode::Light
    } else {
        TelemetryMode::Normal
    };
    ForegroundTelemetry {
        hwnd: hwnd as isize,
        pid,
        window_title: title,
        suggested_mode,
    }
}
