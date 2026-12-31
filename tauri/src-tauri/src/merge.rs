//! Three-way merge of two trackers that both changed since they last agreed
//! (`base`). Used by Google Drive sync and folder sync when "Merge changes from
//! both sides" is on (Settings › Beta).
//!
//! Every half-hour cell (activity, secondary, note, planned, plan, project, company) and
//! every day's mood and energy merges on its own: a value changed on one side only
//! takes that side's value; the same change on both sides is no conflict. Only a
//! cell changed differently on both sides is a conflict, and then nothing is
//! merged (the caller falls back to asking which tracker to keep).
//!
//! Activities, upcoming events, projects, recurring blocks and day tags merge per item (by
//! code or id) the same way, and a day's tags as a set. Settings merge per key, all the way
//! down: preferences (with the Beta rules inside them), goals (each target on its own) and
//! calendar rules (as a set), so a limit added on one computer and an app rule added on the
//! other both survive (audit 2026-12-01, C-03). A setting changed differently on both sides
//! keeps this computer's, and is listed in `kept_local` for the log.

use crate::integrity::{validate_payload, SLOT_COUNT};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

const CELL_FIELDS: [&str; 7] = ["slots", "secondarySlots", "notes", "planned", "plan", "projects", "withSlots"];
const DAY_SCALARS: [&str; 3] = ["mood", "energy", "legacyMood"];
/// Lists of tracker items with an identity of their own, merged item by item. A conflict here
/// is real data changed on both sides, so it is asked about like a cell.
/// Preferences that change with nearly every edit (the recent activities): both sides changing
/// them is normal, so keeping this computer's isn't worth a log line (audit 2026-12-01 #2, D-12).
const QUIET_SETTINGS: [&str; 4] = [
    "preferences.recentActivities",
    "preferences.recentCombinations",
    "preferences.lastAssignment",
    "preferences.lastActivity",
];
const KEYED_LISTS: [(&str, &str, &str); 5] = [
    ("categories", "code", "activity"),
    ("events", "id", "event"),
    ("projects", "id", "project"),
    ("recurring", "id", "recurring block"),
    ("dayTags", "id", "day tag"),
];

#[derive(Debug, Default)]
pub struct Merged {
    pub payload: Value,
    /// Cells and items that changed differently on both sides ("2026-11-03 14:00", "activity 4b").
    pub conflicts: Vec<String>,
    /// Settings changed differently on both sides, where this computer's was kept
    /// ("preferences.accent", "goals.activityTargets W/week").
    pub kept_local: Vec<String>,
    /// How many values came from the other side.
    pub from_remote: usize,
    pub from_local: usize,
}

fn null() -> &'static Value {
    static NULL: Value = Value::Null;
    &NULL
}

/// Values the tracker treats as "nothing here": null, "", false (planned), missing.
fn empty(v: &Value) -> bool {
    matches!(v, Value::Null) || v.as_str() == Some("") || v.as_bool() == Some(false)
}

fn same(a: &Value, b: &Value) -> bool {
    a == b || (empty(a) && empty(b))
}

enum Pick {
    Local,
    Remote,
    Conflict,
}

fn pick(base: &Value, local: &Value, remote: &Value) -> Pick {
    if same(local, remote) || same(remote, base) {
        Pick::Local
    } else if same(local, base) {
        Pick::Remote
    } else {
        Pick::Conflict
    }
}

fn slot_label(date: &str, slot: usize) -> String {
    format!("{date} {:02}:{:02}", slot / 2, (slot % 2) * 30)
}

fn days_by_date(payload: &Value) -> BTreeMap<String, &Value> {
    let mut out = BTreeMap::new();
    for day in payload.get("days").and_then(Value::as_array).into_iter().flatten() {
        if let Some(date) = day.get("date").and_then(Value::as_str) {
            out.insert(date.to_string(), day);
        }
    }
    out
}

fn cell<'a>(day: Option<&'a Value>, field: &str, i: usize) -> &'a Value {
    day.and_then(|d| d.get(field)).and_then(|l| l.get(i)).unwrap_or(null())
}

fn merge_day(
    date: &str,
    base: Option<&Value>,
    local: Option<&Value>,
    remote: Option<&Value>,
    out: &mut Merged,
) -> Value {
    // Start from whichever side has the day (local first), then decide every value.
    let mut day: Map<String, Value> = local.or(remote).and_then(Value::as_object).cloned().unwrap_or_default();
    day.insert("date".into(), Value::String(date.to_string()));
    for field in CELL_FIELDS {
        let any = [base, local, remote].iter().any(|d| d.and_then(|d| d.get(field)).is_some());
        if !any {
            continue;
        }
        let mut list = Vec::with_capacity(SLOT_COUNT);
        let mut has_value = false;
        for i in 0..SLOT_COUNT {
            let (b, l, r) = (cell(base, field, i), cell(local, field, i), cell(remote, field, i));
            let v = match pick(b, l, r) {
                Pick::Local => l.clone(),
                Pick::Remote => {
                    out.from_remote += 1;
                    r.clone()
                }
                Pick::Conflict => {
                    out.conflicts.push(slot_label(date, i));
                    l.clone()
                }
            };
            if matches!(pick(b, l, r), Pick::Local) && !same(l, b) {
                out.from_local += 1;
            }
            has_value |= !empty(&v);
            list.push(if field == "planned" {
                Value::Bool(v.as_bool().unwrap_or(false) || v.as_f64() == Some(1.0))
            } else {
                v
            });
        }
        // Optional per-cell lists (plan, projects, company) are left out when nothing is in them.
        if matches!(field, "plan" | "projects" | "withSlots")
            && !has_value
            && local.and_then(|d| d.get(field)).is_none()
        {
            day.remove(field);
        } else {
            day.insert(field.into(), Value::Array(list));
        }
    }
    for key in DAY_SCALARS {
        let (b, l, r) = (
            base.and_then(|d| d.get(key)).unwrap_or(null()),
            local.and_then(|d| d.get(key)).unwrap_or(null()),
            remote.and_then(|d| d.get(key)).unwrap_or(null()),
        );
        match pick(b, l, r) {
            Pick::Local => {}
            Pick::Remote => {
                out.from_remote += 1;
                day.insert(key.into(), r.clone());
            }
            Pick::Conflict => out.conflicts.push(format!("{date} {key}")),
        }
    }
    // Day tags (sick, travel, …): a set, so a tag added on each side keeps both.
    fn tags(d: Option<&Value>) -> &Value {
        d.and_then(|d| d.get("tags")).unwrap_or(null())
    }
    if [base, local, remote].iter().any(|d| !tags(*d).is_null()) {
        let merged = merge_set(tags(base), tags(local), tags(remote));
        if !same_list(&merged, tags(local)) {
            out.from_remote += 1;
        }
        if merged.as_array().is_some_and(Vec::is_empty) {
            day.remove("tags");
        } else {
            day.insert("tags".into(), merged);
        }
    }
    // A secondary activity needs a primary one, different from it.
    let slots: Vec<Value> = day.get("slots").and_then(Value::as_array).cloned().unwrap_or_default();
    if let Some(Value::Array(secondary)) = day.get_mut("secondarySlots") {
        for (i, s) in secondary.iter_mut().enumerate() {
            let p = slots.get(i).unwrap_or(null());
            if !empty(s) && (empty(p) || p.as_str() == Some("X") || p == s) {
                *s = Value::Null;
            }
        }
    }
    // Company ("done with" another activity, such as Family) needs an activity, different from it.
    if let Some(Value::Array(company)) = day.get_mut("withSlots") {
        for (i, w) in company.iter_mut().enumerate() {
            let p = slots.get(i).unwrap_or(null());
            if !empty(w) && (empty(p) || p.as_str() == Some("X") || w.as_str() == Some("X") || p == w) {
                *w = Value::Null;
            }
        }
    }
    Value::Object(day)
}

/// Two lists hold the same items in the same order (an absent list is an empty one).
fn same_list(a: &Value, b: &Value) -> bool {
    let items = |v: &Value| v.as_array().cloned().unwrap_or_default();
    items(a) == items(b)
}

/// Three-way merge of a list whose items are known only by their content (calendar rules,
/// Beta rules, a day's tags): what one side added is added, what one side removed while the
/// other kept it goes. This computer's order first, then what only the other side added.
fn merge_set(base: &Value, local: &Value, remote: &Value) -> Value {
    let items = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let key = crate::jsjson::stringify;
    let (b, l, r) = (items(base), items(local), items(remote));
    let in_base: BTreeSet<String> = b.iter().map(key).collect();
    let in_local: BTreeSet<String> = l.iter().map(key).collect();
    let in_remote: BTreeSet<String> = r.iter().map(key).collect();
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for item in &l {
        let k = key(item);
        let removed_there = in_base.contains(&k) && !in_remote.contains(&k);
        if !removed_there && seen.insert(k) {
            out.push(item.clone());
        }
    }
    for item in &r {
        let k = key(item);
        if !in_base.contains(&k) && !in_local.contains(&k) && seen.insert(k) {
            out.push(item.clone());
        }
    }
    Value::Array(out)
}

/// Settings, merged per key all the way down: objects key by key, goal targets one by one,
/// rule lists as sets, anything else as one value. A value both sides changed differently
/// keeps this computer's and is noted in `kept_local`.
fn merge_settings(path: &str, base: &Value, local: &Value, remote: &Value, out: &mut Merged) -> Value {
    let leaf = path.rsplit('.').next().unwrap_or(path);
    if matches!(leaf, "appRules" | "limitRules" | "calendarRules") {
        let merged = merge_set(base, local, remote);
        if !same_list(&merged, local) {
            out.from_remote += 1;
        }
        return merged;
    }
    if matches!(leaf, "activityTargets" | "groupTargets") {
        let key_of = |item: &Value| -> Option<String> {
            if leaf == "groupTargets" {
                return item.get("group").map(crate::jsjson::js_string);
            }
            let period = item.get("every").or_else(|| item.get("period")).and_then(Value::as_str).unwrap_or("week");
            item.get("code").map(|c| format!("{}/{period}", crate::jsjson::js_string(c)))
        };
        let label = format!("{path} ");
        return merge_items(&label, &key_of, Some(base), Some(local), Some(remote), true, out)
            .unwrap_or(Value::Array(vec![]));
    }
    if let (Some(l), Some(r)) = (local.as_object(), remote.as_object()) {
        let empty = Map::new();
        let b = base.as_object().unwrap_or(&empty);
        let mut merged = Map::new();
        let keys: Vec<&String> = l.keys().chain(r.keys().filter(|k| !l.contains_key(*k))).collect();
        for k in keys {
            let (bv, lv, rv) = (b.get(k).unwrap_or(null()), l.get(k).unwrap_or(null()), r.get(k).unwrap_or(null()));
            let value = merge_settings(&format!("{path}.{k}"), bv, lv, rv, out);
            // Gone on one side and untouched on the other: gone.
            let dropped = value.is_null() && (!l.contains_key(k) || !r.contains_key(k));
            if !dropped {
                merged.insert(k.clone(), value);
            }
        }
        return Value::Object(merged);
    }
    match pick(base, local, remote) {
        Pick::Local => local.clone(),
        Pick::Remote => {
            out.from_remote += 1;
            remote.clone()
        }
        Pick::Conflict => {
            if !QUIET_SETTINGS.contains(&path) {
                out.kept_local.push(path.to_string());
            }
            local.clone()
        }
    }
}

/// Merges a list of objects by the key `key_of` gives each (activities by code, events by
/// id). `settings`: a both-sides change keeps this computer's item instead of a conflict.
fn merge_items(
    name: &str,
    key_of: &dyn Fn(&Value) -> Option<String>,
    base: Option<&Value>,
    local: Option<&Value>,
    remote: Option<&Value>,
    settings: bool,
    out: &mut Merged,
) -> Option<Value> {
    let index = |v: Option<&Value>| -> Vec<(String, Value)> {
        v.and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|item| key_of(item).map(|k| (k, item.clone())))
            .collect()
    };
    let (b, l, r) = (index(base), index(local), index(remote));
    let find = |list: &[(String, Value)], k: &str| list.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    // Local order first, then what only the other side added.
    let mut order: Vec<String> = l.iter().map(|(k, _)| k.clone()).collect();
    for (k, _) in &r {
        if !order.contains(k) {
            order.push(k.clone());
        }
    }
    let mut merged = Vec::new();
    for k in order {
        let (bv, lv, rv) = (find(&b, &k), find(&l, &k), find(&r, &k));
        let (bv, lv, rv) = (bv.unwrap_or(Value::Null), lv.unwrap_or(Value::Null), rv.unwrap_or(Value::Null));
        let chosen = match pick(&bv, &lv, &rv) {
            Pick::Local => lv,
            Pick::Remote => {
                out.from_remote += 1;
                rv
            }
            Pick::Conflict if settings => {
                out.kept_local.push(format!("{name}{k}"));
                lv
            }
            Pick::Conflict => {
                out.conflicts.push(format!("{name} {k}"));
                lv
            }
        };
        if !chosen.is_null() {
            merged.push(chosen);
        }
    }
    if local.is_none_or(Value::is_null) && remote.is_none_or(Value::is_null) {
        return None;
    }
    Some(Value::Array(merged))
}

fn category_names(payload: &Value) -> BTreeMap<String, String> {
    payload
        .get("categories")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let code = crate::jsjson::js_string(c.get("code")?);
            let name = c.get("name").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
            Some((code, name))
        })
        .collect()
}

/// Codes whose meaning `side` changed since `base`: the code is gone (renamed or
/// removed), or it now carries the name another code had (two codes swapped).
fn moved_codes(base: &Value, side: &Value) -> BTreeSet<String> {
    let (before, after) = (category_names(base), category_names(side));
    before
        .iter()
        .filter(|(code, _)| match after.get(*code) {
            None => true,
            Some(name) => !name.is_empty() && before.iter().any(|(other, old_name)| other != *code && old_name == name),
        })
        .map(|(code, _)| code.clone())
        .collect()
}

/// Activity codes `side` wrote into cells it changed since `base`.
fn codes_logged(base: &Value, side: &Value) -> BTreeSet<String> {
    let base_days = days_by_date(base);
    let mut out = BTreeSet::new();
    for (date, day) in days_by_date(side) {
        let before = base_days.get(&date).copied();
        for field in ["slots", "secondarySlots", "withSlots"] {
            for i in 0..SLOT_COUNT {
                let (b, s) = (cell(before, field, i), cell(Some(day), field, i));
                if !empty(s) && !same(b, s) {
                    out.insert(crate::jsjson::js_string(s));
                }
            }
        }
    }
    out
}

/// "kept this computer's preferences.accent, goals.groupTargets Sleep (and 3 more)", or None.
pub fn kept_local_note(merged: &Merged) -> Option<String> {
    let first: Vec<&str> = merged.kept_local.iter().take(3).map(String::as_str).collect();
    let more = merged.kept_local.len().saturating_sub(first.len());
    (!first.is_empty()).then(|| {
        let tail = if more > 0 { format!(" (and {more} more)") } else { String::new() };
        format!("changed on both sides, kept this computer's: {}{tail}", first.join(", "))
    })
}

pub fn three_way(base: &Value, local: &Value, remote: &Value) -> Merged {
    let mut out = Merged::default();
    // One side renamed, removed or swapped an activity code while the other logged time
    // with it: merging cell by cell would put those cells on the wrong activity (or on a
    // code that no longer exists). Ask instead.
    for (moved_by, moved, logged) in [
        ("this computer", moved_codes(base, local), codes_logged(base, remote)),
        ("the other copy", moved_codes(base, remote), codes_logged(base, local)),
    ] {
        for code in moved.intersection(&logged) {
            out.conflicts
                .push(format!("activity code {code} was changed on {moved_by} while the other side logged it"));
        }
    }
    let strip = |v: &Value| {
        let mut m = v.as_object().cloned().unwrap_or_default();
        m.remove("_chrono");
        m
    };
    let (b, l, r) = (strip(base), strip(local), strip(remote));
    let mut root = l.clone();

    // Days, by date.
    let (bd, ld, rd) = (days_by_date(base), days_by_date(local), days_by_date(remote));
    let dates: BTreeSet<&String> = ld.keys().chain(rd.keys()).collect();
    let days: Vec<Value> = dates
        .into_iter()
        .map(|date| merge_day(date, bd.get(date).copied(), ld.get(date).copied(), rd.get(date).copied(), &mut out))
        .collect();
    root.insert("days".into(), Value::Array(days));

    // Activities, events, projects, recurring blocks and day tags, per item.
    for (field, key, label) in KEYED_LISTS {
        let key_of = |item: &Value| item.get(key).map(crate::jsjson::js_string);
        if let Some(v) = merge_items(label, &key_of, b.get(field), l.get(field), r.get(field), false, &mut out) {
            root.insert(field.into(), v);
        }
    }

    // Settings: per key all the way down (C-03). Both sides changed one value: this computer's.
    for field in ["preferences", "goals", "calendarRules"] {
        let (bv, lv, rv) =
            (b.get(field).unwrap_or(null()), l.get(field).unwrap_or(null()), r.get(field).unwrap_or(null()));
        if lv.is_null() && rv.is_null() {
            continue;
        }
        let merged = merge_settings(field, bv, lv, rv, &mut out);
        root.insert(field.into(), merged);
    }

    // Everything else at the top: as a whole.
    let keys: BTreeSet<String> = l.keys().chain(r.keys()).cloned().collect();
    let handled = ["days", "preferences", "goals", "calendarRules", "updatedAt", "_chrono"];
    for k in keys {
        if handled.contains(&k.as_str()) || KEYED_LISTS.iter().any(|(field, _, _)| *field == k) {
            continue;
        }
        let (bv, lv, rv) = (b.get(&k).unwrap_or(null()), l.get(&k).unwrap_or(null()), r.get(&k).unwrap_or(null()));
        match pick(bv, lv, rv) {
            Pick::Local => {}
            Pick::Remote => {
                out.from_remote += 1;
                if rv.is_null() {
                    root.remove(&k);
                } else {
                    root.insert(k.clone(), rv.clone());
                }
            }
            Pick::Conflict => out.conflicts.push(k.clone()),
        }
    }
    // The newer of the two edit times.
    let newer = [l.get("updatedAt"), r.get("updatedAt")]
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .max()
        .map(str::to_string);
    if let Some(at) = newer {
        root.insert("updatedAt".into(), Value::String(at));
    }
    out.payload = Value::Object(root);
    // A merge that isn't a valid tracker is not used (the caller asks instead).
    let validation = validate_payload(&out.payload);
    if !validation.valid {
        out.conflicts.push(format!(
            "the merged tracker failed validation: {}",
            validation.errors.first().cloned().unwrap_or_default()
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tracker(days: Value) -> Value {
        json!({
            "schemaVersion": 7, "year": 2026,
            "categories": [{ "code": "S", "name": "Sleep", "group": "Life", "color": "#1155cc" }, { "code": "W", "name": "Work", "group": "Work", "color": "#c71634" }],
            "days": days, "preferences": { "accent": "#8e8e93" }, "goals": {}
        })
    }
    fn day(date: &str, cells: &[(usize, &str)]) -> Value {
        let mut slots = vec![Value::Null; 48];
        for (i, c) in cells {
            slots[*i] = json!(c);
        }
        json!({ "date": date, "slots": slots, "secondarySlots": vec![Value::Null; 48], "notes": vec![Value::Null; 48], "planned": vec![false; 48] })
    }

    #[test]
    fn edits_to_different_days_and_cells_merge() {
        let base = tracker(json!([day("2026-11-01", &[(0, "S")]), day("2026-11-02", &[])]));
        let local = tracker(json!([day("2026-11-01", &[(0, "S"), (20, "W")]), day("2026-11-02", &[])]));
        let remote = tracker(json!([
            day("2026-11-01", &[(0, "S")]),
            day("2026-11-02", &[(1, "S")]),
            day("2026-11-03", &[(5, "W")])
        ]));
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        let days = m.payload["days"].as_array().unwrap();
        assert_eq!(days.len(), 3);
        assert_eq!(days[0]["slots"][20], "W", "this computer's edit kept");
        assert_eq!(days[1]["slots"][1], "S", "the other device's edit taken");
        assert_eq!(days[2]["slots"][5], "W", "a day only the other device has is added");
    }

    #[test]
    fn the_same_cell_changed_differently_is_a_conflict() {
        let base = tracker(json!([day("2026-11-01", &[])]));
        let local = tracker(json!([day("2026-11-01", &[(28, "W")])]));
        let remote = tracker(json!([day("2026-11-01", &[(28, "S")])]));
        let m = three_way(&base, &local, &remote);
        assert_eq!(m.conflicts, vec!["2026-11-01 14:00".to_string()]);
    }

    #[test]
    fn the_same_change_on_both_sides_is_not_a_conflict() {
        let base = tracker(json!([day("2026-11-01", &[])]));
        let both = tracker(json!([day("2026-11-01", &[(3, "S")])]));
        let m = three_way(&base, &both, &both);
        assert!(m.conflicts.is_empty());
        assert_eq!(m.payload["days"][0]["slots"][3], "S");
    }

    #[test]
    fn a_code_swap_on_one_side_and_new_cells_on_the_other_is_a_conflict() {
        let base = tracker(json!([day("2026-11-01", &[(0, "S")])]));
        // This computer swaps the codes of Sleep and Work (history swapped with them).
        let mut local = base.clone();
        local["categories"][0]["code"] = json!("W");
        local["categories"][1]["code"] = json!("S");
        local["days"][0]["slots"][0] = json!("W");
        // The other copy logs Work at 10:00 with the old code.
        let mut remote = base.clone();
        remote["days"][0]["slots"][20] = json!("W");
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.iter().any(|c| c.contains("activity code W")), "{:?}", m.conflicts);
    }

    #[test]
    fn a_code_rename_on_one_side_and_new_cells_on_the_other_is_a_conflict() {
        let base = tracker(json!([day("2026-11-01", &[(0, "S")])]));
        let mut local = base.clone();
        local["categories"][1]["code"] = json!("Wk");
        let mut remote = base.clone();
        remote["days"][0]["slots"][20] = json!("W");
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.iter().any(|c| c.contains("activity code W")), "{:?}", m.conflicts);
    }

    #[test]
    fn renaming_an_activity_but_keeping_its_code_still_merges() {
        let base = tracker(json!([day("2026-11-01", &[(0, "S")])]));
        let mut local = base.clone();
        local["categories"][1]["name"] = json!("Job");
        let mut remote = base.clone();
        remote["days"][0]["slots"][20] = json!("W");
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        assert_eq!(m.payload["days"][0]["slots"][20], "W");
    }

    #[test]
    fn activities_merge_per_code_and_a_bad_secondary_is_cleared() {
        let base = tracker(json!([day("2026-11-01", &[(4, "W")])]));
        let mut local = base.clone();
        local["categories"][1]["name"] = json!("Job");
        let mut remote = base.clone();
        remote["categories"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "code": "G", "name": "Golf", "group": "Fun", "color": "#6aa84f" }));
        // The other device cleared the primary under a secondary this computer added.
        local["days"][0]["secondarySlots"][4] = json!("S");
        remote["days"][0]["slots"][4] = Value::Null;
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        let codes: Vec<&str> =
            m.payload["categories"].as_array().unwrap().iter().map(|c| c["code"].as_str().unwrap()).collect();
        assert_eq!(codes, ["S", "W", "G"]);
        assert_eq!(m.payload["categories"][1]["name"], "Job");
        assert!(m.payload["days"][0]["secondarySlots"][4].is_null());
        assert!(validate_payload(&m.payload).valid);
    }

    #[test]
    fn company_merges_per_cell_and_needs_another_activity() {
        let base = tracker(json!([day("2026-11-01", &[(4, "W"), (5, "W")])]));
        let mut local = base.clone();
        local["days"][0]["withSlots"] = json!(vec![Value::Null; 48]);
        local["days"][0]["withSlots"][4] = json!("S");
        let mut remote = base.clone();
        remote["days"][0]["withSlots"] = json!(vec![Value::Null; 48]);
        remote["days"][0]["withSlots"][5] = json!("S");
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        assert_eq!(m.payload["days"][0]["withSlots"][4], "S");
        assert_eq!(m.payload["days"][0]["withSlots"][5], "S");

        // The other device cleared the activity this computer gave company to.
        let mut remote = base.clone();
        remote["days"][0]["slots"][4] = Value::Null;
        let m = three_way(&base, &local, &remote);
        assert!(m.payload["days"][0]["withSlots"][4].is_null());

        // ...or made the cell the company's own activity.
        let mut remote = base.clone();
        remote["days"][0]["slots"][4] = json!("S");
        let m = three_way(&base, &local, &remote);
        assert!(m.payload["days"][0]["withSlots"][4].is_null());
        assert!(validate_payload(&m.payload).valid);

        // Renaming the code on one side while the other logs company with it is a conflict.
        let mut renamed = base.clone();
        renamed["categories"][0]["code"] = json!("S2");
        let m = three_way(&base, &renamed, &local);
        assert!(!m.conflicts.is_empty());
    }

    #[test]
    fn settings_changed_on_both_computers_all_survive() {
        // C-03: a limit added on one computer and an app rule on the other used to lose one of
        // them, silently: preferences.beta was one value, and both changed kept this computer's.
        let mut base = tracker(json!([day("2026-11-01", &[])]));
        base["preferences"]["beta"] = json!({ "limits": true, "limitRules": [{ "target": "group:Life", "hours": 8, "period": "week" }], "appRules": [] });
        base["goals"] =
            json!({ "activityTargets": [{ "code": "W", "hours": 20, "period": "week" }], "groupTargets": [] });
        base["calendarRules"] = json!([{ "match": "Standup", "code": "W" }]);
        let mut local = base.clone();
        local["preferences"]["beta"]["appRules"] = json!([{ "match": "Code.exe", "code": "W" }]);
        local["goals"]["activityTargets"][0]["hours"] = json!(25);
        local["calendarRules"] = json!([{ "match": "Standup", "code": "W" }, { "match": "Gym", "code": "S" }]);
        let mut remote = base.clone();
        remote["preferences"]["beta"]["limitRules"] = json!([{ "target": "group:Life", "hours": 8, "period": "week" }, { "target": "code:S", "hours": 1, "period": "day" }]);
        remote["preferences"]["beta"]["nlQuickLog"] = json!(true);
        remote["goals"]["activityTargets"] =
            json!([{ "code": "W", "hours": 20, "period": "week" }, { "code": "S", "hours": 56, "period": "week" }]);
        remote["calendarRules"] = json!([]);

        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        assert!(m.kept_local.is_empty(), "{:?}", m.kept_local);
        let beta = &m.payload["preferences"]["beta"];
        assert_eq!(beta["appRules"], json!([{ "match": "Code.exe", "code": "W" }]), "this computer's rule");
        assert_eq!(beta["limitRules"].as_array().unwrap().len(), 2, "the other computer's limit");
        assert_eq!(beta["nlQuickLog"], json!(true));
        assert_eq!(
            m.payload["goals"]["activityTargets"],
            json!([{ "code": "W", "hours": 25, "period": "week" }, { "code": "S", "hours": 56, "period": "week" }])
        );
        // The other side removed Standup; this side added Gym.
        assert_eq!(m.payload["calendarRules"], json!([{ "match": "Gym", "code": "S" }]));
        assert!(validate_payload(&m.payload).valid);
    }

    #[test]
    fn a_setting_changed_differently_on_both_keeps_this_computers_and_says_so() {
        let base = tracker(json!([day("2026-11-01", &[])]));
        let mut local = base.clone();
        local["preferences"]["accent"] = json!("#ff0000");
        let mut remote = base.clone();
        remote["preferences"]["accent"] = json!("#00ff00");
        remote["preferences"]["weekStartsOn"] = json!("sunday");
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty());
        assert_eq!(m.payload["preferences"]["accent"], json!("#ff0000"));
        assert_eq!(m.payload["preferences"]["weekStartsOn"], json!("sunday"));
        assert_eq!(m.kept_local, vec!["preferences.accent".to_string()]);
        assert!(kept_local_note(&m).unwrap().contains("preferences.accent"));
        // A preference removed on one side and untouched on the other goes.
        let mut removed = base.clone();
        removed["preferences"].as_object_mut().unwrap().remove("accent");
        let m = three_way(&base, &base, &removed);
        assert!(m.payload["preferences"].get("accent").is_none());
    }

    #[test]
    fn projects_recurring_blocks_and_day_tags_merge_per_item() {
        let mut base = tracker(json!([day("2026-11-01", &[])]));
        base["projects"] = json!([{ "id": "p1", "name": "Thesis", "color": "#0a84ff" }]);
        base["recurring"] = json!([]);
        base["dayTags"] = json!([{ "id": "sick", "name": "Sick", "color": "#ff375f", "exclude": true }]);
        let mut local = base.clone();
        local["projects"][0]["name"] = json!("Thesis (final)");
        local["recurring"] = json!([{ "id": "r1", "code": "W", "days": [1], "from": 18, "to": 20 }]);
        local["days"][0]["tags"] = json!(["sick"]);
        let mut remote = base.clone();
        remote["projects"] = json!([{ "id": "p1", "name": "Thesis", "color": "#0a84ff" }, { "id": "p2", "name": "Move", "color": "#30d158" }]);
        remote["dayTags"] = json!([{ "id": "sick", "name": "Sick", "color": "#ff375f", "exclude": true }, { "id": "travel", "name": "Travel", "color": "#64d2ff", "exclude": false }]);
        remote["days"][0]["tags"] = json!(["travel"]);
        let m = three_way(&base, &local, &remote);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        assert_eq!(m.payload["projects"].as_array().unwrap().len(), 2);
        assert_eq!(m.payload["projects"][0]["name"], json!("Thesis (final)"));
        assert_eq!(m.payload["recurring"].as_array().unwrap().len(), 1);
        assert_eq!(m.payload["dayTags"].as_array().unwrap().len(), 2);
        assert_eq!(m.payload["days"][0]["tags"], json!(["sick", "travel"]), "a tag from each side");
        // The same project renamed differently on both sides is a real conflict.
        let mut other = base.clone();
        other["projects"][0]["name"] = json!("Dissertation");
        assert!(!three_way(&base, &local, &other).conflicts.is_empty());
    }
}
