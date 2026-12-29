//! Windows native primitives for Aegis: safe process freeze/resume, clipboard SHA-256 guard,
//! and Windows Defender `MpCmdRun.exe` invocation. Clean stubs on non-Windows hosts.

use std::path::{Path, PathBuf};

/// Locate the newest valid `MpCmdRun.exe` binary, skipping empty folders like `Platform\Temp`.
pub fn locate_mpcmdrun() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let platform_root = Path::new(r"C:\ProgramData\Microsoft\Windows Defender\Platform");
        if let Ok(entries) = std::fs::read_dir(platform_root) {
            let mut dirs: Vec<PathBuf> = entries
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| p.is_dir())
                .collect();
            dirs.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
            for dir in dirs {
                let candidate = dir.join("MpCmdRun.exe");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        let fallback = PathBuf::from(r"C:\Program Files\Windows Defender\MpCmdRun.exe");
        if fallback.is_file() {
            return Some(fallback);
        }
    }
    None
}

/// Scan a single file via Windows Defender CLI without mutating/deleting it.
/// Returns `Some(true)` if clean, `Some(false)` if threat detected, `None` if unavailable/error.
pub fn scan_file_with_defender(path: &Path) -> Option<bool> {
    if !path.is_file() {
        return None;
    }
    let exe = locate_mpcmdrun()?;
    let output = std::process::Command::new(exe)
        .args([
            "-Scan",
            "-ScanType",
            "3",
            "-File",
            &path.to_string_lossy(),
            "-DisableRemediation",
        ])
        .output()
        .ok()?;
    match output.status.code() {
        Some(0) => Some(true),
        Some(2) => Some(false),
        _ => None,
    }
}

#[cfg(windows)]
mod imp {
    use ga_core::security::is_protected_system_process;
    use sha2::{Digest, Sha256};
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard,
    };
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SUSPEND_RESUME};

    const CF_UNICODETEXT: u32 = 13;
    type NtProcessFn = unsafe extern "system" fn(HANDLE) -> i32;

    fn resolve_nt_fn(name: &[u8]) -> Option<NtProcessFn> {
        unsafe {
            let ntdll = GetModuleHandleA(b"ntdll.dll\0".as_ptr());
            if ntdll.is_null() {
                return None;
            }
            let proc = GetProcAddress(ntdll, name.as_ptr())?;
            Some(std::mem::transmute::<_, NtProcessFn>(proc))
        }
    }

    pub fn suspend_process(pid: u32, proc_name: &str) -> Result<(), String> {
        if is_protected_system_process(pid, std::process::id(), proc_name) {
            return Err(format!("refused to suspend protected process pid={pid} ({proc_name})"));
        }
        let func = resolve_nt_fn(b"NtSuspendProcess\0")
            .ok_or_else(|| "NtSuspendProcess unavailable".to_string())?;
        unsafe {
            let handle = OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid);
            if handle.is_null() {
                return Err(format!("OpenProcess failed for pid={pid}"));
            }
            let status = func(handle);
            CloseHandle(handle);
            if status != 0 {
                return Err(format!("NtSuspendProcess returned NTSTATUS 0x{status:08x}"));
            }
        }
        Ok(())
    }

    pub fn resume_process(pid: u32) -> Result<(), String> {
        let func = resolve_nt_fn(b"NtResumeProcess\0")
            .ok_or_else(|| "NtResumeProcess unavailable".to_string())?;
        unsafe {
            let handle = OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid);
            if handle.is_null() {
                return Err(format!("OpenProcess failed for pid={pid}"));
            }
            let status = func(handle);
            CloseHandle(handle);
            if status != 0 {
                return Err(format!("NtResumeProcess returned NTSTATUS 0x{status:08x}"));
            }
        }
        Ok(())
    }

    unsafe fn read_clipboard_locked() -> Option<String> {
        let h_data = GetClipboardData(CF_UNICODETEXT);
        if h_data.is_null() {
            return None;
        }
        let ptr = GlobalLock(h_data as *mut c_void) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let mut len = 0usize;
        // Cap read at 64K UTF-16 code units to bound memory usage.
        while len < 65_536 && *ptr.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        let text = String::from_utf16_lossy(slice);
        GlobalUnlock(h_data as *mut c_void);
        Some(text)
    }

    pub fn read_clipboard_text() -> Option<String> {
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return None;
            }
            let out = read_clipboard_locked();
            CloseClipboard();
            out
        }
    }

    pub fn clear_clipboard_if_hash_matches(expected_sha256: &str) -> Result<bool, String> {
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return Err("OpenClipboard failed".to_string());
            }
            let cleared = if let Some(cur) = read_clipboard_locked() {
                let mut hasher = Sha256::new();
                hasher.update(cur.as_bytes());
                let cur_hash = hex::encode(hasher.finalize());
                if cur_hash == expected_sha256 {
                    EmptyClipboard() != 0
                } else {
                    false
                }
            } else {
                false
            };
            CloseClipboard();
            Ok(cleared)
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn suspend_process(_pid: u32, _proc_name: &str) -> Result<(), String> {
        Err("suspend_process is Windows-only".to_string())
    }
    pub fn resume_process(_pid: u32) -> Result<(), String> {
        Err("resume_process is Windows-only".to_string())
    }
    pub fn read_clipboard_text() -> Option<String> {
        None
    }
    pub fn clear_clipboard_if_hash_matches(_expected_sha256: &str) -> Result<bool, String> {
        Ok(false)
    }
}

pub use imp::{
    clear_clipboard_if_hash_matches, read_clipboard_text, resume_process, suspend_process,
};
