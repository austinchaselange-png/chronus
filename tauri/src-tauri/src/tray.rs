//! Tray icon: "Log this half-hour as" your recent activities, Quick Find,
//! Show Chrono and Quit. Choosing an activity asks the page to log the current
//! half-hour (the page does the edit, so undo, saving and recovery points work
//! exactly as when you type a code). Quit goes through the normal close, which
//! saves first.

use serde::Deserialize;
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
        .map(|r| MenuItem::with_id(app, format!("log:{}", r.code), format!("{}  ({})", r.name, r.code), true, None::<&str>))
        .collect::<tauri::Result<_>>()?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<Wry>).collect();
    let log = Submenu::with_items(app, "Log This Half-Hour As", !items.is_empty(), &refs)?;
    let find = MenuItem::with_id(app, "find", "Quick Find…", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "Show Chronus", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Chronus", true, None::<&str>)?;
    Menu::with_items(app, &[&log, &PredefinedMenuItem::separator(app)?, &find, &show, &PredefinedMenuItem::separator(app)?, &quit])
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
                "quit" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.close();
                    }
                }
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

/// The page sends its recent activities whenever they change.
pub fn set_recent(app: &AppHandle, recent: Vec<RecentActivity>) -> Result<(), String> {
    let menu = build_menu(app, &recent).map_err(|e| e.to_string())?;
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}
