//! Prints, for every tracker-shaped file given, what Chrono 2 computes for it:
//! validity, error count, contentHash, summary, and whether re-serializing the
//! parsed JSON reproduces the file byte for byte. A Node script prints the same
//! from Chrono 1.x's data-integrity.js so the two can be diffed.
use chrono_lib::{integrity, jsjson};
use serde_json::{json, Value};

fn main() {
    for arg in std::env::args().skip(1) {
        let path = std::path::Path::new(&arg);
        let bytes = std::fs::read(path).expect("readable file");
        let text = String::from_utf8_lossy(&bytes);
        let row = match serde_json::from_str::<Value>(&text) {
            Ok(payload) => {
                let v = integrity::validate_payload(&payload);
                json!({
                    "file": integrity::file_name(path),
                    "valid": v.valid,
                    "errors": v.errors,
                    "warnings": v.warnings.len(),
                    "hash": jsjson::content_hash(&payload),
                    "summary": jsjson::stringify(&v.summary.to_value()),
                    "roundTrip": integrity::pretty_bytes(&payload) == bytes || integrity::compact_bytes(&payload) == bytes,
                })
            }
            Err(e) => json!({ "file": integrity::file_name(path), "parseError": e.to_string() }),
        };
        println!("{}", jsjson::stringify(&row));
    }
}
