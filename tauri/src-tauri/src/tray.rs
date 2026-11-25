//! Tray icon: "Log this half-hour as" your recent activities, Quick Find,
//! Show Chrono and Quit. Choosing an activity asks the page to log the current
//! half-hour (the page does the edit, so undo, saving and recovery points work
//! exactly as when you type a code). Closing the window hides it here; Quit
//! goes through the normal close, which saves first.

use crate::LockExt;
use serde::Deserialize;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

pub const TRAY_ID: &str = "chrono";

#[derive(Debug, Clone, Deserialize)]
pub struct RecentActivity {
    pub code: String,
    pub name: String,
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn build_menu(app: &AppHandle, recent: &[RecentActivity]) -> tauri::Result<Menu<Wry>> {
    let items: Vec<MenuItem<Wry>> = recent
        .iter()
        .take(8)
        .map(|r| {
            MenuItem::with_id(app, format!("log:{}", r.code), format!("{}  ({})", r.name, r.code), true, None::<&str>)
        })
        .collect::<tauri::Result<_>>()?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> =
        items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<Wry>).collect();
    let log = Submenu::with_items(app, "Log This Half-Hour As", !items.is_empty(), &refs)?;
    let find = MenuItem::with_id(app, "find", "Quick Find…", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "Show Chronus", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Chronus", true, None::<&str>)?;
    Menu::with_items(
        app,
        &[&log, &PredefinedMenuItem::separator(app)?, &find, &show, &PredefinedMenuItem::separator(app)?, &quit],
    )
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_menu(app, &[])?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Chronus")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            match id.as_str() {
                "show" => show_main(app),
                "find" => {
                    show_main(app);
                    let _ = app.emit_to("main", "tray:find", ());
                }
                "quit" => crate::request_quit(app),
                other => {
                    if let Some(code) = other.strip_prefix("log:") {
                        let _ = app.emit_to("main", "tray:log", code.to_string());
                    }
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// The page sends its recent activities whenever they change. While the tray menu is on
/// screen (Windows runs it in a modal loop on this same thread, and this command can run
/// inside that loop) the new list waits and is applied once the menu has closed, so the
/// menu being shown is never dropped under it (audit 2026-11-24, A-13).
pub fn set_recent(app: &AppHandle, recent: Vec<RecentActivity>) -> Result<(), String> {
    let waiting = PENDING.lock_ok().replace(recent).is_some();
    if !waiting {
        apply_pending(app);
    }
    Ok(())
}

/// The newest list not yet in the menu.
static PENDING: Mutex<Option<Vec<RecentActivity>>> = Mutex::new(None);

fn apply_pending(app: &AppHandle) {
    if menu_showing() {
        // Look again shortly, on the main thread, where the menu lives.
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(500));
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || apply_pending(&handle));
        });
        return;
    }
    let Some(recent) = PENDING.lock_ok().take() else { return };
    match build_menu(app, &recent) {
        Ok(menu) => {
            if let Some(tray) = app.tray_by_id(TRAY_ID) {
                let _ = tray.set_menu(Some(menu));
            }
        }
        Err(e) => {
            if let Some(state) = app.try_state::<std::sync::Arc<crate::App>>() {
                state.log(&format!("tray menu not updated: {e}"));
            }
        }
    }
}

/// Whether this thread is showing a popup menu (the tray menu, here).
#[cfg(windows)]
fn menu_showing() -> bool {
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetGUIThreadInfo, GUITHREADINFO, GUI_INMENUMODE, GUI_POPUPMENUMODE,
    };
    // SAFETY: a zeroed GUITHREADINFO with cbSize set is what the call expects.
    unsafe {
        let mut info: GUITHREADINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        GetGUIThreadInfo(GetCurrentThreadId(), &mut info) != 0 && info.flags & (GUI_POPUPMENUMODE | GUI_INMENUMODE) != 0
    }
}

#[cfg(not(windows))]
fn menu_showing() -> bool {
    false
}
