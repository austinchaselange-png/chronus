//! The tracker: loading (recent days first, older history on request) and saving.
//!
//! Every save goes through [`save_payload`]: it checks the generation the page based the
//! save on, validates the tracker and writes it with the repository's atomic, verified save.

use crate::*;
use serde::Serialize;

/// What `store_load_state` returns: the recent part of the tracker, the generation it
/// belongs to, and the first date it holds (`storage.js` reads these three fields).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadState {
    pub payload: Option<Value>,
    pub generation: u64,
    pub history_from: String,
}

/// What `store_load_history` returns: the older days, and the generation they belong to.
/// The page drops them if a sync replaced the tracker in the meantime.
#[derive(Debug, Serialize)]
pub struct HistoryPage {
    pub days: Vec<Value>,
    pub generation: u64,
}

#[tauri::command]
pub async fn store_load(app: Shared<'_>) -> Res<Option<Value>> {
    let repo = app.repo.clone();
    blocking(move || Ok(lock_repo(&repo).load()?.map(|payload| trim_days_before(&payload, &load_from_today())))).await
}

pub(crate) fn load_from_today() -> String {
    integrity::load_from(crate::time::today_local())
}

#[tauri::command]
pub async fn store_load_state(app: Shared<'_>) -> Res<LoadState> {
    let app = app.inner().clone();
    // Read under the repository lock, so the payload and its generation always belong together.
    blocking(move || {
        let mut repo = lock_repo(&app.repo);
        let generation = app.generation.load(Ordering::SeqCst);
        let history_from = load_from_today();
        let payload = repo.load()?.map(|payload| trim_days_before(&payload, &history_from));
        Ok(LoadState { payload, generation, history_from })
    })
    .await
}

/// The stored days before `before` (the `historyFrom` the page was loaded with),
/// with the generation they belong to. The page adds them once it has opened.
#[tauri::command]
pub async fn store_load_history(app: Shared<'_>, before: String) -> Res<HistoryPage> {
    let app = app.inner().clone();
    blocking(move || {
        let mut repo = lock_repo(&app.repo);
        let generation = app.generation.load(Ordering::SeqCst);
        let days = repo.load()?.map(|payload| days_before(&payload, &before)).unwrap_or_default();
        Ok(HistoryPage { days, generation })
    })
    .await
}

#[tauri::command]
pub async fn store_load_initial() -> Res<Value> {
    initial_payload()
}

#[tauri::command]
pub async fn store_save(handle: AppHandle, app: Shared<'_>, payload: Value, metadata: Option<Value>) -> Res<Value> {
    let app = app.inner().clone();
    blocking(move || save_payload(&handle, &app, payload, metadata.unwrap_or(Value::Null))).await
}

/// The everyday save path. The page sends the tracker as UTF-8 JSON bytes (one
/// JSON.stringify, no copy of the object) and the metadata in a header; the
/// bytes are parsed here, off the UI thread, then saved exactly like store_save.
#[tauri::command]
pub async fn store_save_raw(handle: AppHandle, app: Shared<'_>, request: tauri::ipc::Request<'_>) -> Res<Value> {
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
pub(crate) fn with_stored_history(repo: &Mutex<Repository>, mut payload: Value) -> Res<Value> {
    if let Some(stored) = lock_repo(repo).stored()? {
        fill_missing_days(stored, &mut payload);
    }
    Ok(payload)
}

/// "\n\nSleep −12 h, Golf +12 h": the activities a large edit moves time between.
pub(crate) fn activity_moves(before: &Value, after: &Value) -> String {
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

/// A bulk edit earns a protected recovery point only when it is as large as the
/// confirmation's own thresholds (more than 48 changes across more than 2 days), and at
/// most once an hour. Protecting every save that touched two cells kept 359 copies of a
/// 2 MB tracker out of retention's reach (audit 2026-11-24, A-03). Smaller bulk edits are
/// kept like any other save, and retention thins them.
pub(crate) fn protect_bulk_edit(c: &integrity::Comparison, last_protected_ms: i64, now_ms: i64) -> bool {
    const HOUR_MS: i64 = 60 * 60 * 1000;
    c.changed_values > 48 && c.affected_dates > 2 && now_ms - last_protected_ms >= HOUR_MS
}

/// When `save_payload` last protected a bulk edit (epoch ms).
static LAST_PROTECTED_BULK_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

/// What the last save had wrong, so a failure that lasts hours (the page retries every 30 s)
/// is logged when it starts, when it changes and when it ends, not at every try.
#[derive(Default)]
pub(crate) struct SaveTrouble {
    failed: Option<String>,
    recovery: Option<String>,
}

impl SaveTrouble {
    /// The lines to log for a save's outcome: `failed`, why it failed; `recovery`, why no
    /// recovery point could be made for a save that worked (audit 2026-12-27, I-01, I-03).
    pub(crate) fn note(&mut self, failed: Option<String>, recovery: Option<String>) -> Vec<String> {
        let mut lines = Vec::new();
        if failed != self.failed {
            lines.push(match &failed {
                Some(error) => format!("save failed: {error}"),
                None => "saving works again".into(),
            });
        }
        // A failed save says nothing about recovery points.
        if failed.is_none() && recovery != self.recovery {
            lines.push(match &recovery {
                Some(error) => format!("saved, but no recovery point could be made: {error}"),
                None => "recovery points are being made again".into(),
            });
            self.recovery = recovery;
        }
        self.failed = failed;
        lines
    }
}

static SAVE_TROUBLE: Mutex<SaveTrouble> = Mutex::new(SaveTrouble { failed: None, recovery: None });

pub(crate) fn save_payload(handle: &AppHandle, app: &Arc<App>, payload: Value, metadata: Value) -> Res<Value> {
    let result = save_checked(handle, app, payload, metadata);
    let failed = result.as_ref().err().map(ToString::to_string);
    let recovery =
        result.as_ref().ok().and_then(|out| out.get("recoveryError")).and_then(Value::as_str).map(str::to_string);
    let lines = SAVE_TROUBLE.lock_ok().note(failed, recovery);
    for line in lines {
        app.log(&line);
    }
    result
}

fn save_checked(handle: &AppHandle, app: &Arc<App>, payload: Value, metadata: Value) -> Res<Value> {
    {
        // An import is a whole tracker and replaces the history too.
        let import = metadata.get("source").and_then(Value::as_str) == Some("import");
        // The page's last save as Windows signs out or shuts down: nobody can answer a
        // question, and Rust takes it as the page's answer itself (audit 2026-12-01, C-01).
        let session_end = jsjson::truthy(metadata.get("sessionEnd"));
        let mut payload = payload;
        // One look at the stored tracker (by reference, no copy) fills in the days the
        // page doesn't hold and measures the change.
        let changes = {
            let mut repo = lock_repo(&app.repo);
            let current = repo.stored()?;
            if let (false, Some(stored)) = (import, current) {
                fill_missing_days(stored, &mut payload);
            }
            // Empty days ahead of today are the page's working space, not data (B-03).
            integrity::drop_empty_days_after(&mut payload, &today_local());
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
        // Validated once, here; the repository takes only a checked tracker.
        let tracker = CheckedTracker::check(payload)?;
        if let Some(generation) = metadata.get("generation").and_then(Value::as_u64) {
            if generation != app.generation.load(Ordering::SeqCst) {
                return Ok(app.stale_save());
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
        if source == "save" && !session_end && comparison.is_some_and(|c| c.requires_confirmation) {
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
        let now = repository::now_ms();
        let bulk_protected =
            comparison.is_some_and(|c| protect_bulk_edit(c, LAST_PROTECTED_BULK_MS.load(Ordering::SeqCst), now));
        let protect = source == "import"
            || schema_upgrade
            || comparison.is_some_and(|c| c.requires_confirmation || c.category_changes)
            || bulk_protected;
        let reason = if source == "import" {
            "import"
        } else if schema_upgrade {
            "schema-7-upgrade"
        } else if comparison.is_some_and(|c| c.requires_confirmation) {
            "confirmed-large-edit"
        } else if comparison.is_some_and(|c| c.category_changes) {
            "activity-definition-change"
        } else if bulk_protected {
            "bulk-edit"
        } else {
            "save"
        };
        let mut repo = lock_repo(&app.repo);
        // Checked again under the lock that the write itself holds: a Drive pull
        // (or a restore) may have replaced the tracker while this save waited,
        // or while the confirmation dialog above was open.
        if let Some(generation) = metadata.get("generation").and_then(Value::as_u64) {
            if generation != app.generation.load(Ordering::SeqCst) {
                return Ok(app.stale_save());
            }
        }
        let started = std::time::Instant::now();
        let result = repo.save(&tracker, SaveOptions { reason, protected_snapshot: protect });
        if bulk_protected && result.is_ok() {
            LAST_PROTECTED_BULK_MS.store(now, Ordering::SeqCst);
        }
        if std::env::var("CHRONO_TRACE_MAIN_THREAD").as_deref() == Ok("1") {
            app.log(&format!("save {reason} took {} ms", started.elapsed().as_millis()));
        }
        if result.is_ok() {
            app.mark_unsynced();
        }
        if session_end && result.is_ok() {
            drop(repo);
            session_end::final_save_done(app);
        }
        result.map_err(Into::into)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The page reads these field names (storage.js); a rename here would break loading.
    #[test]
    fn load_responses_keep_the_field_names_the_page_reads() {
        let state = LoadState { payload: None, generation: 3, history_from: "2026-10-01".into() };
        assert_eq!(
            serde_json::to_string(&state).unwrap(),
            r#"{"payload":null,"generation":3,"historyFrom":"2026-10-01"}"#
        );
        let page = HistoryPage { days: vec![json!({ "date": "2026-09-30" })], generation: 3 };
        assert_eq!(serde_json::to_string(&page).unwrap(), r#"{"days":[{"date":"2026-09-30"}],"generation":3}"#);
    }

    #[test]
    fn a_failing_save_is_logged_when_it_starts_changes_and_ends() {
        let mut trouble = SaveTrouble::default();
        let full = || Some("There is not enough space on the disk. (os error 112)".to_string());
        assert!(trouble.note(None, None).is_empty(), "a normal save logs nothing");
        assert_eq!(trouble.note(full(), None).len(), 1);
        assert!(trouble.note(full(), None).is_empty(), "the retries stay quiet");
        assert_eq!(trouble.note(None, None), ["saving works again"]);
        assert!(trouble.note(None, full())[0].starts_with("saved, but no recovery point"));
        assert!(trouble.note(None, full()).is_empty());
        assert_eq!(trouble.note(None, None), ["recovery points are being made again"]);
    }

    #[test]
    fn only_large_bulk_edits_are_protected_and_at_most_hourly() {
        let day = |date: &str, slots: Vec<Value>| json!({ "date": date, "slots": slots });
        let tracker = |days: Vec<Value>| json!({ "schemaVersion": 7, "categories": [], "days": days });
        let empty = |date: &str| day(date, vec![Value::Null; 48]);
        let full = |date: &str| day(date, vec![json!("S"); 48]);
        let before = tracker(vec![empty("2026-11-01"), empty("2026-11-02"), empty("2026-11-03")]);
        // A drag across two half-hours on one day: the kind of save that filled the folder.
        let mut two = vec![Value::Null; 48];
        two[10] = json!("S");
        two[11] = json!("S");
        let small =
            compare_payloads(&before, &tracker(vec![day("2026-11-01", two), empty("2026-11-02"), empty("2026-11-03")]));
        let large =
            compare_payloads(&before, &tracker(vec![full("2026-11-01"), full("2026-11-02"), full("2026-11-03")]));
        let hour = 60 * 60 * 1000;
        let now = 10 * hour;
        assert!(!protect_bulk_edit(&small, 0, now), "two cells are not worth a protected copy");
        assert!(protect_bulk_edit(&large, 0, now));
        assert!(!protect_bulk_edit(&large, now - hour / 2, now), "one protected bulk edit an hour");
        assert!(protect_bulk_edit(&large, now - hour, now));
        // 200 two-cell saves in a day protect nothing; large ones every 5 minutes protect 24.
        let protected = (0..288).fold((0, 0i64), |(count, last), i| {
            let at = now + i * 5 * 60 * 1000;
            if protect_bulk_edit(&large, last, at) {
                (count + 1, at)
            } else {
                (count, last)
            }
        });
        assert_eq!(protected.0, 24);
    }

    #[test]
    fn a_large_edit_lists_the_activities_it_moves_time_between() {
        let tracker = |slots: Vec<Value>| {
            json!({
                "schemaVersion": 7,
                "categories": [
                    { "code": "S", "name": "Sleep", "group": "Sleep", "color": "#1155cc" },
                    { "code": "G", "name": "Golf", "group": "Fun", "color": "#b4a7d6" }
                ],
                "days": [{ "date": "2026-11-14", "slots": slots }]
            })
        };
        let before = tracker(vec![json!("S"); 48]);
        let after = tracker(vec![json!("G"); 48]);
        let moves = activity_moves(&before, &after);
        assert!(
            moves.starts_with(
                "

"
            ),
            "{moves:?}"
        );
        assert!(moves.contains("Sleep −24 h") && moves.contains("Golf +24 h"), "{moves:?}");
    }
}
