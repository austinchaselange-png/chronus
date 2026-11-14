//! JSON exactly as JavaScript writes it.
//!
//! Chrono 1.x wrote every tracker, recovery point and manifest with
//! `JSON.stringify`, and `contentHash` hashes `JSON.stringify(stableValue(x))`.
//! To stay byte-compatible with those files (and with Drive's recorded
//! hashes), this module reproduces three JavaScript behaviours:
//! - numbers print like `Number.prototype.toString` (1.0 prints as `1`);
//! - object keys that are array indices ("0", "17") enumerate first, in
//!   numeric order, before the other keys in insertion order;
//! - `Array.prototype.sort` compares keys by UTF-16 code units.

use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

/// `String(n)` for a JSON number.
pub fn number_to_string(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        if i.unsigned_abs() <= (1u64 << 53) {
            return i.to_string();
        }
    } else if let Some(u) = n.as_u64() {
        if u <= (1u64 << 53) {
            return u.to_string();
        }
    }
    let f = n.as_f64().unwrap_or(f64::NAN);
    float_to_string(f)
}

pub fn float_to_string(f: f64) -> String {
    if f == 0.0 {
        return "0".into();
    }
    let mut buffer = ryu_js::Buffer::new();
    buffer.format(f).to_string()
}

/// `String(value)` for any JSON value.
pub fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => number_to_string(n),
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .map(|item| match item {
                Value::Null => String::new(),
                other => js_string(other),
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// JavaScript truthiness.
pub fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `Number(value)`; `None` is `undefined`.
pub fn to_number(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => string_to_number(s),
        Some(Value::Array(items)) => match items.len() {
            0 => 0.0,
            1 => string_to_number(&js_string(&items[0])),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

fn string_to_number(text: &str) -> f64 {
    let s = js_trim(text);
    if s.is_empty() {
        return 0.0;
    }
    match s {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    for (prefix, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
        if let Some(digits) = s.strip_prefix(prefix) {
            return u128::from_str_radix(digits, radix).map(|v| v as f64).unwrap_or(f64::NAN);
        }
    }
    // Rust accepts "inf", "nan" and "infinity"; JavaScript does not.
    let valid = s.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E'));
    if !valid {
        return f64::NAN;
    }
    s.parse::<f64>().unwrap_or(f64::NAN)
}

/// `String.prototype.trim`, which also strips U+FEFF.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// Length in UTF-16 code units, like `string.length`.
pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `===` for JSON values parsed from different documents: primitives compare by
/// value, objects and arrays are never identical.
pub fn strict_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::String(x), Value::String(y)) => x == y,
        _ => false,
    }
}

fn array_index(key: &str) -> Option<u32> {
    if key.is_empty()
        || key.len() > 10
        || (key.len() > 1 && key.starts_with('0'))
        || !key.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    key.parse::<u64>().ok().filter(|n| *n < u32::MAX as u64).map(|n| n as u32)
}

/// Keys in the order JavaScript enumerates them.
fn ordered_entries(map: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let mut indices: Vec<(u32, &String, &Value)> = Vec::new();
    let mut rest = Vec::with_capacity(map.len());
    for (key, value) in map {
        match array_index(key) {
            Some(index) => indices.push((index, key, value)),
            None => rest.push((key, value)),
        }
    }
    if indices.is_empty() {
        return rest;
    }
    indices.sort_by_key(|(index, _, _)| *index);
    indices.into_iter().map(|(_, k, v)| (k, v)).chain(rest).collect()
}

fn write_string(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_value(out: &mut String, value: &Value, indent: Option<&str>, depth: usize) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&number_to_string(n)),
        Value::String(s) => write_string(out, s),
        Value::Array(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, indent, depth + 1);
                write_value(out, item, indent, depth + 1);
            }
            newline(out, indent, depth);
            out.push(']');
        }
        Value::Object(map) => {
            if map.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push('{');
            for (i, (key, item)) in ordered_entries(map).into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, indent, depth + 1);
                write_string(out, key);
                out.push(':');
                if indent.is_some() {
                    out.push(' ');
                }
                write_value(out, item, indent, depth + 1);
            }
            newline(out, indent, depth);
            out.push('}');
        }
    }
}

fn newline(out: &mut String, indent: Option<&str>, depth: usize) {
    if let Some(unit) = indent {
        out.push('\n');
        for _ in 0..depth {
            out.push_str(unit);
        }
    }
}

/// `JSON.stringify(value)`.
pub fn stringify(value: &Value) -> String {
    let mut out = String::new();
    write_value(&mut out, value, None, 0);
    out
}

/// `JSON.stringify(value, null, 2)`.
pub fn stringify_pretty(value: &Value) -> String {
    let mut out = String::with_capacity(1 << 20);
    write_value(&mut out, value, Some("  "), 0);
    out
}

fn utf16_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `stableValue`: drops `updatedAt` and `_chrono` at every depth and sorts keys.
pub fn stable_value(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(stable_value).collect()),
        Value::Object(map) => {
            let mut keys: Vec<&String> =
                map.keys().filter(|k| k.as_str() != "updatedAt" && k.as_str() != "_chrono").collect();
            keys.sort_by(|a, b| utf16_cmp(a, b));
            let mut sorted = Map::new();
            for key in keys {
                sorted.insert(key.clone(), stable_value(&map[key]));
            }
            Value::Object(sorted)
        }
        other => other.clone(),
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// `contentHash`: ignores save metadata, so it changes only when tracker content does.
pub fn content_hash(value: &Value) -> String {
    sha256_hex(stringify(&stable_value(value)).as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_print_like_javascript() {
        let v: Value = serde_json::from_str(r#"[1.0, 0.5, 1e21, 1e-7, -0.0, 123456789012, 2.50]"#).unwrap();
        assert_eq!(stringify(&v), "[1,0.5,1e+21,1e-7,0,123456789012,2.5]");
    }

    #[test]
    fn index_keys_enumerate_first() {
        let v: Value = serde_json::from_str(r#"{"b":1,"10":2,"a":3,"9":4,"01":5}"#).unwrap();
        assert_eq!(stringify(&v), r#"{"9":4,"10":2,"b":1,"a":3,"01":5}"#);
    }

    #[test]
    fn pretty_matches_two_space_indent() {
        let v = json!({"a": [], "b": {}, "c": [1, {"d": null}]});
        assert_eq!(
            stringify_pretty(&v),
            "{\n  \"a\": [],\n  \"b\": {},\n  \"c\": [\n    1,\n    {\n      \"d\": null\n    }\n  ]\n}"
        );
    }

    #[test]
    fn strings_escape_like_javascript() {
        let v = json!("a\"b\\c\n\u{1}\u{7f}\u{2028}é");
        assert_eq!(stringify(&v), "\"a\\\"b\\\\c\\n\\u0001\u{7f}\u{2028}é\"");
    }

    #[test]
    fn stable_value_strips_metadata_and_sorts() {
        let v = json!({"z": 1, "updatedAt": "x", "a": {"_chrono": 1, "updatedAt": 2, "k": 3}});
        assert_eq!(stringify(&stable_value(&v)), r#"{"a":{"k":3},"z":1}"#);
    }
}
