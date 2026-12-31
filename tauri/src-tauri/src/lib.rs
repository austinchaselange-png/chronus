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
mod commands;
pub mod drive;
pub mod error;
pub mod folder_sync;
pub mod gcal;
pub mod integrity;
pub mod jsjson;
pub mod macrotrack;
pub mod merge;
pub mod platform;
pub mod reliability;
pub mod repository;
pub mod session_end;
pub mod snap_layouts;
pub mod sync_crypto;
pub mod things;
pub mod time;
pub mod tray;
pub mod window_state;

// Helpers that more than one command module (or `run`) needs.
use commands::app::request_quit;
use commands::files::today_local;
use commands::store::with_stored_history;
use commands::sync::{DriveHost, SyncRemote};
use commands::window::{background_for, send_window_state};
use integrity::{
    compare_payloads, days_before, fill_missing_days, trim_days_before, validate_payload, CheckedTracker,
    CURRENT_SCHEMA,
};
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

/// Locks a mutex even when a panic elsewhere poisoned it. Every value these locks guard
/// is whole between statements, so the data is still good; before this, one panic while
/// the tracker's lock was held made every later save fail until Chronus restarted (audit
/// 2026-11-24, A-05; release audit M-02). The poison is cleared, so it's handled once.
/// What replaced the stored tracker from outside the page, so a refused save names it
/// instead of always blaming Google Drive (audit 2026-11-27, B-07).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub(crate) enum ReplacedBy {
    Unknown = 0,
    GoogleDrive = 1,
    SyncFolder = 2,
    Restore = 3,
}

impl ReplacedBy {
    fn from_u8(value: u8) -> Self {
        match value {
            1 => ReplacedBy::GoogleDrive,
            2 => ReplacedBy::SyncFolder,
            3 => ReplacedBy::Restore,
            _ => ReplacedBy::Unknown,
        }
    }
    /// "Chronus loaded newer data from …".
    pub(crate) fn source(self) -> &'static str {
        match self {
            ReplacedBy::GoogleDrive => "Google Drive",
            ReplacedBy::SyncFolder => "the sync folder",
            ReplacedBy::Restore => "a recovery point you restored",
            ReplacedBy::Unknown => "another copy",
        }
    }
    pub(crate) fn key(self) -> &'static str {
        match self {
            ReplacedBy::GoogleDrive => "drive",
            ReplacedBy::SyncFolder => "folder",
            ReplacedBy::Restore => "restore",
            ReplacedBy::Unknown => "other",
        }
    }
}

/// The text after `flag` in a command line, if any: `Chrono.exe --log "2-4pm study"`.
fn cli_text(args: &[String], flag: &str) -> Option<String> {
    let at = args.iter().position(|a| a == flag)?;
    let text = args[at + 1..].iter().take_while(|a| !a.starts_with("--")).cloned().collect::<Vec<_>>().join(" ");
    let text: String = text.chars().filter(|c| !c.is_control()).take(500).collect();
    (!text.trim().is_empty()).then(|| text.trim().to_string())
}

/// The text after `--log` in a command line, if any: `Chrono.exe --log "2-4pm study"`.
pub(crate) fn cli_log_text(args: &[String]) -> Option<String> {
    cli_text(args, "--log")
}

/// What a command line asks the page to do: `--log "2-4pm study"` (command-line logging, 1.2.1)
/// or `--things "add Buy milk"` (Things for a ChatGPT dot, things-link.js).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub(crate) struct CliRequest {
    pub kind: &'static str,
    pub text: String,
    /// `--id <word>` (1.2.2): the assistant's name for this request. Its receipt repeats it,
    /// so the assistant finds its own receipt, and a request sent again isn't run twice.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

/// The word after `--id`: letters, digits, `-` and `_`, at most 40 (anything else is dropped).
fn cli_id(args: &[String]) -> Option<String> {
    let at = args.iter().position(|a| a == "--id")?;
    let id: String =
        args.get(at + 1)?.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).take(40).collect();
    (!id.is_empty()).then_some(id)
}

pub(crate) fn cli_request(args: &[String]) -> Option<CliRequest> {
    let id = cli_id(args);
    if let Some(text) = cli_log_text(args) {
        return Some(CliRequest { kind: "log", text, id });
    }
    cli_text(args, "--things").map(|text| CliRequest { kind: "things", text, id })
}

/// The last line's timestamp in a log, for "the PC was off since".
fn last_logged_at(text: &str) -> Option<String> {
    text.lines().rev().find_map(|line| {
        let at = line.split_whitespace().next()?;
        time::parse_rfc3339(at).map(|_| at.to_string())
    })
}

impl App {
    /// Command-line logging (1.2.1) and Things commands: keeps the request for the page, and
    /// tells it if it's ready.
    pub(crate) fn queue_cli(&self, handle: &AppHandle, request: CliRequest) {
        self.log(&format!("command line: --{} ({} characters)", request.kind, request.text.chars().count()));
        if self.is_repeat(&request) {
            return;
        }
        self.cli_pending.lock_ok().push(request);
        if self.page_ready.load(Ordering::SeqCst) {
            let _ = handle.emit_to("main", "cli:log", ());
        }
    }

    /// Whether `request` has an id seen before (1.2.2): an assistant sent it again, after a
    /// timeout, say. It isn't run twice (a second `--things add` would add a second to-do). If
    /// the first one's receipt is in receipts.md, a new receipt repeats it; if it's still being
    /// handled, its receipt is still to come.
    fn is_repeat(&self, request: &CliRequest) -> bool {
        let Some(id) = request.id.as_deref() else { return false };
        let mut seen = self.cli_seen.lock_ok();
        let dir = commands::app::assistant_dir(self);
        let earlier = fs::read_to_string(dir.join("receipts.md")).ok().and_then(|text| {
            let tag = format!("[{id}]");
            text.lines().rev().find(|l| l.contains(&tag)).map(|l| l.trim_start_matches("- ").to_string())
        });
        if let Some(earlier) = earlier {
            self.log(&format!("command line: --id {id} was handled already, so not run again"));
            // Off the main thread: the write may wait for an assistant reading the file.
            let line = format!("[{id}] · Sent again, so not run again. Its receipt: {earlier}");
            std::thread::spawn(move || commands::app::add_receipt(&dir, &line));
            return true;
        }
        if seen.iter().any(|s| s == id) {
            self.log(&format!("command line: --id {id} again while it's being handled; not run twice"));
            return true;
        }
        seen.push_back(id.to_string());
        if seen.len() > 200 {
            seen.pop_front();
        }
        false
    }

    /// A stretch the PC slept or was off (from, to: RFC 3339). Three hours or more only.
    pub(crate) fn note_gap(&self, handle: Option<&AppHandle>, from: String, to: String, kind: &str) {
        let (Some(a), Some(b)) = (time::parse_rfc3339(&from), time::parse_rfc3339(&to)) else { return };
        if b.duration_since(a) < time::SignedDuration::from_hours(3) {
            return;
        }
        let gap = json!({ "from": from, "to": to, "kind": kind });
        *self.last_gap.lock_ok() = Some(gap.clone());
        if let Some(handle) = handle {
            let _ = handle.emit_to("main", "power:gap", gap);
        }
    }

    fn unsynced_path(&self) -> PathBuf {
        self.data_dir.join("unsynced-since.txt")
    }
    /// A save changed this PC's tracker: from now its changes are only here until a sync copies
    /// them. Only the first such moment is kept (audit 2026-12-01 #2, D-02).
    pub(crate) fn mark_unsynced(&self) {
        let path = self.unsynced_path();
        if !path.exists() {
            let _ = integrity::write_file_atomic(&path, integrity::now_iso().as_bytes());
        }
    }
    /// A copy off this PC matches this PC's tracker again.
    pub(crate) fn mark_synced(&self) {
        let _ = fs::remove_file(self.unsynced_path());
    }
    /// When the first change not copied off this PC was saved, if there is one.
    pub(crate) fn unsynced_since(&self) -> Option<String> {
        let text = fs::read_to_string(self.unsynced_path()).ok()?;
        let text = text.trim();
        integrity::parse_timestamp_ms(text).map(|_| text.to_string())
    }

    /// The stored tracker was replaced from outside the page: returns the new generation.
    pub(crate) fn replaced(&self, by: ReplacedBy) -> u64 {
        self.replaced_by.store(by as u8, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }
    /// The refusal for a save based on a tracker that was replaced since.
    pub(crate) fn stale_save(&self) -> Value {
        let by = ReplacedBy::from_u8(self.replaced_by.load(Ordering::SeqCst));
        json!({ "cancelled": true, "stale": true, "source": by.key(), "message": format!("Chronus loaded newer data from {}, so that edit was not applied.", by.source()) })
    }
}

pub(crate) trait LockExt<T> {
    fn lock_ok(&self) -> std::sync::MutexGuard<'_, T>;
}

impl<T> LockExt<T> for Mutex<T> {
    fn lock_ok(&self) -> std::sync::MutexGuard<'_, T> {
        self.lock().unwrap_or_else(|poisoned| {
            self.clear_poison();
            poisoned.into_inner()
        })
    }
}

/// The tracker's lock. After a panic it also drops the repository's in-memory copies of
/// the stored tracker and the recovery index, which a panic mid-save may have left behind
/// the file on disk; both are read again from disk.
pub(crate) fn lock_repo(repo: &Mutex<Repository>) -> std::sync::MutexGuard<'_, Repository> {
    match repo.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            repo.clear_poison();
            let mut guard = poisoned.into_inner();
            guard.forget_cached();
            guard
        }
    }
}

pub struct App {
    data_dir: PathBuf,
    isolated: bool,
    repo: Arc<Mutex<Repository>>,
    // Bumped whenever the stored tracker is replaced from outside the page (a
    // Drive pull). A save based on an older generation is refused.
    generation: AtomicU64,
    /// What last replaced the stored tracker from outside the page (B-07), for the message
    /// when a save based on the older one is refused: see [`ReplacedBy`].
    replaced_by: std::sync::atomic::AtomicU8,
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
    /// The page has something not on disk yet: an edit waiting to be saved, or a note being
    /// typed whose draft isn't written (audit 2026-12-03, E-02). It says so as it changes.
    page_unsaved: AtomicBool,
    log_path: PathBuf,
    /// `Chrono.exe --log "…"` texts the page hasn't taken yet (command-line logging, 1.2.1).
    cli_pending: Mutex<Vec<CliRequest>>,
    /// The ids of the last 200 command-line requests (1.2.2), so one sent again isn't run twice.
    cli_seen: Mutex<std::collections::VecDeque<String>>,
    /// Started by `Chrono.exe --log` or `--things` with no copy running (1.2.2): the window
    /// stays in the tray, since whoever ran it (an assistant, a script) didn't ask for it.
    start_hidden: AtomicBool,
    /// The last stretch the PC slept, or was off, long enough to offer as Sleep (1.2.1):
    /// { from, to, kind }.
    last_gap: Mutex<Option<Value>>,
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
            replaced_by: std::sync::atomic::AtomicU8::new(0),
            drive: OnceLock::new(),
            close_approved: AtomicBool::new(false),
            close_pending: AtomicBool::new(false),
            quit_requested: AtomicBool::new(false),
            tray_ok: AtomicBool::new(false),
            close_asked_at: AtomicU64::new(0),
            page_ready: AtomicBool::new(false),
            session_ending: AtomicBool::new(false),
            session_done: AtomicBool::new(false),
            page_unsaved: AtomicBool::new(false),
            cli_pending: Mutex::new(Vec::new()),
            cli_seen: Mutex::new(std::collections::VecDeque::new()),
            start_hidden: AtomicBool::new(false),
            last_gap: Mutex::new(None),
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
type Res<T> = Result<T, error::Error>;

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// Brings the main window up (tray, a second launch, Ctrl+Alt+L). A window that started in the
/// tray (1.2.2) gets its maximized or full-screen mode now, once.
pub(crate) fn show_window(handle: &AppHandle) -> Option<WebviewWindow> {
    let window = main_window(handle)?;
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.show();
    let _ = window.set_focus();
    if let Some(ws) = handle.try_state::<Arc<window_state::WindowState>>() {
        ws.apply_mode(&window);
    }
    Some(window)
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
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| error::Error::Task(e.to_string()))?
}

fn initial_payload() -> Res<Value> {
    let payload: Value = serde_json::from_str(INITIAL_DATA).map_err(|e| e.to_string())?;
    let validation = validate_payload(&payload);
    if !validation.valid {
        return Err(format!("The bundled starter tracker is invalid: {}", validation.errors.join(" ")).into());
    }
    Ok(payload)
}

/// Installer test builds only (`build-installer.ps1 -TestFlavor` sets
/// CHRONUS_TEST_PROFILE when compiling): the data folder gets this name instead of
/// "Chrono", so a test install can be launched from its shortcuts, upgraded and removed
/// without ever opening the real tracker. Unlike CHRONO_TEST_USER_DATA the build still
/// behaves like the real app (one copy at a time, tray, `--quit`), which is what the
/// installer has to work with. Release builds never set it; the build script checks.
const TEST_PROFILE: Option<&str> = option_env!("CHRONUS_TEST_PROFILE");

/// The app's context. A test profile gets an identifier of its own, from its folder, so
/// nothing keyed on the identifier (the one-copy rule's window and mutex) is shared with the
/// real Chronus (1.2.2).
fn context_for(app: &App) -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!();
    if app.isolated {
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        app.data_dir.hash(&mut hasher);
        let identifier = format!("{}.test-{:016x}", context.config().identifier, hasher.finish());
        context.config_mut().identifier = identifier;
    }
    context
}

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
        lock_repo(&app.repo).migrate_from(&source)?;
    }
    Ok(())
}

fn prompt_for_recovery(app: &App, load_error: &str) -> Res<bool> {
    let mut repo = lock_repo(&app.repo);
    let newest = repo.newest_valid_revision();
    let backups = app.backups_path();
    let Some(latest) = newest.as_ref() else {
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

/// Written when Chronus ends normally. A previous run whose log lacks it crashed, was
/// ended by force or lost power.
pub(crate) const CLEAN_EXIT: &str = "exit: clean";
/// How much of the earlier runs' log `startup.prev.log` keeps.
const PREV_LOG_LIMIT: usize = 256 * 1024;

/// How the last run that really started ended, as its log tells it.
#[derive(Debug, PartialEq, Eq)]
enum PreviousEnd {
    Clean,
    /// Windows ended the session before the page answered (audit 2026-11-27, B-04).
    SessionEndUnanswered,
    /// No exit line: a crash, a forced end or a power loss.
    Unclean,
}

/// Keeps startup.log to this launch and adds what came before it (earlier runs) to the end of
/// startup.prev.log, so the log of a run that crashed survives the next start (audit
/// 2026-11-21, H-01). startup.prev.log keeps the last [`PREV_LOG_LIMIT`] bytes of the runs
/// before: it used to hold only the one before, so Settings › About › Reliability showed two
/// runs at most (audit 2026-12-03, E-06). Returns how the last run that really started
/// (logged "instance lock acquired") ended, or None if there is no such run.
fn trim_log_to_launch(path: &std::path::Path, pid: u32) -> Option<PreviousEnd> {
    let text = fs::read_to_string(path).ok()?;
    let at = text.rfind(&format!(" launch pid={pid} "))?;
    let start = text[..at].rfind('\n').map(|i| i + 1).unwrap_or(0);
    if start == 0 {
        return None;
    }
    let earlier = &text[..start];
    let prev_path = path.with_file_name("startup.prev.log");
    let mut all = fs::read(&prev_path).map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).unwrap_or_default();
    if !all.is_empty() && !all.ends_with('\n') {
        all.push('\n');
    }
    all.push_str(earlier);
    // The last PREV_LOG_LIMIT bytes, from a line start.
    let mut cut = all.len().saturating_sub(PREV_LOG_LIMIT);
    while !all.is_char_boundary(cut) {
        cut += 1;
    }
    if cut > 0 {
        cut = all[cut..].find('\n').map_or(all.len(), |i| cut + i + 1);
    }
    // startup.prev.log first: if Chronus stops in between, a run is in both files, not neither.
    let _ = fs::write(&prev_path, &all[cut..]);
    let _ = fs::write(path, &text[start..]);
    // How the last run ended is read from the runs since the previous start only. A second
    // copy turned away by the one-copy rule logs only its launch line.
    let ran = &earlier[earlier.rfind(" instance lock acquired")?..];
    // Checked first: an "exit: clean" from RunEvent::Exit can follow it.
    Some(if ran.contains(session_end::SESSION_END_UNANSWERED) {
        PreviousEnd::SessionEndUnanswered
    } else if ran.contains(CLEAN_EXIT) {
        PreviousEnd::Clean
    } else {
        PreviousEnd::Unclean
    })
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
    // Right after Windows starts, creating the web view can take most of a minute (46 s on
    // 2026-12-13), with nothing on screen: Chronus was started twice more. Say it's coming (I-18).
    let created = Arc::new(AtomicBool::new(false));
    if !app.isolated && !app.start_hidden.load(Ordering::SeqCst) {
        let (created, log) = (created.clone(), app.clone());
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(4));
            if !created.load(Ordering::SeqCst) {
                log.log("slow start: Windows is still creating the window");
                commands::app::toast_starting(&log);
            }
        });
    }
    let window = builder.build();
    created.store(true, Ordering::SeqCst);
    let window = window?;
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
        if !fallback.is_visible().unwrap_or(true) && !log.start_hidden.load(Ordering::SeqCst) {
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
        replaced_by: std::sync::atomic::AtomicU8::new(0),
        drive: OnceLock::new(),
        close_approved: AtomicBool::new(false),
        close_pending: AtomicBool::new(false),
        quit_requested: AtomicBool::new(false),
        tray_ok: AtomicBool::new(false),
        close_asked_at: std::sync::atomic::AtomicU64::new(0),
        page_ready: AtomicBool::new(false),
        session_ending: AtomicBool::new(false),
        session_done: AtomicBool::new(false),
        page_unsaved: AtomicBool::new(false),
        cli_pending: Mutex::new(Vec::new()),
        cli_seen: Mutex::new(std::collections::VecDeque::new()),
        start_hidden: AtomicBool::new(false),
        last_gap: Mutex::new(None),
        log_path,
    });
    app.log(&format!(
        "launch pid={} chrono={version} commit={} argv={:?}",
        std::process::id(),
        env!("CHRONO_COMMIT"),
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
    // A test profile (CHRONO_TEST_USER_DATA) runs beside the real Chronus, so it skips the one-copy rule,
    // unless CHRONO_TEST_SINGLE_INSTANCE=1 asks for it to test the hand-over of `--log` to a running
    // copy (1.2.2). It then has an identifier of its own (below), so it can never reach the real one.
    let test_single_instance =
        app.isolated && std::env::var("CHRONO_TEST_SINGLE_INSTANCE").is_ok_and(|value| value == "1");
    let mut builder = tauri::Builder::default();
    if !app.isolated || test_single_instance {
        builder = builder.plugin(tauri_plugin_single_instance::init(|handle, args, _cwd| {
            // `Chrono.exe --quit` (install.ps1) asks the running copy to save and quit.
            if args.iter().any(|arg| arg == "--quit") {
                request_quit(handle);
                return;
            }
            if let Some(request) = cli_request(&args) {
                if let Some(app) = handle.try_state::<Arc<App>>() {
                    app.queue_cli(handle, request);
                }
                return;
            }
            show_window(handle);
        }));
    }
    let result = builder
        .plugin(tauri_plugin_notification::init())
        // In-app updates (1.2): only through app_update_check / app_update_install, so the page
        // has no updater permission of its own (Settings › About › Updates).
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Ctrl+Alt+L from anywhere: bring Chrono up with the quick-log box.
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // Register only after the page loads its preference (quick-log.js).
                // Eager registration aborts startup if another app owns the key.
                .with_handler(|handle, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        if let Some(window) = show_window(handle) {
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
            let previous_end = trim_log_to_launch(&app.log_path, std::process::id());
            app.log("instance lock acquired");
            let started_by_cli = cli_request(&std::env::args().collect::<Vec<_>>());
            // Off (or the app closed) since the previous run's last line: offered as Sleep if it
            // was overnight (power.js decides; 1.2.1).
            if let Some(since) = fs::read_to_string(app.log_path.with_file_name("startup.prev.log"))
                .ok()
                .as_deref()
                .and_then(last_logged_at)
            {
                app.note_gap(None, since, time::now_iso(), "off");
            }
            match previous_end {
                Some(PreviousEnd::Unclean) => app.log(
                    "the previous run did not exit cleanly (crash, forced end or power loss); see startup.prev.log",
                ),
                Some(PreviousEnd::SessionEndUnanswered) => app
                    .log("the previous run was ended by Windows before the page finished saving; see startup.prev.log"),
                _ => {}
            }
            match tray::create(tauri_app.handle()) {
                Ok(()) => app.tray_ok.store(true, Ordering::SeqCst),
                Err(e) => app.log(&format!("tray icon unavailable, so closing the window quits: {e}")),
            }
            if let Some(request) = started_by_cli {
                // Only with a tray icon: without one, a hidden window couldn't be found again.
                if app.tray_ok.load(Ordering::SeqCst) {
                    app.start_hidden.store(true, Ordering::SeqCst);
                    app.log("started by the command line, so the window stays in the tray");
                }
                if !app.is_repeat(&request) {
                    app.cli_pending.lock_ok().push(request);
                }
            }
            let host = Arc::new(DriveHost {
                handle: tauri_app.handle().clone(),
                app: app.clone(),
                remote: SyncRemote::GoogleDrive,
            });
            let bundled =
                std::env::current_exe().ok().and_then(|exe| exe.parent().map(|p| p.join("google-oauth.json")));
            // One sync passphrase for both copies off this PC (Settings › Sync).
            let crypto = Arc::new(sync_crypto::SyncCrypto::load(&app.data_dir));
            tauri_app.manage(crypto.clone());
            let _ = app.drive.set(Arc::new(
                drive::DriveSync::new(app.data_dir.clone(), bundled, env!("CARGO_PKG_VERSION").to_string(), host)
                    .with_crypto(crypto.clone()),
            ));
            let folder_host = Arc::new(DriveHost {
                handle: tauri_app.handle().clone(),
                app: app.clone(),
                remote: SyncRemote::Folder,
            });
            tauri_app.manage(Arc::new(folder_sync::FolderSync::new(&app.data_dir, folder_host).with_crypto(crypto)));
            tauri_app.manage(activity_sense::Sense::start(app.data_dir.clone(), app.isolated));
            let loaded =
                migrate_legacy_store(&app).and_then(|_| lock_repo(&app.repo).load().map(|_| ()).map_err(Into::into));
            if let Err(error) = loaded {
                match prompt_for_recovery(&app, &error.to_string()) {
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
                            &recovery_error.to_string(),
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
                lock_repo(&indexer.repo).install_index(index);
                // Then compress the recovery points older builds stored uncompressed, one per
                // lock, so saves carry on in between (audit 2026-11-27, B-02).
                let (mut skip, mut done) = (std::collections::HashSet::new(), 0);
                loop {
                    let step = lock_repo(&indexer.repo).compact_plain_revision(&mut skip);
                    match step {
                        Ok(Some(_)) => done += 1,
                        Ok(None) => break,
                        Err(error) => {
                            indexer.log(&format!("recovery points: compression stopped: {error}"));
                            break;
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                if done > 0 || !skip.is_empty() {
                    indexer.log(&format!(
                        "recovery points: compressed {done}; left {} that don't match their records",
                        skip.len()
                    ));
                }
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
            commands::sync::sync_health,
            commands::sync::disk_space,
            commands::sync::sync_encryption_status,
            commands::sync::sync_encryption_set,
            commands::store::store_load,
            commands::store::store_load_state,
            commands::store::store_load_history,
            commands::store::store_load_initial,
            commands::store::store_save,
            commands::store::store_save_raw,
            commands::recovery::recovery_list,
            commands::recovery::recovery_create,
            commands::recovery::recovery_keep_unsaved,
            commands::recovery::recovery_restore,
            commands::recovery::recovery_protect,
            commands::recovery::recovery_stats,
            commands::recovery::recovery_cleanup,
            commands::recovery::recovery_export_revision,
            commands::recovery::recovery_open_folder,
            commands::app::app_info,
            commands::app::idle_seconds,
            commands::app::set_quick_log_hotkey,
            commands::window::set_app_icon,
            commands::files::save_text,
            commands::files::open_text,
            commands::files::app_open_data_folder,
            commands::recovery::recovery_data_path,
            commands::app::app_version,
            commands::files::file_export,
            commands::files::file_import,
            commands::app::clipboard_read,
            commands::app::clipboard_write,
            commands::window::window_control,
            commands::window::app_set_appearance,
            commands::app::app_ready,
            commands::app::renderer_log,
            commands::app::open_external,
            commands::app::app_close_ready,
            commands::sync::drive_status,
            commands::sync::drive_set_credentials,
            commands::sync::drive_set_auto,
            commands::sync::drive_connect,
            commands::sync::drive_disconnect,
            commands::sync::drive_sync,
            commands::sync::drive_open_conflicts,
            commands::sync::folder_sync_status,
            commands::sync::folder_sync_set,
            commands::sync::folder_sync_pick,
            commands::sync::folder_sync_run,
            commands::sync::folder_sync_open_conflicts,
            commands::app::app_sense_set,
            commands::app::app_sense_get,
            commands::app::app_sense_clear,
            commands::recovery::recovery_compare,
            commands::calendar::gcal_status,
            commands::calendar::gcal_set_client,
            commands::calendar::gcal_connect,
            commands::calendar::gcal_disconnect,
            commands::calendar::gcal_calendars,
            commands::calendar::gcal_set_visible,
            commands::calendar::gcal_events,
            commands::things::things_status,
            commands::things::things_connect,
            commands::things::things_connect_from_things3,
            commands::things::things_disconnect,
            commands::things::things_view,
            commands::things::things_refresh,
            commands::things::things_set_done,
            commands::things::things_set_checklist,
            commands::things::things_schedule,
            commands::things::things_create,
            commands::things::things_update,
            commands::things::things_set_trashed,
            commands::things::things_set_canceled,
            commands::things::things_add_checklist,
            commands::things::things_open,
            macrotrack::macro_load,
            macrotrack::macro_apply,
            macrotrack::macro_fetch,
            macrotrack::macro_usda_key,
            macrotrack::macro_open_app,
            commands::app::tray_set_recent,
            commands::app::notify_actions,
            commands::app::cli_pending,
            commands::app::power_last_gap,
            commands::app::page_unsaved,
            commands::app::note_draft_keep,
            commands::app::note_draft_load,
            commands::app::assistant_info,
            commands::app::assistant_write,
            commands::app::assistant_receipt,
            commands::app::assistant_clear,
            commands::app::assistant_open_folder,
            commands::app::app_reliability,
            commands::sync::inbox_read,
            commands::sync::inbox_remove,
            commands::app::app_update_check,
            commands::app::app_update_install,
            commands::files::save_png,
        ])
        .build(context_for(&app));
    let tauri_app = match result {
        Ok(tauri_app) => tauri_app,
        Err(error) => {
            app.log(&format!("tauri failed {error}"));
            return;
        }
    };
    let exit_app = app.clone();
    tauri_app.run(move |handle, event| {
        // After a session end the page didn't answer, that line was logged instead (B-04).
        if matches!(event, tauri::RunEvent::Exit) && !session_end::unanswered(&exit_app) {
            exit_app.log(CLEAN_EXIT);
        }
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

#[cfg(test)]
mod log_tests {
    use super::{trim_log_to_launch, PreviousEnd, CLEAN_EXIT};

    fn run(text: &str) -> (Option<PreviousEnd>, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("startup.log");
        std::fs::write(&log, text).unwrap();
        let clean = trim_log_to_launch(&log, 30);
        let now = std::fs::read_to_string(&log).unwrap();
        let prev = std::fs::read_to_string(dir.path().join("startup.prev.log")).unwrap_or_default();
        (clean, now, prev)
    }

    #[test]
    fn a_run_that_crashed_is_kept_and_reported() {
        let (clean, now, prev) = run(
            "t launch pid=10 chrono=1.1.1 argv=[]\nt instance lock acquired\nt power: resumed\nt launch pid=30 chrono=1.1.1 argv=[]\n",
        );
        assert_eq!(clean, Some(PreviousEnd::Unclean));
        assert_eq!(now, "t launch pid=30 chrono=1.1.1 argv=[]\n");
        assert!(prev.contains("power: resumed") && prev.contains("pid=10"));
    }

    #[test]
    fn earlier_runs_build_up_in_startup_prev_log_up_to_its_limit() {
        // E-06: each start adds the run before to startup.prev.log instead of replacing it.
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("startup.log");
        let prev = dir.path().join("startup.prev.log");
        std::fs::write(&prev, "t launch pid=1 x\nt instance lock acquired\nt exit: clean\n").unwrap();
        std::fs::write(&log, "t launch pid=2 x\nt instance lock acquired\nt power: resumed\nt launch pid=3 x\n")
            .unwrap();
        // The run before (pid 2) has no ending, whatever the older runs in startup.prev.log say.
        assert_eq!(trim_log_to_launch(&log, 3), Some(PreviousEnd::Unclean));
        let kept = std::fs::read_to_string(&prev).unwrap();
        assert!(kept.starts_with("t launch pid=1 x\n") && kept.ends_with("t power: resumed\n"), "{kept}");
        std::fs::write(&log, format!("t launch pid=3 x\nt instance lock acquired\nt {CLEAN_EXIT}\nt launch pid=4 x\n"))
            .unwrap();
        assert_eq!(trim_log_to_launch(&log, 4), Some(PreviousEnd::Clean));
        let kept = std::fs::read_to_string(&prev).unwrap();
        assert_eq!(kept.matches(" launch pid=").count(), 3, "pids 1, 2 and 3: {kept}");
        // Only the last PREV_LOG_LIMIT bytes, from a line start.
        let filler = "t power: resumed\n".repeat(super::PREV_LOG_LIMIT / 16 + 10);
        std::fs::write(&prev, &filler).unwrap();
        std::fs::write(&log, "t launch pid=4 x\nt instance lock acquired\nt launch pid=5 x\n").unwrap();
        trim_log_to_launch(&log, 5);
        let kept = std::fs::read_to_string(&prev).unwrap();
        assert!(kept.len() <= super::PREV_LOG_LIMIT && kept.starts_with("t power") && kept.contains("pid=4"));
    }

    #[test]
    fn a_clean_exit_is_recognised_even_after_a_turned_away_copy() {
        // pid 20 was a second copy the one-copy rule turned away while pid 10 ran.
        let (clean, _, prev) = run(&format!(
            "t launch pid=10 chrono=1.1.1 argv=[]\nt instance lock acquired\nt launch pid=20 chrono=1.1.1 argv=[]\nt {CLEAN_EXIT}\nt launch pid=30 chrono=1.1.1 argv=[]\n"
        ));
        assert_eq!(clean, Some(PreviousEnd::Clean));
        assert!(prev.contains("pid=20"));
    }

    #[test]
    fn a_session_end_the_page_did_not_answer_is_not_clean() {
        // As logged at the 2026-11-27 shutdown: RunEvent::Exit's clean line can follow (B-04).
        let unanswered = crate::session_end::SESSION_END_UNANSWERED;
        let (end, _, _) = run(&format!(
            "t launch pid=10 x
t instance lock acquired
t windows session ending: page did not answer after 4509 ms
t {unanswered}
t {CLEAN_EXIT}
t launch pid=30 x
"
        ));
        assert_eq!(end, Some(PreviousEnd::SessionEndUnanswered));
        assert!(!unanswered.contains(CLEAN_EXIT));
        let answered = crate::session_end::session_end_line(true, true);
        let (end, _, _) = run(&format!(
            "t launch pid=10 x
t instance lock acquired
t {answered}
t launch pid=30 x
"
        ));
        assert_eq!(end, Some(PreviousEnd::Clean));
    }

    #[test]
    fn a_first_launch_has_nothing_to_report() {
        let (clean, now, prev) = run("t launch pid=30 chrono=1.1.1 argv=[]\n");
        assert_eq!(clean, None);
        assert_eq!(now, "t launch pid=30 chrono=1.1.1 argv=[]\n");
        assert!(prev.is_empty());
    }

    #[test]
    fn the_previous_log_is_capped_at_a_line_start() {
        let long = "t ünïcode filler line\n".repeat(20_000);
        let (_, _, prev) = run(&format!("t launch pid=10 x\nt instance lock acquired\n{long}t launch pid=30 x\n"));
        assert!(prev.len() <= super::PREV_LOG_LIMIT);
        assert!(prev.starts_with("t ünïcode"));
    }
}

#[cfg(test)]
mod replaced_tests {
    use super::*;

    #[test]
    fn a_refused_save_names_what_replaced_the_tracker() {
        // B-07: it always said Google Drive, even for folder sync and restores.
        let app = App::for_tests();
        for (by, said) in [
            (ReplacedBy::SyncFolder, "the sync folder"),
            (ReplacedBy::Restore, "a recovery point you restored"),
            (ReplacedBy::GoogleDrive, "Google Drive"),
        ] {
            let before = app.generation.load(Ordering::SeqCst);
            assert_eq!(app.replaced(by), before + 1);
            let refusal = app.stale_save();
            assert!(refusal["message"].as_str().unwrap().contains(said), "{refusal}");
            assert_eq!(refusal["stale"], json!(true));
        }
    }

    #[test]
    fn the_first_unsynced_save_is_remembered_until_a_sync() {
        // D-02: "only on this PC since" is the first change after the last good sync.
        let app = App::for_tests();
        std::fs::create_dir_all(&app.data_dir).unwrap();
        assert_eq!(app.unsynced_since(), None);
        app.mark_unsynced();
        let first = app.unsynced_since().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        app.mark_unsynced();
        assert_eq!(app.unsynced_since().unwrap(), first, "later saves keep the first moment");
        app.mark_synced();
        assert_eq!(app.unsynced_since(), None);
    }

    #[test]
    fn the_command_line_text_after_log_is_taken() {
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(cli_log_text(&args(&["Chrono.exe", "--log", "2-4pm study"])).as_deref(), Some("2-4pm study"));
        assert_eq!(
            cli_log_text(&args(&["Chrono.exe", "--log", "2-4pm", "study", "--quiet"])).as_deref(),
            Some("2-4pm study")
        );
        assert_eq!(cli_log_text(&args(&["Chrono.exe", "--log"])), None);
        assert_eq!(cli_log_text(&args(&["Chrono.exe"])), None);
        // Things commands for a ChatGPT dot go through the same queue, marked as such.
        assert_eq!(
            cli_request(&args(&["Chrono.exe", "--things", "add Buy milk | when today"])),
            Some(CliRequest { kind: "things", text: "add Buy milk | when today".into(), id: None })
        );
        assert_eq!(
            cli_request(&args(&["Chrono.exe", "--log", "2-4pm study"])),
            Some(CliRequest { kind: "log", text: "2-4pm study".into(), id: None })
        );
        // An assistant's request id (1.2.2) ends the text, like any `--` word, and is cleaned.
        assert_eq!(
            cli_request(&args(&["Chrono.exe", "--log", "2-4pm study", "--id", "k7f2"])),
            Some(CliRequest { kind: "log", text: "2-4pm study".into(), id: Some("k7f2".into()) })
        );
        assert_eq!(
            cli_request(&args(&["Chrono.exe", "--things", "done ab12", "--id", "a b;c\"rm"])).and_then(|r| r.id),
            Some("abcrm".into())
        );
        assert_eq!(cli_request(&args(&["Chrono.exe", "--log", "work", "--id", "!!"])).and_then(|r| r.id), None);
        assert_eq!(cli_request(&args(&["Chrono.exe", "--log", "work", "--id"])).and_then(|r| r.id), None);
        assert_eq!(cli_request(&args(&["Chrono.exe", "--things"])), None);
        assert_eq!(cli_request(&args(&["Chrono.exe", "--quit"])), None);
        assert_eq!(
            last_logged_at("2026-12-01T08:00:00.000Z a\n2026-12-01T09:00:00.000Z b\n\n").as_deref(),
            Some("2026-12-01T09:00:00.000Z")
        );
    }

    #[test]
    fn only_a_long_gap_is_offered() {
        let app = App::for_tests();
        app.note_gap(None, "2026-12-01T22:00:00.000Z".into(), "2026-12-02T00:30:00.000Z".into(), "sleep");
        assert!(app.last_gap.lock_ok().is_none(), "under three hours");
        app.note_gap(None, "2026-12-01T22:00:00.000Z".into(), "2026-12-02T06:30:00.000Z".into(), "sleep");
        assert_eq!(app.last_gap.lock_ok().as_ref().unwrap()["kind"], "sleep");
    }
}
