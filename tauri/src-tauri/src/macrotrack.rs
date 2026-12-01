//! MacroTrack side panel: reads and logs food in MacroTrack's own data file
//! (`%APPDATA%\MacroTrack\macrotrack-data.json`, or `MACROTRACK_USER_DATA`).
//!
//! Every change is a small operation (add, edit or remove one food-log entry)
//! applied to a fresh read of the file and stamped `savedBy: "chronus"`. The new
//! file is swapped in with a replace that keeps the file it displaced; if that
//! turns out to be a save MacroTrack made in the same moment, the change is
//! applied again on top of it, so neither app's save is lost. MacroTrack
//! watches the file and merges anything it didn't write itself (state-merge.js),
//! then syncs it to Google Drive. Chronus never touches MacroTrack's sync
//! folder or settings. Before the first change of a day the previous file is
//! kept as that day's backup, the same rule MacroTrack follows.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

type Res<T> = Result<T, String>;

static WRITE_LOCK: Mutex<()> = Mutex::new(());

pub fn data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("MACROTRACK_USER_DATA") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    PathBuf::from(std::env::var("APPDATA").unwrap_or_default()).join("MacroTrack")
}
fn data_file(dir: &Path) -> PathBuf {
    dir.join("macrotrack-data.json")
}

/// Copies a swap left behind because the check after it failed (see apply_in_with).
/// Anything older than ten minutes is no longer needed to recover a lost save.
fn remove_stale_displaced(dir: &Path) {
    let Ok(read) = fs::read_dir(dir) else { return };
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if !name.starts_with(".macrotrack-data.json.replaced-") {
            continue;
        }
        let old = item
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age.as_secs() > 600);
        if old {
            let _ = fs::remove_file(item.path());
        }
    }
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn now_ms() -> i64 {
    crate::time::now_ms()
}

fn valid_date(s: &str) -> bool {
    crate::time::parse_ymd(s).is_some() && s.len() == 10
}
fn nonneg(v: &Value) -> bool {
    v.as_f64().map(|x| x.is_finite() && x >= 0.0).unwrap_or(false)
}

/// Same shape checks MacroTrack's state-validation.js makes for one log entry.
fn check_entry(e: &Value) -> Res<()> {
    let o = e.as_object().ok_or("Entry must be an object")?;
    if !o.get("id").map(|v| v.is_string()).unwrap_or(false) {
        return Err("Entry is missing its id".into());
    }
    if o.get("quick").and_then(Value::as_bool).unwrap_or(false) {
        for k in ["kcal", "p", "c", "f", "fib", "sod"] {
            if let Some(v) = o.get(k) {
                if !v.is_null() && !nonneg(v) {
                    return Err(format!("Quick add {k} must be a number ≥ 0"));
                }
            }
        }
        return Ok(());
    }
    let food = o.get("food").and_then(Value::as_object).ok_or("Entry is missing its food")?;
    if !food.get("id").map(|v| v.is_string()).unwrap_or(false)
        || !food.get("name").map(|v| v.is_string()).unwrap_or(false)
    {
        return Err("Food is missing its id or name".into());
    }
    let n = food.get("n").and_then(Value::as_object).ok_or("Food is missing nutrients")?;
    if n.values().any(|v| !nonneg(v)) {
        return Err("Nutrients must be numbers ≥ 0".into());
    }
    let servings = food.get("servings").and_then(Value::as_array).ok_or("Food is missing servings")?;
    if servings.is_empty()
        || servings.iter().any(|s| {
            !s.get("label").map(|v| v.is_string()).unwrap_or(false)
                || !s.get("g").and_then(Value::as_f64).map(|g| g > 0.0).unwrap_or(false)
        })
    {
        return Err("Serving sizes must be positive".into());
    }
    if !o.get("grams").and_then(Value::as_f64).map(|g| g.is_finite() && g > 0.0).unwrap_or(false) {
        return Err("Amount must be more than 0".into());
    }
    Ok(())
}

/// Two entries are the same if they print the same (as MacroTrack's JSON.stringify would),
/// so 118 and 118.0 match.
fn same(a: &Value, b: &Value) -> bool {
    crate::jsjson::stringify(a) == crate::jsjson::stringify(b)
}

const CHANGED_ELSEWHERE: &str =
    "That entry was just changed in MacroTrack, so Chronus didn’t overwrite it. Check it and try again.";

/// Applies the panel's operations to the parsed file. Pure, so it is easy to test.
///
/// An op may carry `expect`: the entry as the panel last saw it. An update or
/// removal is refused if the entry has changed since. Ops are idempotent, so
/// applying them again to a file that already has them changes nothing.
pub fn apply_ops(data: &mut Value, ops: &[Value], now: i64) -> Res<()> {
    let root = data.as_object_mut().ok_or("MacroTrack data is not an object")?;
    if !root.get("log").map(Value::is_object).unwrap_or(false) {
        return Err("MacroTrack data has no food log".into());
    }
    for op in ops {
        let kind = op.get("op").and_then(Value::as_str).unwrap_or("");
        let date = op.get("date").and_then(Value::as_str).unwrap_or("");
        if !valid_date(date) {
            return Err(format!("Invalid date {date}"));
        }
        let log = root.get_mut("log").unwrap().as_object_mut().unwrap();
        let list = log.entry(date.to_string()).or_insert_with(|| json!([]));
        let list = list.as_array_mut().ok_or("Food log day is not a list")?;
        match kind {
            "add" | "update" => {
                let entry = op.get("entry").cloned().ok_or("Missing entry")?;
                check_entry(&entry)?;
                let id = entry["id"].as_str().unwrap().to_string();
                let expect = op.get("expect").filter(|v| !v.is_null());
                let mut added = false;
                match list.iter().position(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str())) {
                    // Already there exactly as asked: nothing to do.
                    Some(i) if same(&list[i], &entry) => {}
                    Some(i) if kind == "update" => {
                        if expect.is_some_and(|x| !same(&list[i], x)) {
                            return Err(CHANGED_ELSEWHERE.into());
                        }
                        list[i] = entry.clone();
                    }
                    Some(_) => return Err("An entry with this id already exists".into()),
                    None if kind == "update" => return Err("That entry no longer exists".into()),
                    None => {
                        list.push(entry.clone());
                        added = true;
                    }
                }
                // Food history, as MacroTrack's bumpStats does (counted when adding, not editing).
                if added && !entry.get("quick").and_then(Value::as_bool).unwrap_or(false) {
                    let food = entry["food"].clone();
                    let fid = food["id"].as_str().unwrap().to_string();
                    let stats = root.entry("foodStats").or_insert_with(|| json!({}));
                    if let Some(stats) = stats.as_object_mut() {
                        let count = stats.get(&fid).and_then(|s| s.get("count")).and_then(Value::as_i64).unwrap_or(0);
                        stats.insert(fid, json!({ "count": count + 1, "last": now, "food": food, "servingLabel": entry.get("servingLabel").cloned().unwrap_or(Value::Null), "qty": entry.get("qty").cloned().unwrap_or(Value::Null) }));
                    }
                }
            }
            "remove" => {
                let id = op.get("id").and_then(Value::as_str).ok_or("Missing entry id")?;
                if let Some(expect) = op.get("expect").filter(|v| !v.is_null()) {
                    if list.iter().any(|e| e.get("id").and_then(Value::as_str) == Some(id) && !same(e, expect)) {
                        return Err(CHANGED_ELSEWHERE.into());
                    }
                }
                list.retain(|e| e.get("id").and_then(Value::as_str) != Some(id));
            }
            _ => return Err(format!("Unknown change {kind}")),
        }
        let log = root.get_mut("log").unwrap().as_object_mut().unwrap();
        if log.get(date).and_then(Value::as_array).map(|l| l.is_empty()).unwrap_or(false) {
            log.remove(date);
        }
        // Any food change reopens a day marked complete, like in MacroTrack.
        if let Some(cd) = root.get_mut("completeDays").and_then(Value::as_object_mut) {
            cd.remove(date);
        }
    }
    Ok(())
}

fn read_bytes(file: &Path) -> Res<Option<Vec<u8>>> {
    match fs::read(file) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Couldn’t read MacroTrack’s data: {e}")),
    }
}

/// The current file, or `found: false` if MacroTrack hasn't been set up on this PC.
pub fn load_from(dir: &Path) -> Res<Value> {
    let file = data_file(dir);
    let Some(bytes) = read_bytes(&file)? else {
        return Ok(json!({ "found": false, "path": file }));
    };
    let data: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("MacroTrack’s data file couldn’t be read ({e}). Open MacroTrack to restore a backup."))?;
    Ok(json!({ "found": true, "path": file, "hash": hash(&bytes), "data": data }))
}

fn local_day() -> String {
    crate::time::today_local().to_string()
}

/// Swaps `replacement` in for `file` and leaves the file it displaced at `displaced`.
/// On Windows this is one ReplaceFileW call, so a save MacroTrack makes at the same
/// moment ends up either under ours (kept at `displaced`) or after ours, never lost.
#[cfg(windows)]
fn replace_keeping_old(file: &Path, replacement: &Path, displaced: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{ReplaceFileW, REPLACEFILE_IGNORE_MERGE_ERRORS};
    let wide = |p: &Path| p.as_os_str().encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (a, b, c) = (wide(file), wide(replacement), wide(displaced));
    // SAFETY: three null-terminated UTF-16 paths that outlive the call.
    let ok = unsafe {
        ReplaceFileW(
            a.as_ptr(),
            b.as_ptr(),
            c.as_ptr(),
            REPLACEFILE_IGNORE_MERGE_ERRORS,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if ok == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn replace_keeping_old(file: &Path, replacement: &Path, displaced: &Path) -> std::io::Result<()> {
    fs::rename(file, displaced)?;
    fs::rename(replacement, file)
}

/// Read, change, swap in. If the swap displaced a save MacroTrack made meanwhile,
/// the change is applied again on top of that save.
pub fn apply_in(dir: &Path, ops: &[Value]) -> Res<Value> {
    apply_in_with(dir, ops, &mut |_| {})
}

/// `before_swap` runs just before the new file is swapped in; tests use it to
/// save "as MacroTrack" at the worst possible moment.
fn apply_in_with(dir: &Path, ops: &[Value], before_swap: &mut dyn FnMut(&Path)) -> Res<Value> {
    // Recovers from a panic while it was held, like every other lock (audit 2026-11-27, B-06).
    let _guard = crate::LockExt::lock_ok(&WRITE_LOCK);
    remove_stale_displaced(dir);
    let file = data_file(dir);
    let Some(first) = read_bytes(&file)? else {
        return Err("MacroTrack isn’t set up on this computer yet. Open MacroTrack once first.".into());
    };
    // `base` is what the change is applied to; `on_disk` is what should be in the file now.
    let (mut base, mut on_disk) = (first.clone(), first);
    let mut kept: Vec<PathBuf> = Vec::new();
    for _ in 0..5 {
        let mut data: Value = serde_json::from_slice(&base)
            .map_err(|e| format!("MacroTrack’s data file couldn’t be read ({e}). Nothing was changed."))?;
        let prev_saved = data.get("savedAt").and_then(Value::as_i64).unwrap_or(0);
        let now = now_ms();
        apply_ops(&mut data, ops, now)?;
        if let Some(o) = data.as_object_mut() {
            o.insert("savedAt".into(), json!(now.max(prev_saved + 1)));
            o.insert("savedBy".into(), json!("chronus"));
            o.insert("savedByName".into(), json!(gethostname::gethostname().to_string_lossy().to_string()));
        }
        // Written exactly as MacroTrack's JSON.stringify would, so untouched numbers keep every digit.
        let out = crate::jsjson::stringify(&data).into_bytes();
        // Today's daily backup holds the file as it was before today's first change.
        let backups = dir.join("backups");
        let daily = backups.join(format!("macrotrack-{}.json", local_day()));
        if !daily.exists() {
            let _ = fs::create_dir_all(&backups);
            let tmp = crate::integrity::temp_path(&daily);
            if crate::integrity::write_durable(&tmp, &on_disk).is_ok() {
                let _ = fs::rename(&tmp, &daily);
            }
        }
        // Cheap first check: MacroTrack already saved since we read. Start from its version.
        let current = read_bytes(&file)?.ok_or("MacroTrack’s data file disappeared. Nothing was changed.")?;
        if current != on_disk {
            base = current.clone();
            on_disk = current;
            continue;
        }
        let tmp = crate::integrity::temp_path(&file);
        crate::integrity::write_durable(&tmp, &out)?;
        before_swap(&file);
        let displaced = dir.join(format!(".macrotrack-data.json.replaced-{}", uuid::Uuid::new_v4().simple()));
        if let Err(e) = replace_keeping_old(&file, &tmp, &displaced) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("Couldn’t save to MacroTrack: {e}"));
        }
        let replaced =
            fs::read(&displaced).map_err(|e| format!("Couldn’t check MacroTrack’s data after saving: {e}"))?;
        kept.push(displaced);
        if replaced == on_disk {
            for path in &kept {
                let _ = fs::remove_file(path);
            }
            return Ok(json!({ "found": true, "path": file, "hash": hash(&out), "data": data }));
        }
        // MacroTrack saved in that instant and our swap displaced it. Apply the change
        // again on top of MacroTrack's save; the displaced copy stays until that works.
        base = replaced;
        on_disk = out;
    }
    Err(format!(
        "MacroTrack kept saving at the same moment. Try again.{}",
        if kept.is_empty() {
            String::new()
        } else {
            format!(" Copies of MacroTrack’s data from that moment are in {}.", dir.display())
        }
    ))
}

const ALLOWED_HOSTS: [&str; 3] = ["api.nal.usda.gov", "world.openfoodfacts.org", "search.openfoodfacts.org"];

fn fetch_json(url: &str) -> Res<Value> {
    let parsed = url::Url::parse(url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "https" || !ALLOWED_HOSTS.contains(&parsed.host_str().unwrap_or("")) {
        return Err("Only USDA and Open Food Facts can be searched from here.".into());
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("Chronus-MacroTrack-Panel/1.0 (personal nutrition tracker)")
        // Redirects stay on the same allowlist as the first request.
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let ok =
                attempt.url().scheme() == "https" && ALLOWED_HOSTS.contains(&attempt.url().host_str().unwrap_or(""));
            if !ok || attempt.previous().len() >= 5 {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client.get(parsed).header("Accept", "application/json").send().map_err(|e| {
        if e.is_timeout() {
            "timed out".to_string()
        } else {
            "offline".to_string()
        }
    })?;
    let status = res.status();
    if status.as_u16() == 429 {
        return Err("rate limit".into());
    }
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    res.json::<Value>().map_err(|e| e.to_string())
}

fn open_app() -> Res<()> {
    let exe = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default())
        .join("Programs")
        .join("macrotrack")
        .join("MacroTrack.exe");
    if !exe.exists() {
        return Err("MacroTrack isn’t installed.".into());
    }
    std::process::Command::new(exe).spawn().map(|_| ()).map_err(|e| e.to_string())
}

async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn macro_load() -> Res<Value> {
    off_thread(|| load_from(&data_dir())).await
}

#[tauri::command]
pub async fn macro_apply(ops: Vec<Value>) -> Res<Value> {
    off_thread(move || apply_in(&data_dir(), &ops)).await
}

#[tauri::command]
pub async fn macro_fetch(url: String) -> Res<Value> {
    off_thread(move || fetch_json(&url)).await
}

/// The USDA key: MacroTrack's own Settings key wins (the panel passes it); otherwise this build's key.
#[tauri::command]
pub fn macro_usda_key() -> String {
    std::env::var("MACROTRACK_USDA_KEY")
        .ok()
        .or_else(|| option_env!("MACROTRACK_USDA_KEY").map(String::from))
        .unwrap_or_default()
}

#[tauri::command]
pub async fn macro_open_app() -> Res<()> {
    off_thread(open_app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str) -> Value {
        json!({ "id": id, "time": "08:00", "food": { "id": "common:banana", "source": "common", "name": "Banana", "n": { "kcal": 89, "p": 1.1, "c": 22.8, "f": 0.3 }, "servings": [{ "label": "1 medium", "g": 118 }] }, "servingLabel": "1 medium", "qty": 1, "grams": 118, "servingText": "1 × 1 medium" })
    }
    fn setup() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().to_path_buf();
        fs::write(data_file(&dir), serde_json::to_vec(&json!({ "version": 1, "log": { "2026-10-28": [entry("old")] }, "weights": {}, "completeDays": { "2026-10-29": true }, "foodStats": {}, "savedAt": 5 })).unwrap()).unwrap();
        (t, dir)
    }

    #[test]
    fn add_logs_food_bumps_history_and_reopens_the_day() {
        let (_t, dir) = setup();
        let out = apply_in(&dir, &[json!({ "op": "add", "date": "2026-10-29", "entry": entry("new") })]).unwrap();
        let d = &out["data"];
        assert_eq!(d["log"]["2026-10-29"][0]["id"], "new");
        assert_eq!(d["log"]["2026-10-28"][0]["id"], "old");
        assert_eq!(d["foodStats"]["common:banana"]["count"], 1);
        assert!(d["completeDays"].get("2026-10-29").is_none());
        assert_eq!(d["savedBy"], "chronus");
        assert!(d["savedAt"].as_i64().unwrap() > 5);
        let on_disk: Value = serde_json::from_slice(&fs::read(data_file(&dir)).unwrap()).unwrap();
        assert_eq!(on_disk["log"]["2026-10-29"][0]["id"], "new");
        assert!(dir.join("backups").join(format!("macrotrack-{}.json", local_day())).exists());
    }

    #[test]
    fn update_and_remove_by_id() {
        let (_t, dir) = setup();
        let mut e = entry("old");
        e["grams"] = json!(200);
        apply_in(&dir, &[json!({ "op": "update", "date": "2026-10-28", "entry": e })]).unwrap();
        let out = load_from(&dir).unwrap();
        assert_eq!(out["data"]["log"]["2026-10-28"][0]["grams"], 200);
        let out = apply_in(&dir, &[json!({ "op": "remove", "date": "2026-10-28", "id": "old" })]).unwrap();
        assert!(out["data"]["log"].get("2026-10-28").is_none());
    }

    #[test]
    fn bad_entries_change_nothing() {
        let (_t, dir) = setup();
        let before = fs::read(data_file(&dir)).unwrap();
        let mut e = entry("x");
        e["grams"] = json!(0);
        assert!(apply_in(&dir, &[json!({ "op": "add", "date": "2026-10-29", "entry": e })]).is_err());
        let mut e = entry("y");
        e["food"]["n"]["kcal"] = json!(-1);
        assert!(apply_in(&dir, &[json!({ "op": "add", "date": "2026-10-29", "entry": e })]).is_err());
        assert!(apply_in(&dir, &[json!({ "op": "add", "date": "29-10-2026", "entry": entry("z") })]).is_err());
        assert_eq!(fs::read(data_file(&dir)).unwrap(), before);
    }

    #[test]
    fn missing_file_is_reported_not_created() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().to_path_buf();
        assert_eq!(load_from(&dir).unwrap()["found"], false);
        assert!(apply_in(&dir, &[json!({ "op": "add", "date": "2026-10-29", "entry": entry("a") })]).is_err());
        assert!(!data_file(&dir).exists());
    }

    #[test]
    fn untouched_numbers_keep_every_digit() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().to_path_buf();
        let raw = r#"{"version":1,"log":{"2026-10-15":[{"id":"b","time":"08:23","food":{"id":"custom:x","source":"custom","name":"Beans","n":{"kcal":106.5984,"p":6.5984},"servings":[{"label":"oz","g":28.3495}]},"servingLabel":"oz","qty":15.5,"grams":439.41724999999997,"servingText":"15.50 oz"}]},"weights":{"2026-10-15":79.37866475}}"#;
        fs::write(data_file(&dir), raw).unwrap();
        apply_in(&dir, &[json!({ "op": "add", "date": "2026-10-29", "entry": entry("n") })]).unwrap();
        let after = fs::read_to_string(data_file(&dir)).unwrap();
        assert!(after.contains(r#""grams":439.41724999999997"#), "{after}");
        assert!(after.contains(r#""weights":{"2026-10-15":79.37866475}"#));
    }

    #[test]
    fn a_macrotrack_save_at_the_same_moment_is_not_lost() {
        let (_t, dir) = setup();
        let mut raced = false;
        // MacroTrack logs "mt" exactly while Chronus is about to swap its file in.
        let out = apply_in_with(
            &dir,
            &[json!({ "op": "add", "date": "2026-10-29", "entry": entry("chronus") })],
            &mut |file| {
                if raced {
                    return;
                }
                raced = true;
                let mut d: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
                d["log"]["2026-10-28"].as_array_mut().unwrap().push(entry("mt"));
                d["savedBy"] = json!("macrotrack");
                let tmp = file.with_extension("mt-tmp");
                fs::write(&tmp, serde_json::to_vec(&d).unwrap()).unwrap();
                fs::rename(&tmp, file).unwrap();
            },
        )
        .unwrap();
        let disk: Value = serde_json::from_slice(&fs::read(data_file(&dir)).unwrap()).unwrap();
        for d in [&out["data"], &disk] {
            let ids: Vec<&str> =
                d["log"]["2026-10-28"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap()).collect();
            assert_eq!(ids, ["old", "mt"], "MacroTrack's save survives");
            assert_eq!(d["log"]["2026-10-29"][0]["id"], "chronus", "and so does Chronus's");
            assert_eq!(d["foodStats"]["common:banana"]["count"], 1, "counted once");
        }
        assert!(
            !fs::read_dir(&dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().contains("replaced-")),
            "displaced copies are cleaned up"
        );
    }

    #[test]
    fn a_stale_edit_or_delete_is_refused() {
        let (_t, dir) = setup();
        let seen = entry("old");
        let mut theirs = entry("old");
        theirs["grams"] = json!(300);
        apply_in(&dir, &[json!({ "op": "update", "date": "2026-10-28", "entry": theirs })]).unwrap();
        let mut mine = entry("old");
        mine["grams"] = json!(50);
        assert!(
            apply_in(&dir, &[json!({ "op": "update", "date": "2026-10-28", "entry": mine, "expect": seen })]).is_err()
        );
        assert!(
            apply_in(&dir, &[json!({ "op": "remove", "date": "2026-10-28", "id": "old", "expect": seen })]).is_err()
        );
        assert_eq!(load_from(&dir).unwrap()["data"]["log"]["2026-10-28"][0]["grams"], 300);
        // Seen as it is now: allowed.
        let mut now = entry("old");
        now["grams"] = json!(300);
        apply_in(&dir, &[json!({ "op": "remove", "date": "2026-10-28", "id": "old", "expect": now })]).unwrap();
    }

    #[test]
    fn only_food_databases_can_be_fetched() {
        assert!(fetch_json("https://example.com/x").is_err());
        assert!(fetch_json("http://api.nal.usda.gov/fdc").is_err());
    }
}
