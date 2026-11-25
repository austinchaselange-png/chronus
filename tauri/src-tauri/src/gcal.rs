//! Google Calendar side panel: a read-only view of the owner's calendars,
//! ported from the Things 3 Windows client.
//!
//! Deliberately separate from the tracker: it has its own Google sign-in
//! (scope `calendar.readonly`, so it can never change an event), its own
//! encrypted account file and its own cache. Nothing here touches
//! time-tracker.json or Drive sync.
//!
//! Sign-in is the installed-app flow (PKCE and a one-time loopback redirect).
//! The last events seen are kept in `calendar-cache.json` so the panel opens
//! instantly and works offline; disconnecting deletes it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::platform;

const SCOPES: &str = "openid email https://www.googleapis.com/auth/calendar.readonly";
const API: &str = "https://www.googleapis.com/calendar/v3";
/// Cached events further than this from today are dropped.
const CACHE_DAYS: i64 = 400;
/// Calendars fetched side by side for one request.
const WORKERS: usize = 4;
/// Requests to Google in flight at once, across every month being loaded.
const MAX_IN_FLIGHT: usize = 6;
/// Pages (of up to 2500 events) read per calendar and range before giving up.
const MAX_PAGES: usize = 20;
/// Only the fields the panel shows are downloaded.
/// Same fields, plus the event's label (Google's custom labels and colours, July 2026).
const EVENT_FIELDS_LABELS: &str = "items(id,status,summary,description,location,htmlLink,hangoutLink,colorId,eventLabelId,start,end,transparency,attendees(self,responseStatus),organizer(displayName,email,self)),nextPageToken";
const EVENT_FIELDS: &str = "items(id,status,summary,description,location,htmlLink,hangoutLink,colorId,start,end,transparency,attendees(self,responseStatus),organizer(displayName,email,self)),nextPageToken";

pub type Res<T> = Result<T, Value>;

fn err(code: &str, message: impl Into<String>) -> Value {
    json!({ "code": code, "message": message.into() })
}

// ---------- colours ----------
//
// Google's API still reports colours from its original ("classic") palette,
// but calendar.google.com shows a newer, deeper version of each one. These
// tables translate, so the panel matches what the owner sees in Google
// Calendar. A calendar with a custom colour keeps exactly that colour.

/// Event colours: colorId, classic hex, colour shown in Google Calendar today.
const EVENT_COLORS: [(&str, &str, &str); 11] = [
    ("1", "#a4bdfc", "#7986cb"),  // Lavender
    ("2", "#7ae7bf", "#33b679"),  // Sage
    ("3", "#dbadff", "#8e24aa"),  // Grape
    ("4", "#ff887c", "#e67c73"),  // Flamingo
    ("5", "#fbd75b", "#f6bf26"),  // Banana
    ("6", "#ffb878", "#f4511e"),  // Tangerine
    ("7", "#46d6db", "#039be5"),  // Peacock
    ("8", "#e1e1e1", "#616161"),  // Graphite
    ("9", "#5484ed", "#3f51b5"),  // Blueberry
    ("10", "#51b749", "#0b8043"), // Basil
    ("11", "#dc2127", "#d50000"), // Tomato
];

/// Calendar colours: colorId, classic hex the API returns, colour shown today.
const CALENDAR_COLORS: [(&str, &str, &str); 24] = [
    ("1", "#ac725e", "#795548"),  // Cocoa
    ("2", "#d06b64", "#e67c73"),  // Flamingo
    ("3", "#f83a22", "#d50000"),  // Tomato
    ("4", "#fa573c", "#f4511e"),  // Tangerine
    ("5", "#ff7537", "#ef6c00"),  // Pumpkin
    ("6", "#ffad46", "#f09300"),  // Mango
    ("7", "#42d692", "#009688"),  // Eucalyptus
    ("8", "#16a765", "#0b8043"),  // Basil
    ("9", "#7bd148", "#7cb342"),  // Pistachio
    ("10", "#b3dc6c", "#c0ca33"), // Avocado
    ("11", "#fbe983", "#e4c441"), // Citron
    ("12", "#fad165", "#f6bf26"), // Banana
    ("13", "#92e1c0", "#33b679"), // Sage
    ("14", "#9fe1e7", "#039be5"), // Peacock
    ("15", "#9fc6e7", "#4285f4"), // Cobalt
    ("16", "#4986e7", "#3f51b5"), // Blueberry
    ("17", "#9a9cff", "#7986cb"), // Lavender
    ("18", "#b99aff", "#b39ddb"), // Wisteria
    ("19", "#c2c2c2", "#616161"), // Graphite
    ("20", "#cabdbf", "#a79b8e"), // Birch
    ("21", "#cca6ac", "#ad1457"), // Radicchio
    ("22", "#f691b2", "#d81b60"), // Cherry Blossom
    ("23", "#cd74e6", "#8e24aa"), // Grape
    ("24", "#a47ae2", "#9e69af"), // Amethyst
];

/// The colour Google Calendar shows for an event's own colorId, if it has one.
fn event_color(color_id: &str) -> Option<&'static str> {
    EVENT_COLORS.iter().find(|(id, ..)| *id == color_id).map(|(_, _, shown)| *shown)
}

/// The colour Google Calendar shows for a calendar: its backgroundColor,
/// translated when it is one of the preset (classic) colours.
fn calendar_color(color_id: Option<&str>, background: Option<&str>) -> String {
    match background {
        Some(bg) => modern(bg),
        None => color_id
            .and_then(|id| CALENDAR_COLORS.iter().find(|(i, ..)| *i == id))
            .map(|(_, _, shown)| shown.to_string())
            .unwrap_or_else(|| "#4285f4".into()),
    }
}

/// Translates any classic palette colour to today's; other colours pass through.
fn modern(hex: &str) -> String {
    let hex = hex.trim();
    CALENDAR_COLORS
        .iter()
        .chain(EVENT_COLORS.iter())
        .find(|(_, classic, _)| classic.eq_ignore_ascii_case(hex))
        .map(|(_, _, shown)| shown.to_string())
        .unwrap_or_else(|| hex.to_ascii_lowercase())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalStatus {
    pub configured: bool,
    pub connected: bool,
    pub email: Option<String>,
    /// Epoch ms of the last successful fetch from Google.
    pub last_sync_at: Option<i64>,
    pub last_error: Option<String>,
    /// Google stopped accepting the saved sign-in (expired or removed): the account is still
    /// named but has no token. Survives a restart, unlike `last_error`.
    pub needs_reconnect: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarInfo {
    pub id: String,
    pub name: String,
    pub color: String,
    pub primary: bool,
    pub visible: bool,
    /// The calendar's custom event labels (name + colour), if it has any.
    #[serde(default)]
    pub labels: Vec<EventLabel>,
}

/// A custom label from Google Calendar: events with it show in its colour.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EventLabel {
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalEvent {
    pub id: String,
    pub calendar_id: String,
    pub title: String,
    /// "YYYY-MM-DD" for all-day events (end is exclusive), RFC 3339 otherwise.
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub link: Option<String>,
    pub meet: Option<String>,
    pub color: String,
    /// The name of the event's custom label, if it has one.
    #[serde(default)]
    pub label: Option<String>,
    pub declined: bool,
    pub free: bool,
    pub organizer: Option<String>,
    pub attendees: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventsResult {
    pub events: Vec<CalEvent>,
    /// Google couldn't be reached; these come from the cache.
    pub stale: bool,
    /// Some calendars couldn't be fetched; their events come from the cache.
    pub partial: bool,
    pub fetched_at: Option<i64>,
}

/// Secrets and preferences, stored encrypted (DPAPI) in calendar-account.dat.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Stored {
    client_id: Option<String>,
    client_secret: Option<String>,
    refresh_token: Option<String>,
    email: Option<String>,
    visibility: HashMap<String, bool>,
}

/// What's on disk unencrypted: no secrets, just what to show offline.
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Cache {
    calendars: Vec<CalendarInfo>,
    events: BTreeMap<String, CalEvent>,
    fetched_at: Option<i64>,
}

struct Access {
    token: String,
    expires: Instant,
}

/// Caps the number of requests to Google in flight at once.
struct Gate {
    busy: Mutex<usize>,
    freed: Condvar,
}

struct GatePass<'a>(&'a Gate);

impl Gate {
    fn enter(&self) -> GatePass<'_> {
        let mut n = self.busy.lock().unwrap_or_else(|p| p.into_inner());
        while *n >= MAX_IN_FLIGHT {
            n = self.freed.wait(n).unwrap_or_else(|p| p.into_inner());
        }
        *n += 1;
        GatePass(self)
    }
}

impl Drop for GatePass<'_> {
    fn drop(&mut self) {
        *self.0.busy.lock().unwrap_or_else(|p| p.into_inner()) -= 1;
        self.0.freed.notify_one();
    }
}

pub struct GCal {
    account_path: PathBuf,
    cache_path: PathBuf,
    stored: Mutex<Option<Stored>>,
    /// Serializes read-modify-write of the encrypted account file.
    update_lock: Mutex<()>,
    access: Mutex<Option<Access>>,
    cache: Mutex<Option<Cache>>,
    /// Serializes cache writes to disk.
    cache_write: Mutex<()>,
    last_error: Mutex<Option<String>>,
    /// Changes on connect, disconnect and client change. A fetch that started
    /// under an older account doesn't write into the new account's cache.
    account_gen: AtomicU64,
    gate: Gate,
}

/// One shared client (cheap to clone), so connections to Google are reused.
fn http() -> reqwest::blocking::Client {
    static CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::blocking::Client::builder().timeout(Duration::from_secs(60)).build().expect("http client")
        })
        .clone()
}

/// Revokes a Google token. Ok(()) only when Google confirms it (or says it was already invalid).
fn revoke(token: &str) -> Result<(), String> {
    match http().post("https://oauth2.googleapis.com/revoke").form(&[("token", token)]).send() {
        Ok(r) if r.status().is_success() || r.status().as_u16() == 400 => Ok(()),
        Ok(r) => Err(format!("Google answered {}", r.status())),
        Err(e) => Err(format!("couldn't reach Google: {e}")),
    }
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                match std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(v) => {
                        out.push(v);
                        i += 2;
                    }
                    None => out.push(b'%'),
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn respond(stream: &mut TcpStream, title: &str, body: &str) {
    let page = format!(
        "<!doctype html><meta charset=utf-8><title>{title}</title><body style=\"font:15px system-ui;background:#1e1e1e;color:#eee;display:grid;place-items:center;height:90vh\"><div style=\"text-align:center\"><h2>{title}</h2><p>{body}</p></div>"
    );
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
}

/// Waits (up to 3 minutes) for Google to redirect the browser back with a code.
fn wait_for_code(listener: &TcpListener, state: &str) -> Res<String> {
    listener.set_nonblocking(true).map_err(|e| err("storage", e.to_string()))?;
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("");
                let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
                let param = |k: &str| {
                    query
                        .split('&')
                        .find_map(|kv| kv.split_once('=').filter(|(a, _)| *a == k).map(|(_, v)| percent_decode(v)))
                };
                // Only the browser we sent to Google carries our `state`. Anything
                // else (another program, a favicon request) is ignored, errors included.
                if param("state").as_deref() != Some(state) {
                    respond(&mut stream, "Chronus", "Waiting for Google…");
                    continue;
                }
                if let Some(e) = param("error") {
                    respond(
                        &mut stream,
                        "Google Calendar wasn't connected",
                        "You can close this tab and try again in Chronus.",
                    );
                    return Err(err(
                        "rejected",
                        if e == "access_denied" {
                            "You declined access to Google Calendar.".to_string()
                        } else {
                            format!("Google returned: {e}")
                        },
                    ));
                }
                match param("code") {
                    Some(code) => {
                        respond(
                            &mut stream,
                            "Google Calendar is connected",
                            "You can close this tab and go back to Chronus.",
                        );
                        return Ok(code);
                    }
                    None => respond(&mut stream, "Chronus", "Waiting for Google…"),
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(150)),
            Err(e) => return Err(err("storage", e.to_string())),
        }
    }
    Err(err("uncertain", "Timed out waiting for Google. Try connecting again."))
}

/// Writes `body` beside `path` under a unique name, flushes it to disk, then renames it into place.
fn write_atomic(path: &Path, body: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = path.with_file_name(format!(".{name}.{}.tmp", new_id()));
    let result = (|| {
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(body)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn str_of(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// Converts one item from Google's events list. Cancelled items are skipped.
fn parse_event(calendar: &CalendarInfo, item: &Value) -> Option<CalEvent> {
    if item["status"] == "cancelled" {
        return None;
    }
    let (start, end, all_day) = match (str_of(&item["start"]["dateTime"]), str_of(&item["start"]["date"])) {
        (Some(s), _) => (s, str_of(&item["end"]["dateTime"])?, false),
        (None, Some(d)) => (d, str_of(&item["end"]["date"])?, true),
        _ => return None,
    };
    let me = item["attendees"].as_array().and_then(|a| a.iter().find(|x| x["self"] == true));
    let label = item["eventLabelId"]
        .as_str()
        .filter(|id| !id.is_empty())
        .and_then(|id| calendar.labels.iter().find(|l| l.id == id));
    Some(CalEvent {
        id: str_of(&item["id"])?,
        calendar_id: calendar.id.clone(),
        title: str_of(&item["summary"]).unwrap_or_else(|| "(No title)".into()),
        start,
        end,
        all_day,
        location: str_of(&item["location"]),
        description: str_of(&item["description"]),
        link: str_of(&item["htmlLink"]).filter(|l| l.starts_with("https://")),
        meet: str_of(&item["hangoutLink"]).filter(|l| l.starts_with("https://")),
        // A label's colour wins, then the event's own colour, then its calendar's.
        color: label
            .map(|l| l.color.clone())
            .or_else(|| item["colorId"].as_str().and_then(event_color).map(str::to_string))
            .unwrap_or_else(|| calendar.color.clone()),
        label: label.map(|l| l.name.clone()).filter(|n| !n.is_empty()),
        declined: me.is_some_and(|m| m["responseStatus"] == "declined"),
        free: item["transparency"] == "transparent",
        organizer: str_of(&item["organizer"]["displayName"])
            .or_else(|| str_of(&item["organizer"]["email"]))
            .filter(|_| item["organizer"]["self"] != true),
        attendees: item["attendees"].as_array().map(|a| a.len() as u32).unwrap_or(0),
    })
}

fn bounds(e: &CalEvent) -> Option<(chrono::DateTime<chrono::Utc>, chrono::DateTime<chrono::Utc>)> {
    let parse = |s: &str| -> Option<chrono::DateTime<chrono::Utc>> {
        if e.all_day {
            let d = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()?;
            Some(d.and_hms_opt(0, 0, 0)?.and_utc())
        } else {
            chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&chrono::Utc))
        }
    };
    Some((parse(&e.start)?, parse(&e.end)?))
}

fn overlaps(e: &CalEvent, min: chrono::DateTime<chrono::Utc>, max: chrono::DateTime<chrono::Utc>) -> bool {
    let slack = if e.all_day { chrono::Duration::days(1) } else { chrono::Duration::zero() };
    bounds(e).is_some_and(|(s, en)| s - slack < max && en + slack > min)
}

fn key(e: &CalEvent) -> String {
    format!("{}\u{1f}{}", e.calendar_id, e.id)
}

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

impl GCal {
    pub fn new(data_dir: PathBuf) -> Self {
        GCal {
            account_path: data_dir.join("calendar-account.dat"),
            cache_path: data_dir.join("calendar-cache.json"),
            stored: Mutex::new(None),
            update_lock: Mutex::new(()),
            access: Mutex::new(None),
            cache: Mutex::new(None),
            cache_write: Mutex::new(()),
            last_error: Mutex::new(None),
            account_gen: AtomicU64::new(0),
            gate: Gate { busy: Mutex::new(0), freed: Condvar::new() },
        }
    }

    // ---------- secrets ----------

    fn load(&self) -> Stored {
        let mut slot = self.stored.lock().unwrap();
        if slot.is_none() {
            let s = std::fs::read_to_string(&self.account_path)
                .ok()
                .and_then(|raw| platform::decrypt(raw.trim()).ok())
                .and_then(|json| serde_json::from_str::<Stored>(&json).ok())
                .unwrap_or_default();
            *slot = Some(s);
        }
        slot.clone().unwrap_or_default()
    }

    fn update(&self, f: impl FnOnce(&mut Stored)) -> Res<()> {
        // One change at a time, so two quick changes can't overwrite each other on disk.
        let _one = self.update_lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut s = self.load();
        f(&mut s);
        let raw = serde_json::to_string(&s).unwrap_or_default();
        let sealed = platform::encrypt(&raw)
            .map_err(|e| err("storage", format!("Couldn't protect the calendar sign-in: {e}")))?;
        write_atomic(&self.account_path, sealed.as_bytes())
            .map_err(|e| err("storage", format!("Couldn't save the calendar sign-in: {e}")))?;
        *self.stored.lock().unwrap() = Some(s);
        Ok(())
    }

    fn client(&self) -> Option<(String, String)> {
        let s = self.load();
        s.client_id.filter(|id| !id.is_empty()).map(|id| (id, s.client_secret.unwrap_or_default()))
    }

    /// Starts a new account generation. Done under the token lock and then the
    /// cache lock, the same locks under which a fetch checks the generation before
    /// it stores anything, so a fetch for the old account can never store after this.
    fn new_account_gen(&self) {
        let mut access = self.access.lock().unwrap();
        self.account_gen.fetch_add(1, Ordering::AcqRel);
        *access = None;
        drop(access);
        self.with_cache(|c| *c = Cache::default());
    }

    /// Runs `f` on the cache only if the account is still the one `gen` was read under.
    fn with_cache_if(&self, gen: u64, f: impl FnOnce(&mut Cache)) -> Res<()> {
        self.with_cache(|c| {
            if gen != self.account_gen.load(Ordering::Acquire) {
                return Err(err("noAccount", "The Google account changed. Try again."));
            }
            f(c);
            Ok(())
        })
    }

    // ---------- cache ----------

    fn with_cache<T>(&self, f: impl FnOnce(&mut Cache) -> T) -> T {
        let mut slot = self.cache.lock().unwrap();
        if slot.is_none() {
            // 1.0.3 encrypts the cache (event titles, notes and places are personal); older plain files still read.
            let mut cache: Cache = std::fs::read(&self.cache_path)
                .ok()
                .and_then(|b| platform::decrypt_bytes(&b).ok())
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default();
            // Caches written before colours were translated hold classic colours.
            for c in &mut cache.calendars {
                c.color = modern(&c.color);
            }
            for e in cache.events.values_mut() {
                e.color = modern(&e.color);
            }
            *slot = Some(cache);
        }
        f(slot.as_mut().unwrap())
    }

    fn save_cache(&self) {
        let _one = self.cache_write.lock().unwrap_or_else(|p| p.into_inner());
        let body = self.with_cache(|c| {
            (!c.calendars.is_empty() || !c.events.is_empty() || c.fetched_at.is_some())
                .then(|| serde_json::to_vec(c).unwrap_or_default())
        });
        // The cache only speeds up opening and offline viewing; a failed write loses nothing.
        match body {
            Some(body) => {
                if let Ok(sealed) = platform::encrypt_bytes(&body) {
                    let _ = write_atomic(&self.cache_path, &sealed);
                }
            }
            // Nothing cached (signed out): no file, rather than an empty one.
            None => {
                let _ = std::fs::remove_file(&self.cache_path);
            }
        }
    }

    // ---------- account ----------

    pub fn status(&self) -> CalStatus {
        let s = self.load();
        CalStatus {
            configured: self.client().is_some(),
            connected: s.refresh_token.is_some(),
            needs_reconnect: s.refresh_token.is_none() && s.email.is_some(),
            email: s.email,
            last_sync_at: self.with_cache(|c| c.fetched_at),
            last_error: self.last_error.lock().unwrap().clone(),
        }
    }

    pub fn set_client(&self, client_id: String, client_secret: String) -> Res<CalStatus> {
        let id = client_id.trim().to_string();
        if !id.ends_with(".apps.googleusercontent.com") {
            return Err(err(
                "invalid",
                "That doesn't look like a Google OAuth client ID (it ends with .apps.googleusercontent.com).",
            ));
        }
        let changed = self.load().client_id.as_deref() != Some(id.as_str());
        self.update(|s| {
            if changed {
                s.refresh_token = None;
                s.email = None;
            }
            s.client_id = Some(id);
            s.client_secret = Some(client_secret.trim().to_string()).filter(|x| !x.is_empty());
        })?;
        if changed {
            self.new_account_gen();
            self.save_cache();
        }
        Ok(self.status())
    }

    pub fn connect(&self) -> Res<CalStatus> {
        let (client_id, client_secret) =
            self.client().ok_or_else(|| err("invalid", "Add your Google OAuth client ID first."))?;
        let listener =
            TcpListener::bind("127.0.0.1:0").map_err(|e| err("storage", format!("Couldn't open a local port: {e}")))?;
        let port = listener.local_addr().map_err(|e| err("storage", e.to_string()))?.port();
        let redirect = format!("http://127.0.0.1:{port}");
        let verifier = format!("{}{}", new_id(), new_id());
        let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
        let state = new_id();
        let url = format!(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent&state={}",
            urlencode(&client_id),
            urlencode(&redirect),
            urlencode(SCOPES),
            challenge,
            state
        );
        platform::open_url(&url).map_err(|e| err("storage", format!("Couldn't open the browser: {e}")))?;
        let code = wait_for_code(&listener, &state)?;
        let resp: Value = http()
            .post("https://oauth2.googleapis.com/token")
            .form(&[
                ("code", code.as_str()),
                ("client_id", client_id.as_str()),
                ("client_secret", client_secret.as_str()),
                ("redirect_uri", redirect.as_str()),
                ("grant_type", "authorization_code"),
                ("code_verifier", verifier.as_str()),
            ])
            .send()
            .and_then(|r| r.json())
            .map_err(|e| err("offline", format!("Couldn't reach Google: {e}")))?;
        let refresh = resp["refresh_token"].as_str().ok_or_else(|| {
            err(
                "rejected",
                format!(
                    "Google didn't grant access: {}",
                    resp["error_description"].as_str().or(resp["error"].as_str()).unwrap_or("no refresh token")
                ),
            )
        })?;
        let granted = resp["scope"].as_str().unwrap_or(SCOPES);
        if !granted.contains("calendar.readonly") {
            return Err(err(
                "rejected",
                "Calendar access wasn't granted. Connect again and tick “See your calendars”.",
            ));
        }
        self.new_account_gen();
        let gen = self.account_gen.load(Ordering::Acquire);
        self.set_access(gen, &resp);
        let email =
            self.get_json("https://openidconnect.googleapis.com/v1/userinfo").ok().and_then(|v| str_of(&v["email"]));
        self.update(|s| {
            s.refresh_token = Some(refresh.to_string());
            s.email = email;
        })?;
        self.save_cache();
        *self.last_error.lock().unwrap() = None;
        Ok(self.status())
    }

    pub fn disconnect(&self) -> Res<CalStatus> {
        let revoked = self.load().refresh_token.map(|t| revoke(&t)).unwrap_or(Ok(()));
        self.new_account_gen();
        self.update(|s| {
            s.refresh_token = None;
            s.email = None;
            s.visibility.clear();
        })?;
        let removed = {
            let _one = self.cache_write.lock().unwrap_or_else(|p| p.into_inner());
            match std::fs::remove_file(&self.cache_path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            }
        };
        // Signed out on this PC either way; say what didn't finish, if anything.
        let mut problems = Vec::new();
        if let Err(e) = revoked {
            problems.push(format!("Google didn't confirm that access was removed ({e}); you can remove it at myaccount.google.com/permissions"));
        }
        if let Err(e) = removed {
            problems.push(format!("the saved events couldn't be deleted from {} ({e})", self.cache_path.display()));
        }
        *self.last_error.lock().unwrap() =
            (!problems.is_empty()).then(|| format!("Disconnected on this PC, but {}.", problems.join(", and ")));
        Ok(self.status())
    }

    /// Caches an access token, unless the account changed since `gen` was read.
    fn set_access(&self, gen: u64, resp: &Value) -> bool {
        let token = resp["access_token"].as_str().unwrap_or_default().to_string();
        let expires = resp["expires_in"].as_u64().unwrap_or(3000);
        let mut access = self.access.lock().unwrap();
        if gen != self.account_gen.load(Ordering::Acquire) {
            return false;
        }
        *access = Some(Access { token, expires: Instant::now() + Duration::from_secs(expires.saturating_sub(60)) });
        true
    }

    fn token(&self) -> Res<String> {
        if let Some(a) = self.access.lock().unwrap().as_ref() {
            if a.expires > Instant::now() {
                return Ok(a.token.clone());
            }
        }
        let gen = self.account_gen.load(Ordering::Acquire);
        let refresh = self.load().refresh_token.ok_or_else(|| err("noAccount", "Connect Google Calendar first."))?;
        let (client_id, client_secret) =
            self.client().ok_or_else(|| err("noAccount", "Google Calendar isn't set up."))?;
        let reply = http()
            .post("https://oauth2.googleapis.com/token")
            .form(&[
                ("client_id", client_id.as_str()),
                ("client_secret", client_secret.as_str()),
                ("refresh_token", refresh.as_str()),
                ("grant_type", "refresh_token"),
            ])
            .send()
            .map_err(|e| err("offline", format!("Couldn't reach Google: {e}")))?;
        // Google answered but had a problem (5xx, an HTML error page): that is not "offline".
        let status = reply.status();
        if status.is_server_error() {
            return Err(err(
                "sync",
                format!("Google Calendar sign-in is having trouble ({status}). Chronus will try again."),
            ));
        }
        let resp: Value = reply
            .json()
            .map_err(|e| err("sync", format!("Google sent an unreadable sign-in reply ({status}): {e}")))?;
        if gen != self.account_gen.load(Ordering::Acquire) {
            return Err(err("noAccount", "The Google account changed. Try again."));
        }
        if resp["access_token"].as_str().is_none() {
            if resp["error"] == "invalid_grant" {
                let _ = self.update(|s| s.refresh_token = None);
                return Err(err("noAccount", "Calendar access expired or was removed. Connect Google Calendar again."));
            }
            return Err(err("sync", "Google didn't accept the sign-in. Try connecting Google Calendar again."));
        }
        if !self.set_access(gen, &resp) {
            return Err(err("noAccount", "The Google account changed. Try again."));
        }
        Ok(resp["access_token"].as_str().unwrap_or_default().to_string())
    }

    fn get_json(&self, url: &str) -> Res<Value> {
        let token = self.token()?;
        let first = {
            let _pass = self.gate.enter();
            get_google_json(&token, url)
        };
        match first {
            // The cached access token was revoked or rotated: get a fresh one and ask once more.
            Err(e) if rejected_token(&e) => {
                self.drop_access();
                let token = self.token()?;
                let _pass = self.gate.enter();
                get_google_json(&token, url)
            }
            other => other,
        }
    }

    /// Forgets the cached access token, so the next request refreshes it.
    fn drop_access(&self) {
        *self.access.lock().unwrap() = None;
    }

    fn remember_error<T>(&self, r: &Res<T>) {
        *self.last_error.lock().unwrap() = r.as_ref().err().and_then(|e| e["message"].as_str().map(str::to_string));
    }

    // ---------- calendars ----------

    pub fn calendars(&self) -> Res<Vec<CalendarInfo>> {
        let fresh = self.fetch_calendars();
        self.remember_error(&fresh);
        match fresh {
            Ok(list) => Ok(list),
            Err(e) if e["code"] == "offline" => {
                let cached = self.with_cache(|c| c.calendars.clone());
                if cached.is_empty() {
                    Err(e)
                } else {
                    Ok(cached)
                }
            }
            Err(e) => Err(e),
        }
    }

    fn fetch_calendars(&self) -> Res<Vec<CalendarInfo>> {
        let gen = self.account_gen.load(Ordering::Acquire);
        let vis = self.load().visibility;
        let mut out = Vec::new();
        let mut page: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let mut url = format!("{API}/users/me/calendarList?maxResults=250&minAccessRole=reader&fields=items(id,summary,summaryOverride,colorId,backgroundColor,primary,selected,hidden),nextPageToken");
            if let Some(p) = &page {
                url.push_str(&format!("&pageToken={}", urlencode(p)));
            }
            let v = self.get_json(&url)?;
            for c in v["items"].as_array().into_iter().flatten() {
                let Some(id) = str_of(&c["id"]) else { continue };
                if c["hidden"] == true {
                    continue;
                }
                out.push(CalendarInfo {
                    name: str_of(&c["summaryOverride"]).or_else(|| str_of(&c["summary"])).unwrap_or_else(|| id.clone()),
                    color: calendar_color(c["colorId"].as_str(), c["backgroundColor"].as_str()),
                    primary: c["primary"] == true,
                    visible: vis.get(&id).copied().unwrap_or(c["selected"] == true || c["primary"] == true),
                    labels: Vec::new(),
                    id,
                });
            }
            match str_of(&v["nextPageToken"]) {
                Some(next) if Some(&next) != page.as_ref() => page = Some(next),
                _ => {
                    page = None;
                    break;
                }
            }
        }
        if page.is_some() {
            return Err(err("sync", "Google returned more calendars than expected. Try again later."));
        }
        out.sort_by(|a, b| b.primary.cmp(&a.primary).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        // Each calendar's custom labels live on the calendar itself (not the list).
        // A calendar whose labels can't be read keeps the ones it had last time.
        let before = self.with_cache(|c| c.calendars.clone());
        for cal in out.iter_mut() {
            cal.labels = match self
                .get_json(&format!("{API}/calendars/{}?eventLabelVersion=1&fields=labelProperties", urlencode(&cal.id)))
            {
                Ok(v) => parse_labels(&v),
                Err(e) if e["code"] == "noAccount" => return Err(e),
                Err(_) => before.iter().find(|b| b.id == cal.id).map(|b| b.labels.clone()).unwrap_or_default(),
            };
        }
        self.with_cache_if(gen, |c| c.calendars = out.clone())?;
        self.save_cache();
        Ok(out)
    }

    pub fn set_visible(&self, id: String, visible: bool) -> Res<Vec<CalendarInfo>> {
        self.update(|s| {
            s.visibility.insert(id.clone(), visible);
        })?;
        let list = self.with_cache(|c| {
            for cal in c.calendars.iter_mut().filter(|cal| cal.id == id) {
                cal.visible = visible;
            }
            c.calendars.clone()
        });
        self.save_cache();
        Ok(list)
    }

    // ---------- events ----------

    pub fn events(&self, time_min: String, time_max: String) -> Res<EventsResult> {
        let min = chrono::DateTime::parse_from_rfc3339(&time_min)
            .map_err(|_| err("invalid", "Bad start time."))?
            .with_timezone(&chrono::Utc);
        let max = chrono::DateTime::parse_from_rfc3339(&time_max)
            .map_err(|_| err("invalid", "Bad end time."))?
            .with_timezone(&chrono::Utc);
        if max <= min || max - min > chrono::Duration::days(400) {
            return Err(err("invalid", "That date range is too long."));
        }
        let fresh = self.fetch_events(min, max);
        self.remember_error(&fresh.as_ref().map(|_| ()).map_err(Clone::clone));
        match fresh {
            Ok((events, failed)) => {
                if let Some(e) = &failed {
                    *self.last_error.lock().unwrap() =
                        e["message"].as_str().map(|m| format!("Some calendars couldn't be updated: {m}"));
                }
                Ok(EventsResult {
                    events,
                    stale: false,
                    partial: failed.is_some(),
                    fetched_at: self.with_cache(|c| c.fetched_at),
                })
            }
            Err(e) if e["code"] == "offline" => {
                let visible: HashSet<String> =
                    self.with_cache(|c| c.calendars.iter().filter(|c| c.visible).map(|c| c.id.clone()).collect());
                let events = self.cached_events(&visible, min, max);
                Ok(EventsResult { events, stale: true, partial: false, fetched_at: self.with_cache(|c| c.fetched_at) })
            }
            Err(e) => Err(e),
        }
    }

    fn cached_events(
        &self,
        calendars: &HashSet<String>,
        min: chrono::DateTime<chrono::Utc>,
        max: chrono::DateTime<chrono::Utc>,
    ) -> Vec<CalEvent> {
        self.with_cache(|c| {
            c.events
                .values()
                .filter(|ev| calendars.contains(&ev.calendar_id) && overlaps(ev, min, max))
                .cloned()
                .collect()
        })
    }

    /// Fresh events, plus the first error if some (not all) calendars failed.
    /// Failed calendars keep their cached events, so nothing vanishes because of one bad request.
    fn fetch_events(
        &self,
        min: chrono::DateTime<chrono::Utc>,
        max: chrono::DateTime<chrono::Utc>,
    ) -> Res<(Vec<CalEvent>, Option<Value>)> {
        match self.fetch_events_once(min, max) {
            // A 401 means the cached access token no longer works, not that the account is gone:
            // refresh it and try once more before asking to connect again.
            Err(e) if rejected_token(&e) => {
                self.drop_access();
                self.fetch_events_once(min, max)
            }
            other => other,
        }
    }

    fn fetch_events_once(
        &self,
        min: chrono::DateTime<chrono::Utc>,
        max: chrono::DateTime<chrono::Utc>,
    ) -> Res<(Vec<CalEvent>, Option<Value>)> {
        let gen = self.account_gen.load(Ordering::Acquire);
        let token = self.token()?;
        let calendars = {
            let cached = self.with_cache(|c| c.calendars.clone());
            if cached.is_empty() {
                self.fetch_calendars()?
            } else {
                cached
            }
        };
        let visible: Vec<&CalendarInfo> = calendars.iter().filter(|c| c.visible).collect();
        let tmin = min.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let tmax = max.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        // A few workers share the calendars; the gate caps requests across all months.
        let next = AtomicUsize::new(0);
        let results: Mutex<Vec<(usize, Res<Vec<CalEvent>>)>> = Mutex::new(Vec::with_capacity(visible.len()));
        std::thread::scope(|scope| {
            for _ in 0..visible.len().min(WORKERS) {
                scope.spawn(|| loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some(cal) = visible.get(i) else { break };
                    let r = fetch_calendar_events(&self.gate, &token, cal, &tmin, &tmax);
                    results.lock().unwrap_or_else(|p| p.into_inner()).push((i, r));
                });
            }
        });
        let results = results.into_inner().unwrap_or_else(|p| p.into_inner());
        let mut events = Vec::new();
        let mut done: Vec<String> = Vec::new();
        let mut failed: HashSet<String> = HashSet::new();
        let mut first_err: Option<Value> = None;
        for (i, r) in results {
            let cal = visible[i];
            match r {
                Ok(mut list) => {
                    events.append(&mut list);
                    done.push(cal.id.clone());
                }
                Err(e) if e["code"] == "notFound" => done.push(cal.id.clone()),
                Err(e) => {
                    failed.insert(cal.id.clone());
                    first_err = first_err.or(Some(e));
                }
            }
        }
        if let Some(e) = &first_err {
            if e["code"] == "noAccount" || done.is_empty() {
                return Err(e.clone());
            }
        }
        events.extend(self.cached_events(&failed, min, max));
        events.sort_by(|a, b| a.start.cmp(&b.start));
        self.store_events(gen, min, max, &events, &done)?;
        Ok((events, first_err))
    }

    /// Replaces the cached events of these (successfully fetched) calendars in this range.
    fn store_events(
        &self,
        gen: u64,
        min: chrono::DateTime<chrono::Utc>,
        max: chrono::DateTime<chrono::Utc>,
        events: &[CalEvent],
        calendars: &[String],
    ) -> Res<()> {
        let now = chrono::Utc::now();
        let horizon = chrono::Duration::days(CACHE_DAYS);
        self.with_cache_if(gen, |c| {
            c.events.retain(|_, e| {
                !(calendars.contains(&e.calendar_id) && overlaps(e, min, max))
                    && overlaps(e, now - horizon, now + horizon)
            });
            for e in events.iter().filter(|e| calendars.contains(&e.calendar_id)) {
                c.events.insert(key(e), e.clone());
            }
            c.fetched_at = Some(now_ms());
        })?;
        self.save_cache();
        Ok(())
    }
}

/// True for Google's 401 reply: the access token was refused.
fn rejected_token(e: &Value) -> bool {
    e["rejectedToken"] == true
}

/// GET a Google API URL; errors are mapped to the panel's codes. A success
/// response that isn't valid JSON is an error, never an empty result.
fn get_google_json(token: &str, url: &str) -> Res<Value> {
    let r = http()
        .get(url)
        .bearer_auth(token)
        .send()
        .map_err(|e| err("offline", format!("Couldn't reach Google Calendar: {e}")))?;
    let status = r.status();
    if status.is_success() {
        return r.json().map_err(|e| err("sync", format!("Google Calendar sent a reply that couldn't be read: {e}")));
    }
    let v: Value = r.json().unwrap_or(Value::Null);
    let msg = v["error"]["message"].as_str().unwrap_or("Google Calendar returned an error").to_string();
    if status.as_u16() == 401 {
        // Marked, so the caller can refresh the access token and retry once.
        return Err(json!({ "code": "noAccount", "message": msg, "rejectedToken": true }));
    }
    let code = match status.as_u16() {
        403 if msg.contains("has not been used") || msg.contains("disabled") => "invalid",
        404 => "notFound",
        _ => "sync",
    };
    Err(err(code, msg))
}

fn fetch_calendar_events(gate: &Gate, token: &str, cal: &CalendarInfo, tmin: &str, tmax: &str) -> Res<Vec<CalEvent>> {
    match fetch_calendar_events_with(gate, token, cal, tmin, tmax, true) {
        // Google refused the label request (not a sign-in or network problem): ask the old way.
        Err(e) if e["code"] == "sync" => fetch_calendar_events_with(gate, token, cal, tmin, tmax, false),
        other => other,
    }
}

/// The custom labels in a Calendars.get reply ("labelProperties.eventLabels").
fn parse_labels(v: &Value) -> Vec<EventLabel> {
    v["labelProperties"]["eventLabels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| {
            let color = str_of(&l["backgroundColor"])?;
            Some(EventLabel {
                id: str_of(&l["id"])?,
                name: str_of(&l["name"]).unwrap_or_default(),
                color: modern(&color),
            })
        })
        .collect()
}

fn fetch_calendar_events_with(
    gate: &Gate,
    token: &str,
    cal: &CalendarInfo,
    tmin: &str,
    tmax: &str,
    labels: bool,
) -> Res<Vec<CalEvent>> {
    let mut out = Vec::new();
    let mut page: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let mut url = format!(
            "{API}/calendars/{}/events?singleEvents=true&orderBy=startTime&maxResults=2500&timeMin={}&timeMax={}&fields={}{}",
            urlencode(&cal.id),
            urlencode(tmin),
            urlencode(tmax),
            urlencode(if labels { EVENT_FIELDS_LABELS } else { EVENT_FIELDS }),
            if labels { "&eventLabelVersion=1" } else { "" }
        );
        if let Some(p) = &page {
            url.push_str(&format!("&pageToken={}", urlencode(p)));
        }
        let v = {
            let _pass = gate.enter();
            get_google_json(token, &url)?
        };
        let Some(items) = v["items"].as_array() else {
            return Err(err("sync", format!("Google Calendar sent an incomplete reply for {}.", cal.name)));
        };
        out.extend(items.iter().filter_map(|item| parse_event(cal, item)));
        match str_of(&v["nextPageToken"]) {
            Some(next) if Some(&next) != page.as_ref() => page = Some(next),
            Some(_) => {
                return Err(err("sync", format!("Google Calendar kept repeating the same page for {}.", cal.name)))
            }
            None => return Ok(out),
        }
    }
    // Never silently cut a calendar short: the caller keeps its cached events instead.
    Err(err("sync", format!("{} has too many events in this range to load.", cal.name)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cal() -> CalendarInfo {
        CalendarInfo {
            id: "me@example.com".into(),
            name: "Me".into(),
            color: "#039be5".into(),
            primary: true,
            visible: true,
            labels: vec![EventLabel { id: "lab-1".into(), name: "Classes".into(), color: "#4285f4".into() }],
        }
    }

    #[test]
    fn parses_timed_and_all_day_events() {
        let timed = json!({
            "id": "a1", "summary": " Standup ", "htmlLink": "https://www.google.com/calendar/event?eid=x",
            "start": { "dateTime": "2026-10-20T09:00:00-05:00" }, "end": { "dateTime": "2026-10-20T09:15:00-05:00" },
            "colorId": "11", "attendees": [{ "self": true, "responseStatus": "declined" }, { "email": "b@x.com" }]
        });
        let e = parse_event(&cal(), &timed).unwrap();
        assert_eq!(e.title, "Standup");
        assert_eq!(e.color, "#d50000", "Tomato as Google Calendar shows it, not the API's classic #dc2127");
        assert!(e.declined && !e.all_day);
        let all_day = json!({ "id": "b2", "start": { "date": "2026-10-21" }, "end": { "date": "2026-10-22" }, "htmlLink": "javascript:alert(1)" });
        let e = parse_event(&cal(), &all_day).unwrap();
        assert!(e.all_day);
        assert_eq!(e.color, "#039be5", "no colorId: the calendar's colour");
        assert_eq!(e.link, None);
        assert!(parse_event(&cal(), &json!({ "id": "c", "status": "cancelled" })).is_none());
    }

    #[test]
    fn colours_match_google_calendar() {
        assert_eq!(calendar_color(Some("14"), Some("#9fe1e7")), "#039be5"); // Peacock
        assert_eq!(calendar_color(Some("17"), Some("#9A9CFF")), "#7986cb"); // Lavender, any case
        assert_eq!(calendar_color(Some("14"), Some("#123ABC")), "#123abc"); // custom colour kept
        assert_eq!(calendar_color(Some("8"), None), "#0b8043");
        for (id, classic, shown) in EVENT_COLORS {
            assert_eq!(event_color(id), Some(shown));
            assert_eq!(modern(classic), shown);
        }
        for (_, _, shown) in CALENDAR_COLORS.iter().chain(EVENT_COLORS.iter()) {
            assert_eq!(modern(shown), *shown, "translating twice changes nothing");
        }
    }

    #[test]
    fn decodes_query_values() {
        assert_eq!(percent_decode("4%2F0Ab_c+d"), "4/0Ab_c d");
        assert_eq!(percent_decode("bad%2"), "bad%2");
        assert_eq!(percent_decode("%aé"), "%aé");
    }

    #[test]
    fn a_labelled_event_shows_in_its_label_colour() {
        let base = json!({ "id": "x", "summary": "CIS", "start": { "dateTime": "2026-10-26T09:00:00Z" }, "end": { "dateTime": "2026-10-26T10:00:00Z" } });
        let mut item = base.clone();
        item["eventLabelId"] = json!("lab-1");
        item["colorId"] = json!("11");
        let e = parse_event(&cal(), &item).unwrap();
        assert_eq!((e.color.as_str(), e.label.as_deref()), ("#4285f4", Some("Classes")), "the label wins over colorId");
        let mut unknown = base.clone();
        unknown["eventLabelId"] = json!("not-a-label");
        let e = parse_event(&cal(), &unknown).unwrap();
        assert_eq!(
            (e.color.as_str(), e.label),
            ("#039be5", None),
            "an unknown label falls back to the calendar colour"
        );
        let labels = parse_labels(
            &json!({ "labelProperties": { "eventLabels": [{ "id": "a", "name": "Classes", "backgroundColor": "#4285F4" }, { "name": "no id", "backgroundColor": "#000000" }] } }),
        );
        assert_eq!(labels, vec![EventLabel { id: "a".into(), name: "Classes".into(), color: "#4285f4".into() }]);
    }

    #[test]
    fn a_fetch_for_a_signed_out_account_stores_nothing() {
        let dir = std::env::temp_dir().join(format!("chrono-gcal-test-{}", new_id()));
        let g = GCal::new(dir.clone());
        let old = g.account_gen.load(Ordering::Acquire);
        let ev = CalEvent {
            id: "e".into(),
            calendar_id: "work".into(),
            title: "Old account".into(),
            start: chrono::Utc::now().to_rfc3339(),
            end: (chrono::Utc::now() + chrono::Duration::hours(1)).to_rfc3339(),
            all_day: false,
            location: None,
            description: None,
            link: None,
            meet: None,
            color: "#039be5".into(),
            label: None,
            declined: false,
            free: false,
            organizer: None,
            attendees: 0,
        };
        let (lo, hi) = (chrono::Utc::now() - chrono::Duration::days(1), chrono::Utc::now() + chrono::Duration::days(1));
        // Signed out while that fetch was running.
        g.new_account_gen();
        assert!(g.store_events(old, lo, hi, &[ev], &["work".into()]).is_err());
        assert!(g.with_cache(|c| c.events.is_empty() && c.fetched_at.is_none()));
        assert!(
            !g.set_access(old, &json!({ "access_token": "old-token", "expires_in": 3600 })),
            "the old account's token is not cached"
        );
        assert!(g.access.lock().unwrap().is_none());
        assert!(!dir.join("calendar-cache.json").exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_failed_calendar_keeps_its_cached_events() {
        let dir = std::env::temp_dir().join(format!("chrono-gcal-test-{}", new_id()));
        let g = GCal::new(dir.clone());
        let start = chrono::Utc::now().format("%Y-%m-%dT09:00:00Z").to_string();
        let ev = |cal: &str, id: &str| CalEvent {
            id: id.into(),
            calendar_id: cal.into(),
            title: id.into(),
            start: start.clone(),
            end: start.replace("T09", "T10"),
            all_day: false,
            location: None,
            description: None,
            link: None,
            meet: None,
            color: "#039be5".into(),
            label: None,
            declined: false,
            free: false,
            organizer: None,
            attendees: 0,
        };
        let (keep, gone) = (ev("work", "standup"), ev("home", "old"));
        let (lo, hi) = (chrono::Utc::now() - chrono::Duration::days(1), chrono::Utc::now() + chrono::Duration::days(1));
        let gen = g.account_gen.load(Ordering::Acquire);
        g.store_events(gen, lo, hi, &[keep.clone(), gone], &["work".into(), "home".into()]).unwrap();
        g.store_events(gen, lo, hi, &[], &["home".into()]).unwrap();
        let left = g.cached_events(&HashSet::from(["work".to_string(), "home".to_string()]), lo, hi);
        assert_eq!(left, vec![keep]);
        let _ = std::fs::remove_dir_all(dir);
    }
}
