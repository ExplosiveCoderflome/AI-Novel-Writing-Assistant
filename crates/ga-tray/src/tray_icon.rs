//! Native Win32 system tray notification icon (`Shell_NotifyIconW`) with right-click menu.
//! Zero ghost icons on exit (`NIM_DELETE` in `Drop`).

use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Shell::{
    Shell_NotifyIconW, NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NOTIFYICONDATAW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
    GetCursorPos, LoadIconW, PostMessageW, RegisterClassW, SetForegroundWindow, TrackPopupMenu,
    CW_USEDEFAULT, IDI_APPLICATION, MF_SEPARATOR, MF_STRING, TPM_BOTTOMALIGN, TPM_LEFTALIGN,
    TPM_RIGHTBUTTON, WM_APP, WM_CONTEXTMENU, WM_LBUTTONDBLCLK, WM_NULL, WM_RBUTTONUP, WNDCLASSW,
    WS_OVERLAPPEDWINDOW,
};

const WM_TRAY_CALLBACK: u32 = WM_APP + 42;
const CMD_OPEN_ROOM: usize = 1001;
const CMD_RUN_BACKUP: usize = 1002;
const CMD_HALT: usize = 1003;
const CMD_QUIT: usize = 1004;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayMenuAction {
    OpenControlRoom,
    RunBackup,
    EmergencyHalt,
    QuitSupervisor,
}

fn action_queue() -> &'static Mutex<VecDeque<TrayMenuAction>> {
    static Q: OnceLock<Mutex<VecDeque<TrayMenuAction>>> = OnceLock::new();
    Q.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn push_action(act: TrayMenuAction) {
    if let Ok(mut q) = action_queue().lock() {
        q.push_back(act);
    }
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe extern "system" fn tray_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_TRAY_CALLBACK => {
            let ev = (lparam as u32) & 0xFFFF;
            if ev == WM_LBUTTONDBLCLK {
                push_action(TrayMenuAction::OpenControlRoom);
                return 0;
            }
            if ev == WM_RBUTTONUP || ev == WM_CONTEXTMENU {
                show_context_menu(hwnd);
                return 0;
            }
            0
        }
        windows_sys::Win32::UI::WindowsAndMessaging::WM_COMMAND => {
            match wparam & 0xFFFF {
                CMD_OPEN_ROOM => push_action(TrayMenuAction::OpenControlRoom),
                CMD_RUN_BACKUP => push_action(TrayMenuAction::RunBackup),
                CMD_HALT => push_action(TrayMenuAction::EmergencyHalt),
                CMD_QUIT => push_action(TrayMenuAction::QuitSupervisor),
                _ => {}
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

unsafe fn show_context_menu(hwnd: HWND) {
    let menu = CreatePopupMenu();
    if menu.is_null() {
        return;
    }
    let open_lbl = to_wide("Open Control Room (127.0.0.1:18790)");
    let bak_lbl = to_wide("Run Encrypted Cold Backup");
    let halt_lbl = to_wide("Emergency Halt (<10ms)");
    let quit_lbl = to_wide("Quit Tray Supervisor");

    AppendMenuW(menu, MF_STRING, CMD_OPEN_ROOM, open_lbl.as_ptr());
    AppendMenuW(menu, MF_STRING, CMD_RUN_BACKUP, bak_lbl.as_ptr());
    AppendMenuW(menu, MF_SEPARATOR, 0, std::ptr::null());
    AppendMenuW(menu, MF_STRING, CMD_HALT, halt_lbl.as_ptr());
    AppendMenuW(menu, MF_STRING, CMD_QUIT, quit_lbl.as_ptr());

    let mut pt = POINT { x: 0, y: 0 };
    GetCursorPos(&mut pt);
    SetForegroundWindow(hwnd);
    TrackPopupMenu(
        menu,
        TPM_LEFTALIGN | TPM_BOTTOMALIGN | TPM_RIGHTBUTTON,
        pt.x,
        pt.y,
        0,
        hwnd,
        std::ptr::null(),
    );
    PostMessageW(hwnd, WM_NULL, 0, 0);
    DestroyMenu(menu);
}

/// RAII handle owning the hidden message window and taskbar notification icon.
pub struct TrayIconGuard {
    hwnd: HWND,
    nid: NOTIFYICONDATAW,
    pub added: bool,
}

impl TrayIconGuard {
    pub fn try_create(tooltip: &str) -> Result<Self, String> {
        let class_name = to_wide("GeneralAgentTrayClass");
        let hinst = unsafe { GetModuleHandleW(std::ptr::null()) };

        let wc = WNDCLASSW {
            style: 0,
            lpfnWndProc: Some(tray_wnd_proc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinst,
            hIcon: std::ptr::null_mut(),
            hCursor: std::ptr::null_mut(),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class_name.as_ptr(),
        };
        unsafe { RegisterClassW(&wc) };

        let title = to_wide("GeneralAgent Always-On Tray");
        let hwnd = unsafe {
            CreateWindowExW(
                0,
                class_name.as_ptr(),
                title.as_ptr(),
                WS_OVERLAPPEDWINDOW,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                0,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                hinst,
                std::ptr::null(),
            )
        };
        if hwnd.is_null() {
            return Err("CreateWindowExW failed for tray window".into());
        }

        let mut nid: NOTIFYICONDATAW = unsafe { std::mem::zeroed() };
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        nid.uCallbackMessage = WM_TRAY_CALLBACK;
        nid.hIcon = unsafe { LoadIconW(std::ptr::null_mut(), IDI_APPLICATION) };

        let tip_w: Vec<u16> = tooltip.encode_utf16().collect();
        let copy_len = tip_w.len().min(nid.szTip.len() - 1);
        nid.szTip[..copy_len].copy_from_slice(&tip_w[..copy_len]);

        let added = unsafe { Shell_NotifyIconW(NIM_ADD, &nid) != 0 };
        Ok(Self { hwnd, nid, added })
    }

    pub fn drain_actions(&self) -> Vec<TrayMenuAction> {
        let mut out = Vec::new();
        if let Ok(mut q) = action_queue().lock() {
            while let Some(a) = q.pop_front() {
                out.push(a);
            }
        }
        out
    }
}

impl Drop for TrayIconGuard {
    fn drop(&mut self) {
        if self.added {
            unsafe { Shell_NotifyIconW(NIM_DELETE, &self.nid) };
        }
        if !self.hwnd.is_null() {
            unsafe { DestroyWindow(self.hwnd) };
        }
    }
}
