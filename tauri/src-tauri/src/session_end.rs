//! Windows sign-out, restart and shutdown (F-02).
//!
//! Chronus usually sits in the tray, so Windows ends it without the window-close path ever
//! running. The main window is subclassed to see `WM_QUERYENDSESSION` / `WM_ENDSESSION`:
//! the first asks the page to run its close handshake (drain pending saves, push to Drive or
//! the sync folder) without any dialogs, the second waits briefly for the page to answer
//! before Windows ends the process.

use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::App;

/// How long `WM_ENDSESSION` waits for the page. Windows shows its "apps are preventing
/// shutdown" screen after about five seconds, so this stays under that.
pub const SESSION_END_WAIT: Duration = Duration::from_millis(4500);

/// Logged instead of [`crate::CLEAN_EXIT`] when Windows ended the session before the page
/// reported back, so its last save or push may not have finished. The next launch reports
/// it (audit 2026-11-27, B-04). It must not contain `CLEAN_EXIT`.
pub(crate) const SESSION_END_UNANSWERED: &str = "exit: windows ended the session before the page finished saving";

static HANDLE: OnceLock<AppHandle> = OnceLock::new();

/// The last line logged as Windows ends the session: clean only if the page answered, or
/// was never asked.
pub(crate) fn session_end_line(asked: bool, answered: bool) -> String {
    if asked && !answered {
        SESSION_END_UNANSWERED.to_string()
    } else {
        format!("{} (windows session ending)", crate::CLEAN_EXIT)
    }
}

/// The page's final save for a session end reached the disk. That is what Windows is waiting
/// for, so it counts as the answer even if the page's own reply never arrives: on 2026-11-30
/// the page saved and its push failed within 171 ms, yet no reply came within 4.5 s (C-01).
pub(crate) fn final_save_done(app: &App) {
    if app.session_ending.load(Ordering::SeqCst) && !app.session_done.swap(true, Ordering::SeqCst) {
        app.log("session end: the page's final save is on disk");
    }
}

/// The page was asked to save for a session end and hasn't answered.
pub(crate) fn unanswered(app: &App) -> bool {
    app.session_ending.load(Ordering::SeqCst) && !app.session_done.load(Ordering::SeqCst)
}

/// Whether the page has to be asked to save as Windows ends the session: only when it has
/// said it has something unsaved (audit 2026-12-03, E-02). At the 2026-11-30, 12-01 and
/// 12-03 shutdowns the page never ran (not even its first step, which it logs at once), so
/// waiting for it achieved nothing and every shutdown was logged as unanswered. The page
/// reports as it goes instead: an edit is unsaved for the 180 ms before its save, and an open
/// note's text is on disk as a draft a moment after each pause in typing.
pub(crate) fn needs_page(app: &App) -> bool {
    app.page_ready.load(Ordering::SeqCst)
        && !app.close_approved.load(Ordering::SeqCst)
        && app.page_unsaved.load(Ordering::SeqCst)
}

/// Asks the page to save everything now, the way Quit does, but with no questions
/// (nobody is there to answer them). Returns false when there is nothing to ask.
pub fn begin(handle: &AppHandle, app: &Arc<App>, reason: &str) -> bool {
    if !needs_page(app) {
        if app.page_ready.load(Ordering::SeqCst) && !app.close_approved.load(Ordering::SeqCst) {
            app.log(&format!("{reason}: nothing unsaved, so the page isn't asked"));
        }
        return false;
    }
    if app.session_ending.swap(true, Ordering::SeqCst) {
        return true;
    }
    app.session_done.store(false, Ordering::SeqCst);
    app.log(&format!("{reason}: asking the page to save"));
    match crate::main_window(handle) {
        Some(window) => window.emit("app:prepare-close", serde_json::json!({ "sessionEnding": true })).is_ok(),
        None => false,
    }
}

/// Waits until the page reports back or `limit` passes, running `pump` in between so the
/// page's messages keep being delivered while the caller holds the main thread.
pub fn wait(app: &App, limit: Duration, mut pump: impl FnMut()) -> bool {
    let deadline = Instant::now() + limit;
    while !app.session_done.load(Ordering::SeqCst) {
        if Instant::now() >= deadline {
            return false;
        }
        pump();
        std::thread::sleep(Duration::from_millis(10));
    }
    true
}

/// True unless `event` was already seen in the last second.
fn first_in_a_while(event: &str) -> bool {
    use std::sync::Mutex;
    static LAST: Mutex<Option<(String, std::time::Instant)>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|p| p.into_inner());
    let now = std::time::Instant::now();
    let repeat =
        last.as_ref().is_some_and(|(seen, at)| seen == event && now.duration_since(*at) < Duration::from_secs(1));
    *last = Some((event.to_string(), now));
    !repeat
}

#[cfg(windows)]
pub fn install(handle: &AppHandle, window: &tauri::WebviewWindow) {
    use windows_sys::Win32::System::Power::RegisterSuspendResumeNotification;
    use windows_sys::Win32::UI::Shell::SetWindowSubclass;
    use windows_sys::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_WINDOW_HANDLE;
    let _ = HANDLE.set(handle.clone());
    if let Ok(hwnd) = window.hwnd() {
        // SAFETY: the window belongs to this thread and lives as long as the app.
        unsafe { SetWindowSubclass(hwnd.0 as _, Some(subclass_proc), 0xC0FE, 0) };
        // Modern Standby PCs only send WM_POWERBROADCAST suspend/resume to windows that
        // ask. Logged so a crash after waking can be told apart (audit 2026-11-21, H-01).
        // The registration lasts as long as the window.
        // SAFETY: a valid window handle and a documented flag.
        unsafe { RegisterSuspendResumeNotification(hwnd.0 as _, DEVICE_NOTIFY_WINDOW_HANDLE) };
    }
}

#[cfg(not(windows))]
pub fn install(handle: &AppHandle, _window: &tauri::WebviewWindow) {
    let _ = HANDLE.set(handle.clone());
}

#[cfg(windows)]
unsafe extern "system" fn subclass_proc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    msg: u32,
    wparam: usize,
    lparam: isize,
    _id: usize,
    _data: usize,
) -> isize {
    use windows_sys::Win32::System::Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy};
    use windows_sys::Win32::UI::Shell::DefSubclassProc;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, PeekMessageW, TranslateMessage, MSG, PBT_APMPOWERSTATUSCHANGE, PBT_APMRESUMEAUTOMATIC,
        PBT_APMRESUMESUSPEND, PBT_APMSUSPEND, PM_REMOVE, WM_ENDSESSION, WM_POWERBROADCAST, WM_QUERYENDSESSION,
    };

    if !matches!(msg, WM_QUERYENDSESSION | WM_ENDSESSION | WM_POWERBROADCAST) {
        return DefSubclassProc(hwnd, msg, wparam, lparam);
    }
    let state = HANDLE.get().and_then(|h| h.try_state::<Arc<App>>().map(|s| (h.clone(), s.inner().clone())));
    match (msg, state) {
        (WM_POWERBROADCAST, Some((_, app))) => {
            let what = match wparam as u32 {
                PBT_APMSUSPEND => Some("suspending"),
                PBT_APMRESUMEAUTOMATIC => Some("resumed"),
                PBT_APMRESUMESUSPEND => Some("resumed by the user"),
                PBT_APMPOWERSTATUSCHANGE => Some("power source or battery changed"),
                _ => None,
            };
            // Windows often sends the same event twice (once for the registration, once as the
            // broadcast to top-level windows): log it once (audit 2026-11-24, A-09).
            if let Some(what) = what.filter(|what| first_in_a_while(what)) {
                app.log(&format!("power: {what}"));
            }
            // Sleep from PC sleep (1.2.1): the stretch between suspend and resume.
            {
                use std::sync::Mutex;
                static SUSPENDED_AT: Mutex<Option<String>> = Mutex::new(None);
                let mut suspended = SUSPENDED_AT.lock().unwrap_or_else(|p| p.into_inner());
                match wparam as u32 {
                    PBT_APMSUSPEND => *suspended = Some(crate::time::now_iso()),
                    PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND => {
                        if let Some(from) = suspended.take() {
                            app.note_gap(HANDLE.get(), from, crate::time::now_iso(), "sleep");
                        }
                    }
                    _ => {}
                }
            }
            DefSubclassProc(hwnd, msg, wparam, lparam)
        }
        (WM_QUERYENDSESSION, Some((handle, app))) => {
            if begin(&handle, &app, "windows session ending") {
                let reason: Vec<u16> = "Saving your time log…".encode_utf16().chain(std::iter::once(0)).collect();
                ShutdownBlockReasonCreate(hwnd, reason.as_ptr());
            }
            1 // never refuse a sign-out or shutdown
        }
        (WM_ENDSESSION, Some((_, app))) => {
            let asked = wparam != 0 && app.session_ending.load(Ordering::SeqCst);
            let mut answered = true;
            if asked {
                let started = Instant::now();
                let saved = wait(&app, SESSION_END_WAIT, || {
                    let mut message: MSG = std::mem::zeroed();
                    while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                        TranslateMessage(&message);
                        DispatchMessageW(&message);
                    }
                });
                app.log(&format!(
                    "windows session ending: page {} after {} ms",
                    if saved { "answered" } else { "did not answer" },
                    started.elapsed().as_millis()
                ));
                answered = saved;
            }
            if wparam != 0 {
                // Windows ends the process after this returns (RunEvent::Exit may follow).
                app.log(&session_end_line(asked, answered));
            } else {
                // Sign-out was cancelled: Chronus carries on as before.
                app.session_ending.store(false, Ordering::SeqCst);
                app.session_done.store(false, Ordering::SeqCst);
            }
            ShutdownBlockReasonDestroy(hwnd);
            0
        }
        _ => DefSubclassProc(hwnd, msg, wparam, lparam),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_repeated_power_event_is_logged_once() {
        assert!(super::first_in_a_while("test: resumed"));
        assert!(!super::first_in_a_while("test: resumed"), "the duplicate within a second");
        assert!(super::first_in_a_while("test: suspending"), "another event");
        assert!(super::first_in_a_while("test: resumed"), "after another event, it counts again");
    }

    use super::*;

    #[test]
    fn wait_returns_as_soon_as_the_page_answers() {
        let app = App::for_tests();
        let mut pumped = 0;
        let answered = wait(&app, Duration::from_secs(5), || {
            pumped += 1;
            if pumped == 3 {
                app.session_done.store(true, Ordering::SeqCst);
            }
        });
        assert!(answered);
        assert_eq!(pumped, 3);
    }

    #[test]
    fn wait_gives_up_after_the_limit() {
        let app = App::for_tests();
        let started = Instant::now();
        assert!(!wait(&app, Duration::from_millis(60), || {}));
        assert!(started.elapsed() >= Duration::from_millis(60));
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn the_page_is_asked_only_when_it_has_something_unsaved() {
        // E-02: everything on disk, so Windows doesn't wait and the exit is clean.
        let app = App::for_tests();
        app.page_ready.store(true, Ordering::SeqCst);
        assert!(!needs_page(&app));
        app.page_unsaved.store(true, Ordering::SeqCst);
        assert!(needs_page(&app));
        app.close_approved.store(true, Ordering::SeqCst);
        assert!(!needs_page(&app), "already closing: the close handshake saved");
        assert_eq!(session_end_line(false, true), format!("{} (windows session ending)", crate::CLEAN_EXIT));
    }

    #[test]
    fn the_final_save_answers_for_the_page() {
        // C-01: the page's reply may never arrive; its final save reaching the disk is enough.
        let app = App::for_tests();
        final_save_done(&app);
        assert!(!app.session_done.load(Ordering::SeqCst), "no session end: nothing to answer");
        app.session_ending.store(true, Ordering::SeqCst);
        assert!(unanswered(&app));
        final_save_done(&app);
        assert!(app.session_done.load(Ordering::SeqCst));
        assert!(!unanswered(&app));
        assert_eq!(
            session_end_line(true, !unanswered(&app)),
            format!("{} (windows session ending)", crate::CLEAN_EXIT)
        );
    }
}
