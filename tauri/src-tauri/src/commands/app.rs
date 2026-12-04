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

/// A line from the page for startup.log: an error, or with `kind: "trace"` a step the page
/// reached (the session-end save logs each one, so a stall shows where it stopped, C-01).
#[tauri::command]
pub fn renderer_log(app: Shared<'_>, message: String, kind: Option<String>) {
    let message: String = message.chars().filter(|c| !c.is_control()).take(2000).collect();
    match kind.as_deref() {
        Some("trace") => app.log(&format!("page: {message}")),
        _ => app.log(&format!("renderer error: {message}")),
    }
}

// ---------- Google Calendar side panel (read-only, separate from the tracker) ----------

// ---------- In-app updates (1.2) ----------

/// The updater for `endpoint` (an https address of a latest.json), or the one in
/// tauri.conf.json. Every update must be signed with the key whose public half is there.
fn updater(handle: &AppHandle, endpoint: Option<String>) -> Res<tauri_plugin_updater::Updater> {
    use tauri_plugin_updater::UpdaterExt;
    let mut builder = handle.updater_builder();
    if let Some(endpoint) = endpoint.map(|e| e.trim().to_string()).filter(|e| !e.is_empty()) {
        if !endpoint.starts_with("https://") {
            return Err("The update address must start with https://.".into());
        }
        let url = url::Url::parse(&endpoint).map_err(|e| format!("That update address isn’t valid: {e}"))?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    let exiting = handle.state::<Arc<App>>().inner().clone();
    builder
        // Windows runs the installer and ends Chronus straight away. Only now is closing
        // approved (the page saved before asking), and the log says why it ended, so the next
        // start doesn't report a crash. Approving any earlier left a failed download with
        // closing and sign-out unprotected (audit 2026-12-01 #2, D-01).
        .on_before_exit(move || {
            exiting.close_approved.store(true, Ordering::SeqCst);
            exiting.log(&format!("{} (installing an update)", crate::CLEAN_EXIT));
        })
        .build()
        .map_err(|e| e.to_string().into())
}

fn update_error(error: tauri_plugin_updater::Error) -> error::Error {
    let text = error.to_string();
    if text.contains("404") || text.to_lowercase().contains("not found") {
        "No update information at that address. If the releases are in a private GitHub repository, publish them somewhere public and set the address in Settings › About.".to_string().into()
    } else {
        format!("Couldn’t check for updates: {text}").into()
    }
}

/// Settings › About › Updates: whether a newer, signed Chronus is available.
#[tauri::command]
pub async fn app_update_check(handle: AppHandle, endpoint: Option<String>) -> Res<Value> {
    let current = handle.package_info().version.to_string();
    match updater(&handle, endpoint)?.check().await.map_err(update_error)? {
        Some(update) => Ok(json!({
            "available": true,
            "current": current,
            "version": update.version,
            "notes": update.body,
            "date": update.date.map(|d| d.to_string()),
        })),
        None => Ok(json!({ "available": false, "current": current })),
    }
}

/// Downloads the update, checks its signature and runs its installer, which ends Chronus.
/// The page has saved first (updates.js).
#[tauri::command]
pub async fn app_update_install(handle: AppHandle, app: Shared<'_>, endpoint: Option<String>) -> Res<bool> {
    let app = app.inner().clone();
    let Some(update) = updater(&handle, endpoint)?.check().await.map_err(update_error)? else { return Ok(false) };
    app.log(&format!("update: installing {} over {}", update.version, update.current_version));
    // Nothing is approved here: on Windows on_before_exit does it as the installer starts, so
    // a download or signature failure leaves Chronus exactly as it was.
    if let Err(error) = update.download_and_install(|_, _| {}, || {}).await {
        app.close_approved.store(false, Ordering::SeqCst);
        app.log(&format!("update: not installed: {error}"));
        return Err(format!("The update couldn’t be installed: {error}").into());
    }
    // Not Windows: the new version is in place; start it.
    app.close_approved.store(true, Ordering::SeqCst);
    handle.restart();
}

// ---------- Command line, PC sleep and reliability (1.2.1) ----------

/// The `--log` texts waiting for the page (command-line logging), taken once.
#[tauri::command]
pub fn cli_pending(app: Shared<'_>) -> Vec<String> {
    std::mem::take(&mut *app.cli_pending.lock_ok())
}

/// The page has something not on disk yet, or no longer has (audit 2026-12-03, E-02). With
/// nothing unsaved, a Windows shutdown doesn't wait for the page; if one is waiting already,
/// this is its answer. Async, so it runs while the main thread waits for the page.
#[tauri::command]
pub async fn page_unsaved(app: Shared<'_>, unsaved: bool) -> Res<()> {
    app.page_unsaved.store(unsaved, Ordering::SeqCst);
    if !unsaved {
        crate::session_end::final_save_done(&app);
    }
    Ok(())
}

/// Where the note being written is kept while its editor is open (E-02).
fn note_draft_path(app: &App) -> std::path::PathBuf {
    app.data_dir.join("note-draft.json")
}

/// The note being written, kept as it is typed so a shutdown, crash or power cut doesn't
/// lose it (E-02); the page puts it in at the next start. `None` removes it.
#[tauri::command]
pub async fn note_draft_keep(app: Shared<'_>, draft: Option<Value>) -> Res<()> {
    let path = note_draft_path(&app);
    blocking(move || match draft.filter(|d| !d.is_null()) {
        Some(draft) => {
            let bytes = serde_json::to_vec(&draft).map_err(|e| e.to_string())?;
            if bytes.len() > 1024 * 1024 {
                return Err("The note is too long to keep as a draft.".to_string().into());
            }
            crate::integrity::write_file_atomic(&path, &bytes).map_err(Into::into)
        }
        None => match fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string().into()),
            _ => Ok(()),
        },
    })
    .await
}

/// The note that was being written when Chronus last closed, or null.
#[tauri::command]
pub async fn note_draft_load(app: Shared<'_>) -> Res<Value> {
    let path = note_draft_path(&app);
    blocking(move || {
        Ok(fs::read(&path).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()).unwrap_or(Value::Null))
    })
    .await
}

/// The last stretch the PC slept or was off (three hours or more), taken once.
#[tauri::command]
pub fn power_last_gap(app: Shared<'_>) -> Value {
    app.last_gap.lock_ok().take().unwrap_or(Value::Null)
}

/// Settings › About › Reliability: the last runs and this week's syncs, from the logs.
#[tauri::command]
pub async fn app_reliability(app: Shared<'_>) -> Res<Value> {
    let dir = app.data_dir.clone();
    blocking(move || {
        let read = |name: &str| fs::read_to_string(dir.join(name)).unwrap_or_default();
        Ok(crate::reliability::summary(&read("startup.prev.log"), &read("startup.log"), &crate::time::now_iso(), 10))
    })
    .await
}

/// A button on a reminder: `id` goes back to the page when it's clicked.
#[derive(serde::Deserialize)]
pub struct ToastAction {
    id: String,
    label: String,
}

fn clip(text: &str, n: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(n).collect()
}

/// Reminders with buttons (1.2): a Windows notification whose buttons (up to three) log an
/// activity without opening Chronus. A button sends its id to the page as `notify:action`;
/// clicking the notification itself shows Chronus.
#[tauri::command]
pub async fn notify_actions(handle: AppHandle, title: String, body: String, actions: Vec<ToastAction>) -> Res<()> {
    #[cfg(windows)]
    {
        use tauri_winrt_notification::{Duration, Toast};
        // The same app id the notification plugin uses: Chronus's own once installed, so
        // Windows shows its name and icon; PowerShell's when run from a build folder.
        let dir = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_string_lossy().into_owned()));
        let from_build = dir.is_some_and(|d| d.ends_with("\\target\\debug") || d.ends_with("\\target\\release"));
        let app_id = if from_build { Toast::POWERSHELL_APP_ID.to_string() } else { handle.config().identifier.clone() };
        let target = handle.clone();
        // Built and shown on one thread: a toast can't move between threads.
        blocking(move || {
            let mut toast =
                Toast::new(&app_id).title(&clip(&title, 120)).text1(&clip(&body, 240)).duration(Duration::Long);
            for action in actions.iter().take(3) {
                toast = toast.add_button(&clip(&action.label, 40), &format!("action:{}", clip(&action.id, 300)));
            }
            toast = toast.on_activated(move |argument| {
                match argument.as_deref().and_then(|a| a.strip_prefix("action:")) {
                    Some(id) => {
                        let _ = target.emit_to("main", "notify:action", id.to_string());
                    }
                    None => {
                        if let Some(window) = main_window(&target) {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                }
                Ok(())
            });
            toast.show().map_err(|e| e.to_string().into())
        })
        .await
    }
    #[cfg(not(windows))]
    {
        let _ = (handle, title, body, actions);
        Err("Notifications with buttons need Windows.".into())
    }
}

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
