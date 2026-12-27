//! Win32 Job Object watchdog with 3-crash-in-30s auto-rollback to `ga-daemon.lkg.exe`
//! and `< 10 ms` loopback + job-termination kill switch.

use chrono::Utc;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

const CRASH_THRESHOLD: usize = 3;
const CRASH_WINDOW: Duration = Duration::from_secs(30);

/// RAII wrapper around a Win32 Job Object configured with `KILL_ON_JOB_CLOSE`.
pub struct JobGuard {
    handle: HANDLE,
}

impl JobGuard {
    pub fn new() -> Result<Self, String> {
        // SAFETY: Win32 CreateJobObjectW with null security attributes & unnamed object.
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err("CreateJobObjectW returned null".into());
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: info is valid and sized exactly as JOBOBJECT_EXTENDED_LIMIT_INFORMATION.
        let ok = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok == 0 {
            unsafe { CloseHandle(handle) };
            return Err("SetInformationJobObject failed".into());
        }
        Ok(Self { handle })
    }

    pub fn assign_pid(&self, pid: u32) -> Result<(), String> {
        // SAFETY: opens child process handle with minimal quota + terminate rights.
        let proc_handle =
            unsafe { OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid) };
        if proc_handle.is_null() {
            return Err(format!("OpenProcess({pid}) failed"));
        }
        let ok = unsafe { AssignProcessToJobObject(self.handle, proc_handle) };
        unsafe { CloseHandle(proc_handle) };
        if ok == 0 {
            return Err(format!("AssignProcessToJobObject({pid}) failed"));
        }
        Ok(())
    }

    pub fn terminate_all(&self, exit_code: u32) {
        // SAFETY: valid Job Object handle owned by self.
        unsafe {
            let _ = TerminateJobObject(self.handle, exit_code);
        }
    }
}

impl Drop for JobGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe { CloseHandle(self.handle) };
        }
    }
}

/// Trigger zero-LLM `< 10 ms` halt over loopback HTTP, falling back to job termination.
pub fn trigger_instant_halt(control_addr: &str, job: Option<&JobGuard>) -> Duration {
    let start = Instant::now();
    if let Ok(addr) = control_addr.parse::<SocketAddr>() {
        if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(5)) {
            let _ = stream.set_nodelay(true);
            let _ = stream.set_write_timeout(Some(Duration::from_millis(5)));
            let _ = stream.set_read_timeout(Some(Duration::from_millis(5)));
            let req = format!(
                "POST /halt HTTP/1.1\r\nHost: {control_addr}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            let _ = stream.write_all(req.as_bytes());
            let mut buf = [0u8; 256];
            let _ = stream.read(&mut buf);
        }
    }
    if let Some(j) = job {
        j.terminate_all(1);
    }
    start.elapsed()
}

pub fn append_watchdog_log(log_path: &Path, line: &str) {
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "{} {line}", Utc::now().to_rfc3339());
    }
}

pub fn spawn_in_job(exe: &Path, args: &[&str], job: &JobGuard) -> Result<Child, String> {
    let child = Command::new(exe)
        .args(args)
        .spawn()
        .map_err(|e| format!("failed to spawn {}: {e}", exe.display()))?;
    let _ = job.assign_pid(child.id());
    Ok(child)
}

/// Pure rolling crash-window tracker used for unit tests and rollback decisions.
pub struct CrashWindow {
    timestamps_ms: Vec<u64>,
    origin: Instant,
    threshold: usize,
    window_ms: u64,
}

impl CrashWindow {
    pub fn new(threshold: usize, window: Duration) -> Self {
        Self {
            timestamps_ms: Vec::new(),
            origin: Instant::now(),
            threshold,
            window_ms: window.as_millis() as u64,
        }
    }

    /// Record a crash at monotonic `now_ms` and return `true` when rollback threshold is hit.
    pub fn record_crash_at_ms(&mut self, now_ms: u64) -> bool {
        self.timestamps_ms
            .retain(|t| now_ms.saturating_sub(*t) <= self.window_ms);
        self.timestamps_ms.push(now_ms);
        self.timestamps_ms.len() >= self.threshold
    }

    /// Record a crash at `now` and return `true` when rollback threshold is hit.
    pub fn record_crash(&mut self, now: Instant) -> bool {
        let elapsed_ms = now.saturating_duration_since(self.origin).as_millis() as u64;
        self.record_crash_at_ms(elapsed_ms)
    }
}

/// Empirical rollback smoke test: launches `bad_daemon --simulate-crash` until 3 crashes
/// occur within 30s, then automatically swaps to `lkg_daemon serve --listen 127.0.0.1:<port>`,
/// verifies `/health`, and cleanly terminates the job object.
pub fn run_rollback_smoke_test(
    bad_daemon: &Path,
    lkg_daemon: &Path,
    log_path: &Path,
) -> Result<(), String> {
    let job = JobGuard::new()?;
    let mut window = CrashWindow::new(CRASH_THRESHOLD, CRASH_WINDOW);
    let mut active_bin: PathBuf = bad_daemon.to_path_buf();
    let mut rolled_back = false;

    for attempt in 1..=5 {
        let mut child = spawn_in_job(&active_bin, &["--simulate-crash"], &job)?;
        let status: ExitStatus = child
            .wait()
            .map_err(|e| format!("wait failed on attempt {attempt}: {e}"))?;
        append_watchdog_log(
            log_path,
            &format!(
                "attempt={attempt} bin={} exit={:?}",
                active_bin.display(),
                status.code()
            ),
        );
        if !status.success() && window.record_crash(Instant::now()) {
            active_bin = lkg_daemon.to_path_buf();
            rolled_back = true;
            append_watchdog_log(
                log_path,
                &format!(
                    "ROLLBACK_TRIGGERED crashes={CRASH_THRESHOLD} within={}s switching_to={}",
                    CRASH_WINDOW.as_secs(),
                    active_bin.display()
                ),
            );
            break;
        }
    }

    if !rolled_back {
        return Err("rollback threshold was not triggered".into());
    }

    let smoke_addr = "127.0.0.1:18799";
    let mut lkg_child = spawn_in_job(&active_bin, &["serve", "--listen", smoke_addr], &job)?;
    std::thread::sleep(Duration::from_millis(250));
    let mut healthy = false;
    if let Ok(addr) = smoke_addr.parse::<SocketAddr>() {
        if let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) {
            let _ = s.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
            let mut resp = String::new();
            let _ = s.read_to_string(&mut resp);
            healthy = resp.contains("\"ok\":true");
        }
    }
    let halt_elapsed = trigger_instant_halt(smoke_addr, Some(&job));
    let _ = lkg_child.wait();
    append_watchdog_log(
        log_path,
        &format!(
            "ROLLBACK_VERIFIED lkg_healthy={healthy} halt_ms={:.3}",
            halt_elapsed.as_secs_f64() * 1000.0
        ),
    );
    if !healthy {
        return Err("lkg daemon failed /health check after rollback".into());
    }
    println!(
        "ROLLBACK_SMOKE_OK lkg_healthy=true halt_ms={:.3} log={}",
        halt_elapsed.as_secs_f64() * 1000.0,
        log_path.display()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crash_window_triggers_on_third_crash_within_30s() {
        let mut w = CrashWindow::new(3, Duration::from_secs(30));
        assert!(!w.record_crash_at_ms(0));
        assert!(!w.record_crash_at_ms(5_000));
        assert!(w.record_crash_at_ms(10_000));
    }
}
