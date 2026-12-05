//! Things side panel: Today and Upcoming from Things Cloud, with check-off.
//!
//! Uses the Things Cloud connector and sync engine from the owner's Things 3
//! Windows app (`thing3thing/crates`), with its own sign-in and its own cache
//! in Chrono's data folder, so it never touches that app's files. It can mark
//! to-dos and checklist items done, move a to-do to another day and add a to-do;
//! it never deletes anything.
//! The Things Cloud password itself (Things has no tokens) and the sync key are encrypted
//! for this Windows account (DPAPI) in things-account.dat: safe from other users and from a
//! copy of the file, not from programs running as you (B-14).
//!
//! Things Cloud has no public API. The connector speaks the protocol Things for Mac uses and
//! presents itself as that app (things-cloud/src/http.rs), so Cultured Code can block it or
//! flag the account at any time (audit 2026-12-01, C-06). Disconnecting removes the sign-in.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use things_cloud::dates::{self, Date};
use things_cloud::http::HttpTransport;
use things_cloud::state::{Start, Status, TaskType};
use things_cloud::{CloudError, Secret, Transport};
use things_sync::cache::Cache;
use things_sync::model::TaskDto;
use things_sync::mutation::{Ctx, StatusArg, When};
use things_sync::{Engine, Mutation, Snapshot, WritePolicy};

use crate::platform;

pub type Res<T> = Result<T, Value>;

fn err(code: &str, message: impl Into<String>) -> Value {
    json!({ "code": code, "message": message.into() })
}

/// How far ahead Upcoming looks.
const UPCOMING_DAYS: i64 = 31;
/// Notes are trimmed to this many characters for the panel.
const NOTES_MAX: usize = 4000;
/// Windows Credential Manager entry the Things 3 app keeps its sign-in in.
const THINGS3_SERVICE: &str = "Tings 3 (Things Cloud)";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    email: String,
    password: String,
    history_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThingsStatus {
    pub connected: bool,
    pub email: Option<String>,
    /// The Things 3 app's account, when Chrono can reuse its sign-in.
    pub things3_email: Option<String>,
    pub last_sync_at: Option<i64>,
    pub last_error: Option<String>,
    /// Check-off allowed (false when the account uses a format the connector doesn't fully understand).
    pub can_write: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThingsItem {
    pub id: String,
    pub rev: u64,
    pub title: String,
    pub done: bool,
    pub evening: bool,
    pub start_date: Option<String>,
    pub deadline: Option<String>,
    pub reminder: Option<String>,
    /// Project, or area, it belongs to.
    pub context: Option<String>,
    /// The Things project id, for project tags in Chrono.
    pub project_id: Option<String>,
    pub tags: Vec<String>,
    pub checklist_done: usize,
    pub checklist_total: usize,
    pub checklist: Vec<ChecklistItem>,
    pub has_notes: bool,
    pub notes: String,
    /// The notes were cut to fit the panel, so they can only be edited in Things 3.
    pub notes_truncated: bool,
    pub repeats: bool,
    /// Shown in Today because its deadline has come, not because it was scheduled.
    pub due_only: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub rev: u64,
    pub title: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpcomingDay {
    pub date: String,
    pub items: Vec<ThingsItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThingsView {
    pub status: ThingsStatus,
    pub today: String,
    pub day: Vec<ThingsItem>,
    pub evening: Vec<ThingsItem>,
    pub upcoming: Vec<UpcomingDay>,
    /// Scheduled to-dos further out than Upcoming shows.
    pub later: usize,
    pub inbox: Vec<ThingsItem>,
    /// Open Things projects (id, title, area), offered as project tags.
    pub projects: Vec<ThingsProject>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThingsProject {
    pub id: String,
    pub title: String,
    pub area: Option<String>,
}

struct Inner {
    engine: Option<Engine>,
    email: Option<String>,
    last_sync_at: Option<i64>,
    last_error: Option<String>,
}

pub struct Things {
    dir: PathBuf,
    account_path: PathBuf,
    inner: Mutex<Inner>,
    /// The lists as last shown. While a refresh holds `inner` for its network
    /// sync, status and view answer from here instead of waiting for it.
    last_view: Mutex<Option<ThingsView>>,
}

fn now_ms() -> i64 {
    crate::time::now_ms()
}

/// A real calendar day as YYYY-MM-DD.
fn valid_day(s: &str) -> Res<String> {
    dates::parse_ymd(s).map(dates::format_ymd).ok_or_else(|| err("invalid", "That isn't a valid date."))
}

/// The panel's names for where a to-do goes.
fn parse_when(when: &str, today: Date) -> Res<When> {
    Ok(match when {
        "today" => When::Today,
        "evening" => When::Evening,
        "tomorrow" => When::Date { date: dates::format_ymd(dates::add_days(today, 1).unwrap_or(today)) },
        "anytime" => When::Anytime,
        "someday" => When::Someday,
        "inbox" => When::Inbox,
        day => {
            let date = valid_day(day).map_err(|_| err("invalid", "Unknown day."))?;
            if date.as_str() <= dates::format_ymd(today).as_str() {
                When::Today
            } else {
                When::Date { date }
            }
        }
    })
}

fn ctx() -> Ctx {
    Ctx { today: dates::today(), now: things_cloud::dates::now_ts() }
}

fn cloud_message(e: &CloudError) -> String {
    match e {
        CloudError::Unauthorized => "Things Cloud didn't accept that email and password.".into(),
        CloudError::Network(_) => "Couldn't reach Things Cloud. Check your internet connection.".into(),
        other => other.to_string(),
    }
}

impl Things {
    pub fn new(data_dir: PathBuf) -> Self {
        let things = Things {
            account_path: data_dir.join("things-account.dat"),
            dir: data_dir,
            inner: Mutex::new(Inner { engine: None, email: None, last_sync_at: None, last_error: None }),
            last_view: Mutex::new(None),
        };
        if let Some(stored) = things.load() {
            let mut inner = things.lock();
            if let Err(e) = things.open(&mut inner, &stored) {
                inner.last_error = e["message"].as_str().map(str::to_string);
            }
        }
        things
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| {
            self.inner.clear_poison();
            p.into_inner()
        })
    }

    fn load(&self) -> Option<Stored> {
        let raw = std::fs::read_to_string(&self.account_path).ok()?;
        let json = platform::decrypt(raw.trim()).ok()?;
        serde_json::from_str(&json).ok()
    }

    fn save(&self, s: &Stored) -> Res<()> {
        let raw = serde_json::to_string(s).map_err(|e| err("storage", e.to_string()))?;
        let sealed =
            platform::encrypt(&raw).map_err(|e| err("storage", format!("Couldn't protect the Things sign-in: {e}")))?;
        crate::integrity::write_file_atomic(&self.account_path, sealed.as_bytes())
            .map_err(|e| err("storage", format!("Couldn't save the Things sign-in: {e}")))
    }

    fn cache_path(&self, email: &str) -> PathBuf {
        let tag = crate::jsjson::sha256_hex(email.trim().to_lowercase().as_bytes());
        self.dir.join(format!("things-cache-{}.sqlite", &tag[..12]))
    }

    fn open(&self, inner: &mut Inner, s: &Stored) -> Res<()> {
        let transport: std::sync::Arc<dyn Transport> =
            std::sync::Arc::new(HttpTransport::new().map_err(|e| err("sync", cloud_message(&e)))?);
        let cache = Cache::open(&self.cache_path(&s.email)).map_err(|e| err("storage", e.to_string()))?;
        // Writes on (the owner asked for check-off); permanent deletions stay off.
        let policy = WritePolicy { writes: true, destructive: false };
        let mut engine = Engine::open(transport, Secret::new(s.history_key.clone()), cache, policy)
            .map_err(|e| err("sync", e.to_string()))?;
        // The cache remembers a policy from its first use; always check-off only.
        if engine.policy() != policy {
            engine.set_policy(policy).map_err(|e| err("storage", e.to_string()))?;
        }
        inner.engine = Some(engine);
        inner.email = Some(s.email.clone());
        inner.last_error = None;
        Ok(())
    }

    /// The Things 3 app's signed-in email, if it has one saved.
    fn things3_email() -> Option<String> {
        let base = std::env::var_os("APPDATA").map(PathBuf::from)?;
        let raw = std::fs::read_to_string(base.join("app.tings3.desktop").join("settings.json")).ok()?;
        let v: Value = serde_json::from_str(&raw).ok()?;
        (v["mode"] == "cloud").then(|| v["email"].as_str().map(str::to_string)).flatten().filter(|e| !e.is_empty())
    }

    /// `inner` if it is free; None while a refresh is talking to Things Cloud.
    fn try_lock(&self) -> Option<MutexGuard<'_, Inner>> {
        match self.inner.try_lock() {
            Ok(guard) => Some(guard),
            Err(std::sync::TryLockError::Poisoned(p)) => {
                self.inner.clear_poison();
                Some(p.into_inner())
            }
            Err(std::sync::TryLockError::WouldBlock) => None,
        }
    }

    fn cached_view(&self) -> Option<ThingsView> {
        self.last_view.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn status(&self) -> ThingsStatus {
        if let Some(inner) = self.try_lock() {
            return self.status_of(&inner);
        }
        match self.cached_view() {
            Some(view) => view.status,
            None => self.status_of(&self.lock()),
        }
    }

    fn status_of(&self, inner: &Inner) -> ThingsStatus {
        let connected = inner.engine.is_some();
        ThingsStatus {
            connected,
            email: inner.email.clone(),
            things3_email: if connected { None } else { Self::things3_email() },
            last_sync_at: inner.last_sync_at,
            last_error: inner.last_error.clone(),
            can_write: inner.engine.as_ref().is_some_and(|e| e.policy().writes && e.format_problems().is_empty()),
        }
    }

    /// Signs in with an email and password (checked with Things Cloud first).
    pub fn connect(&self, email: String, password: String) -> Res<ThingsStatus> {
        let email = email.trim().to_string();
        if email.is_empty() || password.is_empty() {
            return Err(err("invalid", "Enter your Things Cloud email and password."));
        }
        let transport = HttpTransport::new().map_err(|e| err("sync", cloud_message(&e)))?;
        let account =
            transport.verify(&email, &Secret::new(password.clone())).map_err(|e| err("auth", cloud_message(&e)))?;
        let stored = Stored { email, password, history_key: account.history_key.expose().to_string() };
        self.finish_connect(stored)
    }

    /// Reuses the Things 3 app's saved sign-in (Windows Credential Manager).
    pub fn connect_from_things3(&self) -> Res<ThingsStatus> {
        let email =
            Self::things3_email().ok_or_else(|| err("invalid", "The Things 3 app isn't signed in to Things Cloud."))?;
        let entry = keyring::Entry::new(THINGS3_SERVICE, &email).map_err(|e| err("storage", e.to_string()))?;
        let raw = entry.get_password().map_err(|_| {
            err("invalid", "Couldn't read the Things 3 app's sign-in. Sign in with your email and password instead.")
        })?;
        let v: Value =
            serde_json::from_str(&raw).map_err(|_| err("invalid", "The Things 3 app's sign-in couldn't be read."))?;
        let (Some(password), Some(key)) = (v["password"].as_str(), v["historyKey"].as_str()) else {
            return Err(err(
                "invalid",
                "The Things 3 app's sign-in is incomplete. Sign in with your email and password instead.",
            ));
        };
        self.finish_connect(Stored { email, password: password.to_string(), history_key: key.to_string() })
    }

    fn finish_connect(&self, stored: Stored) -> Res<ThingsStatus> {
        let mut inner = self.lock();
        // Saved only once the account opens, so a failed connect leaves nothing behind.
        self.open(&mut inner, &stored)?;
        if let Err(e) = self.save(&stored) {
            inner.engine = None;
            inner.email = None;
            return Err(e);
        }
        Ok(self.status_of(&inner))
    }

    fn remove_account(&self) -> Res<()> {
        match std::fs::remove_file(&self.account_path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(err(
                "storage",
                format!(
                    "Couldn't remove the saved Things sign-in. You are still connected; try disconnecting again ({e})."
                ),
            )),
        }
    }

    pub fn disconnect(&self) -> Res<ThingsStatus> {
        let mut inner = self.lock();
        // Do not report a successful disconnect while credentials that would
        // reconnect on the next launch are still on disk.
        self.remove_account()?;
        inner.engine = None;
        inner.email = None;
        inner.last_sync_at = None;
        inner.last_error = None;
        *self.last_view.lock().unwrap_or_else(|p| p.into_inner()) = None;
        Ok(self.status_of(&inner))
    }

    /// Pulls changes from Things Cloud, then returns the lists.
    pub fn refresh(&self) -> Res<ThingsView> {
        let mut inner = self.lock();
        if let Some(engine) = inner.engine.as_mut() {
            match engine.sync() {
                Ok(_) => {
                    let lost = settle_lost_writes(engine);
                    inner.last_sync_at = Some(now_ms());
                    inner.last_error = lost;
                }
                Err(e) => {
                    inner.last_error = Some(match &e {
                        things_sync::EngineError::Cloud(c) => cloud_message(c),
                        other => other.to_string(),
                    })
                }
            }
        }
        Ok(self.view_of(&inner))
    }

    /// The lists from the local copy, without contacting Things Cloud.
    pub fn view(&self) -> ThingsView {
        if let Some(inner) = self.try_lock() {
            return self.view_of(&inner);
        }
        match self.cached_view() {
            Some(view) => view,
            None => self.view_of(&self.lock()),
        }
    }

    /// Marks a to-do done or not done.
    pub fn set_done(&self, id: String, done: bool, base_rev: Option<u64>) -> Res<ThingsView> {
        let mut inner = self.lock();
        let engine = inner.engine.as_mut().ok_or_else(|| err("noAccount", "Connect Things first."))?;
        let m = Mutation::SetStatus { id, base_rev, status: if done { StatusArg::Completed } else { StatusArg::Open } };
        let lost = settle_lost_writes(engine);
        engine.apply(&m, false, &ctx()).map_err(|e| err("write", e.to_string()))?;
        if lost.is_some() {
            inner.last_error = lost;
        }
        Ok(self.view_of(&inner))
    }

    /// Ticks a checklist item.
    pub fn set_checklist(&self, id: String, done: bool, base_rev: Option<u64>) -> Res<ThingsView> {
        self.write(Mutation::UpdateChecklistItem { id, base_rev, title: None, completed: Some(done) })
    }

    /// Moves a to-do to Today, This Evening, Tomorrow, Anytime, Someday, the
    /// Inbox, or a day ("YYYY-MM-DD", today or later).
    pub fn schedule(&self, id: String, when: String, base_rev: Option<u64>) -> Res<ThingsView> {
        let when = parse_when(&when, dates::today())?;
        self.write(Mutation::Schedule { id, base_rev, when, reminder: None })
    }

    /// Adds a to-do. `when` is any value `schedule` takes; without one it goes
    /// to Today (or This Evening).
    pub fn create(&self, title: String, evening: bool, when: Option<String>, notes: Option<String>) -> Res<ThingsView> {
        let title = title.trim().to_string();
        if title.is_empty() {
            return Err(err("invalid", "Type a to-do first."));
        }
        let title: String = title.chars().take(500).collect();
        let when = match when.as_deref() {
            Some(w) => parse_when(w, dates::today())?,
            None if evening => When::Evening,
            None => When::Today,
        };
        let notes: String = notes.unwrap_or_default().trim().chars().take(NOTES_MAX).collect();
        self.write(Mutation::CreateTask {
            title,
            notes,
            when: Some(when),
            deadline: None,
            area_id: None,
            project_id: None,
            heading_id: None,
            tag_ids: vec![],
            checklist: vec![],
            kind: Default::default(),
            repeat: None,
            reminder: None,
        })
    }

    /// Renames a to-do, replaces its notes, or sets or clears its deadline.
    /// Fields left out are not changed.
    pub fn update(
        &self,
        id: String,
        base_rev: Option<u64>,
        title: Option<String>,
        notes: Option<String>,
        deadline: Option<Option<String>>,
    ) -> Res<ThingsView> {
        let title = match title {
            Some(t) if t.trim().is_empty() => return Err(err("invalid", "A to-do needs a title.")),
            Some(t) => Some(t.trim().chars().take(500).collect::<String>()),
            None => None,
        };
        if let Some(n) = &notes {
            if n.chars().count() > NOTES_MAX {
                return Err(err("invalid", "Those notes are too long to edit here. Open the to-do in Things 3."));
            }
        }
        let deadline = match deadline {
            Some(Some(d)) => Some(Some(valid_day(&d)?)),
            other => other,
        };
        self.write(Mutation::UpdateTask {
            id,
            base_rev,
            title,
            notes: notes.map(|n| n.trim_end().to_string()),
            deadline,
            tag_ids: None,
        })
    }

    /// Moves a to-do to the Trash, or back out of it (undo).
    pub fn set_trashed(&self, id: String, trashed: bool, base_rev: Option<u64>) -> Res<ThingsView> {
        self.write(Mutation::SetTrashed { id, base_rev, trashed })
    }

    /// Marks a to-do canceled (or open again).
    pub fn set_canceled(&self, id: String, canceled: bool, base_rev: Option<u64>) -> Res<ThingsView> {
        self.write(Mutation::SetStatus {
            id,
            base_rev,
            status: if canceled { StatusArg::Canceled } else { StatusArg::Open },
        })
    }

    /// Adds a checklist item to the end of a to-do's checklist.
    pub fn add_checklist(&self, task_id: String, title: String) -> Res<ThingsView> {
        let title = title.trim().to_string();
        if title.is_empty() {
            return Err(err("invalid", "Type a checklist item first."));
        }
        self.write(Mutation::AddChecklistItem { task_id, title: title.chars().take(500).collect() })
    }

    fn write(&self, m: Mutation) -> Res<ThingsView> {
        let mut inner = self.lock();
        let engine = inner.engine.as_mut().ok_or_else(|| err("noAccount", "Connect Things first."))?;
        let lost = settle_lost_writes(engine);
        engine.apply(&m, false, &ctx()).map_err(|e| err("write", e.to_string()))?;
        if lost.is_some() {
            inner.last_error = lost;
        }
        Ok(self.view_of(&inner))
    }

    fn view_of(&self, inner: &Inner) -> ThingsView {
        let today = dates::today();
        let snap = inner.engine.as_ref().map(|e| e.snapshot()).unwrap_or_default();
        let (day, evening, upcoming, later, inbox) = lists(&snap, today);
        let projects = snap
            .tasks
            .iter()
            .filter(|t| {
                t.task_type == TaskType::Project && !t.trashed && t.status == Status::Open && !t.title.trim().is_empty()
            })
            .map(|t| ThingsProject {
                id: t.id.clone(),
                title: t.title.clone(),
                area: t.area_id.as_deref().and_then(|a| snap.areas.iter().find(|x| x.id == a)).map(|a| a.title.clone()),
            })
            .collect();
        let view = ThingsView {
            status: self.status_of(inner),
            today: dates::format_ymd(today),
            day,
            evening,
            upcoming,
            later,
            inbox,
            projects,
        };
        *self.last_view.lock().unwrap_or_else(|p| p.into_inner()) = Some(view.clone());
        view
    }
}

/// Today (day, then This Evening), the next fortnight by day, and how many
/// scheduled to-dos lie beyond it. Same rules as the Things 3 app's lists.
#[allow(clippy::type_complexity)]
fn lists(snap: &Snapshot, today: Date) -> (Vec<ThingsItem>, Vec<ThingsItem>, Vec<UpcomingDay>, usize, Vec<ThingsItem>) {
    let ymd = dates::format_ymd;
    let (today_s, horizon) = (ymd(today), ymd(dates::add_days(today, UPCOMING_DAYS).unwrap_or(today)));
    let by_id: std::collections::HashMap<&str, &TaskDto> = snap.tasks.iter().map(|t| (t.id.as_str(), t)).collect();
    let open_parent = |id: &Option<String>| {
        id.as_deref().and_then(|p| by_id.get(p)).is_none_or(|p| !p.trashed && p.status == Status::Open)
    };
    let live = |t: &TaskDto| {
        !t.trashed && t.status == Status::Open && open_parent(&t.heading_id) && open_parent(&t.project_id)
    };
    let scheduled_today =
        |t: &TaskDto| t.start != Start::Inbox && t.start_date.as_deref().is_some_and(|d| d <= today_s.as_str());
    // Things also shows a to-do in Today once its deadline arrives.
    let due = |t: &TaskDto| t.deadline.as_deref().is_some_and(|d| d <= today_s.as_str());
    let in_today = |t: &TaskDto| scheduled_today(t) || due(t);
    // Ticked off today: stays in the list, checked, so it can be unticked.
    let done_today = |t: &TaskDto| {
        t.status == Status::Completed
            && !t.trashed
            && t.completed_at
                .and_then(|ms| crate::time::Timestamp::from_millisecond(ms as i64).ok())
                .is_some_and(|t| crate::time::local_date(t) == today)
    };
    let item = |t: &TaskDto| {
        let mut checklist: Vec<_> = snap.checklist.iter().filter(|c| c.task_id == t.id).collect();
        checklist.sort_by(|a, b| a.index.cmp(&b.index).then_with(|| a.id.cmp(&b.id)));
        let context = t
            .project_id
            .as_deref()
            .and_then(|p| by_id.get(p))
            .map(|p| p.title.clone())
            .or_else(|| {
                t.area_id.as_deref().and_then(|a| snap.areas.iter().find(|x| x.id == a)).map(|a| a.title.clone())
            })
            .filter(|s| !s.is_empty());
        ThingsItem {
            id: t.id.clone(),
            rev: t.rev,
            title: if t.title.trim().is_empty() { "New To-Do".into() } else { t.title.clone() },
            done: t.status == Status::Completed,
            evening: t.evening,
            start_date: t.start_date.clone(),
            deadline: t.deadline.clone(),
            reminder: t.reminder.clone(),
            context,
            project_id: t.project_id.clone(),
            tags: t
                .tag_ids
                .iter()
                .filter_map(|id| snap.tags.iter().find(|g| &g.id == id))
                .map(|g| g.title.clone())
                .collect(),
            checklist_done: checklist.iter().filter(|c| c.completed).count(),
            checklist_total: checklist.len(),
            checklist: checklist
                .iter()
                .map(|c| ChecklistItem { id: c.id.clone(), rev: c.rev, title: c.title.clone(), done: c.completed })
                .collect(),
            has_notes: !t.notes.trim().is_empty(),
            notes: t.notes.trim().chars().take(NOTES_MAX).collect(),
            notes_truncated: t.notes.trim().chars().count() > NOTES_MAX,
            repeats: t.repeat.is_some(),
            due_only: due(t) && !scheduled_today(t),
        }
    };
    let tasks: Vec<&TaskDto> = snap.tasks.iter().filter(|t| t.task_type == TaskType::Task).collect();
    let mut todays: Vec<&TaskDto> =
        tasks.iter().copied().filter(|t| in_today(t) && (live(t) || done_today(t))).collect();
    todays.sort_by(|a, b| a.today_index.cmp(&b.today_index).then(a.index.cmp(&b.index)).then_with(|| a.id.cmp(&b.id)));
    let day = todays.iter().filter(|t| !t.evening).map(|t| item(t)).collect();
    let evening = todays.iter().filter(|t| t.evening).map(|t| item(t)).collect();

    let mut ahead: Vec<&TaskDto> = tasks
        .iter()
        .copied()
        .filter(|t| live(t) && t.start_date.as_deref().is_some_and(|d| d > today_s.as_str()))
        .collect();
    ahead.sort_by(|a, b| a.start_date.cmp(&b.start_date).then(a.index.cmp(&b.index)).then_with(|| a.id.cmp(&b.id)));
    let later = ahead.iter().filter(|t| t.start_date.as_deref().is_some_and(|d| d > horizon.as_str())).count();
    let mut upcoming: Vec<UpcomingDay> = Vec::new();
    for t in ahead.iter().filter(|t| t.start_date.as_deref().is_some_and(|d| d <= horizon.as_str())) {
        let date = t.start_date.clone().unwrap_or_default();
        match upcoming.last_mut() {
            Some(g) if g.date == date => g.items.push(item(t)),
            _ => upcoming.push(UpcomingDay { date, items: vec![item(t)] }),
        }
    }
    let mut inbox: Vec<&TaskDto> =
        tasks.iter().copied().filter(|t| live(t) && t.start == Start::Inbox && !due(t)).collect();
    inbox.sort_by(|a, b| a.index.cmp(&b.index).then_with(|| a.id.cmp(&b.id)));
    let inbox = inbox.iter().map(|t| item(t)).collect();
    (day, evening, upcoming, later, inbox)
}

/// A change whose outcome was unknown (Things Cloud timed out, or Chronus closed while sending)
/// and that a full sync then didn't find was never saved. The engine keeps it open, which
/// refuses every later change until it's dismissed, and nothing in Chronus dismissed it: one
/// lost change stopped every edit from the panel and the dot for good (final audit 2026-12-05,
/// IS1). An unknown outcome is first settled by a sync (found: saved; not found: missing);
/// missing ones are then dismissed. Returns what to tell the owner, or None.
fn settle_lost_writes(engine: &mut Engine) -> Option<String> {
    use things_sync::cache::JournalStatus;
    let open = engine.issues().ok()?;
    if open.is_empty() {
        return None;
    }
    if open.iter().any(|e| e.status != JournalStatus::Missing) {
        engine.sync().ok()?;
    }
    let lost: Vec<String> = engine
        .issues()
        .ok()?
        .into_iter()
        .filter(|e| e.status == JournalStatus::Missing)
        .filter(|e| engine.dismiss_issue(e.id).is_ok())
        .map(|e| e.summary)
        .collect();
    (!lost.is_empty()).then(|| {
        format!("Didn't reach Things Cloud, so not saved: {}. Do it again if you still want it.", lost.join("; "))
    })
}

#[cfg(test)]
mod lost_write_tests {
    use super::*;
    use things_cloud::fake::{FailMode, FakeCloud};
    use things_cloud::{id, Item};

    // IS1: a tick that timed out and never reached Things Cloud blocked every later change.
    #[test]
    fn a_change_that_never_reached_things_cloud_doesnt_block_the_next() {
        let dir = std::env::temp_dir().join(format!("chrono-things-lost-{}", id::new_id()));
        let (a, b) = (id::new_id(), id::new_id());
        let items = vec![
            Item::new(&a, "Task6", 0, json!({ "tt": "Buy milk", "st": 1 })),
            Item::new(&b, "Task6", 0, json!({ "tt": "Call mum", "st": 1 })),
        ];
        let fake = std::sync::Arc::new(FakeCloud::persistent(dir.join("history.json"), move || vec![items]));
        let cache = Cache::open(&dir.join("c.sqlite")).unwrap();
        let mut engine =
            Engine::open(fake.clone(), fake.history_key(), cache, WritePolicy { writes: true, destructive: false })
                .unwrap();
        engine.sync().unwrap();
        let things = Things {
            dir: dir.clone(),
            account_path: dir.join("synthetic-account.dat"),
            inner: Mutex::new(Inner {
                engine: Some(engine),
                email: Some("synthetic@example.test".into()),
                last_sync_at: None,
                last_error: None,
            }),
            last_view: Mutex::new(None),
        };
        fake.fail_next_commit(FailMode::UncertainNotApplied);
        assert!(things.set_done(a.clone(), true, None).is_err(), "the timed-out tick reports an error");
        // Before the fix every later change failed here: "An earlier change has an unknown outcome."
        things.set_done(b.clone(), true, None).expect("the next change goes through");
        let inner = things.lock();
        let message = inner.last_error.clone().unwrap_or_default();
        assert!(message.starts_with("Didn't reach Things Cloud, so not saved:"), "{message}");
        let snap = inner.engine.as_ref().unwrap().snapshot();
        let status = |id: &str| snap.tasks.iter().find(|t| t.id == id).map(|t| t.status);
        assert_eq!(status(&b), Some(Status::Completed));
        assert_eq!(status(&a), Some(Status::Open), "the lost tick wasn't saved");
        drop(inner);
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use things_cloud::fake::FakeCloud;
    use things_cloud::{id, Item};

    fn engine_with(items: Vec<Item>) -> Engine {
        let dir = std::env::temp_dir().join(format!("chrono-things-test-{}", id::new_id()));
        let fake = std::sync::Arc::new(FakeCloud::persistent(dir.join("history.json"), move || vec![items]));
        let cache = Cache::open(&dir.join("c.sqlite")).unwrap();
        let mut e =
            Engine::open(fake.clone(), fake.history_key(), cache, WritePolicy { writes: true, destructive: false })
                .unwrap();
        e.sync().unwrap();
        e
    }

    #[test]
    fn removing_saved_account_handles_existing_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let things = Things {
            dir: dir.path().to_path_buf(),
            account_path: dir.path().join("synthetic-account.dat"),
            inner: Mutex::new(Inner { engine: None, email: None, last_sync_at: None, last_error: None }),
            last_view: Mutex::new(None),
        };
        std::fs::write(&things.account_path, b"synthetic account marker").unwrap();
        things.remove_account().unwrap();
        assert!(!things.account_path.exists());
        things.remove_account().unwrap();
    }

    #[test]
    fn failed_disconnect_keeps_the_connected_session_and_reports_storage_error() {
        let dir = tempfile::tempdir().unwrap();
        let account_path = dir.path().join("synthetic-account.dat");
        // A directory at the file path makes remove_file fail on every platform.
        std::fs::create_dir(&account_path).unwrap();
        let things = Things {
            dir: dir.path().to_path_buf(),
            account_path,
            inner: Mutex::new(Inner {
                engine: Some(engine_with(vec![])),
                email: Some("synthetic@example.test".into()),
                last_sync_at: Some(123),
                last_error: None,
            }),
            last_view: Mutex::new(None),
        };
        let error = match things.disconnect() {
            Err(error) => error,
            Ok(_) => panic!("failed credential deletion must be reported"),
        };
        assert_eq!(error["code"], "storage");
        let inner = things.lock();
        assert!(inner.engine.is_some());
        assert_eq!(inner.email.as_deref(), Some("synthetic@example.test"));
        assert_eq!(inner.last_sync_at, Some(123));
        assert!(things.account_path.is_dir());
    }

    #[test]
    fn lists_today_evening_upcoming_and_check_off() {
        let today = dates::today();
        let ts = dates::date_to_wire;
        let (a, b, c, d, p) = (id::new_id(), id::new_id(), id::new_id(), id::new_id(), id::new_id());
        let mut e = engine_with(vec![
            Item::new(&p, "Task6", 0, json!({ "tt": "Classes", "tp": 1 })),
            Item::new(
                &a,
                "Task6",
                0,
                json!({ "tt": "Read ch. 4", "st": 1, "sr": ts(today), "tir": ts(today), "pr": [p] }),
            ),
            Item::new(
                &b,
                "Task6",
                0,
                json!({ "tt": "Call home", "st": 1, "sr": ts(today), "tir": ts(today), "sb": 1 }),
            ),
            Item::new(
                &c,
                "Task6",
                0,
                json!({ "tt": "Quiz", "st": 2, "sr": ts(dates::add_days(today, 3).unwrap()), "tir": ts(dates::add_days(today, 3).unwrap()) }),
            ),
            Item::new(&d, "Task6", 0, json!({ "tt": "Inbox thing", "st": 0 })),
        ]);
        let (day, evening, upcoming, later, inbox) = lists(&e.snapshot(), today);
        assert_eq!(inbox.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Inbox thing"]);
        assert_eq!(day.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Read ch. 4"]);
        assert_eq!(day[0].context.as_deref(), Some("Classes"));
        assert_eq!(evening.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Call home"]);
        assert_eq!(upcoming.len(), 1);
        assert_eq!(upcoming[0].items[0].title, "Quiz");
        assert_eq!(later, 0);

        // Tick it off: it stays in Today, checked; untick brings it back.
        let rev = day[0].rev;
        e.apply(
            &Mutation::SetStatus { id: a.clone(), base_rev: Some(rev), status: StatusArg::Completed },
            false,
            &ctx(),
        )
        .unwrap();
        let (day, ..) = lists(&e.snapshot(), today);
        assert!(day.iter().any(|i| i.id == a && i.done));
        e.apply(&Mutation::SetStatus { id: a.clone(), base_rev: None, status: StatusArg::Open }, false, &ctx())
            .unwrap();
        let (day, ..) = lists(&e.snapshot(), today);
        assert!(day.iter().any(|i| i.id == a && !i.done));
    }
}

#[cfg(test)]
mod more_tests {
    use super::*;
    use things_cloud::fake::FakeCloud;
    use things_cloud::{id, Item};

    #[test]
    fn deadlines_checklists_scheduling_and_adding() {
        let today = dates::today();
        let ts = dates::date_to_wire;
        let (due, task, cl) = (id::new_id(), id::new_id(), id::new_id());
        let dir = std::env::temp_dir().join(format!("chrono-things-test-{}", id::new_id()));
        let items = vec![
            // anytime, no start date, deadline today: Things shows it in Today
            Item::new(&due, "Task6", 0, json!({ "tt": "Essay", "st": 1, "dd": ts(today) })),
            Item::new(
                &task,
                "Task6",
                0,
                json!({ "tt": "Lab", "st": 1, "sr": ts(today), "tir": ts(today), "nt": "Bring goggles" }),
            ),
            Item::new(&cl, "ChecklistItem3", 0, json!({ "tt": "Step 1", "ts": [task] })),
        ];
        let fake = std::sync::Arc::new(FakeCloud::persistent(dir.join("history.json"), move || vec![items]));
        let cache = Cache::open(&dir.join("c.sqlite")).unwrap();
        let mut e =
            Engine::open(fake.clone(), fake.history_key(), cache, WritePolicy { writes: true, destructive: false })
                .unwrap();
        e.sync().unwrap();
        let (day, ..) = lists(&e.snapshot(), today);
        let essay = day.iter().find(|i| i.id == due).expect("deadline-only to-do in Today");
        assert!(essay.due_only);
        let lab = day.iter().find(|i| i.id == task).unwrap();
        assert_eq!(lab.checklist.len(), 1);
        assert!(lab.has_notes);

        // tick the checklist item
        let item = &lab.checklist[0];
        e.apply(
            &Mutation::UpdateChecklistItem {
                id: item.id.clone(),
                base_rev: Some(item.rev),
                title: None,
                completed: Some(true),
            },
            false,
            &ctx(),
        )
        .unwrap();
        let (day, ..) = lists(&e.snapshot(), today);
        assert!(day.iter().find(|i| i.id == task).unwrap().checklist[0].done);

        // move to This Evening
        e.apply(
            &Mutation::Schedule { id: task.clone(), base_rev: None, when: When::Evening, reminder: None },
            false,
            &ctx(),
        )
        .unwrap();
        let (_, evening, ..) = lists(&e.snapshot(), today);
        assert!(evening.iter().any(|i| i.id == task));

        // add a to-do to Today
        e.apply(
            &Mutation::CreateTask {
                title: "New one".into(),
                notes: String::new(),
                when: Some(When::Today),
                deadline: None,
                area_id: None,
                project_id: None,
                heading_id: None,
                tag_ids: vec![],
                checklist: vec![],
                kind: Default::default(),
                repeat: None,
                reminder: None,
            },
            false,
            &ctx(),
        )
        .unwrap();
        let (day, ..) = lists(&e.snapshot(), today);
        assert!(day.iter().any(|i| i.title == "New one" && !i.done));
    }
}

#[cfg(test)]
mod real_cache {
    use super::*;

    /// Reads a copy of a real Things cache offline and prints list sizes.
    /// Run with CHRONO_THINGS_CACHE=<copy.sqlite> cargo test real_cache -- --ignored --nocapture
    #[test]
    #[ignore]
    fn reads_a_real_cache() {
        let Ok(path) = std::env::var("CHRONO_THINGS_CACHE") else { return };
        let cache = Cache::open(std::path::Path::new(&path)).unwrap();
        let transport: std::sync::Arc<dyn Transport> = std::sync::Arc::new(HttpTransport::new().unwrap());
        let email = Things::things3_email().expect("Things 3 app signed in");
        let raw = keyring::Entry::new(THINGS3_SERVICE, &email).unwrap().get_password().unwrap();
        let key = serde_json::from_str::<Value>(&raw).unwrap()["historyKey"].as_str().unwrap().to_string();
        let e = Engine::open(transport, Secret::new(key), cache, WritePolicy::default()).unwrap();
        let snap = e.snapshot();
        let (day, evening, upcoming, later, _inbox) = lists(&snap, dates::today());
        println!("tasks in cache: {}; today: {} (+{} evening); upcoming days: {} ({} to-dos); later: {}; format problems: {}",
            snap.tasks.len(), day.len(), evening.len(), upcoming.len(), upcoming.iter().map(|g| g.items.len()).sum::<usize>(), later, e.format_problems().len());
    }
}

#[cfg(test)]
mod editing_tests {
    use super::*;
    use things_cloud::fake::FakeCloud;
    use things_cloud::{id, Item};

    fn things_with(items: Vec<Item>) -> Things {
        let dir = std::env::temp_dir().join(format!("chrono-things-test-{}", id::new_id()));
        let fake = std::sync::Arc::new(FakeCloud::persistent(dir.join("history.json"), move || vec![items]));
        let cache = Cache::open(&dir.join("c.sqlite")).unwrap();
        let mut e =
            Engine::open(fake.clone(), fake.history_key(), cache, WritePolicy { writes: true, destructive: false })
                .unwrap();
        e.sync().unwrap();
        Things {
            dir: dir.clone(),
            account_path: dir.join("synthetic-account.dat"),
            inner: Mutex::new(Inner {
                engine: Some(e),
                email: Some("synthetic@example.test".into()),
                last_sync_at: None,
                last_error: None,
            }),
            last_view: Mutex::new(None),
        }
    }

    #[test]
    fn when_values_the_panel_sends() {
        let today = dates::ymd(2026, 11, 6).unwrap();
        assert_eq!(parse_when("inbox", today).unwrap(), When::Inbox);
        assert_eq!(parse_when("anytime", today).unwrap(), When::Anytime);
        assert_eq!(parse_when("tomorrow", today).unwrap(), When::Date { date: "2026-11-07".into() });
        assert_eq!(parse_when("2026-12-25", today).unwrap(), When::Date { date: "2026-12-25".into() });
        assert_eq!(parse_when("2026-11-06", today).unwrap(), When::Today, "today's date means Today");
        assert!(parse_when("2026-02-30", today).is_err());
        assert!(parse_when("next week", today).is_err());
    }

    #[test]
    fn rename_notes_deadline_checklist_trash_and_cancel() {
        let today = dates::today();
        let ts = dates::date_to_wire;
        let task = id::new_id();
        let things = things_with(vec![Item::new(
            &task,
            "Task6",
            0,
            json!({ "tt": "Lab", "st": 1, "sr": ts(today), "tir": ts(today) }),
        )]);
        let find = |v: &ThingsView| {
            v.day
                .iter()
                .chain(v.evening.iter())
                .chain(v.inbox.iter())
                .chain(v.upcoming.iter().flat_map(|g| g.items.iter()))
                .find(|i| i.id == task)
                .cloned()
        };

        let v = things
            .update(task.clone(), None, Some("  Lab report ".into()), Some("Bring goggles".into()), None)
            .unwrap();
        let it = find(&v).unwrap();
        assert_eq!(it.title, "Lab report");
        assert_eq!(it.notes, "Bring goggles");
        assert!(!it.notes_truncated);
        assert!(things.update(task.clone(), None, Some("   ".into()), None, None).is_err(), "a blank title is refused");

        let due = dates::format_ymd(dates::add_days(today, 5).unwrap());
        let v = things.update(task.clone(), None, None, None, Some(Some(due.clone()))).unwrap();
        assert_eq!(find(&v).unwrap().deadline.as_deref(), Some(due.as_str()));
        let v = things.update(task.clone(), None, None, None, Some(None)).unwrap();
        assert_eq!(find(&v).unwrap().deadline, None);

        let v = things.add_checklist(task.clone(), "Step 1".into()).unwrap();
        assert_eq!(find(&v).unwrap().checklist.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Step 1"]);

        let v = things.schedule(task.clone(), "inbox".into(), None).unwrap();
        assert!(v.inbox.iter().any(|i| i.id == task));
        let later = dates::format_ymd(dates::add_days(today, 3).unwrap());
        let v = things.schedule(task.clone(), later.clone(), None).unwrap();
        assert!(v.upcoming.iter().any(|g| g.date == later && g.items.iter().any(|i| i.id == task)));

        let v = things.set_trashed(task.clone(), true, None).unwrap();
        assert!(find(&v).is_none(), "a trashed to-do leaves every list");
        let v = things.set_trashed(task.clone(), false, None).unwrap();
        assert!(find(&v).is_some(), "undo brings it back");

        let v = things.create("Inbox idea".into(), false, Some("inbox".into()), None).unwrap();
        assert!(v.inbox.iter().any(|i| i.title == "Inbox idea"));

        let v = things.set_canceled(task.clone(), true, None).unwrap();
        assert!(find(&v).is_none());
    }
}
