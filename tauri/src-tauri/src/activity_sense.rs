//! Active-app suggestions (Settings › Beta). While on, every 20 seconds of
//! active use (no input for 2 minutes counts as away) records which app is in
//! front and its window title, per half-hour. The page turns that into "you were
//! in Code.exe → Work" suggestions for empty past cells; nothing is logged unless
//! the person accepts.
//!
//! Stays on this computer: `app-activity.dat` in the data folder, encrypted with
//! DPAPI, never synced, never part of the tracker, kept for 21 days.

use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const SAMPLE_EVERY: Duration = Duration::from_secs(20);
const SAVE_EVERY: Duration = Duration::from_secs(5 * 60);
const IDLE_LIMIT_SECS: u64 = 120;
const KEEP_DAYS: i64 = 21;
const PER_SLOT: usize = 12;

/// date -> slot (0..48) -> "app\u{1f}title" -> seconds
type Store = BTreeMap<String, BTreeMap<u8, BTreeMap<String, u32>>>;

pub struct Sense {
    path: PathBuf,
    enabled: AtomicBool,
    store: Mutex<Store>,
    dirty: AtomicBool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Foreground {
    pub app: String,
    pub title: String,
}

#[cfg(windows)]
fn foreground() -> Option<Foreground> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId};
    // SAFETY: plain Win32 queries with buffers that outlive each call; the process handle is closed.
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut title = [0u16; 512];
        let len = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32).max(0) as usize;
        let title = String::from_utf16_lossy(&title[..len]);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut app = String::new();
        if pid != 0 {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !process.is_null() {
                let mut buffer = [0u16; 1024];
                let mut size = buffer.len() as u32;
                if QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut size) != 0 {
                    let full = String::from_utf16_lossy(&buffer[..size as usize]);
                    app = std::path::Path::new(&full)
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                }
                CloseHandle(process);
            }
        }
        if app.is_empty() && title.is_empty() {
            return None;
        }
        Some(Foreground { app, title })
    }
}

#[cfg(not(windows))]
fn foreground() -> Option<Foreground> {
    None
}

#[cfg(windows)]
fn idle_secs() -> u64 {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    // SAFETY: a correctly sized struct for the call.
    unsafe {
        if GetLastInputInfo(&mut info) != 0 {
            return (GetTickCount().wrapping_sub(info.dwTime) / 1000) as u64;
        }
    }
    0
}

#[cfg(not(windows))]
fn idle_secs() -> u64 {
    0
}

/// Window titles are trimmed and stripped of the "● " unsaved marker editors add.
pub fn clean_title(title: &str) -> String {
    let t = title.trim().trim_start_matches(['●', '•', '*']).trim();
    t.chars().take(90).collect()
}

impl Sense {
    pub fn start(data_dir: PathBuf, isolated: bool) -> Arc<Sense> {
        let path = data_dir.join("app-activity.dat");
        let store = Self::read(&path).unwrap_or_default();
        let sense = Arc::new(Sense {
            path,
            enabled: AtomicBool::new(false),
            store: Mutex::new(store),
            dirty: AtomicBool::new(false),
        });
        // Test profiles never watch the real desktop.
        if !isolated {
            let worker = sense.clone();
            std::thread::spawn(move || {
                let mut last_save = Instant::now();
                loop {
                    std::thread::sleep(SAMPLE_EVERY);
                    if worker.enabled.load(Ordering::Relaxed) && idle_secs() < IDLE_LIMIT_SECS {
                        if let Some(fg) = foreground() {
                            worker.record(chrono::Local::now().naive_local(), &fg, SAMPLE_EVERY.as_secs() as u32);
                        }
                    }
                    if worker.dirty.load(Ordering::Relaxed) && last_save.elapsed() >= SAVE_EVERY {
                        worker.save();
                        last_save = Instant::now();
                    }
                }
            });
        }
        sense
    }

    fn read(path: &PathBuf) -> Option<Store> {
        let bytes = std::fs::read(path).ok()?;
        let plain = crate::platform::decrypt_bytes(&bytes).ok()?;
        let value: Value = serde_json::from_slice(&plain).ok()?;
        let mut store = Store::new();
        for (date, slots) in value.as_object()? {
            let mut day = BTreeMap::new();
            for (slot, apps) in slots.as_object().into_iter().flatten() {
                let Ok(slot) = slot.parse::<u8>() else { continue };
                let apps: BTreeMap<String, u32> = apps
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter_map(|(k, v)| v.as_u64().map(|s| (k.clone(), s as u32)))
                    .collect();
                day.insert(slot, apps);
            }
            store.insert(date.clone(), day);
        }
        Some(store)
    }

    fn save(&self) {
        let value = {
            let mut store = self.store.lock().unwrap();
            let cutoff =
                (chrono::Local::now().date_naive() - chrono::Duration::days(KEEP_DAYS)).format("%Y-%m-%d").to_string();
            store.retain(|date, _| *date >= cutoff);
            Self::to_value(&store, None, None)
        };
        if let Ok(sealed) = crate::platform::encrypt_bytes(&serde_json::to_vec(&value).unwrap_or_default()) {
            if crate::integrity::write_file_atomic(&self.path, &sealed).is_ok() {
                self.dirty.store(false, Ordering::Relaxed);
            }
        }
    }

    fn to_value(store: &Store, from: Option<&str>, to: Option<&str>) -> Value {
        let mut out = Map::new();
        for (date, slots) in store {
            if from.is_some_and(|f| date.as_str() < f) || to.is_some_and(|t| date.as_str() > t) {
                continue;
            }
            let day: Map<String, Value> = slots.iter().map(|(slot, apps)| (slot.to_string(), json!(apps))).collect();
            out.insert(date.clone(), Value::Object(day));
        }
        Value::Object(out)
    }

    pub fn record(&self, at: chrono::NaiveDateTime, fg: &Foreground, seconds: u32) {
        use chrono::Timelike;
        let date = at.format("%Y-%m-%d").to_string();
        let slot = (at.hour() * 2 + at.minute() / 30) as u8;
        let key = format!("{}\u{1f}{}", fg.app, clean_title(&fg.title));
        let mut store = self.store.lock().unwrap();
        let apps = store.entry(date).or_default().entry(slot).or_default();
        *apps.entry(key).or_insert(0) += seconds;
        if apps.len() > PER_SLOT {
            // Keep the apps used most in this half-hour.
            let smallest = apps.iter().min_by_key(|(_, s)| **s).map(|(k, _)| k.clone());
            if let Some(k) = smallest {
                apps.remove(&k);
            }
        }
        self.dirty.store(true, Ordering::Relaxed);
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Relaxed);
        if !enabled && self.dirty.load(Ordering::Relaxed) {
            self.save();
        }
    }

    /// { "YYYY-MM-DD": { "28": [{ app, title, seconds }, …] } } between two dates, most used first.
    pub fn between(&self, from: &str, to: &str) -> Value {
        let store = self.store.lock().unwrap();
        let mut out = Map::new();
        for (date, slots) in store.range(from.to_string()..=to.to_string()) {
            let mut day = Map::new();
            for (slot, apps) in slots {
                let mut list: Vec<(&String, &u32)> = apps.iter().collect();
                list.sort_by(|a, b| b.1.cmp(a.1));
                let items: Vec<Value> = list
                    .into_iter()
                    .map(|(k, s)| {
                        let (app, title) = k.split_once('\u{1f}').unwrap_or((k.as_str(), ""));
                        json!({ "app": app, "title": title, "seconds": s })
                    })
                    .collect();
                day.insert(slot.to_string(), Value::Array(items));
            }
            out.insert(date.clone(), Value::Object(day));
        }
        Value::Object(out)
    }

    pub fn clear(&self) -> Result<(), String> {
        self.store.lock().unwrap().clear();
        self.dirty.store(false, Ordering::Relaxed);
        match std::fs::remove_file(&self.path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

impl Drop for Sense {
    fn drop(&mut self) {
        if self.dirty.load(Ordering::Relaxed) {
            self.save();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_by_half_hour_and_keeps_the_most_used() {
        let dir = tempfile::tempdir().unwrap();
        let sense = Sense::start(dir.path().to_path_buf(), true);
        let at = chrono::NaiveDate::from_ymd_opt(2026, 11, 7).unwrap().and_hms_opt(14, 40, 0).unwrap();
        let code = Foreground { app: "Code.exe".into(), title: "● app.js - chronus".into() };
        for _ in 0..5 {
            sense.record(at, &code, 20);
        }
        sense.record(at, &Foreground { app: "chrome.exe".into(), title: "Gmail".into() }, 20);
        let got = sense.between("2026-11-07", "2026-11-07");
        let slot = &got["2026-11-07"]["29"];
        assert_eq!(slot[0]["app"], "Code.exe");
        assert_eq!(slot[0]["title"], "app.js - chronus");
        assert_eq!(slot[0]["seconds"], 100);
        assert_eq!(slot[1]["app"], "chrome.exe");
        assert!(got.get("2026-11-06").is_none());
    }
}
