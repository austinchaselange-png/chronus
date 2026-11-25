//! Remembers where the window was: monitor, position, size, maximized, full screen
//! and keep-on-top. Kept per computer in `window-state.json` beside the tracker
//! (never synced: a second monitor here means nothing on another PC).

use crate::LockExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::WebviewWindow;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// Outer rectangle of the normal (not maximized, not full screen) window, in physical pixels.
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
    #[serde(default)]
    pub fullscreen: bool,
    #[serde(default)]
    pub on_top: bool,
}

pub struct WindowState {
    path: PathBuf,
    current: Mutex<Option<Saved>>,
    last_write: Mutex<Option<Instant>>,
    mode_applied: AtomicBool,
    /// The window was maximized when it went full screen, so leaving full screen maximizes it again.
    max_before_fullscreen: AtomicBool,
}

impl WindowState {
    pub fn new(data_dir: &Path) -> Self {
        let path = data_dir.join("window-state.json");
        let current = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Saved>(text.trim_start_matches('\u{feff}')).ok());
        Self {
            path,
            current: Mutex::new(current),
            last_write: Mutex::new(None),
            mode_applied: AtomicBool::new(false),
            max_before_fullscreen: AtomicBool::new(false),
        }
    }

    pub fn saved(&self) -> Option<Saved> {
        *self.current.lock_ok()
    }

    /// Reads the window's current placement. The normal rectangle is only taken
    /// while the window is neither maximized, full screen nor minimized, so
    /// restoring from those comes back to where it was before.
    pub fn capture(&self, window: &WebviewWindow) {
        // Until the saved mode has been put back, the window's own state is the
        // startup default and must not overwrite what was saved.
        if !self.mode_applied.load(Ordering::SeqCst) {
            return;
        }
        if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let fullscreen = window.is_fullscreen().unwrap_or(false);
        let on_top = window.is_always_on_top().unwrap_or(false);
        let mut current = self.current.lock_ok();
        let mut next = current.unwrap_or(Saved { x: 0, y: 0, width: 0, height: 0, maximized, fullscreen, on_top });
        if !maximized && !fullscreen {
            if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
                next.x = pos.x;
                next.y = pos.y;
                next.width = size.width;
                next.height = size.height;
            }
        }
        next.maximized = if fullscreen { self.max_before_fullscreen.load(Ordering::SeqCst) } else { maximized };
        next.fullscreen = fullscreen;
        next.on_top = on_top;
        if next.width == 0 || next.height == 0 {
            return;
        }
        *current = Some(next);
    }

    /// Captures and writes, at most about once a second while the window is moved or resized.
    pub fn capture_throttled(&self, window: &WebviewWindow) {
        self.capture(window);
        let mut last = self.last_write.lock_ok();
        if last.map(|t| t.elapsed() < Duration::from_millis(1200)).unwrap_or(false) {
            return;
        }
        *last = Some(Instant::now());
        drop(last);
        self.write();
    }

    pub fn capture_and_write(&self, window: &WebviewWindow) {
        self.capture(window);
        self.write();
    }

    pub fn write(&self) {
        let Some(saved) = self.saved() else { return };
        if let Ok(text) = serde_json::to_string_pretty(&saved) {
            let tmp = self.path.with_extension("json.tmp");
            if fs::write(&tmp, text).is_ok() {
                let _ = fs::rename(&tmp, &self.path);
            }
        }
    }

    /// Puts a freshly built (still hidden) window back where it was, if that place is
    /// still on a connected monitor. Returns whether a saved placement was used.
    pub fn restore(&self, window: &WebviewWindow) -> bool {
        let Some(saved) = self.saved() else { return false };
        if saved.width < 200 || saved.height < 200 || !on_a_monitor(window, &saved) {
            return false;
        }
        place(window, &saved);
        true
    }

    /// Once, when the window first shows: maximized / full screen / on top as it was
    /// last closed (after showing, so it fills the monitor restore() put it on).
    pub fn apply_mode(&self, window: &WebviewWindow) {
        if self.mode_applied.swap(true, Ordering::SeqCst) {
            return;
        }
        let Some(saved) = self.saved() else { return };
        if saved.on_top {
            let _ = window.set_always_on_top(true);
        }
        if saved.fullscreen {
            self.max_before_fullscreen.store(saved.maximized, Ordering::SeqCst);
            let _ = window.set_fullscreen(true);
        } else if saved.maximized {
            let _ = window.maximize();
        }
    }
}

/// First launch, with no saved placement: the window's usual size, or 90 % of the
/// monitor's work area when that is smaller, centred in the work area. Without this a
/// 1366×768 laptop, or a 1080p screen at 150 %, opened it larger than the screen.
pub fn place_first(window: &WebviewWindow, logical: (f64, f64), min_logical: (f64, f64)) {
    let monitor = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let area = monitor.work_area();
    let work = (area.position.x, area.position.y, area.size.width, area.size.height);
    place(window, &first_rect(work, monitor.scale_factor(), logical, min_logical));
}

/// The rectangle `place_first` uses, in physical pixels. `work` is the work area as
/// (x, y, width, height); sizes are logical and scaled by `scale`. The minimum size wins
/// over the 90 % cap, as the window can't be smaller than that anyway.
fn first_rect(work: (i32, i32, u32, u32), scale: f64, logical: (f64, f64), min_logical: (f64, f64)) -> Saved {
    let (wx, wy, ww, wh) = work;
    let fit = |want: f64, min: f64, avail: u32| {
        let cap = (f64::from(avail) * 0.9).floor();
        (want * scale).round().min(cap).max((min * scale).round()) as u32
    };
    let (width, height) = (fit(logical.0, min_logical.0, ww), fit(logical.1, min_logical.1, wh));
    let centre = |origin: i32, avail: u32, size: u32| origin + ((i64::from(avail) - i64::from(size)) / 2).max(0) as i32;
    Saved {
        x: centre(wx, ww, width),
        y: centre(wy, wh, height),
        width,
        height,
        maximized: false,
        fullscreen: false,
        on_top: false,
    }
}

/// Full screen from a maximized window leaves the page at the maximized height on
/// Windows (a black bar where the taskbar was), so it is un-maximized first and
/// maximized again when full screen ends.
pub fn enter_fullscreen(ws: Option<&WindowState>, window: &WebviewWindow) {
    let maximized = window.is_maximized().unwrap_or(false);
    if let Some(ws) = ws {
        ws.max_before_fullscreen.store(maximized, Ordering::SeqCst);
    }
    if maximized {
        let _ = window.unmaximize();
    }
    let _ = window.set_fullscreen(true);
}

pub fn exit_fullscreen(ws: Option<&WindowState>, window: &WebviewWindow) {
    let _ = window.set_fullscreen(false);
    if ws.map(|ws| ws.max_before_fullscreen.swap(false, Ordering::SeqCst)).unwrap_or(false) {
        let _ = window.maximize();
    }
}

/// Sets the exact outer rectangle. (tao's set_size adds a caption height to a
/// frameless window on Windows, so the size would grow on every launch.)
#[cfg(windows)]
fn place(window: &WebviewWindow, saved: &Saved) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            SetWindowPos(
                hwnd.0 as _,
                std::ptr::null_mut(),
                saved.x,
                saved.y,
                saved.width as i32,
                saved.height as i32,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(not(windows))]
fn place(window: &WebviewWindow, saved: &Saved) {
    let _ = window.set_position(tauri::PhysicalPosition::new(saved.x, saved.y));
    let _ = window.set_size(tauri::PhysicalSize::new(saved.width, saved.height));
}

/// The top strip of the saved window (where the title bar is) must overlap a
/// monitor enough to grab it; otherwise that monitor is gone and the window
/// opens in the default place instead.
fn on_a_monitor(window: &WebviewWindow, saved: &Saved) -> bool {
    let Ok(monitors) = window.available_monitors() else { return false };
    let (left, top, right, bottom) = (saved.x, saved.y, saved.x + saved.width as i32, saved.y + 48);
    monitors.iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        let (ml, mt, mr, mb) = (p.x, p.y, p.x + s.width as i32, p.y + s.height as i32);
        let w = right.min(mr) - left.max(ml);
        let h = bottom.min(mb) - top.max(mt);
        w >= 120 && h >= 24
    })
}

#[cfg(test)]
mod tests {
    use super::first_rect;

    #[test]
    fn first_window_fits_a_small_laptop_and_is_centred() {
        // 1366×768 at 100 %, taskbar 48 px: the work area is 1366×720.
        let r = first_rect((0, 0, 1366, 720), 1.0, (1680.0, 980.0), (720.0, 600.0));
        assert_eq!((r.width, r.height), (1229, 648));
        assert_eq!((r.x, r.y), (68, 36));
    }

    #[test]
    fn first_window_keeps_its_size_on_a_big_screen() {
        // 2560×1440 at 100 %: 1680×980 fits, centred.
        let r = first_rect((0, 0, 2560, 1392), 1.0, (1680.0, 980.0), (720.0, 600.0));
        assert_eq!((r.width, r.height, r.x, r.y), (1680, 980, 440, 206));
    }

    #[test]
    fn first_window_scales_with_the_display_and_respects_the_minimum() {
        // 1920×1080 at 150 % (1280×720 logical): capped at 90 % of the physical work area.
        let r = first_rect((0, 0, 1920, 1032), 1.5, (1680.0, 980.0), (720.0, 600.0));
        assert_eq!((r.width, r.height), (1728, 928));
        // A work area smaller than 800×667: the minimum size wins over the 90 % cap.
        let r = first_rect((100, 50, 800, 600), 1.0, (1680.0, 980.0), (720.0, 600.0));
        assert_eq!((r.width, r.height, r.x, r.y), (720, 600, 140, 50));
    }
}
