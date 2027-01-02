//! Real Windows Tier 2 Zero-Capability AppContainer sandbox runner.
//!
//! Enforces kernel-level:
//! - Write isolation (No-Write-Up + AppContainer package SID barrier)
//! - Read isolation (cannot read `~/.ssh`, `~/.claude`, `~/.gemini`, or Medium-IL user files)
//! - Network isolation (0 capabilities => `internetClient` omitted => kernel blocks sockets)
//!
//! Dynamically loads `CreateAppContainerProfile`/`DeleteAppContainerProfile` from `userenv.dll`
//! and proc-thread attribute APIs from `kernel32.dll`, deleting every ephemeral profile on drop.

pub struct AppContainerOutcome {
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub stdout: String,
    pub stderr: String,
    pub job_assigned: bool,
    pub job_limits_applied: bool,
    pub clipboard_ui_isolated: bool,
    pub token_is_appcontainer: bool,
}

#[cfg(windows)]
mod imp {
    use super::AppContainerOutcome;
    use crate::security_sandbox::win::HardenedJob;
    use std::ffi::{c_void, OsStr};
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
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
    use windows_sys::Win32::System::Pipes::CreatePipe;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, GetExitCodeProcess, ResumeThread, WaitForSingleObject, CREATE_NO_WINDOW,
        CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, STARTF_USESTDHANDLES,
        STARTUPINFOW,
    };

    const PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES: usize = 0x0002_0009;
    const EXTENDED_STARTUPINFO_PRESENT: u32 = 0x0008_0000;
    const MAX_OUTPUT_BYTES: usize = 65_536;

    #[repr(C)]
    struct SecurityCapabilities {
        app_container_sid: *mut c_void,
        capabilities: *mut c_void,
        capability_count: u32,
        reserved: u32,
    }

    #[repr(C)]
    struct StartupInfoExW {
        startup_info: STARTUPINFOW,
        lp_attribute_list: *mut c_void,
    }

    type CreateAppContainerProfileFn = unsafe extern "system" fn(
        *const u16, *const u16, *const u16, *const c_void, u32, *mut *mut c_void,
    ) -> i32;
    type DeleteAppContainerProfileFn = unsafe extern "system" fn(*const u16) -> i32;
    type InitAttrListFn = unsafe extern "system" fn(*mut c_void, u32, u32, *mut usize) -> i32;
    type UpdateAttrFn = unsafe extern "system" fn(
        *mut c_void, u32, usize, *const c_void, usize, *mut c_void, *mut usize,
    ) -> i32;
    type DeleteAttrListFn = unsafe extern "system" fn(*mut c_void);

    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe { CloseHandle(self.0) };
            }
        }
    }

    struct ProfileGuard {
        name_w: Vec<u16>,
        sid: *mut c_void,
        delete_fn: DeleteAppContainerProfileFn,
        cleaned: bool,
    }
    impl Drop for ProfileGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.sid.is_null() {
                    LocalFree(self.sid as _);
                }
                let hr = (self.delete_fn)(self.name_w.as_ptr());
                self.cleaned = hr == 0;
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
        let mut bs = 0usize;
        for ch in arg.chars() {
            if ch == '\\' {
                bs += 1;
            } else if ch == '"' {
                out.push_str(&"\\".repeat(bs * 2 + 1));
                out.push('"');
                bs = 0;
            } else {
                out.push_str(&"\\".repeat(bs));
                bs = 0;
                out.push(ch);
            }
        }
        out.push_str(&"\\".repeat(bs * 2));
        out.push('"');
        out
    }

    fn build_unicode_env_block(env_vars: &[(String, String)]) -> Vec<u16> {
        let mut sorted = env_vars.to_vec();
        // Windows BasepAppContainerEnvironmentExtension requires LOCALAPPDATA to exist (ERROR_ENVVAR_NOT_FOUND=203).
        // Provide a non-identifying placeholder path rather than leaking the real user profile path.
        if !sorted.iter().any(|(k, _)| k.eq_ignore_ascii_case("LOCALAPPDATA")) {
            sorted.push(("LOCALAPPDATA".into(), r"C:\Windows\Temp".into()));
        }
        sorted.sort_by(|a, b| a.0.to_ascii_uppercase().cmp(&b.0.to_ascii_uppercase()));
        let mut block = Vec::new();
        for (k, v) in sorted {
            block.extend(OsStr::new(&format!("{k}={v}")).encode_wide());
            block.push(0);
        }
        if block.is_empty() { block.push(0); }
        block.push(0);
        block
    }

    fn resolve_exe(program: &str) -> Result<PathBuf, String> {
        let p = Path::new(program);
        if p.is_file() { return Ok(p.to_path_buf()); }
        let mut cmd = Command::new("where.exe");
        crate::no_window(&mut cmd);
        let out = cmd.arg(program).output().map_err(|e| format!("where.exe failed: {e}"))?;
        if !out.status.success() { return Err(format!("executable not found: {program}")); }
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && Path::new(l).is_file())
            .map(PathBuf::from)
            .ok_or_else(|| format!("executable not found: {program}"))
    }

    fn read_file_capped(mut file: File) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut out = Vec::new();
            let mut buf = [0u8; 4096];
            while let Ok(n) = file.read(&mut buf) {
                if n == 0 { break; }
                let rem = MAX_OUTPUT_BYTES.saturating_sub(out.len());
                if rem > 0 { out.extend_from_slice(&buf[..n.min(rem)]); }
            }
            String::from_utf8_lossy(&out).to_string()
        })
    }

    pub fn spawn_appcontainer_in_hardened_job(
        program: &str,
        args: &[String],
        cwd: Option<&Path>,
        env_vars: &[(String, String)],
        timeout: Duration,
    ) -> Result<AppContainerOutcome, String> {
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

        unsafe {
            let userenv = LoadLibraryW(to_wide_null("userenv.dll").as_ptr());
            if userenv.is_null() { return Err("LoadLibraryW(userenv.dll) failed".into()); }
            let create_p = GetProcAddress(userenv, b"CreateAppContainerProfile\0".as_ptr())
                .ok_or("CreateAppContainerProfile missing")?;
            let delete_p = GetProcAddress(userenv, b"DeleteAppContainerProfile\0".as_ptr())
                .ok_or("DeleteAppContainerProfile missing")?;
            let create_fn: CreateAppContainerProfileFn = std::mem::transmute(create_p);
            let delete_fn: DeleteAppContainerProfileFn = std::mem::transmute(delete_p);

            let k32 = GetModuleHandleW(to_wide_null("kernel32.dll").as_ptr());
            if k32.is_null() { return Err("GetModuleHandleW(kernel32.dll) failed".into()); }
            let init_fn: InitAttrListFn = std::mem::transmute(
                GetProcAddress(k32, b"InitializeProcThreadAttributeList\0".as_ptr())
                    .ok_or("InitializeProcThreadAttributeList missing")?,
            );
            let upd_fn: UpdateAttrFn = std::mem::transmute(
                GetProcAddress(k32, b"UpdateProcThreadAttribute\0".as_ptr())
                    .ok_or("UpdateProcThreadAttribute missing")?,
            );
            let del_fn: DeleteAttrListFn = std::mem::transmute(
                GetProcAddress(k32, b"DeleteProcThreadAttributeList\0".as_ptr())
                    .ok_or("DeleteProcThreadAttributeList missing")?,
            );

            let profile_name = format!("GA.Sandbox.{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
            let name_w = to_wide_null(&profile_name);
            let disp_w = to_wide_null("GeneralAgent Ephemeral Sandbox");
            let mut sid: *mut c_void = std::ptr::null_mut();
            let hr = create_fn(name_w.as_ptr(), disp_w.as_ptr(), disp_w.as_ptr(), std::ptr::null(), 0, &mut sid);
            if hr != 0 || sid.is_null() {
                return Err(format!("CreateAppContainerProfile failed: HRESULT=0x{:08X}", hr as u32));
            }
            let _profile = ProfileGuard { name_w, sid, delete_fn, cleaned: false };

            let mut attr_size: usize = 0;
            init_fn(std::ptr::null_mut(), 1, 0, &mut attr_size);
            if attr_size == 0 { return Err("InitializeProcThreadAttributeList size=0".into()); }
            let mut attr_buf = vec![0u64; attr_size.div_ceil(8)];
            if init_fn(attr_buf.as_mut_ptr() as *mut c_void, 1, 0, &mut attr_size) == 0 {
                return Err(format!("InitializeProcThreadAttributeList failed: win32={}", GetLastError()));
            }
            let caps = SecurityCapabilities {
                app_container_sid: sid,
                capabilities: std::ptr::null_mut(),
                capability_count: 0,
                reserved: 0,
            };
            let upd_ok = upd_fn(
                attr_buf.as_mut_ptr() as *mut c_void,
                0,
                PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                &caps as *const _ as *const c_void,
                std::mem::size_of::<SecurityCapabilities>(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            if upd_ok == 0 {
                let err = GetLastError();
                del_fn(attr_buf.as_mut_ptr() as *mut c_void);
                return Err(format!("UpdateProcThreadAttribute failed: win32={err}"));
            }

            let job = match HardenedJob::new() {
                Ok(j) => j,
                Err(e) => {
                    del_fn(attr_buf.as_mut_ptr() as *mut c_void);
                    return Err(e);
                }
            };

            let sa = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: std::ptr::null_mut(),
                bInheritHandle: 1,
            };
            let (mut out_r, mut out_w): (HANDLE, HANDLE) = (std::ptr::null_mut(), std::ptr::null_mut());
            let (mut err_r, mut err_w): (HANDLE, HANDLE) = (std::ptr::null_mut(), std::ptr::null_mut());
            if CreatePipe(&mut out_r, &mut out_w, &sa, 0) == 0 {
                del_fn(attr_buf.as_mut_ptr() as *mut c_void);
                return Err(format!("CreatePipe(stdout) failed: win32={}", GetLastError()));
            }
            let out_r_file = File::from_raw_handle(out_r as _);
            let out_w_guard = OwnedHandle(out_w);
            if CreatePipe(&mut err_r, &mut err_w, &sa, 0) == 0 {
                del_fn(attr_buf.as_mut_ptr() as *mut c_void);
                return Err(format!("CreatePipe(stderr) failed: win32={}", GetLastError()));
            }
            let err_r_file = File::from_raw_handle(err_r as _);
            let err_w_guard = OwnedHandle(err_w);
            SetHandleInformation(out_r, HANDLE_FLAG_INHERIT, 0);
            SetHandleInformation(err_r, HANDLE_FLAG_INHERIT, 0);

            let mut si_ex: StartupInfoExW = std::mem::zeroed();
            si_ex.startup_info.cb = std::mem::size_of::<StartupInfoExW>() as u32;
            si_ex.startup_info.dwFlags = STARTF_USESTDHANDLES;
            si_ex.startup_info.hStdOutput = out_w_guard.0;
            si_ex.startup_info.hStdError = err_w_guard.0;
            si_ex.startup_info.hStdInput = INVALID_HANDLE_VALUE;
            si_ex.lp_attribute_list = attr_buf.as_mut_ptr() as *mut c_void;

            let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
            let flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED;
            let cwd_ptr = cwd_w.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null());
            let ok = CreateProcessW(
                app_w.as_ptr(),
                cmd_w.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
                flags,
                env_w.as_ptr() as *const _,
                cwd_ptr,
                &si_ex.startup_info,
                &mut pi,
            );
            drop(out_w_guard);
            drop(err_w_guard);
            del_fn(attr_buf.as_mut_ptr() as *mut c_void);
            if ok == 0 {
                return Err(format!("CreateProcessW(AppContainer) failed: win32={}", GetLastError()));
            }
            let proc_guard = OwnedHandle(pi.hProcess);
            let thread_guard = OwnedHandle(pi.hThread);
            let job_assigned = job.assign_pid(pi.dwProcessId).is_ok();
            let mut token_is_appcontainer = false;
            {
                use windows_sys::Win32::Security::{GetTokenInformation, TokenIsAppContainer, TOKEN_QUERY};
                use windows_sys::Win32::System::Threading::OpenProcessToken;
                let mut ptok: HANDLE = std::ptr::null_mut();
                if OpenProcessToken(proc_guard.0, TOKEN_QUERY, &mut ptok) != 0 && !ptok.is_null() {
                    let mut is_ac: u32 = 0;
                    let mut ret_len: u32 = 0;
                    if GetTokenInformation(ptok, TokenIsAppContainer, &mut is_ac as *mut _ as *mut _, 4, &mut ret_len) != 0 {
                        token_is_appcontainer = is_ac != 0;
                    }
                    CloseHandle(ptok);
                }
            }
            ResumeThread(thread_guard.0);

            let out_h = read_file_capped(out_r_file);
            let err_h = read_file_capped(err_r_file);
            let start = Instant::now();
            let mut timed_out = false;
            loop {
                if WaitForSingleObject(proc_guard.0, 25) == WAIT_OBJECT_0 { break; }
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
            drop(_profile);
            Ok(AppContainerOutcome {
                exit_code,
                timed_out,
                stdout,
                stderr,
                job_assigned,
                job_limits_applied: job.limits_applied,
                clipboard_ui_isolated: job.clipboard_ui_isolated,
                token_is_appcontainer,
            })
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::AppContainerOutcome;
    use std::path::Path;
    use std::time::Duration;
    pub fn spawn_appcontainer_in_hardened_job(
        _program: &str,
        _args: &[String],
        _cwd: Option<&Path>,
        _env_vars: &[(String, String)],
        _timeout: Duration,
    ) -> Result<AppContainerOutcome, String> {
        Err("Zero-capability AppContainer sandbox is Windows-only".into())
    }
}

pub use imp::spawn_appcontainer_in_hardened_job;

/// Return the GA-managed read-only embeddable Python executable for Tier 2 AppContainer capsules.
#[allow(dead_code)]
pub fn appcontainer_python_exe(data_dir: &std::path::Path) -> Option<std::path::PathBuf> {
    let exe = data_dir.join("runtimes").join("python-embed").join("python.exe");
    exe.is_file().then_some(exe)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::path::Path;
    use std::time::Duration;

    #[test]
    fn zero_cap_appcontainer_isolates_reads_and_network() {
        let sysroot = std::env::var("SYSTEMROOT").unwrap_or_else(|_| r"C:\Windows".into());
        let env = vec![
            ("SYSTEMROOT".into(), sysroot.clone()),
            ("WINDIR".into(), sysroot.clone()),
            ("SYSTEMDRIVE".into(), std::env::var("SYSTEMDRIVE").unwrap_or_else(|_| "C:".into())),
            ("COMSPEC".into(), format!(r"{sysroot}\System32\cmd.exe")),
            ("PATH".into(), format!(r"{sysroot}\System32")),
        ];
        let who = spawn_appcontainer_in_hardened_job(
            r"C:\Windows\System32\whoami.exe",
            &["/groups".into()],
            Some(Path::new(r"C:\Windows\System32")),
            &env,
            Duration::from_secs(10),
        ).expect("whoami in appcontainer");
        assert_eq!(who.exit_code, Some(0), "stderr={}", who.stderr);
        assert!(who.token_is_appcontainer, "expected kernel TokenIsAppContainer == 1");

        let secret = std::env::temp_dir().join(format!("ga-ac-secret-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&secret, "CANARY_SECRET_AC").unwrap();
        let read_try = spawn_appcontainer_in_hardened_job(
            r"C:\Windows\System32\findstr.exe",
            &["CANARY_SECRET_AC".into(), secret.display().to_string()],
            Some(Path::new(r"C:\Windows\System32")),
            &env,
            Duration::from_secs(10),
        ).expect("findstr in appcontainer");
        let _ = std::fs::remove_file(&secret);
        assert_ne!(read_try.exit_code, Some(0), "AppContainer MUST NOT read Medium-IL user file");

        let net_try = spawn_appcontainer_in_hardened_job(
            r"C:\Windows\System32\PING.EXE",
            &["-n".into(), "1".into(), "-w".into(), "1000".into(), "1.1.1.1".into()],
            Some(Path::new(r"C:\Windows\System32")),
            &env,
            Duration::from_secs(10),
        ).expect("ping in appcontainer");
        assert_ne!(net_try.exit_code, Some(0), "Zero-cap AppContainer MUST NOT reach network");
    }

    #[test]
    fn appcontainer_runs_embeddable_python_with_read_and_network_isolation() {
        let data_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join(".ga-data");
        let Some(py_exe) = appcontainer_python_exe(&data_dir) else {
            eprintln!("skipping embeddable python AppContainer test (runtime not provisioned)");
            return;
        };
        let py_dir = py_exe.parent().unwrap();
        let sysroot = std::env::var("SYSTEMROOT").unwrap_or_else(|_| r"C:\Windows".into());
        let env = vec![
            ("SYSTEMROOT".into(), sysroot.clone()),
            ("WINDIR".into(), sysroot.clone()),
            ("SYSTEMDRIVE".into(), std::env::var("SYSTEMDRIVE").unwrap_or_else(|_| "C:".into())),
            ("PATH".into(), format!(r"{};{sysroot}\System32", py_dir.display())),
        ];
        let ok = spawn_appcontainer_in_hardened_job(
            &py_exe.display().to_string(),
            &["-I".into(), "-c".into(), "print('AC_PY_OK:' + str(6 * 7))".into()],
            Some(py_dir),
            &env,
            Duration::from_secs(15),
        ).expect("embeddable python compute in appcontainer");
        assert!(ok.token_is_appcontainer, "expected TokenIsAppContainer == 1");
        assert_eq!(ok.exit_code, Some(0), "stderr={}", ok.stderr);
        assert!(ok.stdout.contains("AC_PY_OK:42"), "stdout={}", ok.stdout);

        let canary = std::env::temp_dir().join(format!("ga-ac-py-secret-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&canary, "PY_AC_CANARY").unwrap();
        let probe_read = format!("open(r'{}', 'r').read()", canary.display());
        let read_try = spawn_appcontainer_in_hardened_job(
            &py_exe.display().to_string(),
            &["-I".into(), "-c".into(), probe_read],
            Some(py_dir),
            &env,
            Duration::from_secs(10),
        ).expect("embeddable python read probe");
        let _ = std::fs::remove_file(&canary);
        assert_ne!(read_try.exit_code, Some(0), "AppContainer Python MUST NOT read Medium-IL file");

        let net_try = spawn_appcontainer_in_hardened_job(
            &py_exe.display().to_string(),
            &["-I".into(), "-c".into(), "import socket; socket.create_connection(('1.1.1.1', 443), 2)".into()],
            Some(py_dir),
            &env,
            Duration::from_secs(10),
        ).expect("embeddable python net probe");
        assert_ne!(net_try.exit_code, Some(0), "AppContainer Python MUST NOT reach network");
    }
}
