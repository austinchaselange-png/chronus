//! Windows 11 Snap Layouts for Chronus's own maximize button (audit 2026-11-14, #3).
//!
//! Windows shows the layout flyout when the pointer rests on a window's maximize button,
//! which it finds by hit-testing the window (`WM_NCHITTEST` → `HTMAXBUTTON`). Chronus draws
//! its caption buttons in the page, and the pointer over the page is over WebView2's child
//! windows, which answer that hit test from the browser process. So Windows never finds a
//! maximize button to hover.
//!
//! Instead, when the pointer rests on the page's maximize button, the page asks for the
//! flyout and this opens it the way Win+Z does. It does nothing unless Chronus is the
//! foreground window on Windows 11, the window isn't full screen, and the Windows setting
//! "Show snap layouts when I hover over a window's maximize button" is on.

#[cfg(windows)]
pub fn show(window: &tauri::WebviewWindow) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_LWIN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let Ok(hwnd) = window.hwnd() else { return false };
    // SAFETY: GetForegroundWindow has no preconditions.
    let foreground = unsafe { GetForegroundWindow() };
    if !std::ptr::eq(foreground, hwnd.0 as _) || window.is_fullscreen().unwrap_or(false) || !available() {
        return false;
    }
    let key = |vk: u16, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    // Win down, Z down, Z up, Win up: one batch, so nothing can land in between, and the
    // Start menu stays closed because another key was pressed with Win.
    let inputs = [key(VK_LWIN, false), key(u16::from(b'Z'), false), key(u16::from(b'Z'), true), key(VK_LWIN, true)];
    // SAFETY: `inputs` is a valid array of INPUT structs of the size passed.
    let sent = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    sent == inputs.len() as u32
}

#[cfg(not(windows))]
pub fn show(_window: &tauri::WebviewWindow) -> bool {
    false
}

/// Windows 11 (build 22000 or later) with the hover flyout switched on. A missing
/// setting means on, which is the Windows default.
#[cfg(windows)]
fn available() -> bool {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    let build =
        registry_string(HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", "CurrentBuildNumber")
            .and_then(|b| b.trim().parse::<u32>().ok())
            .unwrap_or(0);
    let flyout = registry_dword(
        HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
        "EnableSnapAssistFlyout",
    );
    build >= 22000 && flyout != Some(0)
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn registry_dword(root: windows_sys::Win32::System::Registry::HKEY, key: &str, name: &str) -> Option<u32> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_DWORD};
    let (key, name) = (wide(key), wide(name));
    let mut value = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    // SAFETY: the strings are NUL-terminated and `value` is as large as `size` says.
    let status = unsafe {
        RegGetValueW(
            root,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            (&mut value as *mut u32).cast(),
            &mut size,
        )
    };
    (status == 0).then_some(value)
}

#[cfg(windows)]
fn registry_string(root: windows_sys::Win32::System::Registry::HKEY, key: &str, name: &str) -> Option<String> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_SZ};
    let (key, name) = (wide(key), wide(name));
    let mut buffer = [0u16; 64];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    // SAFETY: the strings are NUL-terminated and `buffer` is as large as `size` says.
    let status = unsafe {
        RegGetValueW(
            root,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != 0 {
        return None;
    }
    let len = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..len]))
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn reads_the_windows_build_number() {
        use windows_sys::Win32::System::Registry::HKEY_LOCAL_MACHINE;
        let build = super::registry_string(
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "CurrentBuildNumber",
        );
        assert!(build.and_then(|b| b.parse::<u32>().ok()).is_some_and(|b| b >= 10240));
    }
}
