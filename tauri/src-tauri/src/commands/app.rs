//! App-level commands: version and info, the close handshake, clipboard, tray, idle time,
//! the quick-log hotkey and per-app activity sensing.

use crate::*;

#[tauri::command]
pub fn app_version(handle: AppHandle) -> String {
    handle.package_info().version.to_string()
}

/// Settings › About: version, build date and commit, where things are kept, and the logs
/// of this run and the one before it.
#[tauri::command]
pub fn app_info(handle: AppHandle, app: Shared<'_>) -> Value {
    json!({
        "version": handle.package_info().version.to_string(),
        "buildDate": env!("CHRONO_BUILD_DATE"),
        "commit": env!("CHRONO_COMMIT"),
        "dataDir": app.data_dir.to_string_lossy(),
        "exe": std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        "startupLog": fs::read_to_string(app.data_dir.join("startup.log")).unwrap_or_default(),
        "previousLog": fs::read_to_string(app.data_dir.join("startup.prev.log")).unwrap_or_default(),
    })
}

/// One clipboard operation at a time in this process (audit 2026-11-21, C-01). Each command
/// runs on whichever blocking-pool thread is free; two reads on two threads at once, while
/// the main thread was busy, corrupted the process heap (STATUS_HEAP_CORRUPTION) and ended
/// Chronus. `docs/audits/v1-evidence/crash-repro` reproduces it without this lock.
static CLIPBOARD: Mutex<()> = Mutex::new(());

fn with_clipboard<T>(run: impl FnOnce() -> T) -> T {
    // Nothing is guarded but the turn itself, so a poisoned lock is still a valid turn.
    let _turn = CLIPBOARD.lock().unwrap_or_else(|p| p.into_inner());
    run()
}

#[tauri::command]
pub async fn clipboard_read() -> Res<String> {
    blocking(|| Ok(with_clipboard(|| arboard::Clipboard::new().and_then(|mut c| c.get_text()).unwrap_or_default())))
        .await
}

#[tauri::command]
pub async fn clipboard_write(text: String) -> Res<bool> {
    blocking(move || {
        with_clipboard(|| arboard::Clipboard::new().and_then(|mut c| c.set_text(text))).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub fn app_ready(window: WebviewWindow, app: Shared<'_>) {
    app.page_ready.store(true, Ordering::SeqCst);
    if !window.is_visible().unwrap_or(true) {
        app.log("showing window: page ready");
        let _ = window.show();
        let _ = window.set_focus();
    }
    // Maximized, full screen or on top as it was last closed (once, now that it is on
    // screen, so it fills the monitor restore() put it on).
    if let Some(ws) = window.app_handle().try_state::<Arc<window_state::WindowState>>() {
        ws.apply_mode(&window);
    }
}

#[tauri::command]
pub fn renderer_log(app: Shared<'_>, message: String) {
    let message: String = message.chars().take(2000).collect();
    app.log(&format!("renderer error: {message}"));
}

// ---------- Google Calendar side panel (read-only, separate from the tracker) ----------

#[tauri::command]
pub fn tray_set_recent(handle: AppHandle, items: Vec<tray::RecentActivity>) -> Res<()> {
    tray::set_recent(&handle, items).map_err(Into::into)
}

#[tauri::command]
pub async fn open_external(url: String) -> Res<()> {
    platform::open_url(&url).map_err(Into::into)
}

#[tauri::command]
pub async fn app_close_ready(handle: AppHandle, app: Shared<'_>, result: Option<Value>) -> Res<bool> {
    let app = app.inner().clone();
    let result = result.unwrap_or(Value::Null);
    // Windows is ending the session (F-02): the page has saved what it could. No dialog and
    // no window close; Windows ends the process once WM_ENDSESSION returns.
    if jsjson::truthy(result.get("sessionEnding")) {
        app.log(&format!("session end: page saved={}", jsjson::truthy(result.get("saved"))));
        app.session_done.store(true, Ordering::SeqCst);
        return Ok(true);
    }
    if jsjson::truthy(result.get("cancelled")) {
        app.close_pending.store(false, Ordering::SeqCst);
        app.quit_requested.store(false, Ordering::SeqCst);
        return Ok(false);
    }
    let Some(window) = main_window(&handle) else { return Ok(false) };
    if jsjson::truthy(result.get("saved")) {
        app.close_approved.store(true, Ordering::SeqCst);
        app.close_pending.store(false, Ordering::SeqCst);
        let _ = window.close();
        return Ok(true);
    }
    let parent = hwnd(Some(&window));
    let choice = blocking(move || {
        Ok(platform::message_box(
            parent,
            Kind::Error,
            "Chronus could not finish saving",
            "Your latest changes may not be saved.",
            "Keep Chronus open to retry the save, or close without saving those changes.",
            &["Keep Chronus open", "Close without saving"],
            0,
            0,
        ))
    })
    .await?;
    if choice == 1 {
        app.close_approved.store(true, Ordering::SeqCst);
        app.close_pending.store(false, Ordering::SeqCst);
        let _ = window.close();
    } else {
        app.close_pending.store(false, Ordering::SeqCst);
        app.quit_requested.store(false, Ordering::SeqCst);
    }
    Ok(true)
}

/// Quits Chronus through the normal save-before-close handshake. The close
/// button only hides the window to the tray; this is how the app really ends.
pub(crate) fn request_quit(handle: &AppHandle) {
    if let Some(app) = handle.try_state::<Arc<App>>() {
        app.quit_requested.store(true, Ordering::SeqCst);
    }
    if let Some(window) = main_window(handle) {
        let _ = window.show();
        let _ = window.close();
    }
}

// ---------- Google Drive ----------

pub(crate) type SenseState<'a> = tauri::State<'a, Arc<activity_sense::Sense>>;

#[tauri::command]
pub fn app_sense_set(sense: SenseState<'_>, enabled: bool) {
    sense.set_enabled(enabled);
}

#[tauri::command]
pub async fn app_sense_get(sense: SenseState<'_>, from: String, to: String) -> Res<Value> {
    let sense = Arc::clone(sense.inner());
    blocking(move || Ok(sense.between(&from, &to))).await
}

#[tauri::command]
pub async fn app_sense_clear(sense: SenseState<'_>) -> Res<()> {
    let sense = Arc::clone(sense.inner());
    blocking(move || sense.clear().map_err(Into::into)).await
}

// ---------- Recovery: what changed ----------

/// Seconds since the last keyboard or mouse input anywhere in Windows.
#[tauri::command]
pub fn idle_seconds() -> u64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::SystemInformation::GetTickCount;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if GetLastInputInfo(&mut info) != 0 {
            return (GetTickCount().wrapping_sub(info.dwTime) / 1000) as u64;
        }
    }
    0
}

/// Turn the system-wide Ctrl+Alt+L quick-log shortcut on or off (Settings › General).
#[tauri::command]
pub fn set_quick_log_hotkey(handle: AppHandle, app: Shared<'_>, enabled: bool) -> Res<bool> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    // Test windows must never register a system-wide shortcut beside the real app.
    if app.isolated || TEST_PROFILE.is_some() {
        return Ok(false);
    }
    let gs = handle.global_shortcut();
    let on = gs.is_registered("ctrl+alt+l");
    if enabled && !on {
        gs.register("ctrl+alt+l").map_err(|e| format!("Ctrl+Alt+L is in use by another app ({e})."))?;
    } else if !enabled && on {
        gs.unregister("ctrl+alt+l").map_err(|e| e.to_string())?;
    }
    Ok(gs.is_registered("ctrl+alt+l"))
}

#[cfg(test)]
mod tests {
    use super::with_clipboard;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn clipboard_turns_never_overlap() {
        let inside = Arc::new(AtomicUsize::new(0));
        let most = Arc::new(AtomicUsize::new(0));
        let threads: Vec<_> = (0..16)
            .map(|_| {
                let (inside, most) = (inside.clone(), most.clone());
                std::thread::spawn(move || {
                    for _ in 0..50 {
                        with_clipboard(|| {
                            let now = inside.fetch_add(1, Ordering::SeqCst) + 1;
                            most.fetch_max(now, Ordering::SeqCst);
                            std::thread::yield_now();
                            inside.fetch_sub(1, Ordering::SeqCst);
                        });
                    }
                })
            })
            .collect();
        threads.into_iter().for_each(|t| t.join().unwrap());
        assert_eq!(most.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_panic_during_a_turn_does_not_block_the_clipboard() {
        let _ = std::thread::spawn(|| with_clipboard(|| panic!("inside a turn"))).join();
        assert_eq!(with_clipboard(|| 7), 7);
    }
}
