//! Tracker validation, summaries and durable file writes. A rule-for-rule port
//! of Chrono 1.x `data-integrity.js`; the error and warning texts are unchanged.

use crate::jsjson::{self, js_len, js_string, js_trim, strict_eq, to_number, truthy};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const CURRENT_SCHEMA: i64 = 7;
pub const SLOT_COUNT: usize = 48;
/// The page starts with recent days only, so it opens fast; the older days follow
/// a moment later (`store_load_history`). Recent means from the first day of the
/// previous month, which always covers the current week and month.
pub fn load_from(today: crate::time::Date) -> String {
    let (year, month) = if today.month() == 1 {
        (i32::from(today.year()) - 1, 12)
    } else {
        (i32::from(today.year()), i32::from(today.month()) - 1)
    };
    format!("{year:04}-{month:02}-01")
}

fn day_date(day: &Value) -> &str {
    day.get("date").and_then(Value::as_str).unwrap_or("")
}

/// A copy of the tracker with only the days on or after `cutoff`, for the page.
pub fn trim_days_before(payload: &Value, cutoff: &str) -> Value {
    let mut out = payload.clone();
    if let Some(Value::Array(days)) = out.get_mut("days") {
        days.retain(|day| day_date(day) >= cutoff);
    }
    out
}

/// The stored days before `cutoff`: the history the page loads after it opens.
pub fn days_before(payload: &Value, cutoff: &str) -> Vec<Value> {
    match payload.get("days") {
        Some(Value::Array(days)) => days.iter().filter(|day| day_date(day) < cutoff).cloned().collect(),
        _ => Vec::new(),
    }
}

/// Adds the stored days the page doesn't hold (its history not loaded yet) to a
/// tracker the page sends. Days the page holds are its own and are kept as sent,
/// so once the page has the whole history its edits, renames and removals reach
/// every day.
pub fn fill_missing_days(stored: &Value, payload: &mut Value) {
    let Some(Value::Array(stored_days)) = stored.get("days") else { return };
    let Some(Value::Array(days)) = payload.get_mut("days") else { return };
    let held: HashSet<String> = days.iter().map(|day| day_date(day).to_string()).collect();
    let missing: Vec<Value> = stored_days.iter().filter(|day| !held.contains(day_date(day))).cloned().collect();
    if missing.is_empty() {
        return;
    }
    days.extend(missing);
    days.sort_by(|a, b| day_date(a).cmp(day_date(b)));
}

/// Nothing in it: null, false, "", or a list or object of only those. A number (a mood of 0,
/// say) is something.
fn is_blank(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::Bool(b) => !b,
        Value::String(s) => s.is_empty(),
        Value::Array(items) => items.iter().all(is_blank),
        Value::Object(map) => map.values().all(is_blank),
        Value::Number(_) => false,
    }
}

/// Removes the days after `today` that hold nothing (every field but the date is blank) and
/// returns how many went. The page adds empty days ahead of today as it needs them (the
/// Timeline 40 days, Range up to a year), and saving them made the tracker mostly padding
/// (audit 2026-11-27, B-03). A missing day reads as an empty one everywhere, so nothing changes.
pub fn drop_empty_days_after(payload: &mut Value, today: &str) -> usize {
    let Some(Value::Array(days)) = payload.get_mut("days") else { return 0 };
    let before = days.len();
    days.retain(|day| {
        let Value::Object(map) = day else { return true };
        let future = matches!(map.get("date"), Some(Value::String(date)) if date.as_str() > today);
        !(future && map.iter().all(|(key, value)| key == "date" || is_blank(value)))
    });
    before - days.len()
}

fn valid_color(value: &Value) -> bool {
    let s = js_string(value);
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn valid_date(value: Option<&Value>) -> bool {
    let Some(Value::String(s)) = value else { return false };
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
    {
        return false;
    }
    let (y, m, d) =
        (s[0..4].parse::<i32>().unwrap(), s[5..7].parse::<u32>().unwrap(), s[8..10].parse::<u32>().unwrap());
    crate::time::ymd_valid(y, m, d)
}

fn valid_time(value: &Value) -> bool {
    let Value::String(s) = value else { return false };
    let b = s.as_bytes();
    if b.len() != 5 || b[2] != b':' || !b.iter().enumerate().all(|(i, c)| i == 2 || c.is_ascii_digit()) {
        return false;
    }
    let hour_ok = matches!(b[0], b'0' | b'1') || (b[0] == b'2' && b[1] <= b'3');
    hour_ok && b[3] <= b'5'
}

fn index(list: Option<&Value>, i: usize) -> Option<&Value> {
    match list {
        Some(Value::Array(items)) => items.get(i),
        _ => None,
    }
}

fn strip_dot_zero(s: String) -> String {
    match s.strip_suffix(".0") {
        Some(rest) => rest.to_string(),
        None => s,
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub date_count: usize,
    pub assigned_blocks: u64,
    pub secondary_blocks: u64,
    pub note_count: u64,
    pub planned_count: u64,
    pub category_counts: Map<String, Value>,
    pub secondary_category_counts: Map<String, Value>,
}

impl Summary {
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).expect("summary serializes")
    }
}

fn bump(map: &mut Map<String, Value>, key: String) {
    let next = map.get(&key).and_then(Value::as_u64).unwrap_or(0) + 1;
    map.insert(key, json!(next));
}

pub fn summarize(payload: Option<&Value>) -> Summary {
    let days = match payload.and_then(|p| p.get("days")) {
        Some(Value::Array(days)) => Some(days),
        _ => None,
    };
    let mut summary = Summary {
        date_count: days.map(Vec::len).unwrap_or(0),
        assigned_blocks: 0,
        secondary_blocks: 0,
        note_count: 0,
        planned_count: 0,
        category_counts: Map::new(),
        secondary_category_counts: Map::new(),
    };
    for day in days.into_iter().flatten() {
        let (slots, secondary, notes, planned) =
            (day.get("slots"), day.get("secondarySlots"), day.get("notes"), day.get("planned"));
        for i in 0..SLOT_COUNT {
            if let Some(code) = index(slots, i).filter(|v| !v.is_null()) {
                let code = js_string(code);
                if code != "X" {
                    summary.assigned_blocks += 1;
                    bump(&mut summary.category_counts, code);
                }
            }
            if let Some(code) = index(secondary, i).filter(|v| !v.is_null()) {
                let code = js_string(code);
                if code != "X" {
                    summary.secondary_blocks += 1;
                    bump(&mut summary.secondary_category_counts, code);
                }
            }
            if let Some(Value::String(note)) = index(notes, i) {
                if !js_trim(note).is_empty() {
                    summary.note_count += 1;
                }
            }
            if truthy(index(planned, i)) {
                summary.planned_count += 1;
            }
        }
    }
    summary
}

#[derive(Debug, Clone, Serialize)]
pub struct Validation {
    pub valid: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub summary: Summary,
}

/// The most entries a day's tag list may hold: 30 tags (core.js), each as "id" or "-id", with
/// room to spare.
const MAX_DAY_TAG_ENTRIES: usize = 64;

pub fn validate_payload(payload: &Value) -> Validation {
    let mut errors: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let Value::Object(root) = payload else {
        return Validation {
            valid: false,
            errors: vec!["The tracker must be a JSON object.".into()],
            warnings,
            summary: summarize(None),
        };
    };
    // inspectSerializable can only fail for values JSON cannot hold (undefined,
    // NaN, class instances, cycles), so parsed JSON always passes it.

    let schema = match root.get("schemaVersion") {
        None => 1.0,
        some => to_number(some),
    };
    if !(schema.is_finite() && schema.fract() == 0.0) || schema < 1.0 {
        errors.push("The tracker schema version is invalid.".into());
    } else if schema > CURRENT_SCHEMA as f64 {
        errors.push(format!(
            "Schema version {} is newer than this Chronus build supports.",
            jsjson::float_to_string(schema)
        ));
    }

    let categories = match root.get("categories") {
        Some(Value::Array(list)) => Some(list),
        _ => None,
    };
    let days = match root.get("days") {
        Some(Value::Array(list)) => Some(list),
        _ => None,
    };
    if categories.is_none() {
        errors.push("The activity list is missing or invalid.".into());
    }
    if days.is_none() {
        errors.push("The day list is missing or invalid.".into());
    }

    let mut category_codes: HashSet<String> = HashSet::new();
    let mut groups: HashSet<String> = HashSet::new();
    for (i, category) in categories.into_iter().flatten().enumerate() {
        let code = category.get("code");
        let code_ok = matches!(code, Some(Value::String(_)) | Some(Value::Number(_)))
            && !js_trim(&js_string(code.unwrap())).is_empty();
        if !code_ok {
            errors.push(format!("Activity {} has no valid code.", i + 1));
            continue;
        }
        let normalized = strip_dot_zero(js_string(code.unwrap()));
        if category_codes.contains(&normalized) {
            errors.push(format!("Activity code “{normalized}” is duplicated."));
        }
        category_codes.insert(normalized.clone());
        if matches!(category.get("name"), Some(v) if !v.is_string()) {
            errors.push(format!("Activity “{normalized}” has an invalid name."));
        }
        match category.get("group") {
            Some(Value::String(group)) => {
                groups.insert(group.clone());
            }
            Some(_) => errors.push(format!("Activity “{normalized}” has an invalid group.")),
            None => {}
        }
        if matches!(category.get("color"), Some(v) if !valid_color(v)) {
            errors.push(format!("Activity “{normalized}” has an invalid color."));
        }
        if matches!(category.get("textColor"), Some(v) if !valid_color(v)) {
            errors.push(format!("Activity “{normalized}” has an invalid text color."));
        }
    }

    // Day tag definitions (1.2): each needs an id; a tag's name and colour are only text.
    match root.get("dayTags") {
        None => {}
        Some(Value::Array(tags)) => {
            for (i, tag) in tags.iter().enumerate() {
                if !tag.get("id").and_then(Value::as_str).is_some_and(|s| !s.is_empty() && s.len() <= 64) {
                    errors.push(format!("Day tag {} has no valid id.", i + 1));
                }
                if matches!(tag.get("color"), Some(v) if !valid_color(v)) {
                    errors.push(format!("Day tag {} has an invalid color.", i + 1));
                }
            }
        }
        Some(_) => errors.push("The day tag list is invalid.".into()),
    }
    let mut dates: HashSet<String> = HashSet::new();
    for (day_index, day) in days.into_iter().flatten().enumerate() {
        let date = day.get("date");
        if !valid_date(date) {
            errors.push(format!("Day {} has an invalid date.", day_index + 1));
        } else {
            let date = date.and_then(Value::as_str).unwrap().to_string();
            if dates.contains(&date) {
                errors.push(format!("Date {date} appears more than once."));
            } else {
                dates.insert(date);
            }
        }
        let Value::Object(day_map) = day else {
            errors.push(format!("Day {} is invalid.", day_index + 1));
            continue;
        };
        let label =
            if truthy(day_map.get("date")) { js_string(&day_map["date"]) } else { format!("Day {}", day_index + 1) };
        for key in ["slots", "secondarySlots", "notes", "planned"] {
            match day_map.get(key) {
                None => {}
                Some(Value::Array(list)) if list.len() > SLOT_COUNT => {
                    errors.push(format!("{label} has more than 48 {key}."))
                }
                Some(Value::Array(_)) => {}
                Some(_) => errors.push(format!("{label} has an invalid {key} list.")),
            }
        }
        // Day tags (1.2): a short list of tag ids, such as ["sick"], and "-id" for a tag repeating
        // on that weekday which the day turned off (1.2.1). The page allows 30 tags with ids of
        // up to 64 characters, so a day can hold 30 entries of up to 65; 20 and 64 refused every
        // save of a tracker with a day tagged 21 times (final audit 2026-12-05, F-06).
        match day_map.get("tags") {
            None => {}
            Some(Value::Array(tags))
                if tags.len() <= MAX_DAY_TAG_ENTRIES
                    && tags.iter().all(|t| t.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 65)) => {}
            Some(_) => errors.push(format!("{label} has an invalid tag list.")),
        }
        let list = |key: &str| match day_map.get(key) {
            Some(Value::Array(items)) => items.as_slice(),
            _ => &[],
        };
        for (slot, value) in list("slots").iter().enumerate() {
            match value {
                Value::Null => continue,
                Value::String(s) if s.is_empty() => continue,
                Value::String(_) | Value::Number(_) => {
                    let code = strip_dot_zero(js_string(value));
                    if !category_codes.contains(&code) {
                        warnings.push(format!("{label} uses unknown activity code “{code}”."));
                    }
                }
                _ => errors.push(format!("{label} time slot {} has an invalid activity code.", slot + 1)),
            }
        }
        let slots = day_map.get("slots");
        for (slot, value) in list("secondarySlots").iter().enumerate() {
            match value {
                Value::Null => continue,
                Value::String(s) if s.is_empty() => continue,
                Value::String(_) | Value::Number(_) => {}
                _ => {
                    errors.push(format!("{label} secondary slot {} has an invalid activity code.", slot + 1));
                    continue;
                }
            }
            let code = strip_dot_zero(js_string(value));
            let primary = index(slots, slot).filter(|v| !v.is_null()).map(|v| strip_dot_zero(js_string(v)));
            if !category_codes.contains(&code) || code == "X" {
                errors.push(format!("{label} secondary slot {} uses invalid activity code “{code}”.", slot + 1));
            }
            let primary_missing = match &primary {
                None => true,
                Some(p) => p.is_empty() || p == "X",
            };
            if primary_missing {
                errors.push(format!("{label} secondary slot {} has no valid primary activity.", slot + 1));
            }
            if primary.as_deref() == Some(code.as_str()) {
                errors.push(format!("{label} slot {} repeats the same activity in both positions.", slot + 1));
            }
        }
        for (slot, value) in list("notes").iter().enumerate() {
            if !matches!(value, Value::Null | Value::String(_)) {
                errors.push(format!("{label} note {} is invalid.", slot + 1));
            }
        }
        for (slot, value) in list("planned").iter().enumerate() {
            let ok = match value {
                Value::Null | Value::Bool(_) => true,
                Value::Number(n) => matches!(n.as_f64(), Some(f) if f == 0.0 || f == 1.0),
                _ => false,
            };
            if !ok {
                errors.push(format!("{label} planned flag {} is invalid.", slot + 1));
            }
        }
    }

    if let Some(preferences) = root.get("preferences") {
        if !matches!(preferences, Value::Object(_)) {
            errors.push("Tracker preferences are invalid.".into());
        }
        if let Value::Object(prefs) = preferences {
            if matches!(prefs.get("accent"), Some(v) if !valid_color(v)) {
                errors.push("Preference “accent” must be a #rrggbb colour.".into());
            }
            for key in ["timelineZoom", "textScale", "activityRailWidth"] {
                if let Some(value) = prefs.get(key) {
                    let n = to_number(Some(value));
                    if !n.is_finite() || n <= 0.0 {
                        errors.push(format!("Preference “{key}” is invalid."));
                    }
                }
            }
        }
    }

    match root.get("goals") {
        Some(goals) if !matches!(goals, Value::Object(_)) => errors.push("Tracker goals are invalid.".into()),
        Some(Value::Object(goals)) => {
            if let Some(Value::Array(targets)) = goals.get("groupTargets") {
                for goal in targets {
                    let group = goal.get("group");
                    let hours = to_number(goal.get("weeklyHours"));
                    if !truthy(Some(goal))
                        || !matches!(group, Some(Value::String(_)))
                        || !hours.is_finite()
                        || hours < 0.0
                    {
                        errors.push("A group goal is invalid.".into());
                    } else {
                        let group = group.and_then(Value::as_str).unwrap();
                        if !groups.is_empty() && !groups.contains(group) {
                            warnings.push(format!("Goal for “{group}” does not match a current activity group."));
                        }
                    }
                }
            }
        }
        _ => {}
    }

    if let Some(events) = root.get("events") {
        match events {
            Value::Array(events) => {
                let mut ids: HashSet<String> = HashSet::new();
                for (i, event) in events.iter().enumerate() {
                    let label = format!("Event {}", i + 1);
                    let Value::Object(event) = event else {
                        errors.push(format!("{label} is invalid."));
                        continue;
                    };
                    if !valid_date(event.get("date")) {
                        errors.push(format!("{label} has an invalid date."));
                    }
                    let title_ok = matches!(event.get("title"), Some(Value::String(t)) if !js_trim(t).is_empty() && js_len(t) <= 120);
                    if !title_ok {
                        errors.push(format!("{label} has an invalid title."));
                    }
                    match event.get("id") {
                        None => {}
                        Some(Value::String(id)) if !id.is_empty() => {
                            if ids.contains(id) {
                                errors.push(format!("{label} has a duplicate ID."));
                            } else {
                                ids.insert(id.clone());
                            }
                        }
                        Some(_) => errors.push(format!("{label} has an invalid ID.")),
                    }
                    match event.get("time") {
                        None | Some(Value::Null) => {}
                        Some(Value::String(s)) if s.is_empty() => {}
                        Some(time) if !valid_time(time) => errors.push(format!("{label} has an invalid time.")),
                        _ => {}
                    }
                    if let Some(kind) = event.get("kind") {
                        if !matches!(kind.as_str(), Some("exam" | "deadline" | "trip" | "event")) {
                            errors.push(format!("{label} has an invalid kind."));
                        }
                    }
                    if let Some(note) = event.get("note") {
                        if !matches!(note, Value::String(n) if js_len(n) <= 500) {
                            errors.push(format!("{label} has an invalid note."));
                        }
                    }
                    if matches!(event.get("pinned"), Some(v) if !v.is_boolean()) {
                        errors.push(format!("{label} has an invalid pinned flag."));
                    }
                }
            }
            _ => errors.push("The event list is invalid.".into()),
        }
    }

    Validation { valid: errors.is_empty(), errors, warnings, summary: summarize(Some(payload)) }
}

/// A tracker that passed [`validate_payload`] (audit 2026-11-14, #12). Only
/// [`CheckedTracker::check`] makes one, so code that takes a `&CheckedTracker`, above all
/// [`crate::repository::Repository::save`], can't be handed data that wasn't validated, and
/// a save validates the tracker once rather than at every layer.
///
/// The tracker stays a JSON value inside: unknown fields round-trip untouched and the file's
/// key order is kept, which a struct with fixed fields would not do.
#[derive(Debug, Clone)]
pub struct CheckedTracker {
    payload: Value,
    warnings: Vec<String>,
}

/// Why a tracker failed [`CheckedTracker::check`]: the validation errors, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invalid {
    pub errors: Vec<String>,
}

impl std::fmt::Display for Invalid {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.errors.join(" "))
    }
}

impl std::error::Error for Invalid {}

/// The message the page shows when a save is refused.
impl From<Invalid> for String {
    fn from(invalid: Invalid) -> String {
        format!("Refusing to save invalid tracker data: {invalid}")
    }
}

impl CheckedTracker {
    pub fn check(payload: Value) -> Result<CheckedTracker, Invalid> {
        let validation = validate_payload(&payload);
        if validation.valid {
            Ok(CheckedTracker { payload, warnings: validation.warnings })
        } else {
            Err(Invalid { errors: validation.errors })
        }
    }
    pub fn payload(&self) -> &Value {
        &self.payload
    }
    pub fn into_payload(self) -> Value {
        self.payload
    }
    /// Validation warnings (for example a cell using an activity code that isn't defined).
    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub slot_changes: u64,
    pub secondary_slot_changes: u64,
    /// Half-hours that lost their secondary activity.
    pub secondary_removed: u64,
    /// Half-hours whose company ("with Family") changed, and how many of those lost it.
    pub with_changes: u64,
    pub with_removed: u64,
    pub note_changes: u64,
    pub planned_changes: u64,
    pub notes_removed: u64,
    pub planned_removed: u64,
    pub affected_dates: u64,
    pub previous_total: u64,
    pub next_total: u64,
    pub category_changes: bool,
    pub changed_values: u64,
    pub warnings: Vec<String>,
    pub requires_confirmation: bool,
}

fn day_key(day: &Value) -> String {
    match day.get("date") {
        None => "u:".into(),
        Some(Value::String(s)) => format!("s:{s}"),
        Some(other) => format!("v:{}", jsjson::stringify(other)),
    }
}

pub fn compare_payloads(before: &Value, after: &Value) -> Comparison {
    fn days(p: &Value) -> &[Value] {
        match p.get("days") {
            Some(Value::Array(days)) => days,
            _ => &[],
        }
    }
    let mut old_days: HashMap<String, &Value> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for day in days(before) {
        let key = day_key(day);
        if !old_days.contains_key(&key) {
            order.push(key.clone());
        }
        old_days.insert(key, day);
    }
    let mut new_days: HashMap<String, &Value> = HashMap::new();
    for day in days(after) {
        let key = day_key(day);
        if !old_days.contains_key(&key) && !new_days.contains_key(&key) {
            order.push(key.clone());
        }
        new_days.insert(key, day);
    }
    let null = Value::Null;
    let mut c = Comparison::default();
    let old_summary = summarize(Some(before));
    let new_summary = summarize(Some(after));
    let mut gained: Vec<(String, u64)> = Vec::new();
    for date in &order {
        let old_day = old_days.get(date).copied().unwrap_or(&null);
        let new_day = new_days.get(date).copied().unwrap_or(&null);
        let field = |day: &Value, key: &str, slot: usize| index(day.get(key), slot).unwrap_or(&null).clone();
        let mut touched = false;
        for slot in 0..SLOT_COUNT {
            let (old_value, new_value) = (field(old_day, "slots", slot), field(new_day, "slots", slot));
            if !strict_eq(&old_value, &new_value) {
                c.slot_changes += 1;
                touched = true;
                if !new_value.is_null() && new_value.as_str() != Some("X") {
                    let code = js_string(&new_value);
                    match gained.iter_mut().find(|(k, _)| *k == code) {
                        Some(entry) => entry.1 += 1,
                        None => gained.push((code, 1)),
                    }
                }
            }
            let (old_secondary, new_secondary) =
                (field(old_day, "secondarySlots", slot), field(new_day, "secondarySlots", slot));
            if !strict_eq(&old_secondary, &new_secondary) {
                c.secondary_slot_changes += 1;
                touched = true;
                if truthy(Some(&old_secondary)) && !truthy(Some(&new_secondary)) {
                    c.secondary_removed += 1;
                }
            }
            let (old_with, new_with) = (field(old_day, "withSlots", slot), field(new_day, "withSlots", slot));
            if !strict_eq(&old_with, &new_with) {
                c.with_changes += 1;
                touched = true;
                if truthy(Some(&old_with)) && !truthy(Some(&new_with)) {
                    c.with_removed += 1;
                }
            }
            let (old_note, new_note) = (field(old_day, "notes", slot), field(new_day, "notes", slot));
            if !strict_eq(&old_note, &new_note) {
                c.note_changes += 1;
                touched = true;
                if truthy(Some(&old_note)) && !truthy(Some(&new_note)) {
                    c.notes_removed += 1;
                }
            }
            let old_planned = truthy(index(old_day.get("planned"), slot));
            let new_planned = truthy(index(new_day.get("planned"), slot));
            if old_planned != new_planned {
                c.planned_changes += 1;
                touched = true;
                if old_planned && !new_planned {
                    c.planned_removed += 1;
                }
            }
        }
        if touched {
            c.affected_dates += 1;
        }
    }
    if c.slot_changes > 96 {
        c.warnings.push(format!("{} activity blocks changed.", c.slot_changes));
    } else if c.affected_dates > 2 && c.slot_changes > 48 {
        c.warnings.push(format!("{} activity blocks changed across {} dates.", c.slot_changes, c.affected_dates));
    }
    if c.notes_removed >= 12 {
        c.warnings.push(format!("{} notes would be removed.", c.notes_removed));
    }
    if c.planned_removed >= 12 {
        c.warnings.push(format!("{} planned blocks would be cleared.", c.planned_removed));
    }
    // Secondary activities, like primary ones: two days' worth changed, or a day's worth
    // cleared, asks first (audit 2026-11-24, A-12).
    if c.secondary_removed >= 48 {
        c.warnings.push(format!("Secondary activities would be removed from {} half-hours.", c.secondary_removed));
    } else if c.secondary_slot_changes > 96 {
        c.warnings.push(format!("{} secondary activity blocks changed.", c.secondary_slot_changes));
    }
    // A day's worth of "with" cleared at once is worth a recovery point, like notes and plans.
    if c.with_removed >= 48 {
        c.warnings.push(format!("Company would be removed from {} half-hours.", c.with_removed));
    }
    c.previous_total = old_summary.assigned_blocks;
    c.next_total = new_summary.assigned_blocks;
    let categories = |p: &Value| match p.get("categories") {
        Some(v) if truthy(Some(v)) => jsjson::stringify(&jsjson::stable_value(v)),
        _ => "[]".to_string(),
    };
    c.category_changes = categories(before) != categories(after);
    c.changed_values = c.slot_changes + c.secondary_slot_changes + c.with_changes + c.note_changes + c.planned_changes;
    let (prev, next) = (c.previous_total as i64, c.next_total as i64);
    if prev > 0 && (next - prev).abs() > 96.max((prev as f64 * 0.5).ceil() as i64) {
        c.warnings.push(format!("Tracked time would change from {prev} to {next} blocks."));
    }
    // Object.entries order: index-like codes first, numerically.
    let mut gained_ordered: Vec<(String, u64)> = gained.clone();
    gained_ordered.sort_by_key(|(k, _)| match k.parse::<u32>() {
        Ok(n) if n.to_string() == *k && n < u32::MAX => (0, n),
        _ => (1, 0),
    });
    for (code, count) in gained_ordered {
        let old = old_summary.category_counts.get(&code).and_then(Value::as_u64).unwrap_or(0);
        if count >= 96 && count as f64 >= (old as f64 * 0.5).ceil() {
            c.warnings.push(format!("Activity “{code}” would gain {count} blocks."));
        }
    }
    c.requires_confirmation = !c.warnings.is_empty();
    c
}

/// What changed from `before` to `after`, for "What changed" in Settings › Backups:
/// the overall comparison, half-hours gained or lost per activity, the days touched,
/// notes, moods and activity definitions.
pub fn describe_changes(before: &Value, after: &Value) -> Value {
    let comparison = compare_payloads(before, after);
    let days = |p: &Value| -> HashMap<String, Value> {
        p.get("days")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|d| d.get("date").and_then(Value::as_str).map(|k| (k.to_string(), d.clone())))
            .collect()
    };
    let (old, new) = (days(before), days(after));
    let null = Value::Null;
    let mut dates: Vec<&String> = old.keys().chain(new.keys()).collect();
    dates.sort();
    dates.dedup();
    let mut per_day: Vec<Value> = Vec::new();
    let (mut notes_added, mut notes_removed, mut notes_edited, mut moods) = (0u64, 0u64, 0u64, 0u64);
    for date in dates {
        let (a, b) = (old.get(date).unwrap_or(&null), new.get(date).unwrap_or(&null));
        let at = |d: &Value, k: &str, i: usize| index(d.get(k), i).cloned().unwrap_or(Value::Null);
        let mut changed = 0u64;
        let mut moved: HashMap<String, i64> = HashMap::new();
        for i in 0..SLOT_COUNT {
            let (sa, sb) = (at(a, "slots", i), at(b, "slots", i));
            if !strict_eq(&sa, &sb)
                || !strict_eq(&at(a, "secondarySlots", i), &at(b, "secondarySlots", i))
                || !strict_eq(&at(a, "withSlots", i), &at(b, "withSlots", i))
            {
                changed += 1;
            }
            if !strict_eq(&sa, &sb) {
                if !sa.is_null() {
                    *moved.entry(js_string(&sa)).or_insert(0) -= 1;
                }
                if !sb.is_null() {
                    *moved.entry(js_string(&sb)).or_insert(0) += 1;
                }
            }
            let (na, nb) = (at(a, "notes", i), at(b, "notes", i));
            match (truthy(Some(&na)), truthy(Some(&nb))) {
                (false, true) => notes_added += 1,
                (true, false) => notes_removed += 1,
                (true, true) if na != nb => notes_edited += 1,
                _ => {}
            }
        }
        if a.get("mood") != b.get("mood")
            && !(a.get("mood").is_none_or(Value::is_null) && b.get("mood").is_none_or(Value::is_null))
        {
            moods += 1;
        }
        if changed > 0 {
            let mut moves: Vec<(String, i64)> = moved.into_iter().filter(|(_, n)| *n != 0).collect();
            moves.sort_by(|x, y| y.1.abs().cmp(&x.1.abs()).then(x.0.cmp(&y.0)));
            per_day.push(json!({ "date": date, "cells": changed, "moves": moves.into_iter().take(4).map(|(code, n)| json!({ "code": code, "delta": n })).collect::<Vec<_>>() }));
        }
    }
    // Primary half-hours per activity, before and after.
    let (sa, sb) = (summarize(Some(before)), summarize(Some(after)));
    let names: HashMap<String, String> = [before, after]
        .iter()
        .flat_map(|p| p.get("categories").and_then(Value::as_array).into_iter().flatten())
        .filter_map(|c| Some((c.get("code").map(js_string)?, c.get("name").map(js_string).unwrap_or_default())))
        .collect();
    let mut codes: Vec<&String> = sa.category_counts.keys().chain(sb.category_counts.keys()).collect();
    codes.sort();
    codes.dedup();
    let mut activities: Vec<Value> = codes
        .into_iter()
        .filter_map(|code| {
            let (x, y) = (sa.category_counts.get(code).and_then(Value::as_u64).unwrap_or(0), sb.category_counts.get(code).and_then(Value::as_u64).unwrap_or(0));
            (x != y).then(|| json!({ "code": code, "name": names.get(code).cloned().unwrap_or_else(|| code.clone()), "before": x, "after": y, "delta": y as i64 - x as i64 }))
        })
        .collect();
    activities.sort_by_key(|a| -a["delta"].as_i64().unwrap_or(0).abs());
    // Activity definitions: added, removed, renamed or regrouped.
    let defs = |p: &Value| -> Vec<(String, Value)> {
        p.get("categories")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|c| Some((c.get("code").map(js_string)?, c.clone())))
            .collect()
    };
    let (da, db) = (defs(before), defs(after));
    let find = |list: &[(String, Value)], k: &str| list.iter().find(|(c, _)| c == k).map(|(_, v)| v.clone());
    let pick = |c: &Value| json!({ "name": c.get("name"), "group": c.get("group"), "color": c.get("color"), "active": c.get("active") });
    let added: Vec<Value> = db
        .iter()
        .filter(|(k, _)| find(&da, k).is_none())
        .map(|(k, c)| json!({ "code": k, "name": c.get("name") }))
        .collect();
    let removed: Vec<Value> = da
        .iter()
        .filter(|(k, _)| find(&db, k).is_none())
        .map(|(k, c)| json!({ "code": k, "name": c.get("name") }))
        .collect();
    let changed: Vec<Value> = da
        .iter()
        .filter_map(|(k, c)| {
            let other = find(&db, k)?;
            (pick(c) != pick(&other)).then(|| json!({ "code": k, "from": pick(c), "to": pick(&other) }))
        })
        .collect();
    let first = per_day.first().and_then(|d| d["date"].as_str()).map(str::to_string);
    let last = per_day.last().and_then(|d| d["date"].as_str()).map(str::to_string);
    let total_days = per_day.len();
    // Newest days first, at most 60 listed.
    per_day.reverse();
    per_day.truncate(60);
    json!({
        "comparison": comparison,
        "activities": activities,
        "days": per_day,
        "dayCount": total_days,
        "firstDate": first,
        "lastDate": last,
        "notes": { "added": notes_added, "removed": notes_removed, "edited": notes_edited },
        "moodDays": moods,
        "categories": { "added": added, "removed": removed, "changed": changed },
    })
}

pub struct RevisionTime<'a> {
    pub revision_id: &'a str,
    pub timestamp: &'a str,
    pub protected: bool,
}

pub fn parse_timestamp_ms(value: &str) -> Option<i64> {
    crate::time::parse_rfc3339(value).map(|t| t.as_millisecond())
}

/// `retainedRevisionIds`: everything from the last hour, then the newest point
/// per 15 minutes (a day), per hour (a week), per day (a year), per 30 days.
/// The retention bucket a revision falls in, or None when it is always kept
/// (protected, from the last hour, dated in the future, or undated).
pub fn retention_bucket(revision: &RevisionTime, now: i64) -> Option<(i64, i64)> {
    let hour = 60 * 60 * 1000i64;
    let day = 24 * hour;
    let timestamp =
        parse_timestamp_ms(revision.timestamp).filter(|t| !(revision.protected || *t > now || now - *t <= hour))?;
    let age = now - timestamp;
    let interval = if age <= day {
        15 * 60 * 1000
    } else if age <= 7 * day {
        hour
    } else if age <= 365 * day {
        day
    } else {
        30 * day
    };
    Some((interval, timestamp.div_euclid(interval)))
}

pub fn retained_revision_ids(revisions: &[RevisionTime], now: i64) -> HashSet<String> {
    let mut keep = HashSet::new();
    let mut buckets: HashMap<(i64, i64), (String, i64)> = HashMap::new();
    for revision in revisions {
        let Some(key) = retention_bucket(revision, now) else {
            keep.insert(revision.revision_id.to_string());
            continue;
        };
        let timestamp = parse_timestamp_ms(revision.timestamp).unwrap_or_default();
        let replace = match buckets.get(&key) {
            None => true,
            Some((_, newest)) => timestamp > *newest,
        };
        if replace {
            buckets.insert(key, (revision.revision_id.to_string(), timestamp));
        }
    }
    keep.extend(buckets.into_values().map(|(id, _)| id));
    keep
}

pub fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

pub struct Parsed {
    pub payload: Value,
    pub bytes: Vec<u8>,
    pub validation: Validation,
}

pub fn parse_bytes(bytes: Vec<u8>, name: &str) -> Result<Parsed, String> {
    let text = std::str::from_utf8(&bytes).map_err(|e| format!("Could not parse {name}: {e}"))?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let payload: Value = serde_json::from_str(text).map_err(|e| format!("Could not parse {name}: {e}"))?;
    let validation = validate_payload(&payload);
    if !validation.valid {
        return Err(format!("Invalid tracker file {name}: {}", validation.errors.join(" ")));
    }
    Ok(Parsed { payload, bytes, validation })
}

pub fn parse_file(path: &Path) -> Result<Parsed, String> {
    let bytes = fs::read(path).map_err(|e| format!("Could not read {}: {e}", file_name(path)))?;
    parse_bytes(bytes, &file_name(path))
}

/// Creates the file (it must not exist), writes and fsyncs it.
pub fn write_durable(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("Could not create {}: {e}", file_name(path)))?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    Ok(())
}

/// Renames `from` over `to` and returns only once the rename itself is on disk. A plain
/// `fs::rename` isn't flushed on Windows, so a power cut seconds after a save could bring
/// back the previous file (audit 2026-11-27, B-05). MOVEFILE_WRITE_THROUGH waits for it.
#[cfg(windows)]
pub fn rename_durable(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH};
    let wide = |p: &Path| p.as_os_str().encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (from_w, to_w) = (wide(from), wide(to));
    // SAFETY: two NUL-terminated wide strings that live for the call.
    let ok = unsafe { MoveFileExW(from_w.as_ptr(), to_w.as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

/// [`rename_durable`] elsewhere: rename, then flush the folder that holds the name.
#[cfg(not(windows))]
pub fn rename_durable(from: &Path, to: &Path) -> Result<(), String> {
    fs::rename(from, to).map_err(|e| e.to_string())?;
    if let Some(dir) = to.parent() {
        fs::File::open(dir).and_then(|d| d.sync_all()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Removes `<name>.tmp-*` files in `dir` older than `max_age`: temp files a write cut short
/// left behind. Folder sync writes its temp file inside the synced folder, where Drive for
/// desktop could upload it and nothing else would remove it (audit 2026-11-27, B-08).
pub fn remove_stale_temps(dir: &Path, name: &str, max_age: std::time::Duration) -> usize {
    let prefix = format!("{name}.tmp-");
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    let now = std::time::SystemTime::now();
    entries
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(|f| f.starts_with(&prefix)))
        .filter(|entry| {
            entry
                .metadata()
                .ok()
                .filter(|m| m.is_file())
                .and_then(|m| m.modified().ok())
                .and_then(|modified| now.duration_since(modified).ok())
                .is_some_and(|age| age >= max_age)
        })
        .filter(|entry| fs::remove_file(entry.path()).is_ok())
        .count()
}

/// Writes a file so a crash or power cut leaves either the old file or the new
/// one, never a half-written file: a unique temp file, flushed to disk, then renamed.
pub fn write_file_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let temporary = temp_path(path);
    let result = write_durable(&temporary, bytes).and_then(|_| rename_durable(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub fn temp_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(format!(".tmp-{}-{}", std::process::id(), uuid::Uuid::new_v4()));
    PathBuf::from(name)
}

/// A save that fails after writing its temporary file keeps that file as
/// `<tracker>.tmp-<pid>-<uuid>.failed` for diagnosis. Each is a full copy of the tracker,
/// so at startup the ones older than `max_age` are removed. Returns how many went.
pub fn remove_stale_failed_temps(path: &Path, max_age: std::time::Duration) -> usize {
    let (Some(dir), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str())) else { return 0 };
    let prefix = format!("{name}.tmp-");
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    let now = std::time::SystemTime::now();
    let mut removed = 0;
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(file_name) = file_name.to_str() else { continue };
        if !file_name.starts_with(&prefix) || !file_name.ends_with(".failed") {
            continue;
        }
        let old_enough = entry
            .metadata()
            .ok()
            .filter(|m| m.is_file())
            .and_then(|m| m.modified().ok())
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= max_age);
        if old_enough && fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

pub fn pretty_bytes(value: &Value) -> Vec<u8> {
    let mut text = jsjson::stringify_pretty(value);
    text.push('\n');
    text.into_bytes()
}

pub struct WriteResult {
    pub saved_at: String,
    pub checksum: String,
    pub summary: Summary,
    pub bytes: Vec<u8>,
}

pub fn now_iso() -> String {
    crate::time::now_iso()
}

/// The tracker as Chronus writes it: compact, as `JSON.stringify` writes it (audit
/// 2026-11-27, B-03). Pretty-printing put each of a day's 192 values on its own line and
/// made the file 2.6 times bigger. Exports and conflict copies stay pretty, for people to read.
pub fn compact_bytes(value: &Value) -> Vec<u8> {
    let mut text = jsjson::stringify(value);
    text.push('\n');
    text.into_bytes()
}

/// Validates, writes to a temporary file, verifies the bytes on disk, renames
/// over the target and verifies again. The tracker itself is written compact.
pub fn atomic_write_verified(path: &Path, payload: &Value) -> Result<WriteResult, String> {
    write_verified(path, compact_bytes(payload))
}

/// [`atomic_write_verified`], pretty-printed: for exports and kept copies people may open.
pub fn atomic_write_verified_pretty(path: &Path, payload: &Value) -> Result<WriteResult, String> {
    write_verified(path, pretty_bytes(payload))
}

fn write_verified(path: &Path, bytes: Vec<u8>) -> Result<WriteResult, String> {
    // Validated once, on the bytes that will be written (a JSON round trip of a valid
    // tracker is the same tracker, so checking the payload first as well only cost time).
    let reparsed: Value =
        serde_json::from_slice(&bytes).map_err(|e| format!("Serialized tracker data failed validation: {e}"))?;
    let serialized_validation = validate_payload(&reparsed);
    if !serialized_validation.valid {
        return Err(format!("Refusing to save invalid tracker data: {}", serialized_validation.errors.join(" ")));
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let temporary = temp_path(path);
    write_durable(&temporary, &bytes)?;
    let expected = jsjson::sha256_hex(&bytes);
    let verify = || -> Result<(), String> {
        if jsjson::sha256_hex(&fs::read(&temporary).map_err(|e| e.to_string())?) != expected {
            return Err("Temporary tracker verification failed.".into());
        }
        rename_durable(&temporary, path)?;
        if jsjson::sha256_hex(&fs::read(path).map_err(|e| e.to_string())?) != expected {
            return Err("Saved tracker did not match the verified temporary file.".into());
        }
        Ok(())
    };
    if let Err(error) = verify() {
        if temporary.exists() {
            let mut diagnostic = temporary.as_os_str().to_owned();
            diagnostic.push(".failed");
            let _ = fs::rename(&temporary, PathBuf::from(diagnostic));
        }
        return Err(error);
    }
    Ok(WriteResult { saved_at: now_iso(), checksum: expected, summary: serialized_validation.summary, bytes })
}

#[cfg(test)]
mod failed_temp_tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    #[test]
    fn only_old_failed_temps_of_this_tracker_are_removed() {
        let dir = std::env::temp_dir().join(format!("chronus-failed-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let tracker = dir.join("time-tracker.json");
        let write = |name: &str, age_hours: u64| {
            let p = dir.join(name);
            fs::write(&p, b"{}").unwrap();
            let file = fs::File::options().write(true).open(&p).unwrap();
            file.set_modified(SystemTime::now() - Duration::from_secs(age_hours * 3600)).unwrap();
            p
        };
        let old = write("time-tracker.json.tmp-1-a.failed", 48);
        let fresh = write("time-tracker.json.tmp-1-b.failed", 1);
        let tracker_file = write("time-tracker.json", 48);
        let other = write("other.json.tmp-1-c.failed", 48);
        let live_temp = write("time-tracker.json.tmp-1-d", 48);
        assert_eq!(remove_stale_failed_temps(&tracker, Duration::from_secs(24 * 3600)), 1);
        assert!(!old.exists());
        assert!(fresh.exists() && tracker_file.exists() && other.exists() && live_temp.exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod load_window_tests {
    use super::*;
    use serde_json::json;

    fn tracker(dates: &[&str], code: &str) -> Value {
        json!({ "days": dates.iter().map(|d| json!({ "date": d, "slots": [code] })).collect::<Vec<_>>() })
    }

    fn date(s: &str) -> crate::time::Date {
        crate::time::parse_ymd(s).unwrap()
    }

    #[test]
    fn the_window_starts_on_the_first_of_last_month() {
        assert_eq!(load_from(date("2026-11-06")), "2026-10-01");
        assert_eq!(load_from(date("2027-01-01")), "2026-12-01");
        assert_eq!(load_from(date("2026-03-31")), "2026-02-01");
    }

    #[test]
    fn trimming_keeps_only_days_from_the_cutoff() {
        let full = tracker(&["2026-10-01", "2026-11-03", "2026-11-04", "2027-02-01"], "S");
        let trimmed = trim_days_before(&full, "2026-11-04");
        let dates: Vec<&str> = trimmed["days"].as_array().unwrap().iter().map(day_date).collect();
        assert_eq!(dates, ["2026-11-04", "2027-02-01"]);
        assert_eq!(full["days"].as_array().unwrap().len(), 4, "the stored copy is untouched");
        let older: Vec<String> = days_before(&full, "2026-11-04").iter().map(|d| day_date(d).to_string()).collect();
        assert_eq!(older, ["2026-10-01", "2026-11-03"]);
    }

    #[test]
    fn saving_a_partial_page_puts_the_missing_stored_days_back() {
        let stored = tracker(&["2026-10-01", "2026-11-03", "2026-11-04"], "S");
        let mut page = json!({ "days": [{ "date": "2026-11-04", "slots": ["W"] }] });
        fill_missing_days(&stored, &mut page);
        let days = page["days"].as_array().unwrap();
        assert_eq!(days.iter().map(day_date).collect::<Vec<_>>(), ["2026-10-01", "2026-11-03", "2026-11-04"]);
        assert_eq!(days[0]["slots"][0], "S");
        assert_eq!(days[2]["slots"][0], "W", "the page's edit wins");
    }

    #[test]
    fn a_page_with_the_whole_history_keeps_its_edits_to_old_days() {
        // A code rename reaches October once the history is loaded.
        let stored = tracker(&["2026-10-01", "2026-11-04"], "4b");
        let mut page = tracker(&["2026-10-01", "2026-11-04"], "4c");
        fill_missing_days(&stored, &mut page);
        let days = page["days"].as_array().unwrap();
        assert_eq!(days.len(), 2);
        assert!(days.iter().all(|d| d["slots"][0] == "4c"));
    }
}

#[cfg(test)]
mod company_change_tests {
    use super::*;
    use serde_json::json;

    fn days(with: Option<&str>) -> Value {
        let dates = ["2026-11-02", "2026-11-03"];
        json!({ "days": dates.iter().map(|d| json!({
            "date": d,
            "slots": vec![json!("M"); SLOT_COUNT],
            "withSlots": vec![with.map_or(Value::Null, |w| json!(w)); SLOT_COUNT],
        })).collect::<Vec<_>>() })
    }

    #[test]
    fn clearing_a_lot_of_company_asks_first_and_shows_in_what_changed() {
        let (before, after) = (days(Some("FA")), days(None));
        let c = compare_payloads(&before, &after);
        assert_eq!((c.with_changes, c.with_removed), (96, 96));
        assert_eq!(c.slot_changes, 0, "the activities themselves are untouched");
        assert!(c.requires_confirmation, "{:?}", c.warnings);
        assert!(c.warnings.iter().any(|w| w.contains("Company would be removed from 96")));
        assert_eq!(c.changed_values, 96);
        let diff = describe_changes(&before, &after);
        assert!(diff.to_string().contains("2026-11-02"), "the days with changed company are listed: {diff}");
    }

    #[test]
    fn a_little_company_change_saves_without_asking() {
        let before = days(None);
        let mut after = days(None);
        after["days"][0]["withSlots"][20] = json!("F");
        let c = compare_payloads(&before, &after);
        assert_eq!((c.with_changes, c.with_removed), (1, 0));
        assert!(!c.requires_confirmation);
    }
}

#[cfg(test)]
mod secondary_change_tests {
    use super::*;
    use serde_json::json;

    fn days(secondary: Option<&str>, count: usize) -> Value {
        let dates = ["2026-11-02", "2026-11-03"];
        json!({ "days": dates.iter().map(|d| {
            let mut second = vec![Value::Null; SLOT_COUNT];
            for slot in second.iter_mut().take(count) {
                *slot = secondary.map_or(Value::Null, |s| json!(s));
            }
            json!({ "date": d, "slots": vec![json!("M"); SLOT_COUNT], "secondarySlots": second })
        }).collect::<Vec<_>>() })
    }

    #[test]
    fn clearing_a_lot_of_secondary_activity_asks_first() {
        let c = compare_payloads(&days(Some("R"), SLOT_COUNT), &days(None, SLOT_COUNT));
        assert_eq!((c.secondary_slot_changes, c.secondary_removed), (96, 96));
        assert!(c.requires_confirmation, "{:?}", c.warnings);
        assert!(c.warnings.iter().any(|w| w.contains("Secondary activities would be removed from 96")));
    }

    #[test]
    fn swapping_a_lot_of_secondary_activity_asks_first() {
        // 96 changed over two days saves as is; a third day makes 144, which asks.
        let c = compare_payloads(&days(Some("R"), SLOT_COUNT), &days(Some("S"), SLOT_COUNT));
        assert_eq!((c.secondary_slot_changes, c.secondary_removed), (96, 0));
        assert!(!c.requires_confirmation, "{:?}", c.warnings);
        let mut before = days(Some("R"), SLOT_COUNT);
        let mut after = days(Some("S"), SLOT_COUNT);
        let extra = json!({ "date": "2026-11-04", "slots": vec![json!("M"); SLOT_COUNT], "secondarySlots": vec![json!("R"); SLOT_COUNT] });
        before["days"].as_array_mut().unwrap().push(extra.clone());
        let mut extra_after = extra;
        extra_after["secondarySlots"] = json!(vec![json!("S"); SLOT_COUNT]);
        after["days"].as_array_mut().unwrap().push(extra_after);
        let c = compare_payloads(&before, &after);
        assert!(c.requires_confirmation, "{:?}", c.warnings);
        assert!(c.warnings.iter().any(|w| w.contains("144 secondary activity blocks changed")));
    }

    #[test]
    fn a_little_secondary_change_saves_without_asking() {
        let c = compare_payloads(&days(Some("R"), 4), &days(None, 4));
        assert_eq!(c.secondary_removed, 8);
        assert!(!c.requires_confirmation);
    }
}

#[cfg(test)]
mod empty_day_tests {
    use super::*;

    fn day(date: &str) -> Value {
        json!({ "date": date, "slots": vec![Value::Null; 48], "secondarySlots": vec![Value::Null; 48], "notes": vec![Value::Null; 48], "planned": vec![false; 48], "mood": null, "energy": null, "legacyMood": null })
    }

    fn dates(payload: &Value) -> Vec<&str> {
        payload["days"].as_array().unwrap().iter().map(|d| d["date"].as_str().unwrap()).collect()
    }

    #[test]
    fn only_empty_days_after_today_are_dropped() {
        let mut planned = day("2026-12-03");
        planned["planned"][20] = json!(true);
        planned["slots"][20] = json!("S");
        let mut neutral = day("2026-12-04");
        neutral["mood"] = json!(0);
        let mut unknown = day("2026-12-05");
        unknown["futureField"] = json!("kept");
        let mut blank_note = day("2026-12-06");
        blank_note["notes"][3] = json!("");
        blank_note["withSlots"] = json!(vec![Value::Null; 48]);
        let mut payload = json!({ "days": [day("2026-11-20"), day("2026-11-28"), day("2026-11-29"), day("2026-12-01"), planned, neutral, unknown, blank_note, day("2027-10-24")] });
        assert_eq!(drop_empty_days_after(&mut payload, "2026-11-28"), 4);
        assert_eq!(
            dates(&payload),
            ["2026-11-20", "2026-11-28", "2026-12-03", "2026-12-04", "2026-12-05"],
            "past and today's empty days stay; a plan, a mood of 0 or an unknown field keeps a day"
        );
    }

    #[test]
    fn dropping_the_padding_is_not_a_change() {
        // The first save after updating removes the padding: it must not ask for confirmation
        // or count as a bulk edit (which would protect a recovery point).
        let categories = json!([{ "code": "S", "name": "Sleep", "group": "Sleep", "color": "#1155cc" }]);
        let mut logged = day("2026-11-27");
        logged["slots"][4] = json!("S");
        let padded: Vec<Value> = std::iter::once(logged)
            .chain((1..=300).map(|i| day(&format!("2027-{:02}-{:02}", 1 + i / 28 % 12, 1 + i % 28))))
            .collect();
        let before = json!({ "schemaVersion": 7, "categories": categories, "days": padded });
        let mut after = before.clone();
        assert!(drop_empty_days_after(&mut after, "2026-11-28") > 250);
        let c = compare_payloads(&before, &after);
        assert_eq!((c.changed_values, c.affected_dates, c.requires_confirmation), (0, 0, false));
        assert!(validate_payload(&after).valid);
    }

    #[test]
    fn the_tracker_is_written_compact_and_exports_stay_readable() {
        let dir = tempfile::tempdir().unwrap();
        let payload = json!({ "schemaVersion": 7, "categories": [], "days": [day("2026-11-27")] });
        let tracker = dir.path().join("time-tracker.json");
        let export = dir.path().join("export.json");
        atomic_write_verified(&tracker, &payload).unwrap();
        atomic_write_verified_pretty(&export, &payload).unwrap();
        let (compact, pretty) = (fs::read(&tracker).unwrap(), fs::read(&export).unwrap());
        assert_eq!(compact, compact_bytes(&payload));
        assert_eq!(compact.iter().filter(|b| **b == b'\n').count(), 1, "one line");
        assert!(compact.len() * 2 < pretty.len());
        let parsed: Value = serde_json::from_slice(&compact).unwrap();
        assert_eq!(parsed, payload);
    }
}

#[cfg(test)]
mod durable_file_tests {
    use super::*;

    #[test]
    fn a_durable_rename_replaces_the_file() {
        // B-05: the rename itself is flushed (MoveFileExW with MOVEFILE_WRITE_THROUGH).
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("new.json"), dir.path().join("tracker.json"));
        fs::write(&to, b"old").unwrap();
        fs::write(&from, b"new").unwrap();
        rename_durable(&from, &to).unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"new");
        assert!(!from.exists());
        assert!(rename_durable(&from, &to).is_err(), "a missing source is an error, not a panic");
    }

    #[test]
    fn stale_temp_files_go_and_everything_else_stays() {
        // B-08: a push cut short leaves chronus-tracker.json.tmp-* in the synced folder.
        let dir = tempfile::tempdir().unwrap();
        let name = "chronus-tracker.json";
        for file in
            [name, "chronus-tracker.json.tmp-1-a", "chronus-tracker.json.tmp-2-b", "notes.txt", "other.json.tmp-3-c"]
        {
            fs::write(dir.path().join(file), b"x").unwrap();
        }
        assert_eq!(remove_stale_temps(dir.path(), name, std::time::Duration::from_secs(3600)), 0, "too new");
        assert_eq!(remove_stale_temps(dir.path(), name, std::time::Duration::ZERO), 2);
        let mut left: Vec<String> =
            fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["chronus-tracker.json", "notes.txt", "other.json.tmp-3-c"]);
    }
}

#[cfg(test)]
mod day_tag_tests {
    use super::*;
    use serde_json::json;

    fn tracker_with_tags(tags: Value) -> Value {
        json!({
            "schemaVersion": 7,
            "categories": [{ "code": "W", "name": "Work", "group": "Work", "color": "#336699", "active": true }],
            "days": [{ "date": "2026-12-05", "slots": [], "tags": tags }],
        })
    }

    // Final audit 2026-12-05, F-06: the page allows 30 day tags and writes "-id" for a repeating
    // tag a day turned off, but a day with more than 20 entries, or a 64-character id's "-id",
    // made every save fail.
    #[test]
    fn a_day_can_hold_every_tag_the_page_allows() {
        let all: Vec<String> = (0..30).map(|n| format!("t{n:063}")).collect();
        assert_eq!(all[0].len(), 64);
        let with_minus: Vec<String> = all.iter().map(|id| format!("-{id}")).collect();
        assert!(validate_payload(&tracker_with_tags(json!(all))).errors.is_empty());
        assert!(validate_payload(&tracker_with_tags(json!(with_minus))).errors.is_empty());
        // Still refused: something that isn't a short list of short ids.
        let too_many: Vec<String> = (0..65).map(|n| format!("t{n}")).collect();
        for bad in [json!(too_many), json!(["x".repeat(66)]), json!([""]), json!([3]), json!("sick")] {
            assert!(!validate_payload(&tracker_with_tags(bad.clone())).errors.is_empty(), "{bad}");
        }
    }
}
