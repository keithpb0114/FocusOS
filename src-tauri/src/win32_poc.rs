use tauri::WebviewWindow;

#[derive(serde::Serialize)]
pub struct WindowResult {
    ok: bool,
    message: &'static str,
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use std::sync::Mutex;
    use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

    pub fn remember(hwnd: usize, pid: u32) {
        *LAST.lock().unwrap() = Some((hwnd, pid));
    }
    static LAST: Mutex<Option<(usize, u32)>> = Mutex::new(None);

    pub fn show(pill: &WebviewWindow) -> tauri::Result<()> {
        let hwnd = pill.hwnd()?.0 as HWND;
        unsafe {
            let style = GetWindowLongW(hwnd, GWL_EXSTYLE);
            SetWindowLongW(hwnd, GWL_EXSTYLE, style | WS_EX_NOACTIVATE as i32);
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        Ok(())
    }

    pub fn hide(pill: &WebviewWindow) -> tauri::Result<()> {
        // 原生无激活显示不会更新 tao 的可见性标记，不能只依赖 pill.hide()。
        let hwnd = pill.hwnd()?.0 as HWND;
        unsafe { ShowWindow(hwnd, SW_HIDE) };
        pill.hide()
    }

    pub fn is_visible(pill: &WebviewWindow) -> tauri::Result<bool> {
        let hwnd = pill.hwnd()?.0 as HWND;
        Ok(unsafe { IsWindowVisible(hwnd) != 0 })
    }

    fn external_pid(hwnd: HWND) -> Option<u32> {
        let mut pid = 0;
        unsafe {
            if IsWindow(hwnd) == 0 || GetWindowThreadProcessId(hwnd, &mut pid) == 0 {
                return None;
            }
        }
        (pid != 0 && pid != std::process::id()).then_some(pid)
    }

    pub fn capture() -> WindowResult {
        let hwnd = unsafe { GetForegroundWindow() };
        let Some(pid) = external_pid(hwnd) else {
            return WindowResult {
                ok: false,
                message: "未记录，请先切到其他应用",
            };
        };
        *LAST.lock().unwrap() = Some((hwnd as usize, pid));
        WindowResult {
            ok: true,
            message: "已记录工作窗口",
        }
    }

    pub fn restore() -> WindowResult {
        let Some((handle, pid)) = *LAST.lock().unwrap() else {
            return WindowResult {
                ok: false,
                message: "请先记录工作窗口",
            };
        };
        let hwnd = handle as HWND;
        if external_pid(hwnd) != Some(pid) {
            return WindowResult {
                ok: false,
                message: "窗口已失效，请重新记录",
            };
        }
        unsafe {
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            }
            let ok = SetForegroundWindow(hwnd) != 0;
            WindowResult {
                ok,
                message: if ok {
                    "已切回工作窗口"
                } else {
                    "系统未允许切回，请查看任务栏"
                },
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use super::*;

    pub fn show(pill: &WebviewWindow) -> tauri::Result<()> {
        pill.show()
    }

    pub fn hide(pill: &WebviewWindow) -> tauri::Result<()> {
        pill.hide()
    }

    pub fn is_visible(pill: &WebviewWindow) -> tauri::Result<bool> {
        pill.is_visible()
    }

    pub fn capture() -> WindowResult {
        WindowResult {
            ok: false,
            message: "仅支持 Windows",
        }
    }

    pub fn restore() -> WindowResult {
        capture()
    }
}

#[cfg(windows)]
pub use platform::remember;
pub use platform::{hide, is_visible, show as show_no_activate};

pub fn set_window_focusable(window: &WebviewWindow, focusable: bool) -> tauri::Result<()> {
    window.set_focusable(focusable)?;
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        let h = window.hwnd()?.0 as windows_sys::Win32::Foundation::HWND;
        let style = GetWindowLongW(h, GWL_EXSTYLE);
        let flag = WS_EX_NOACTIVATE as i32;
        SetWindowLongW(
            h,
            GWL_EXSTYLE,
            if focusable {
                style & !flag
            } else {
                style | flag
            },
        );
        SetWindowPos(
            h,
            std::ptr::null_mut(),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
    Ok(())
}

#[tauri::command]
pub fn capture_last_work_window() -> WindowResult {
    platform::capture()
}

#[tauri::command]
pub fn restore_work_window() -> WindowResult {
    platform::restore()
}
