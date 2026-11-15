//! Chronus desktop backend: the Tauri commands behind the page in `tauri/ui`.
//!
//! The tracker itself lives in [`repository`] (atomic, verified saves and
//! recovery points) and [`integrity`] (validation and the load window). This
//! module wires those, the optional integrations and the window to the page.
//!
//! Every command runs off the UI thread. The Electron version this replaced did
//! all tracker I/O synchronously; on Windows that held up keyboard input to the
//! window, so typing in a cell could freeze for up to a second while a save or
//! a recovery-folder scan ran.

pub mod activity_sense;
pub mod drive;
pub mod folder_sync;
pub mod gcal;
pub mod integrity;
pub mod jsjson;
pub mod macrotrack;
pub mod merge;
pub mod platform;
pub mod repository;
pub mod session_end;
pub mod snap_layouts;
pub mod things;
pub mod tray;
pub mod window_state;

use integrity::{compare_payloads, days_before, fill_missing_days, trim_days_before, validate_payload, CURRENT_SCHEMA};
use platform::Kind;
use repository::{Repository, SaveOptions};
use serde_json::{json, Value};
use std::fs;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const INITIAL_DATA: &str = include_str!("../../ui/data/initial-data.json");

pub struct App {
    data_dir: PathBuf,
    isolated: bool,
    repo: Arc<Mutex<Repository>>,
    // Bumped whenever the stored tracker is replaced from outside the page (a
    // Drive pull). A save based on an older generation is refused.
    generation: AtomicU64,
    drive: OnceLock<Arc<drive::DriveSync>>,
    close_approved: AtomicBool,
    close_pending: AtomicBool,
    /// Set by Quit (tray, File menu, `--quit`): the next close quits instead of
    /// hiding the window to the tray.
    quit_requested: AtomicBool,
    /// The tray icon exists. Without it, closing the window quits (a hidden window
    /// with no tray icon could only be found again by launching Chronus).
    tray_ok: AtomicBool,
    /// When the page was last asked to save before closing (ms since the epoch).
    close_asked_at: std::sync::atomic::AtomicU64,
    page_ready: AtomicBool,
    /// Windows is signing out or shutting down and the page was asked to save (F-02).
    session_ending: AtomicBool,
    /// The page answered that request.
    session_done: AtomicBool,
    log_path: PathBuf,
}

impl App {
    #[cfg(test)]
    fn for_tests() -> App {
        let dir = std::env::temp_dir().join(format!("chronus-app-test-{}", uuid::Uuid::new_v4()));
        App {
            data_dir: dir.clone(),
            isolated: true,
            repo: Arc::new(Mutex::new(Repository::new(
                dir.join("time-tracker.json"),
                dir.join("backups"),
                "test".into(),
            ))),
            generation: AtomicU64::new(0),
            drive: OnceLock::new(),
            close_approved: AtomicBool::new(false),
            close_pending: AtomicBool::new(false),
            quit_requested: AtomicBool::new(false),
            tray_ok: AtomicBool::new(false),
            close_asked_at: AtomicU64::new(0),
            page_ready: AtomicBool::new(false),
            session_ending: AtomicBool::new(false),
            session_done: AtomicBool::new(false),
            log_path: dir.join("startup.log"),
        }
    }

    fn log(&self, message: &str) {
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&self.log_path) {
            let _ = writeln!(file, "{} {message}", integrity::now_iso());
        }
    }
    fn store_path(&self) -> PathBuf {
        self.data_dir.join("time-tracker.json")
    }
    fn backups_path(&self) -> PathBuf {
        self.data_dir.join("backups")
    }
    fn drive(&self) -> Arc<drive::DriveSync> {
        self.drive.get().expect("drive sync is created at startup").clone()
    }
}

type Shared<'a> = tauri::State<'a, Arc<App>>;
type Res<T> = Result<T, String>;

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn hwnd(window: Option<&WebviewWindow>) -> isize {
    #[cfg(windows)]
    {
        window.and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize).unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        0
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Today's date where the person is, for export file names.
fn today_local() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn initial_payload() -> Res<Value> {
    let payload: Value = serde_json::from_str(INITIAL_DATA).map_err(|e| e.to_string())?;
    let validation = validate_payload(&payload);
    if !validation.valid {
        return Err(format!("The bundled starter tracker is invalid: {}", validation.errors.join(" ")));
    }
    Ok(payload)
}

// ---------- store ----------

#[tauri::command]
async fn store_load(app: Shared<'_>) -> Res<Option<Value>> {
    let repo = app.repo.clone();
    blocking(move || Ok(repo.lock().unwrap().load()?.map(|payload| trim_days_before(&payload, &load_from_today()))))
        .await
}

fn load_from_today() -> String {
    integrity::load_from(chrono::Local::now().date_naive())
}

#[tauri::command]
async fn store_load_state(app: Shared<'_>) -> Res<Value> {
    let app = app.inner().clone();
    // Read under the repository lock, so the payload and its generation always belong together.
    blocking(move || {
        let mut repo = app.repo.lock().unwrap();
        let generation = app.generation.load(Ordering::SeqCst);
        let history_from = load_from_today();
        let payload = repo.load()?.map(|payload| trim_days_before(&payload, &history_from));
        Ok(json!({ "payload": payload, "generation": generation, "historyFrom": history_from }))
    })
    .await
}

/// The stored days before `before` (the `historyFrom` the page was loaded with),
/// with the generation they belong to. The page adds them once it has opened.
#[tauri::command]
async fn store_load_history(app: Shared<'_>, before: String) -> Res<Value> {
    let app = app.inner().clone();
    blocking(move || {
        let mut repo = app.repo.lock().unwrap();
        let generation = app.generation.load(Ordering::SeqCst);
        let days = repo.load()?.map(|payload| days_before(&payload, &before)).unwrap_or_default();
        Ok(json!({ "days": days, "generation": generation }))
    })
    .await
}

#[tauri::command]
async fn store_load_initial() -> Res<Value> {
    initial_payload()
}

#[tauri::command]
async fn store_save(handle: AppHandle, app: Shared<'_>, payload: Value, metadata: Option<Value>) -> Res<Value> {
    let app = app.inner().clone();
    blocking(move || save_payload(&handle, &app, payload, metadata.unwrap_or(Value::Null))).await
}

/// The everyday save path. The page sends the tracker as UTF-8 JSON bytes (one
/// JSON.stringify, no copy of the object) and the metadata in a header; the
/// bytes are parsed here, off the UI thread, then saved exactly like store_save.
#[tauri::command]
async fn store_save_raw(handle: AppHandle, app: Shared<'_>, request: tauri::ipc::Request<'_>) -> Res<Value> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected the tracker as raw JSON bytes.".into());
    };
    let bytes = bytes.clone();
    let metadata = request
        .headers()
        .get("x-chrono-metadata")
        .and_then(|value| value.to_str().ok())
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .unwrap_or(Value::Null);
    let app = app.inner().clone();
    blocking(move || {
        let payload: Value = serde_json::from_slice(&bytes)
            .map_err(|error| format!("Refusing to save unreadable tracker data: {error}"))?;
        save_payload(&handle, &app, payload, metadata)
    })
    .await
}

/// Until the page has loaded the older days it holds only recent ones; this adds
/// the stored days it doesn't hold, so a save, export or recovery point always has
/// the whole history.
fn with_stored_history(repo: &Mutex<Repository>, mut payload: Value) -> Res<Value> {
    if let Some(stored) = repo.lock().unwrap().stored()? {
        fill_missing_days(stored, &mut payload);
    }
    Ok(payload)
}

/// "\n\nSleep −12 h, Golf +12 h": the activities a large edit moves time between.
fn activity_moves(before: &Value, after: &Value) -> String {
    let diff = integrity::describe_changes(before, after);
    let list: Vec<String> = diff["activities"]
        .as_array()
        .into_iter()
        .flatten()
        .take(6)
        .map(|a| {
            let delta = a["delta"].as_i64().unwrap_or(0) as f64 / 2.0;
            format!(
                "{} {}{} h",
                a["name"].as_str().unwrap_or("?"),
                if delta > 0.0 { "+" } else { "−" },
                jsjson::float_to_string(delta.abs())
            )
        })
        .collect();
    if list.is_empty() {
        String::new()
    } else {
        format!("\n\n{}", list.join(", "))
    }
}

fn save_payload(handle: &AppHandle, app: &Arc<App>, payload: Value, metadata: Value) -> Res<Value> {
    {
        // An import is a whole tracker and replaces the history too.
        let import = metadata.get("source").and_then(Value::as_str) == Some("import");
        let mut payload = payload;
        // One look at the stored tracker (by reference, no copy) fills in the days the
        // page doesn't hold and measures the change.
        let changes = {
            let mut repo = app.repo.lock().unwrap();
            let current = repo.stored()?;
            if let (false, Some(stored)) = (import, current) {
                fill_missing_days(stored, &mut payload);
            }
            current.map(|current| {
                let schema_of = |p: &Value| match p.get("schemaVersion") {
                    Some(v) if jsjson::truthy(Some(v)) => jsjson::to_number(Some(v)),
                    _ => 1.0,
                };
                let upgrade =
                    schema_of(current) < CURRENT_SCHEMA as f64 && schema_of(&payload) >= CURRENT_SCHEMA as f64;
                let comparison = compare_payloads(current, &payload);
                // For the confirmation: which activities gain or lose time, in hours.
                let moves =
                    if comparison.requires_confirmation { activity_moves(current, &payload) } else { String::new() };
                (comparison, upgrade, moves)
            })
        };
        let validation = validate_payload(&payload);
        if !validation.valid {
            return Err(format!("Refusing to save invalid tracker data: {}", validation.errors.join(" ")));
        }
        if let Some(generation) = metadata.get("generation").and_then(Value::as_u64) {
            if generation != app.generation.load(Ordering::SeqCst) {
                return Ok(
                    json!({ "cancelled": true, "stale": true, "message": "Chronus loaded newer data from Google Drive, so that edit was not applied." }),
                );
            }
        }
        let source = match metadata.get("source").and_then(Value::as_str) {
            Some("import") => "import",
            _ => "save",
        };
        let (comparison, schema_upgrade, moves) = match &changes {
            Some((c, upgrade, moves)) => (Some(c), *upgrade, moves.as_str()),
            None => (None, false, ""),
        };
        if source == "save" && comparison.is_some_and(|c| c.requires_confirmation) {
            let window = main_window(handle);
            let detail = format!(
                "{}{}\n\nChronus will create a protected recovery point before saving. Continue?",
                comparison.unwrap().warnings.join("\n"),
                moves
            );
            let response = platform::message_box(
                hwnd(window.as_ref()),
                Kind::Warning,
                "Confirm large tracker change",
                "This edit affects an unusually large amount of tracker data.",
                &detail,
                &["Save this edit", "Cancel edit"],
                1,
                1,
            );
            if response != 0 {
                return Ok(
                    json!({ "cancelled": true, "message": "Large edit canceled. Your saved tracker was reloaded." }),
                );
            }
        }
        let protect = source == "import"
            || schema_upgrade
            || comparison.is_some_and(|c| {
                c.requires_confirmation || c.category_changes || c.changed_values > 1 || c.affected_dates > 1
            });
        let reason = if source == "import" {
            "import"
        } else if schema_upgrade {
            "schema-7-upgrade"
        } else if comparison.is_some_and(|c| c.requires_confirmation) {
            "confirmed-large-edit"
        } else if comparison.is_some_and(|c| c.category_changes) {
            "activity-definition-change"
        } else if protect {
            "bulk-edit"
        } else {
            "save"
        };
        let mut repo = app.repo.lock().unwrap();
        // Checked again under the lock that the write itself holds: a Drive pull
        // (or a restore) may have replaced the tracker while this save waited,
        // or while the confirmation dialog above was open.
        if let Some(generation) = metadata.get("generation").and_then(Value::as_u64) {
            if generation != app.generation.load(Ordering::SeqCst) {
                return Ok(
                    json!({ "cancelled": true, "stale": true, "message": "Chronus loaded newer data from Google Drive, so that edit was not applied." }),
                );
            }
        }
        let started = std::time::Instant::now();
        let result = repo.save(&payload, SaveOptions { reason, protected_snapshot: protect });
        if std::env::var("CHRONO_TRACE_MAIN_THREAD").as_deref() == Ok("1") {
            app.log(&format!("save {reason} took {} ms", started.elapsed().as_millis()));
        }
        result
    }
}

// ---------- recovery ----------

#[tauri::command]
async fn recovery_list(app: Shared<'_>) -> Res<Vec<Value>> {
    let repo = app.repo.clone();
    // Settings shows the newest 25; only those are verified when the list opens.
    blocking(move || Ok(repo.lock().unwrap().list_revisions(25))).await
}

#[tauri::command]
async fn recovery_create(app: Shared<'_>, payload: Option<Value>) -> Res<Option<Value>> {
    let repo = app.repo.clone();
    blocking(move || {
        let mut repo = repo.lock().unwrap();
        if !repo.exists() {
            let initial = match payload.filter(|p| !p.is_null()) {
                Some(p) => p,
                None => initial_payload()?,
            };
            repo.save(&initial, SaveOptions { reason: "manual-initial-checkpoint", protected_snapshot: true })?;
        }
        repo.create_snapshot("manual", true)
    })
    .await
}

/// Keeps edits the page couldn't save (e.g. made while Drive replaced the
/// tracker) as a protected recovery point. The stored tracker is not changed.
#[tauri::command]
async fn recovery_keep_unsaved(app: Shared<'_>, payload: Value) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let payload = with_stored_history(&repo, payload)?;
        let validation = validate_payload(&payload);
        if !validation.valid {
            return Err(format!("Those edits can't be kept: {}", validation.errors.join(" ")));
        }
        repo.lock().unwrap().snapshot_payload(&payload, "unsaved-edit-during-sync")
    })
    .await
}

#[tauri::command]
async fn recovery_restore(app: Shared<'_>, revision_id: String) -> Res<Value> {
    let app = app.inner().clone();
    blocking(move || {
        let mut repo = app.repo.lock().unwrap();
        // The whole restored tracker goes to the page, older days included.
        let mut restored = repo.restore(&revision_id)?;
        // A restore replaces the tracker too: saves queued against the old data are refused.
        // The page adopts the new generation with the restored payload, so its next edit saves.
        let generation = app.generation.fetch_add(1, Ordering::SeqCst) + 1;
        restored["generation"] = json!(generation);
        Ok(restored)
    })
    .await
}

/// Settings › Backups: how many recovery points there are and their total size.
#[tauri::command]
async fn recovery_stats(app: Shared<'_>) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let (count, bytes) = repo.lock().unwrap().backup_stats();
        Ok(json!({ "count": count, "bytes": bytes }))
    })
    .await
}

/// Settings › Backups › Clean Up Now: prunes everything the retention rules allow.
#[tauri::command]
async fn recovery_cleanup(app: Shared<'_>) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let mut repo = repo.lock().unwrap();
        let removed = repo.clean_up(now);
        let (count, bytes) = repo.backup_stats();
        Ok(json!({ "removed": removed, "count": count, "bytes": bytes }))
    })
    .await
}

#[tauri::command]
async fn recovery_protect(app: Shared<'_>, revision_id: String, is_protected: bool) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || repo.lock().unwrap().set_protected(&revision_id, is_protected)).await
}

#[tauri::command]
async fn recovery_export_revision(handle: AppHandle, app: Shared<'_>, revision_id: String) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Export recovery point")
            .set_file_name(format!("chronus-recovery-{}.json", today_local()))
            .add_filter("Chronus tracker backup", &["json"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(json!({ "canceled": true })) };
        repo.lock().unwrap().export_revision(&revision_id, &path)?;
        Ok(json!({ "canceled": false, "filePath": path.to_string_lossy() }))
    })
    .await
}

#[tauri::command]
async fn recovery_open_folder(app: Shared<'_>) -> Res<String> {
    let path = app.backups_path();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    // shell.openPath resolves to "" on success or an error message.
    Ok(platform::open_path(&path).err().unwrap_or_default())
}

#[tauri::command]
async fn recovery_data_path(app: Shared<'_>) -> Res<String> {
    Ok(app.store_path().to_string_lossy().into_owned())
}

#[tauri::command]
fn app_version(handle: AppHandle) -> String {
    handle.package_info().version.to_string()
}

/// Settings › About: version, build date and where things are kept.
#[tauri::command]
fn app_info(handle: AppHandle, app: Shared<'_>) -> Value {
    json!({
        "version": handle.package_info().version.to_string(),
        "buildDate": env!("CHRONO_BUILD_DATE"),
        "dataDir": app.data_dir.to_string_lossy(),
        "exe": std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        "startupLog": fs::read_to_string(app.data_dir.join("startup.log")).unwrap_or_default(),
    })
}

#[tauri::command]
async fn app_open_data_folder(app: Shared<'_>) -> Res<String> {
    Ok(platform::open_path(&app.data_dir).err().unwrap_or_default())
}

// ---------- files ----------

#[tauri::command]
async fn file_export(handle: AppHandle, app: Shared<'_>, payload: Value) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let payload = with_stored_history(&repo, payload)?;
        let validation = validate_payload(&payload);
        if !validation.valid {
            return Err(format!("Cannot export invalid tracker data: {}", validation.errors.join(" ")));
        }
        let mut dialog = rfd::FileDialog::new()
            .set_title("Export time tracker backup")
            .set_file_name(format!("time-tracker-{}.json", today_local()))
            .add_filter("Time Tracker backup", &["json"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(json!({ "canceled": true })) };
        integrity::atomic_write_verified(&path, &payload)?;
        Ok(json!({ "canceled": false, "filePath": path.to_string_lossy() }))
    })
    .await
}

#[tauri::command]
async fn file_import(handle: AppHandle) -> Res<Value> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Restore time tracker backup").add_filter("Time Tracker backup", &["json"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.pick_file() else { return Ok(json!({ "canceled": true })) };
        let imported = integrity::parse_file(&path)?;
        Ok(json!({ "canceled": false, "filePath": path.to_string_lossy(), "payload": imported.payload, "validation": imported.validation }))
    })
    .await
}

// ---------- clipboard ----------

#[tauri::command]
async fn clipboard_read() -> Res<String> {
    blocking(|| Ok(arboard::Clipboard::new().and_then(|mut c| c.get_text()).unwrap_or_default())).await
}

#[tauri::command]
async fn clipboard_write(text: String) -> Res<bool> {
    blocking(move || {
        arboard::Clipboard::new().and_then(|mut c| c.set_text(text)).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
}

// ---------- window ----------

fn send_window_state(window: &tauri::Window) {
    let state = json!({
        "focused": window.is_focused().unwrap_or(true),
        "maximized": window.is_maximized().unwrap_or(false),
        "fullscreen": window.is_fullscreen().unwrap_or(false),
        "onTop": window.is_always_on_top().unwrap_or(false),
    });
    let _ = window.emit("window:state", state);
}

#[tauri::command]
fn window_control(window: WebviewWindow, action: String) {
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

fn background_for(theme: tauri::Theme) -> tauri::window::Color {
    match theme {
        tauri::Theme::Dark => tauri::window::Color(0x1c, 0x1d, 0x1f, 0xff),
        _ => tauri::window::Color(0xff, 0xff, 0xff, 0xff),
    }
}

/// Appearance preference from Settings: 'system', 'light' or 'dark'.
#[tauri::command]
fn app_set_appearance(window: WebviewWindow, value: String) -> String {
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

#[tauri::command]
fn app_ready(window: WebviewWindow, app: Shared<'_>) {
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
fn renderer_log(app: Shared<'_>, message: String) {
    let message: String = message.chars().take(2000).collect();
    app.log(&format!("renderer error: {message}"));
}

// ---------- Google Calendar side panel (read-only, separate from the tracker) ----------

type CalState<'a> = tauri::State<'a, Arc<gcal::GCal>>;

async fn cal_blocking<T: Send + 'static>(
    c: &CalState<'_>,
    f: impl FnOnce(&gcal::GCal) -> gcal::Res<T> + Send + 'static,
) -> gcal::Res<T> {
    let c = Arc::clone(c.inner());
    tauri::async_runtime::spawn_blocking(move || f(&c))
        .await
        .unwrap_or_else(|e| Err(json!({ "code": "storage", "message": format!("internal error: {e}") })))
}

#[tauri::command]
async fn gcal_status(cal: CalState<'_>) -> gcal::Res<gcal::CalStatus> {
    cal_blocking(&cal, |c| Ok(c.status())).await
}

#[tauri::command]
async fn gcal_set_client(cal: CalState<'_>, client_id: String, client_secret: String) -> gcal::Res<gcal::CalStatus> {
    cal_blocking(&cal, move |c| c.set_client(client_id, client_secret)).await
}

#[tauri::command]
async fn gcal_connect(handle: AppHandle, cal: CalState<'_>) -> gcal::Res<gcal::CalStatus> {
    let result = cal_blocking(&cal, |c| c.connect()).await;
    if let Some(window) = main_window(&handle) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    result
}

#[tauri::command]
async fn gcal_disconnect(cal: CalState<'_>) -> gcal::Res<gcal::CalStatus> {
    cal_blocking(&cal, |c| c.disconnect()).await
}

#[tauri::command]
async fn gcal_calendars(cal: CalState<'_>) -> gcal::Res<Vec<gcal::CalendarInfo>> {
    cal_blocking(&cal, |c| c.calendars()).await
}

#[tauri::command]
async fn gcal_set_visible(cal: CalState<'_>, id: String, visible: bool) -> gcal::Res<Vec<gcal::CalendarInfo>> {
    cal_blocking(&cal, move |c| c.set_visible(id, visible)).await
}

#[tauri::command]
async fn gcal_events(cal: CalState<'_>, time_min: String, time_max: String) -> gcal::Res<gcal::EventsResult> {
    cal_blocking(&cal, move |c| c.events(time_min, time_max)).await
}

// ---------- Things side panel (Today / Upcoming, check-off only) ----------

type ThingsState<'a> = tauri::State<'a, Arc<things::Things>>;

async fn things_blocking<T: Send + 'static>(
    t: &ThingsState<'_>,
    f: impl FnOnce(&things::Things) -> things::Res<T> + Send + 'static,
) -> things::Res<T> {
    let t = Arc::clone(t.inner());
    tauri::async_runtime::spawn_blocking(move || f(&t))
        .await
        .unwrap_or_else(|e| Err(json!({ "code": "storage", "message": format!("internal error: {e}") })))
}

#[tauri::command]
async fn things_status(t: ThingsState<'_>) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, |t| Ok(t.status())).await
}

#[tauri::command]
async fn things_connect(t: ThingsState<'_>, email: String, password: String) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, move |t| t.connect(email, password)).await
}

#[tauri::command]
async fn things_connect_from_things3(t: ThingsState<'_>) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, |t| t.connect_from_things3()).await
}

#[tauri::command]
async fn things_disconnect(t: ThingsState<'_>) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, |t| t.disconnect()).await
}

#[tauri::command]
async fn things_view(t: ThingsState<'_>) -> things::Res<things::ThingsView> {
    things_blocking(&t, |t| Ok(t.view())).await
}

#[tauri::command]
async fn things_refresh(t: ThingsState<'_>) -> things::Res<things::ThingsView> {
    things_blocking(&t, |t| t.refresh()).await
}

#[tauri::command]
async fn things_set_done(
    t: ThingsState<'_>,
    id: String,
    done: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_done(id, done, base_rev)).await
}

#[tauri::command]
async fn things_set_checklist(
    t: ThingsState<'_>,
    id: String,
    done: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_checklist(id, done, base_rev)).await
}

#[tauri::command]
async fn things_schedule(
    t: ThingsState<'_>,
    id: String,
    when: String,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.schedule(id, when, base_rev)).await
}

#[tauri::command]
async fn things_create(
    t: ThingsState<'_>,
    title: String,
    evening: bool,
    when: Option<String>,
    notes: Option<String>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.create(title, evening, when, notes)).await
}

/// `deadline`: left out keeps it, null clears it, "YYYY-MM-DD" sets it.
#[tauri::command]
async fn things_update(
    t: ThingsState<'_>,
    id: String,
    base_rev: Option<u64>,
    title: Option<String>,
    notes: Option<String>,
    deadline: Option<Value>,
) -> things::Res<things::ThingsView> {
    let deadline = deadline.map(|d| d.as_str().map(str::to_string));
    things_blocking(&t, move |t| t.update(id, base_rev, title, notes, deadline)).await
}

#[tauri::command]
async fn things_set_trashed(
    t: ThingsState<'_>,
    id: String,
    trashed: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_trashed(id, trashed, base_rev)).await
}

#[tauri::command]
async fn things_set_canceled(
    t: ThingsState<'_>,
    id: String,
    canceled: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_canceled(id, canceled, base_rev)).await
}

#[tauri::command]
async fn things_add_checklist(t: ThingsState<'_>, task_id: String, title: String) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.add_checklist(task_id, title)).await
}

/// Weekly Review › Export PNG: asks where to save the image the page drew.
#[tauri::command]
async fn save_png(handle: AppHandle, name: String, data: String) -> Res<bool> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    if bytes.len() > 20_000_000 || !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err("That isn't a PNG image.".into());
    }
    let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).take(80).collect();
    blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Save weekly review")
            .set_file_name(&name)
            .add_filter("PNG image", &["png"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(false) };
        integrity::write_file_atomic(&path, &bytes)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
fn tray_set_recent(handle: AppHandle, items: Vec<tray::RecentActivity>) -> Res<()> {
    tray::set_recent(&handle, items)
}

#[tauri::command]
async fn things_open(id: String) -> Res<()> {
    platform::open_things(&id)
}

#[tauri::command]
async fn open_external(url: String) -> Res<()> {
    platform::open_url(&url)
}

#[tauri::command]
async fn app_close_ready(handle: AppHandle, app: Shared<'_>, result: Option<Value>) -> Res<bool> {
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

fn drive_err(error: drive::DriveError) -> String {
    error.message
}

#[tauri::command]
async fn drive_status(app: Shared<'_>) -> Res<Value> {
    Ok(app.drive().status())
}

#[tauri::command]
async fn drive_set_credentials(app: Shared<'_>, value: Value) -> Res<Value> {
    let id = value.get("clientId").map(jsjson::js_string).unwrap_or_default();
    let secret = value.get("clientSecret").map(jsjson::js_string).unwrap_or_default();
    app.drive().set_credentials(&id, &secret).map_err(drive_err)
}

#[tauri::command]
async fn drive_set_auto(app: Shared<'_>, enabled: bool) -> Res<Value> {
    app.drive().set_auto_sync(enabled).map_err(drive_err)
}

#[tauri::command]
async fn drive_connect(app: Shared<'_>) -> Res<Value> {
    app.drive().connect().await.map_err(drive_err)
}

#[tauri::command]
async fn drive_disconnect(app: Shared<'_>) -> Res<Value> {
    app.drive().disconnect().await.map_err(drive_err)
}

#[tauri::command]
async fn drive_sync(app: Shared<'_>, options: Option<Value>) -> Res<Value> {
    let options = options.unwrap_or(Value::Null);
    let interactive = jsjson::truthy(options.get("interactive"));
    let push_only = jsjson::truthy(options.get("pushOnly"));
    // Settings › Beta › Merge changes from both sides.
    let merge = jsjson::truthy(options.get("merge"));
    Ok(app.drive().sync(interactive, push_only, merge).await)
}

// ---------- Folder sync (Beta: Google Drive for desktop, no sign-in) ----------

type FolderState<'a> = tauri::State<'a, Arc<folder_sync::FolderSync>>;

#[tauri::command]
async fn folder_sync_status(folder: FolderState<'_>) -> Res<Value> {
    Ok(folder.status())
}

#[tauri::command]
async fn folder_sync_set(folder: FolderState<'_>, path: Option<String>) -> Res<Value> {
    let folder = Arc::clone(folder.inner());
    blocking(move || folder.set_folder(path)).await
}

/// Lets the person pick the folder (Drive for desktop's "My Drive", or any synced folder).
#[tauri::command]
async fn folder_sync_pick(handle: AppHandle, folder: FolderState<'_>) -> Res<Value> {
    let folder = Arc::clone(folder.inner());
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Choose the folder to sync Chronus through");
        if let Some(start) =
            folder_sync::suggest().and_then(|s| std::path::Path::new(&s).parent().map(|p| p.to_path_buf()))
        {
            dialog = dialog.set_directory(start);
        }
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        match dialog.pick_folder() {
            Some(path) => folder.set_folder(Some(path.to_string_lossy().into_owned())),
            None => Ok(folder.status()),
        }
    })
    .await
}

#[tauri::command]
async fn folder_sync_run(folder: FolderState<'_>, options: Option<Value>) -> Res<Value> {
    let options = options.unwrap_or(Value::Null);
    let (interactive, push_only, merge) = (
        jsjson::truthy(options.get("interactive")),
        jsjson::truthy(options.get("pushOnly")),
        jsjson::truthy(options.get("merge")),
    );
    let folder = Arc::clone(folder.inner());
    blocking(move || Ok(folder.sync(interactive, push_only, merge))).await
}

#[tauri::command]
async fn folder_sync_open_conflicts(folder: FolderState<'_>) -> Res<String> {
    let path = folder.conflicts_path.clone();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(platform::open_path(&path).err().unwrap_or_default())
}

// ---------- Active-app suggestions (Beta) ----------

type SenseState<'a> = tauri::State<'a, Arc<activity_sense::Sense>>;

#[tauri::command]
fn app_sense_set(sense: SenseState<'_>, enabled: bool) {
    sense.set_enabled(enabled);
}

#[tauri::command]
async fn app_sense_get(sense: SenseState<'_>, from: String, to: String) -> Res<Value> {
    let sense = Arc::clone(sense.inner());
    blocking(move || Ok(sense.between(&from, &to))).await
}

#[tauri::command]
async fn app_sense_clear(sense: SenseState<'_>) -> Res<()> {
    let sense = Arc::clone(sense.inner());
    blocking(move || sense.clear()).await
}

// ---------- Recovery: what changed ----------

/// Compares a recovery point with the tracker now (or with another recovery point).
#[tauri::command]
async fn recovery_compare(app: Shared<'_>, revision_id: String, against: Option<String>) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let mut repo = repo.lock().unwrap();
        let (_, revision) = repo.resolve_revision(&revision_id)?;
        let other = match against.filter(|a| !a.is_empty()) {
            Some(id) => repo.resolve_revision(&id)?.1.payload,
            None => repo.load()?.ok_or("There is no saved tracker to compare with.")?,
        };
        Ok(integrity::describe_changes(&revision.payload, &other))
    })
    .await
}

#[tauri::command]
async fn drive_open_conflicts(app: Shared<'_>) -> Res<String> {
    let path = app.drive().conflicts_path.clone();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(platform::open_path(&path).err().unwrap_or_default())
}

struct DriveHost {
    handle: AppHandle,
    app: Arc<App>,
    remote: SyncRemote,
}

/// Where the other copy lives, so the conflict dialog names it correctly.
enum SyncRemote {
    GoogleDrive,
    Folder,
}

impl drive::Host for DriveHost {
    fn repository(&self) -> Arc<Mutex<Repository>> {
        self.app.repo.clone()
    }
    fn ask_conflict(&self, message: String, detail: String) -> usize {
        let window = main_window(&self.handle);
        let (title, use_remote) = match self.remote {
            SyncRemote::GoogleDrive => ("Google Drive sync", "Use Google Drive version"),
            SyncRemote::Folder => ("Folder sync", "Use sync folder version"),
        };
        platform::message_box(
            hwnd(window.as_ref()),
            Kind::Question,
            title,
            &message,
            &detail,
            &[use_remote, "Keep this computer’s version", "Decide later"],
            0,
            2,
        )
    }
    fn focus_window(&self) {
        if let Some(window) = main_window(&self.handle) {
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
            let _ = window.set_focus();
        }
    }
    fn advance_generation(&self) -> u64 {
        self.app.generation.fetch_add(1, Ordering::SeqCst) + 1
    }
    fn on_applied(&self, generation: u64) {
        let _ = self.handle.emit("drive:applied", json!({ "generation": generation }));
    }
    fn on_status(&self, status: Value) {
        let _ = self.handle.emit("drive:status", status);
    }
    fn log(&self, message: &str) {
        self.app.log(message);
    }
}

// ---------- startup ----------

/// Installer test builds only (`build-installer.ps1 -TestFlavor` sets
/// CHRONUS_TEST_PROFILE when compiling): the data folder gets this name instead of
/// "Chrono", so a test install can be launched from its shortcuts, upgraded and removed
/// without ever opening the real tracker. Unlike CHRONO_TEST_USER_DATA the build still
/// behaves like the real app (one copy at a time, tray, `--quit`), which is what the
/// installer has to work with. Release builds never set it; the build script checks.
const TEST_PROFILE: Option<&str> = option_env!("CHRONUS_TEST_PROFILE");

fn data_dir() -> (PathBuf, bool) {
    if let Ok(dir) = std::env::var("CHRONO_TEST_USER_DATA") {
        if !dir.is_empty() {
            let path = PathBuf::from(dir);
            return (fs::canonicalize(&path).unwrap_or(path), true);
        }
    }
    let base = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    (base.join(TEST_PROFILE.filter(|name| !name.is_empty()).unwrap_or("Chrono")), false)
}

/// Chrono 1.x (Electron) holds `lockfile` in the profile open without sharing
/// while it runs. Two apps writing one tracker would undo each other's edits.
fn legacy_chrono_running(dir: &std::path::Path) -> bool {
    let lock = dir.join("lockfile");
    match fs::OpenOptions::new().read(true).open(&lock) {
        Ok(_) => false,
        Err(error) => error.raw_os_error() == Some(32),
    }
}

fn migrate_legacy_store(app: &App) -> Res<()> {
    // An installer test build must not pull the real pre-Chrono tracker into its profile.
    if app.isolated || TEST_PROFILE.is_some() || app.store_path().exists() {
        return Ok(());
    }
    let base = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_default();
    let source = ["Time Tracker", "time-tracker-desktop", "com.chasecoyne.timetracker"]
        .iter()
        .map(|name| base.join(name).join("time-tracker.json"))
        .find(|candidate| *candidate != app.store_path() && candidate.exists());
    if let Some(source) = source {
        app.repo.lock().unwrap().migrate_from(&source)?;
    }
    Ok(())
}

fn prompt_for_recovery(app: &App, load_error: &str) -> Res<bool> {
    let mut repo = app.repo.lock().unwrap();
    let available: Vec<Value> =
        repo.list_revisions(usize::MAX).into_iter().filter(|r| r["valid"] == json!(true)).collect();
    let backups = app.backups_path();
    let Some(latest) = available.first() else {
        let choice = platform::message_box(
            0,
            Kind::Error,
            "Chronus could not safely open your tracker",
            "Chronus found a tracker file it could not validate. It has left that file untouched.",
            &format!("{load_error}\n\nThe backup folder is: {}", backups.display()),
            &["Open recovery folder", "Exit"],
            0,
            1,
        );
        if choice == 0 {
            let _ = platform::open_path(&backups);
        }
        return Ok(false);
    };
    let when = drive::locale_datetime(latest["timestamp"].as_str().unwrap_or(""));
    let blocks = latest["summary"]["assignedBlocks"].as_u64().unwrap_or(0);
    let detail = format!("{load_error}\n\nThe newest valid recovery point is {when} with {blocks} logged half-hours. You can restore it now; the damaged current file will be kept in the recovery folder first.");
    let choice = platform::message_box(
        0,
        Kind::Warning,
        "Chronus could not safely open your tracker",
        "The current tracker file failed validation. Chronus has not overwritten it.",
        &detail,
        &["Restore newest valid recovery point", "Open recovery folder", "Exit"],
        1,
        2,
    );
    match choice {
        0 => {
            let id = latest["revisionId"].as_str().unwrap_or("").to_string();
            repo.restore(&id)?;
            Ok(true)
        }
        1 => {
            let _ = platform::open_path(&backups);
            Ok(false)
        }
        _ => Ok(false),
    }
}

/// Keeps startup.log to this launch: everything before this process's
/// `launch pid=` line belongs to earlier runs.
fn trim_log_to_launch(path: &std::path::Path, pid: u32) {
    let Ok(text) = fs::read_to_string(path) else { return };
    let marker = format!(" launch pid={pid} ");
    let Some(at) = text.rfind(&marker) else { return };
    let start = text[..at].rfind('\n').map(|i| i + 1).unwrap_or(0);
    if start > 0 {
        let _ = fs::write(path, &text[start..]);
    }
}

fn create_window(handle: &AppHandle, app: &Arc<App>) -> tauri::Result<WebviewWindow> {
    let test_size = |key: &str, fallback: f64, min: f64| {
        if app.isolated {
            std::env::var(key).ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(fallback).max(min)
        } else {
            fallback
        }
    };
    let size = (test_size("CHRONO_TEST_WIDTH", 1680.0, 720.0), test_size("CHRONO_TEST_HEIGHT", 980.0, 600.0));
    let mut builder = WebviewWindowBuilder::new(handle, "main", WebviewUrl::App("index.html".into()))
        .title("Chronus")
        .inner_size(size.0, size.1)
        .min_inner_size(720.0, 600.0)
        .decorations(false)
        .shadow(true)
        .visible(false)
        .disable_drag_drop_handler()
        .background_color(background_for(tauri::Theme::Light))
        // The window only ever shows the bundled page.
        .on_navigation(|url| matches!(url.scheme(), "tauri") || url.host_str() == Some("tauri.localhost"));
    if app.isolated {
        builder = builder.data_directory(app.data_dir.join("webview"));
    }
    let window = builder.build()?;
    // Back on the monitor, position and size it was last closed at; on first launch,
    // sized to fit the screen and centred.
    let restored = handle.try_state::<Arc<window_state::WindowState>>().is_some_and(|ws| ws.restore(&window));
    if restored {
        app.log("window placement restored");
    } else {
        window_state::place_first(&window, size, (720.0, 600.0));
    }
    if let Ok(theme) = window.theme() {
        let _ = window.set_background_color(Some(background_for(theme)));
    }
    app.log("window created (custom title bar)");
    // Never leave the app running without a visible window.
    let fallback = window.clone();
    let log = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        if !fallback.is_visible().unwrap_or(true) {
            log.log("showing window: timeout fallback");
            let _ = fallback.show();
        }
    });
    Ok(window)
}

pub fn run() {
    let (dir, isolated) = data_dir();
    let _ = fs::create_dir_all(&dir);
    let log_path = dir.join("startup.log");
    // Not cleared here: a second launch that the single-instance check turns
    // away must not wipe the running copy's log. The copy that keeps running
    // trims the file to its own launch in setup (trim_log_to_launch).
    let version = env!("CARGO_PKG_VERSION").to_string();
    let repo = Repository::new(dir.join("time-tracker.json"), dir.join("backups"), version.clone());
    let app = Arc::new(App {
        data_dir: dir.clone(),
        isolated,
        repo: Arc::new(Mutex::new(repo)),
        generation: AtomicU64::new(0),
        drive: OnceLock::new(),
        close_approved: AtomicBool::new(false),
        close_pending: AtomicBool::new(false),
        quit_requested: AtomicBool::new(false),
        tray_ok: AtomicBool::new(false),
        close_asked_at: std::sync::atomic::AtomicU64::new(0),
        page_ready: AtomicBool::new(false),
        session_ending: AtomicBool::new(false),
        session_done: AtomicBool::new(false),
        log_path,
    });
    app.log(&format!(
        "launch pid={} chrono={version} argv={:?}",
        std::process::id(),
        std::env::args().skip(1).collect::<Vec<_>>()
    ));
    // Copies kept by failed saves (F-01): diagnostic for a day, then they only take space.
    let removed =
        integrity::remove_stale_failed_temps(&dir.join("time-tracker.json"), std::time::Duration::from_secs(24 * 3600));
    if removed > 0 {
        app.log(&format!("removed {removed} failed save copies older than a day"));
    }
    let panic_log = app.clone();
    std::panic::set_hook(Box::new(move |info| panic_log.log(&format!("panic {info}"))));

    if legacy_chrono_running(&dir) {
        app.log("Chrono 1.x is running; quitting");
        platform::message_box(
            0,
            Kind::Warning,
            "Chronus",
            "The previous version (Chrono 1.x) is still open.",
            "Close it first, then open Chronus again. Running both at once could undo your edits.",
            &["OK"],
            0,
            0,
        );
        return;
    }

    let setup_app = app.clone();
    let event_app = app.clone();
    // A test profile (CHRONO_TEST_USER_DATA) runs beside the real Chronus, so it skips the one-copy rule.
    let mut builder = tauri::Builder::default();
    if !app.isolated {
        builder = builder.plugin(tauri_plugin_single_instance::init(|handle, args, _cwd| {
            // `Chrono.exe --quit` (install.ps1) asks the running copy to save and quit.
            if args.iter().any(|arg| arg == "--quit") {
                request_quit(handle);
                return;
            }
            if let Some(window) = main_window(handle) {
                if window.is_minimized().unwrap_or(false) {
                    let _ = window.unminimize();
                }
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }
    let result = builder
        .plugin(tauri_plugin_notification::init())
        // Ctrl+Alt+L from anywhere: bring Chrono up with the quick-log box.
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // Register only after the page loads its preference (quick-log.js).
                // Eager registration aborts startup if another app owns the key.
                .with_handler(|handle, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        if let Some(window) = main_window(handle) {
                            let _ = window.unminimize();
                            let _ = window.show();
                            let _ = window.set_focus();
                            let _ = window.emit("chrono:quick-log", ());
                        }
                    }
                })
                .build(),
        )
        .manage(app.clone())
        .manage(Arc::new(gcal::GCal::new(app.data_dir.clone())))
        .manage(Arc::new(things::Things::new(app.data_dir.clone())))
        .manage(Arc::new(window_state::WindowState::new(&app.data_dir)))
        .setup(move |tauri_app| {
            let app = setup_app;
            // `--quit` is only for a running copy (single-instance hands it over).
            // With no copy running there is nothing to quit, so don't open one.
            if std::env::args().any(|arg| arg == "--quit") {
                std::process::exit(0);
            }
            trim_log_to_launch(&app.log_path, std::process::id());
            app.log("instance lock acquired");
            match tray::create(tauri_app.handle()) {
                Ok(()) => app.tray_ok.store(true, Ordering::SeqCst),
                Err(e) => app.log(&format!("tray icon unavailable, so closing the window quits: {e}")),
            }
            let host = Arc::new(DriveHost {
                handle: tauri_app.handle().clone(),
                app: app.clone(),
                remote: SyncRemote::GoogleDrive,
            });
            let bundled =
                std::env::current_exe().ok().and_then(|exe| exe.parent().map(|p| p.join("google-oauth.json")));
            let _ = app.drive.set(Arc::new(drive::DriveSync::new(
                app.data_dir.clone(),
                bundled,
                env!("CARGO_PKG_VERSION").to_string(),
                host,
            )));
            let folder_host = Arc::new(DriveHost {
                handle: tauri_app.handle().clone(),
                app: app.clone(),
                remote: SyncRemote::Folder,
            });
            tauri_app.manage(Arc::new(folder_sync::FolderSync::new(&app.data_dir, folder_host)));
            tauri_app.manage(activity_sense::Sense::start(app.data_dir.clone(), app.isolated));
            let loaded = migrate_legacy_store(&app).and_then(|_| app.repo.lock().unwrap().load().map(|_| ()));
            if let Err(error) = loaded {
                match prompt_for_recovery(&app, &error) {
                    Ok(true) => {}
                    Ok(false) => {
                        tauri_app.handle().exit(0);
                        return Ok(());
                    }
                    Err(recovery_error) => {
                        platform::message_box(
                            0,
                            Kind::Error,
                            "Chronus could not restore a recovery point",
                            &recovery_error,
                            "",
                            &["OK"],
                            0,
                            0,
                        );
                        tauri_app.handle().exit(0);
                        return Ok(());
                    }
                }
            }
            app.log("store loaded; creating window");
            let window = create_window(tauri_app.handle(), &app)?;
            session_end::install(tauri_app.handle(), &window);
            // Index the recovery folder in the background so the first save's
            // retention pass does not have to read every manifest first.
            let indexer = app.clone();
            std::thread::spawn(move || {
                let index = Repository::scan_index(&indexer.backups_path());
                indexer.repo.lock().unwrap().install_index(index);
            });
            // Diagnostics: CHRONO_TRACE_MAIN_THREAD=1 logs every main-thread stall over 40 ms.
            if std::env::var("CHRONO_TRACE_MAIN_THREAD").as_deref() == Ok("1") {
                let handle = tauri_app.handle().clone();
                let log = app.clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    let started = std::time::Instant::now();
                    let (tx, rx) = std::sync::mpsc::channel();
                    if handle
                        .run_on_main_thread(move || {
                            let _ = tx.send(());
                        })
                        .is_err()
                    {
                        break;
                    }
                    let _ = rx.recv();
                    let ms = started.elapsed().as_millis();
                    if ms > 40 {
                        log.log(&format!("main thread stalled {ms} ms"));
                    }
                });
            }
            Ok(())
        })
        .on_window_event(move |window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if let (Some(ws), Some(w)) =
                    (window.try_state::<Arc<window_state::WindowState>>(), window.get_webview_window(window.label()))
                {
                    ws.capture_and_write(&w);
                }
                if event_app.close_approved.load(Ordering::SeqCst) || !event_app.page_ready.load(Ordering::SeqCst) {
                    return;
                }
                api.prevent_close();
                // Closing the window keeps Chronus running in the tray (reminders, quick log,
                // Drive sync); Quit in the tray or the File menu ends it.
                if !event_app.quit_requested.load(Ordering::SeqCst) && event_app.tray_ok.load(Ordering::SeqCst) {
                    // Hidden after this close event has finished: hiding from inside it
                    // is ignored on Windows and the window stays on screen.
                    let window = window.clone();
                    let log = event_app.clone();
                    let handle = window.app_handle().clone();
                    let _ = handle.run_on_main_thread(move || {
                        let hidden = window.hide();
                        log.log(&format!("window closed: hidden to the tray ({hidden:?})"));
                    });
                    return;
                }
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                // Already asked: wait for the page, unless it never answered (Windows can
                // suspend a background page), then ask again rather than ignore every close.
                if event_app.close_pending.swap(true, Ordering::SeqCst)
                    && now.saturating_sub(event_app.close_asked_at.load(Ordering::SeqCst)) < 6000
                {
                    return;
                }
                event_app.close_asked_at.store(now, Ordering::SeqCst);
                let _ = window.emit("app:prepare-close", ());
            }
            WindowEvent::Focused(_) | WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                if !matches!(event, WindowEvent::Focused(_)) {
                    if let (Some(ws), Some(w)) = (
                        window.try_state::<Arc<window_state::WindowState>>(),
                        window.get_webview_window(window.label()),
                    ) {
                        ws.capture_throttled(&w);
                    }
                }
                send_window_state(window)
            }
            WindowEvent::ThemeChanged(theme) => {
                if let Some(webview) = window.get_webview_window(window.label()) {
                    let _ = webview.set_background_color(Some(background_for(*theme)));
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            store_load,
            store_load_state,
            store_load_history,
            store_load_initial,
            store_save,
            store_save_raw,
            recovery_list,
            recovery_create,
            recovery_keep_unsaved,
            recovery_restore,
            recovery_protect,
            recovery_stats,
            recovery_cleanup,
            recovery_export_revision,
            recovery_open_folder,
            app_info,
            idle_seconds,
            set_quick_log_hotkey,
            set_app_icon,
            save_text,
            open_text,
            app_open_data_folder,
            recovery_data_path,
            app_version,
            file_export,
            file_import,
            clipboard_read,
            clipboard_write,
            window_control,
            app_set_appearance,
            app_ready,
            renderer_log,
            open_external,
            app_close_ready,
            drive_status,
            drive_set_credentials,
            drive_set_auto,
            drive_connect,
            drive_disconnect,
            drive_sync,
            drive_open_conflicts,
            folder_sync_status,
            folder_sync_set,
            folder_sync_pick,
            folder_sync_run,
            folder_sync_open_conflicts,
            app_sense_set,
            app_sense_get,
            app_sense_clear,
            recovery_compare,
            gcal_status,
            gcal_set_client,
            gcal_connect,
            gcal_disconnect,
            gcal_calendars,
            gcal_set_visible,
            gcal_events,
            things_status,
            things_connect,
            things_connect_from_things3,
            things_disconnect,
            things_view,
            things_refresh,
            things_set_done,
            things_set_checklist,
            things_schedule,
            things_create,
            things_update,
            things_set_trashed,
            things_set_canceled,
            things_add_checklist,
            things_open,
            macrotrack::macro_load,
            macrotrack::macro_apply,
            macrotrack::macro_fetch,
            macrotrack::macro_usda_key,
            macrotrack::macro_open_app,
            tray_set_recent,
            save_png,
        ])
        .build(tauri::generate_context!());
    let tauri_app = match result {
        Ok(tauri_app) => tauri_app,
        Err(error) => {
            app.log(&format!("tauri failed {error}"));
            return;
        }
    };
    let exit_app = app.clone();
    tauri_app.run(move |handle, event| {
        // Chronus is being ended some way other than Quit (F-02): run the same
        // save-before-close handshake first. Quit, and a close the page approved, pass.
        if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
            if exit_app.page_ready.load(Ordering::SeqCst)
                && !exit_app.close_approved.load(Ordering::SeqCst)
                && !exit_app.session_ending.load(Ordering::SeqCst)
            {
                api.prevent_exit();
                exit_app.log(&format!("exit requested (code {code:?}): saving first"));
                request_quit(handle);
            }
        }
    });
}

/// Seconds since the last keyboard or mouse input anywhere in Windows.
#[tauri::command]
fn idle_seconds() -> u64 {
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

/// Save text (CSV export, phone summary) where the user picks. Only csv/html/txt.
#[tauri::command]
async fn save_text(handle: AppHandle, name: String, kind: String, text: String) -> Res<bool> {
    let ext = match kind.as_str() {
        "csv" => "csv",
        "html" => "html",
        _ => "txt",
    };
    if text.len() > 50_000_000 {
        return Err("That's too large to save.".into());
    }
    let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).take(80).collect();
    blocking(move || {
        let label = match ext {
            "csv" => "CSV spreadsheet",
            "html" => "Web page",
            _ => "Text",
        };
        let mut dialog = rfd::FileDialog::new().set_title("Save").set_file_name(&name).add_filter(label, &[ext]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(false) };
        integrity::write_file_atomic(&path, text.as_bytes())?;
        Ok(true)
    })
    .await
}

/// Pick a CSV file and return its text (read-only).
#[tauri::command]
async fn open_text(handle: AppHandle) -> Res<Option<String>> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Import CSV").add_filter("CSV spreadsheet", &["csv"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.pick_file() else { return Ok(None) };
        let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.len() > 50_000_000 {
            return Err("That file is too large.".into());
        }
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        Ok(Some(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string()))
    })
    .await
}

/// Use a PNG (base64, drawn by the UI from the chosen design) as the window
/// and tray icon. The .exe's own icon doesn't change.
#[tauri::command]
fn set_app_icon(handle: AppHandle, png: String) -> Res<()> {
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

/// Turn the system-wide Ctrl+Alt+L quick-log shortcut on or off (Settings › General).
#[tauri::command]
fn set_quick_log_hotkey(handle: AppHandle, app: Shared<'_>, enabled: bool) -> Res<bool> {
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
