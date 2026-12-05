//! The window: caption buttons, full screen, keep on top, Snap Layouts, theme and icon.

use crate::*;

pub(crate) fn send_window_state(window: &tauri::Window) {
    let state = json!({
        "focused": window.is_focused().unwrap_or(true),
        "maximized": window.is_maximized().unwrap_or(false),
        "fullscreen": window.is_fullscreen().unwrap_or(false),
        "onTop": window.is_always_on_top().unwrap_or(false),
    });
    let _ = window.emit("window:state", state);
}

#[tauri::command]
pub fn window_control(window: WebviewWindow, action: String) {
    let ws_state = window.app_handle().try_state::<Arc<window_state::WindowState>>();
    let ws = ws_state.as_ref().map(|s| s.inner().as_ref());
    match action.as_str() {
        // The close button hides the window to the tray (see CloseRequested).
        "close" => {
            let _ = window.close();
        }
        // File › Quit Chronus: saves, then quits.
        "quit" => request_quit(window.app_handle()),
        "minimize" => {
            let _ = window.minimize();
        }
        // Ctrl+M or File › Hide to Tray: Chronus keeps running in the background (reminders,
        // sync, `Chrono.exe --log` for a ChatGPT dot) with no taskbar button. The tray icon
        // brings it back. Without a tray icon it only minimizes, so it can still be found.
        "tray" => {
            let app = window.app_handle().try_state::<Arc<App>>();
            if app.as_ref().is_some_and(|app| app.tray_ok.load(Ordering::SeqCst)) {
                if let Some(ws) = ws {
                    ws.capture_and_write(&window);
                }
                let hidden = window.hide();
                if let Some(app) = app {
                    app.log(&format!("window hidden to the tray (Ctrl+M) ({hidden:?})"));
                }
                return;
            }
            let _ = window.minimize();
        }
        "zoom" => {
            if window.is_fullscreen().unwrap_or(false) {
                window_state::exit_fullscreen(ws, &window);
            } else if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            } else {
                let _ = window.maximize();
            }
        }
        // View › Full Screen (F11): fills the monitor the window is on, no taskbar.
        "fullscreen" => {
            if window.is_fullscreen().unwrap_or(false) {
                window_state::exit_fullscreen(ws, &window);
            } else {
                window_state::enter_fullscreen(ws, &window);
            }
        }
        "exit-fullscreen" => window_state::exit_fullscreen(ws, &window),
        // The pointer rests on the maximize button: Windows 11's snap layouts.
        "snap-layouts" => {
            snap_layouts::show(&window);
            return;
        }
        // View › Keep on Top: stays above other windows (handy on a second monitor).
        "on-top" => {
            let on = window.is_always_on_top().unwrap_or(false);
            let _ = window.set_always_on_top(!on);
        }
        _ => return,
    }
    if let Some(ws) = ws {
        ws.capture_and_write(&window);
    }
    send_window_state(&window.as_ref().window());
}

pub(crate) fn background_for(theme: tauri::Theme) -> tauri::window::Color {
    match theme {
        tauri::Theme::Dark => tauri::window::Color(0x1c, 0x1d, 0x1f, 0xff),
        _ => tauri::window::Color(0xff, 0xff, 0xff, 0xff),
    }
}

/// Appearance preference from Settings: 'system', 'light' or 'dark'.
#[tauri::command]
pub fn app_set_appearance(window: WebviewWindow, value: String) -> String {
    let source = match value.as_str() {
        "light" | "dark" => value,
        _ => "system".to_string(),
    };
    let theme = match source.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    let _ = window.set_theme(theme);
    if let Ok(resolved) = window.theme() {
        let _ = window.set_background_color(Some(background_for(resolved)));
    }
    source
}

/// Use a PNG (base64, drawn by the UI from the chosen design) as the window
/// and tray icon. The .exe's own icon doesn't change.
#[tauri::command]
pub fn set_app_icon(handle: AppHandle, png: String) -> Res<()> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(png.as_bytes()).map_err(|e| e.to_string())?;
    if bytes.len() > 2_000_000 || !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err("That isn't a PNG image.".into());
    }
    let image = tauri::image::Image::from_bytes(&bytes).map_err(|e| e.to_string())?.to_owned();
    if let Some(window) = main_window(&handle) {
        window.set_icon(image.clone()).map_err(|e| e.to_string())?;
    }
    if let Some(tray) = handle.tray_by_id(tray::TRAY_ID) {
        let _ = tray.set_icon(Some(image));
    }
    Ok(())
}
