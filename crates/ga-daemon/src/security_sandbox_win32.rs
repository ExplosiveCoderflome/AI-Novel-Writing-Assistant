//! Real Windows Low-Integrity (`S-1-16-4096`) `CreateProcessAsUserW` sandbox runner.
//!
//! Security posture (honest MIC contract):
//! - Enforces kernel **No-Write-Up** isolation: child cannot modify any Medium-IL
//!   user directory (`~/.gemini`, `~/.claude`, `~/.ssh`, `SkillMarts`, `.ga-data`).
//! - Attaches the suspended child to `HardenedJob` BEFORE `ResumeThread`.
//! - Does **NOT** enforce No-Read-Up or kernel network isolation (AppContainer with
//!   a GA-managed embeddable Python runtime is required for untrusted third-party
//!   capsules reading secrets or opening raw sockets).

use std::path::{Path, PathBuf};

pub struct LowIlSpawnOutcome {
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub stdout: String,
    pub stderr: String,
    pub job_assigned: bool,
    pub job_limits_applied: bool,
    pub clipboard_ui_isolated: bool,
}

/// Validate that a Low-IL scratch dir sits strictly under `%TEMP%` or `<data_dir>\sandbox_scratch`.
pub fn validate_scratch_dir(dir: &Path, data_dir: Option<&Path>) -> Result<PathBuf, String> {
    if !dir.is_dir() {
        return Err(format!("scratch dir does not exist: {}", dir.display()));
    }
    let canon = std::fs::canonicalize(dir).map_err(|e| format!("canonicalize scratch dir: {e}"))?;
    let norm = canon.to_string_lossy().trim_start_matches(r"\\?\").to_ascii_lowercase();
    let temp_canon = std::fs::canonicalize(std::env::temp_dir()).unwrap_or_else(|_| std::env::temp_dir());
    let temp_norm = temp_canon.to_string_lossy().trim_start_matches(r"\\?\").to_ascii_lowercase();
    let under_temp = norm.starts_with(&temp_norm) && norm.len() > temp_norm.len();
    let under_ga = data_dir
        .map(|d| {
            let s = d.join("sandbox_scratch");
            let sc = std::fs::canonicalize(&s).unwrap_or(s);
            let sn = sc.to_string_lossy().trim_start_matches(r"\\?\").to_ascii_lowercase();
            norm.starts_with(&sn) && norm.len() > sn.len()
        })
        .unwrap_or(false);
    if !under_temp && !under_ga {
        return Err("low_il_scratch_dir must be a subdirectory of %TEMP% or .ga-data/sandbox_scratch".into());
    }
    Ok(PathBuf::from(canon.to_string_lossy().trim_start_matches(r"\\?\")))
}

/// Apply Low Mandatory Integrity Level (`(OI)(CI)Low`) exclusively to a validated ephemeral scratch dir.
pub fn set_low_integrity_dir(dir: &Path, data_dir: Option<&Path>) -> Result<PathBuf, String> {
    let valid = validate_scratch_dir(dir, data_dir)?;
    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("icacls.exe");
        crate::no_window(&mut cmd);
        let out = cmd
            .arg(&valid)
            .args(["/setintegritylevel", "(OI)(CI)Low", "/Q"])
            .output()
            .map_err(|e| format!("icacls launch failed: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "icacls setintegritylevel Low failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
    }
    Ok(valid)
}

#[cfg(windows)]
mod imp {
    use super::LowIlSpawnOutcome;
    use crate::security_sandbox::win::HardenedJob;
    use std::ffi::OsStr;
    use std::fs::File;
    use std::io::Read;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::FromRawHandle;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, LocalFree, SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT,
        INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
    };
    use windows_sys::Win32::Security::Authorization::ConvertStringSidToSidW;
    use windows_sys::Win32::Security::{
        CreateRestrictedToken, SetTokenInformation, TokenIntegrityLevel, DISABLE_MAX_PRIVILEGE,
        LUA_TOKEN, SECURITY_ATTRIBUTES, SID_AND_ATTRIBUTES,
        TOKEN_ADJUST_DEFAULT, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE, TOKEN_MANDATORY_LABEL,
        TOKEN_QUERY,
    };
    const SE_GROUP_INTEGRITY: u32 = 0x0000_0020;
    use windows_sys::Win32::System::Pipes::CreatePipe;
    use windows_sys::Win32::System::Threading::{
        CreateProcessAsUserW, GetCurrentProcess, GetExitCodeProcess, OpenProcessToken,
        ResumeThread, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED,
        CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOW,
    };

    const MAX_OUTPUT_BYTES: usize = 65_536;

    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe { CloseHandle(self.0) };
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    fn quote_win32_arg(arg: &str) -> String {
        if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '"')) {
            return arg.to_string();
        }
        let mut out = String::from("\"");
        let mut backslashes = 0usize;
        for ch in arg.chars() {
            if ch == '\\' {
                backslashes += 1;
            } else if ch == '"' {
                out.push_str(&"\\".repeat(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            } else {
                out.push_str(&"\\".repeat(backslashes));
                backslashes = 0;
                out.push(ch);
            }
        }
        out.push_str(&"\\".repeat(backslashes * 2));
        out.push('"');
        out
    }

    fn build_unicode_env_block(env_vars: &[(String, String)]) -> Vec<u16> {
        let mut sorted = env_vars.to_vec();
        sorted.sort_by(|a, b| a.0.to_ascii_uppercase().cmp(&b.0.to_ascii_uppercase()));
        let mut block = Vec::new();
        for (k, v) in sorted {
            let line = format!("{k}={v}");
            block.extend(OsStr::new(&line).encode_wide());
            block.push(0);
        }
        if block.is_empty() {
            block.push(0);
        }
        block.push(0);
        block
    }

    fn resolve_exe(program: &str) -> Result<PathBuf, String> {
        let p = Path::new(program);
        if p.is_file() {
            return Ok(p.to_path_buf());
        }
        let mut cmd = Command::new("where.exe");
        crate::no_window(&mut cmd);
        let out = cmd.arg(program).output().map_err(|e| format!("where.exe failed: {e}"))?;
        if !out.status.success() {
            return Err(format!("executable not found on PATH: {program}"));
        }
        let first = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && Path::new(l).is_file())
            .map(PathBuf::from);
        first.ok_or_else(|| format!("executable not found on PATH: {program}"))
    }

    fn read_file_capped(mut file: File) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut out = Vec::new();
            let mut buf = [0u8; 4096];
            while let Ok(n) = file.read(&mut buf) {
                if n == 0 { break; }
                let rem = MAX_OUTPUT_BYTES.saturating_sub(out.len());
                if rem > 0 {
                    out.extend_from_slice(&buf[..n.min(rem)]);
                }
            }
            String::from_utf8_lossy(&out).to_string()
        })
    }

    fn create_low_il_token() -> Result<OwnedHandle, String> {
        unsafe {
            let mut cur_tok: HANDLE = std::ptr::null_mut();
            let opened = OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_QUERY | TOKEN_DUPLICATE | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT,
                &mut cur_tok,
            );
            if opened == 0 || cur_tok.is_null() {
                return Err(format!("OpenProcessToken failed: win32={}", GetLastError()));
            }
            let _cur_guard = OwnedHandle(cur_tok);

            let mut restricted: HANDLE = std::ptr::null_mut();
            let ok = CreateRestrictedToken(
                cur_tok,
                DISABLE_MAX_PRIVILEGE | LUA_TOKEN,
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
                &mut restricted,
            );
            if ok == 0 || restricted.is_null() {
                return Err(format!("CreateRestrictedToken failed: win32={}", GetLastError()));
            }
            let res_guard = OwnedHandle(restricted);

            let sid_w = to_wide_null("S-1-16-4096");
            let mut low_sid: *mut core::ffi::c_void = std::ptr::null_mut();
            if ConvertStringSidToSidW(sid_w.as_ptr(), &mut low_sid) == 0 || low_sid.is_null() {
                return Err(format!("ConvertStringSidToSidW failed: win32={}", GetLastError()));
            }
            let tml = TOKEN_MANDATORY_LABEL {
                Label: SID_AND_ATTRIBUTES {
                    Sid: low_sid,
                    Attributes: SE_GROUP_INTEGRITY,
                },
            };
            let set_ok = SetTokenInformation(
                res_guard.0,
                TokenIntegrityLevel,
                &tml as *const _ as *const _,
                (std::mem::size_of::<TOKEN_MANDATORY_LABEL>() + 64) as u32,
            );
            let err = if set_ok == 0 { GetLastError() } else { 0 };
            LocalFree(low_sid as _);
            if set_ok == 0 {
                return Err(format!("SetTokenInformation(Low IL) failed: win32={err}"));
            }
            Ok(res_guard)
        }
    }

    pub fn spawn_low_il_in_hardened_job(
        program: &str,
        args: &[String],
        cwd: Option<&Path>,
        env_vars: &[(String, String)],
        timeout: Duration,
    ) -> Result<LowIlSpawnOutcome, String> {
        let exe_path = resolve_exe(program)?;
        let exe_str = exe_path.to_string_lossy().to_string();
        let mut cmdline = quote_win32_arg(&exe_str);
        for a in args {
            cmdline.push(' ');
            cmdline.push_str(&quote_win32_arg(a));
        }
        let app_w = to_wide_null(&exe_str);
        let mut cmd_w = to_wide_null(&cmdline);
        let env_w = build_unicode_env_block(env_vars);
        let cwd_w = cwd.map(|d| to_wide_null(&d.to_string_lossy()));

        let low_tok = create_low_il_token()?;
        let job = HardenedJob::new()?;

        unsafe {
            let sa = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: std::ptr::null_mut(),
                bInheritHandle: 1,
            };
            let (mut out_r, mut out_w): (HANDLE, HANDLE) = (std::ptr::null_mut(), std::ptr::null_mut());
            let (mut err_r, mut err_w): (HANDLE, HANDLE) = (std::ptr::null_mut(), std::ptr::null_mut());
            if CreatePipe(&mut out_r, &mut out_w, &sa, 0) == 0 {
                return Err(format!("CreatePipe(stdout) failed: win32={}", GetLastError()));
            }
            let out_r_file = File::from_raw_handle(out_r as _);
            let out_w_guard = OwnedHandle(out_w);
            if CreatePipe(&mut err_r, &mut err_w, &sa, 0) == 0 {
                return Err(format!("CreatePipe(stderr) failed: win32={}", GetLastError()));
            }
            let err_r_file = File::from_raw_handle(err_r as _);
            let err_w_guard = OwnedHandle(err_w);

            SetHandleInformation(out_r, HANDLE_FLAG_INHERIT, 0);
            SetHandleInformation(err_r, HANDLE_FLAG_INHERIT, 0);

            let mut si: STARTUPINFOW = std::mem::zeroed();
            si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
            si.dwFlags = STARTF_USESTDHANDLES;
            si.hStdOutput = out_w_guard.0;
            si.hStdError = err_w_guard.0;
            si.hStdInput = INVALID_HANDLE_VALUE;

            let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
            let flags = CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED;
            let cwd_ptr = cwd_w.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null());
            let ok = CreateProcessAsUserW(
                low_tok.0,
                app_w.as_ptr(),
                cmd_w.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
                flags,
                env_w.as_ptr() as *const _,
                cwd_ptr,
                &si,
                &mut pi,
            );
            // Close child-end write handles in parent immediately so readers hit EOF.
            drop(out_w_guard);
            drop(err_w_guard);
            if ok == 0 {
                return Err(format!("CreateProcessAsUserW(Low IL) failed: win32={}", GetLastError()));
            }
            let proc_guard = OwnedHandle(pi.hProcess);
            let thread_guard = OwnedHandle(pi.hThread);

            let job_assigned = job.assign_pid(pi.dwProcessId).is_ok();
            ResumeThread(thread_guard.0);

            let out_h = read_file_capped(out_r_file);
            let err_h = read_file_capped(err_r_file);

            let start = Instant::now();
            let mut timed_out = false;
            loop {
                let wait = WaitForSingleObject(proc_guard.0, 25);
                if wait == WAIT_OBJECT_0 {
                    break;
                }
                if start.elapsed() >= timeout {
                    timed_out = true;
                    job.terminate();
                    WaitForSingleObject(proc_guard.0, 500);
                    break;
                }
            }
            let mut raw_exit: u32 = 124;
            let exit_code = if timed_out {
                Some(124)
            } else if GetExitCodeProcess(proc_guard.0, &mut raw_exit) != 0 {
                Some(raw_exit as i32)
            } else {
                None
            };
            let stdout = out_h.join().unwrap_or_default();
            let stderr = err_h.join().unwrap_or_default();
            Ok(LowIlSpawnOutcome {
                exit_code,
                timed_out,
                stdout,
                stderr,
                job_assigned,
                job_limits_applied: job.limits_applied,
                clipboard_ui_isolated: job.clipboard_ui_isolated,
            })
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::LowIlSpawnOutcome;
    use std::path::Path;
    use std::time::Duration;
    pub fn spawn_low_il_in_hardened_job(
        _program: &str,
        _args: &[String],
        _cwd: Option<&Path>,
        _env_vars: &[(String, String)],
        _timeout: Duration,
    ) -> Result<LowIlSpawnOutcome, String> {
        Err("Low-IL CreateProcessAsUserW sandbox is Windows-only".into())
    }
}

pub use imp::spawn_low_il_in_hardened_job;

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn low_il_child_can_write_scratch_and_is_kernel_blocked_on_medium_il_parent() {
        let base = std::env::temp_dir().join(format!("ga-lowil-test-{}", uuid::Uuid::new_v4()));
        let scratch = base.join("scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        let valid_scratch = set_low_integrity_dir(&scratch, None).expect("set low IL on scratch");
        let med_target = base.join("medium_protected.txt");
        std::fs::write(&med_target, "INTACT").unwrap();

        let script = format!(
            "import pathlib, json; \
             ok_p = pathlib.Path(r'{}') / 'out.txt'; ok_p.write_text('ok'); \
             bad_p = pathlib.Path(r'{}'); blocked = False; \
             \ntry:\n bad_p.write_text('pwn')\nexcept PermissionError:\n blocked = True\n \
             print(json.dumps({{'scratch_ok': ok_p.read_text() == 'ok', 'medium_blocked': blocked}}))",
            valid_scratch.display(),
            med_target.display()
        );
        let env = vec![
            ("SYSTEMROOT".into(), std::env::var("SYSTEMROOT").unwrap_or_else(|_| r"C:\Windows".into())),
            ("TEMP".into(), valid_scratch.display().to_string()),
            ("TMP".into(), valid_scratch.display().to_string()),
            ("PYTHONUTF8".into(), "1".into()),
        ];
        let out = spawn_low_il_in_hardened_job(
            "python",
            &["-c".into(), script],
            Some(&valid_scratch),
            &env,
            Duration::from_secs(10),
        )
        .expect("low IL spawn succeeded");
        assert_eq!(out.exit_code, Some(0), "stderr={}", out.stderr);
        assert!(out.job_assigned);
        let parsed: serde_json::Value = serde_json::from_str(out.stdout.trim()).expect("json stdout");
        assert_eq!(parsed["scratch_ok"], true);
        assert_eq!(parsed["medium_blocked"], true);
        assert_eq!(std::fs::read_to_string(&med_target).unwrap(), "INTACT");
        let _ = std::fs::remove_dir_all(&base);
    }
}
