//! The tracker file and its recovery points. Same files, names, manifests and
//! retention as Chrono 1.x. Two differences make saves cheap:
//! - the current tracker is cached (checked by size and modified time), so a
//!   save no longer re-reads, re-parses and re-validates 1 MB from disk;
//! - retention works from an in-memory index of the recovery folder, instead of
//!   reading every manifest in it every five seconds.

use crate::integrity::{
    self, atomic_write_verified, file_name, now_iso, parse_file, pretty_bytes, temp_path, write_durable,
    CheckedTracker, RevisionTime,
};
use crate::jsjson::{self, content_hash};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime};

const PRUNE_INTERVAL_MS: u128 = 5_000;
// Ordinary edits checkpoint the previous version at most once a minute;
// imports, restores and protected saves always checkpoint.
const CHECKPOINT_INTERVAL_MS: i64 = 60_000;

struct Current {
    payload: Value,
    bytes: Vec<u8>,
    hash: String,
    len: u64,
    modified: Option<SystemTime>,
}

#[derive(Clone)]
struct IndexEntry {
    revision_id: String,
    timestamp: String,
    protected: bool,
    checksum: Option<String>,
    path: PathBuf,
    has_manifest: bool,
}

struct RevisionIndex {
    entries: Vec<IndexEntry>,
    folder_modified: Option<SystemTime>,
}

/// A scanned recovery-folder index, built without holding the repository lock.
pub struct RevisionIndexHandle(RevisionIndex);

pub struct Repository {
    pub file_path: PathBuf,
    pub backups_path: PathBuf,
    app_version: String,
    last_prune_at: Instant,
    last_routine_checkpoint_at: i64,
    /// Why the last recovery point before a routine save couldn't be made (I-03).
    recovery_error: Option<String>,
    current: Option<Current>,
    index: Option<RevisionIndex>,
    verification_cache: HashMap<String, Result<(String, Option<Value>), String>>,
}

pub struct SaveOptions<'a> {
    pub reason: &'a str,
    pub protected_snapshot: bool,
}

pub(crate) fn now_ms() -> i64 {
    crate::time::now_ms()
}

fn safe_timestamp() -> String {
    now_iso().replace([':', '.'], "-")
}

fn stat(path: &Path) -> Option<(u64, Option<SystemTime>)> {
    fs::metadata(path).ok().map(|m| (m.len(), m.modified().ok()))
}

fn iso_from_system_time(time: SystemTime) -> String {
    crate::time::from_system_time(time).map(crate::time::iso_ms).unwrap_or_default()
}

fn mtime_ms(time: Option<SystemTime>) -> f64 {
    time.and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn read_json(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text)).ok()
}

fn manifest_path(revision_path: &Path) -> PathBuf {
    let mut name = revision_path.as_os_str().to_owned();
    name.push(".manifest.json");
    PathBuf::from(name)
}

// Recovery points are stored gzip-compressed as `revision-….json.gz`. The tracker is mostly
// empty half-hours, so a 2 MB copy becomes about 25 KB (audit 2026-11-27, B-02). The manifest's
// `checksum` and `fileSize` still describe the tracker bytes, so verifying and restoring are
// unchanged. Points older builds wrote as plain `.json` still read, and are compressed in the
// background (`compact_plain_revision`). Older builds ignore `.json.gz` files, so after a
// downgrade they neither list nor delete them.
const GZIP_SUFFIX: &str = ".json.gz";
/// No tracker is near this; a damaged file can't make a read take all memory.
const MAX_REVISION_BYTES: u64 = 1 << 30;

fn is_revision_name(name: &str) -> bool {
    (name.ends_with(".json") || name.ends_with(GZIP_SUFFIX)) && !name.ends_with(".manifest.json")
}

fn is_plain(path: &Path) -> bool {
    path.to_string_lossy().ends_with(".json")
}

/// `revision-….json` → `revision-….json.gz`.
fn gzip_path(plain: &Path) -> PathBuf {
    let mut name = plain.as_os_str().to_owned();
    name.push(".gz");
    PathBuf::from(name)
}

/// A plain point whose compressed copy is complete (its manifest is written last), so the
/// plain one is about to go: list and index only the compressed one.
fn superseded(path: &Path) -> bool {
    is_plain(path) && manifest_path(&gzip_path(path)).exists()
}

fn gzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Write;
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes).map_err(|e| e.to_string())?;
    encoder.finish().map_err(|e| e.to_string())
}

fn gunzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(bytes)
        .take(MAX_REVISION_BYTES)
        .read_to_end(&mut out)
        .map_err(|e| format!("This recovery point could not be decompressed: {e}"))?;
    Ok(out)
}

/// The tracker bytes a recovery point holds (decompressed for `.json.gz`).
pub(crate) fn read_revision(path: &Path) -> Result<Vec<u8>, String> {
    let bytes = fs::read(path).map_err(|e| format!("Could not read {}: {e}", file_name(path)))?;
    if is_plain(path) {
        Ok(bytes)
    } else {
        gunzip(&bytes)
    }
}

/// Reads, parses and validates a recovery point, like `parse_file` does the tracker.
pub(crate) fn parse_revision(path: &Path) -> Result<integrity::Parsed, String> {
    integrity::parse_bytes(read_revision(path)?, &file_name(path))
}

fn with_revision_metadata(
    payload: &Value,
    parent_revision_id: Option<String>,
    app_version: &str,
    reason: &str,
) -> Value {
    let mut map = payload.as_object().cloned().unwrap_or_default();
    map.insert(
        "_chrono".into(),
        json!({
            "storageSchemaVersion": 1,
            "revisionId": uuid::Uuid::new_v4().to_string(),
            "savedAt": now_iso(),
            "applicationVersion": app_version,
            "parentRevisionId": parent_revision_id,
            "reason": reason,
        }),
    );
    Value::Object(map)
}

fn revision_id_of(payload: &Value) -> Option<String> {
    payload.get("_chrono").and_then(|c| c.get("revisionId")).filter(|v| jsjson::truthy(Some(v))).map(jsjson::js_string)
}

fn write_result_value(result: &integrity::WriteResult, metadata: Option<&Value>) -> Value {
    let mut out =
        json!({ "savedAt": result.saved_at, "checksum": result.checksum, "summary": result.summary.to_value() });
    if let Some(metadata) = metadata {
        out["metadata"] = metadata.clone();
    }
    out
}

impl Repository {
    pub fn new(file_path: PathBuf, backups_path: PathBuf, app_version: String) -> Self {
        Repository {
            file_path,
            backups_path,
            app_version,
            last_prune_at: Instant::now(),
            last_routine_checkpoint_at: 0,
            recovery_error: None,
            current: None,
            index: None,
            verification_cache: HashMap::new(),
        }
    }

    pub fn exists(&self) -> bool {
        self.file_path.exists()
    }

    /// The tracker on disk, re-read only when its size or modified time changed.
    fn current(&mut self) -> Result<Option<&Current>, String> {
        let Some((len, modified)) = stat(&self.file_path) else {
            self.current = None;
            return Ok(None);
        };
        let fresh = matches!(&self.current, Some(c) if c.len == len && c.modified == modified && modified.is_some());
        if !fresh {
            self.current = None;
            let parsed = parse_file(&self.file_path)?;
            let hash = content_hash(&parsed.payload);
            self.current = Some(Current { payload: parsed.payload, bytes: parsed.bytes, hash, len, modified });
        }
        Ok(self.current.as_ref())
    }

    /// Forgets the cached stored tracker and recovery index; the next use reads both from
    /// disk. For a lock recovered after a panic (`lock_repo`).
    pub(crate) fn forget_cached(&mut self) {
        self.current = None;
        self.index = None;
    }

    fn remember_written(&mut self, payload: Value, bytes: Vec<u8>, hash: String) {
        match stat(&self.file_path) {
            Some((len, modified)) => self.current = Some(Current { payload, bytes, hash, len, modified }),
            None => self.current = None,
        }
    }

    pub fn load(&mut self) -> Result<Option<Value>, String> {
        Ok(self.current()?.map(|c| c.payload.clone()))
    }

    /// The stored tracker by reference: no copy of the whole history.
    pub fn stored(&mut self) -> Result<Option<&Value>, String> {
        Ok(self.current()?.map(|c| &c.payload))
    }

    /// Content hash of the stored tracker (ignores save metadata).
    pub fn current_hash(&mut self) -> Result<Option<String>, String> {
        Ok(self.current()?.map(|c| c.hash.clone()))
    }

    /// Why recovery points before routine saves aren't being made, while they aren't.
    pub fn recovery_error(&self) -> Option<&str> {
        self.recovery_error.as_deref()
    }

    /// Makes a recovery point. One that fails part-way (a full disk) leaves no files behind:
    /// without a manifest, retention would keep them for good (audit 2026-12-27, I-13).
    fn snapshot_bytes(
        &mut self,
        bytes: &[u8],
        reason: &str,
        is_protected: bool,
        source_path: Option<&Path>,
    ) -> Result<Value, String> {
        let revision_id = uuid::Uuid::new_v4().to_string();
        let filename = format!("revision-{}-{}{GZIP_SUFFIX}", safe_timestamp(), revision_id);
        let revision_path = self.backups_path.join(&filename);
        let result = self.write_snapshot(bytes, reason, is_protected, source_path, revision_id, &revision_path);
        if result.is_err() {
            let manifest_file = manifest_path(&revision_path);
            let _ = fs::remove_file(&revision_path);
            let _ = fs::remove_file(&manifest_file);
            integrity::remove_stale_temps(&self.backups_path, &file_name(&manifest_file), std::time::Duration::ZERO);
        }
        result
    }

    fn write_snapshot(
        &mut self,
        bytes: &[u8],
        reason: &str,
        is_protected: bool,
        source_path: Option<&Path>,
        revision_id: String,
        revision_path: &Path,
    ) -> Result<Value, String> {
        // Use the same parser as loading and migration: a valid UTF-8 BOM must
        // not make a loaded tracker impossible to checkpoint or save. Keep the
        // original bytes below so the recovery point is an exact copy.
        let parsed = integrity::parse_bytes(bytes.to_vec(), "recovery snapshot")
            .map_err(|e| format!("Refusing to snapshot invalid tracker data: {e}"))?;
        let payload = parsed.payload;
        let validation = parsed.validation;
        fs::create_dir_all(&self.backups_path).map_err(|e| e.to_string())?;
        let stored = gzip(bytes)?;
        write_durable(revision_path, &stored)?;
        // The bytes were validated above; decompressing what's on disk to the same hash proves the copy.
        let checksum = jsjson::sha256_hex(&read_revision(revision_path)?);
        if checksum != jsjson::sha256_hex(bytes) {
            return Err("Recovery snapshot did not match the tracker it copied.".into());
        }
        let timestamp = now_iso();
        // Number(payload.schemaVersion || 1)
        let schema = if jsjson::truthy(payload.get("schemaVersion")) {
            jsjson::to_number(payload.get("schemaVersion"))
        } else {
            1.0
        };
        let schema =
            if schema.is_finite() && schema.fract() == 0.0 { json!(schema as i64) } else { Value::from(schema) };
        let manifest = json!({
            "revisionId": revision_id,
            "timestamp": timestamp,
            "applicationVersion": self.app_version,
            "schemaVersion": schema,
            "checksum": checksum,
            "fileSize": bytes.len(),
            "encoding": "gzip",
            "storedSize": stored.len(),
            "summary": validation.summary.to_value(),
            "reason": reason,
            "protected": is_protected,
            "parentRevisionId": revision_id_of(&payload),
            "source": file_name(source_path.unwrap_or(&self.file_path)),
        });
        let manifest_file = manifest_path(revision_path);
        let manifest_temp = temp_path(&manifest_file);
        write_durable(&manifest_temp, &pretty_bytes(&manifest))?;
        integrity::rename_durable(&manifest_temp, &manifest_file)?;
        let verified = read_json(&manifest_file).ok_or("Recovery manifest did not match its verified snapshot.")?;
        if verified.get("revisionId") != manifest.get("revisionId")
            || verified.get("checksum") != manifest.get("checksum")
        {
            return Err("Recovery manifest did not match its verified snapshot.".into());
        }
        if let Some(index) = self.index.as_mut() {
            index.entries.push(IndexEntry {
                revision_id: revision_id.clone(),
                timestamp,
                protected: is_protected,
                checksum: Some(checksum),
                path: revision_path.to_path_buf(),
                has_manifest: true,
            });
            index.folder_modified = stat(&self.backups_path).and_then(|(_, m)| m);
        }
        let mut out = manifest;
        out["path"] = json!(revision_path.to_string_lossy());
        Ok(out)
    }

    /// Keeps a payload that is not the stored tracker (e.g. edits that couldn't
    /// be saved) as a protected recovery point, without touching the tracker.
    pub fn snapshot_payload(&mut self, payload: &Value, reason: &str) -> Result<Value, String> {
        let bytes = pretty_bytes(payload);
        self.snapshot_bytes(&bytes, reason, true, None)
    }

    pub fn create_snapshot(&mut self, reason: &str, is_protected: bool) -> Result<Option<Value>, String> {
        let bytes = match self.current()? {
            Some(c) => c.bytes.clone(),
            None => return Ok(None),
        };
        self.snapshot_bytes(&bytes, reason, is_protected, None).map(Some)
    }

    pub fn migrate_from(&mut self, source_path: &Path) -> Result<Option<Value>, String> {
        if self.exists() {
            return self.load();
        }
        let source = parse_file(source_path)?;
        self.snapshot_bytes(&source.bytes, "legacy-migration-source", true, Some(source_path))?;
        let tracker = CheckedTracker::check(source.payload)?;
        self.save(&tracker, SaveOptions { reason: "legacy-migration", protected_snapshot: true })?;
        Ok(Some(tracker.into_payload()))
    }

    /// Writes `tracker` as the stored tracker. It was validated when it became a
    /// [`CheckedTracker`], so it isn't validated again here.
    pub fn save(&mut self, tracker: &CheckedTracker, options: SaveOptions) -> Result<Value, String> {
        let payload = tracker.payload();
        let next_hash = content_hash(payload);
        let mut changed_content = true;
        let mut parent_revision_id = revision_id_of(payload);
        let mut previous_chrono: Option<Value> = None;
        let mut previous_bytes: Option<Vec<u8>> = None;
        let mut previous_snapshot: Option<PathBuf> = None;
        if let Some(previous) = self.current()? {
            if let Some(id) = revision_id_of(&previous.payload) {
                parent_revision_id = Some(id);
            }
            previous_chrono = previous.payload.get("_chrono").filter(|v| jsjson::truthy(Some(v))).cloned();
            previous_bytes = Some(previous.bytes.clone());
            changed_content = previous.hash != next_hash;
            let routine = options.reason == "save" && !options.protected_snapshot;
            if changed_content && (!routine || now_ms() - self.last_routine_checkpoint_at >= CHECKPOINT_INTERVAL_MS) {
                let bytes = previous_bytes.clone().unwrap();
                match self.snapshot_bytes(&bytes, options.reason, options.protected_snapshot, None) {
                    Ok(snapshot) => {
                        previous_snapshot = snapshot.get("path").and_then(Value::as_str).map(PathBuf::from);
                        self.recovery_error = None;
                        if routine {
                            self.last_routine_checkpoint_at = now_ms();
                        }
                    }
                    // An everyday edit is saved even when its recovery point can't be made: refusing
                    // it would keep the edit off the disk altogether (audit 2026-12-27, I-03). An
                    // import, a restore, a pull or a large edit still needs the way back first.
                    Err(error) if routine => self.recovery_error = Some(error),
                    Err(error) => return Err(error),
                }
            }
        }
        let committed = match (&previous_chrono, changed_content) {
            (Some(chrono), false) => {
                let mut map = payload.as_object().cloned().unwrap_or_default();
                map.insert("_chrono".into(), chrono.clone());
                Value::Object(map)
            }
            _ => with_revision_metadata(payload, parent_revision_id, &self.app_version, options.reason),
        };
        let result = match atomic_write_verified(&self.file_path, &committed) {
            Ok(result) => result,
            Err(error) => {
                self.current = None;
                let recovery = match &previous_snapshot {
                    Some(path) => parse_revision(path).ok().map(|p| p.payload),
                    None => previous_bytes.as_ref().and_then(|b| serde_json::from_slice::<Value>(b).ok()),
                };
                if let Some(recovery) = recovery {
                    let _ = atomic_write_verified(&self.file_path, &recovery);
                }
                return Err(error);
            }
        };
        let metadata = committed.get("_chrono").cloned();
        let mut out = write_result_value(&result, metadata.as_ref());
        if let Some(error) = &self.recovery_error {
            out["recoveryError"] = json!(error);
        }
        let bytes = result.bytes;
        self.remember_written(committed, bytes, next_hash);
        if self.last_prune_at.elapsed().as_millis() >= PRUNE_INTERVAL_MS {
            self.last_prune_at = Instant::now();
            // Retention cleanup must not turn a successful save into a failed save.
            let _ = self.prune_revisions(now_ms());
        }
        Ok(out)
    }

    /// Reads every manifest in the recovery folder. Takes no lock, so it can run
    /// at startup while saves continue; `install_index` hands the result over.
    pub fn scan_index(backups_path: &Path) -> RevisionIndexHandle {
        let folder_modified = stat(backups_path).and_then(|(_, m)| m);
        let mut entries = Vec::new();
        if let Ok(read) = fs::read_dir(backups_path) {
            for item in read.flatten() {
                let name = item.file_name().to_string_lossy().into_owned();
                let revision_path = item.path();
                if !is_revision_name(&name) || superseded(&revision_path) {
                    continue;
                }
                let Ok(meta) = fs::metadata(&revision_path) else { continue };
                let fallback = meta.modified().map(iso_from_system_time).unwrap_or_default();
                let mut entry = IndexEntry {
                    revision_id: name.clone(),
                    timestamp: fallback.clone(),
                    protected: true,
                    checksum: None,
                    path: revision_path.clone(),
                    has_manifest: false,
                };
                if let Some(Value::Object(manifest)) = read_json(&manifest_path(&revision_path)) {
                    if let Some(id) = manifest.get("revisionId").filter(|v| jsjson::truthy(Some(v))) {
                        entry.revision_id = jsjson::js_string(id);
                    }
                    entry.timestamp = match manifest.get("timestamp") {
                        Some(Value::String(t)) if integrity::parse_timestamp_ms(t).is_some() => t.clone(),
                        _ => fallback,
                    };
                    entry.protected = jsjson::truthy(manifest.get("protected"));
                    entry.checksum =
                        manifest.get("checksum").filter(|v| jsjson::truthy(Some(v))).map(jsjson::js_string);
                    entry.has_manifest = true;
                }
                entries.push(entry);
            }
        }
        RevisionIndexHandle(RevisionIndex { entries, folder_modified })
    }

    /// Installs an index from `scan_index` unless the folder changed meanwhile.
    pub fn install_index(&mut self, handle: RevisionIndexHandle) {
        let current = stat(&self.backups_path).and_then(|(_, m)| m);
        if self.index.is_none() && handle.0.folder_modified == current {
            self.index = Some(handle.0);
        }
    }

    fn build_index(&mut self) -> Result<(), String> {
        let folder_modified = stat(&self.backups_path).and_then(|(_, m)| m);
        if let Some(index) = &self.index {
            if index.folder_modified == folder_modified && folder_modified.is_some() {
                return Ok(());
            }
        }
        self.index = Some(Self::scan_index(&self.backups_path).0);
        Ok(())
    }

    /// Chrono protects some recovery points automatically (big edits, activity
    /// changes, Drive and folder sync pulls, imports, restores). After 30 days that protection
    /// lapses and they are thinned out like any other point. Points protected by
    /// the person (Protect button or Create Recovery Point) are kept forever.
    fn expire_auto_protection(&mut self, now: i64) {
        const AUTO: [&str; 9] = [
            "bulk-edit",
            "confirmed-large-edit",
            "activity-definition-change",
            "drive-sync",
            "folder-sync",
            "import",
            "before-restore",
            "schema-7-upgrade",
            "legacy-migration",
        ];
        const DAYS_30: i64 = 30 * 24 * 60 * 60 * 1000;
        let Some(index) = self.index.as_mut() else { return };
        for entry in index.entries.iter_mut().filter(|e| e.protected && e.has_manifest) {
            let Some(at) = integrity::parse_timestamp_ms(&entry.timestamp) else { continue };
            if now - at < DAYS_30 {
                continue;
            }
            let manifest_file = manifest_path(&entry.path);
            let Some(mut manifest) = read_json(&manifest_file) else { continue };
            let reason = manifest.get("reason").map(jsjson::js_string).unwrap_or_default();
            // Copies kept automatically around a restore or a refused save lapse too.
            let automatic = AUTO.contains(&reason.as_str())
                || reason == "unsaved-edit-during-sync"
                || reason.starts_with("restored-");
            if jsjson::truthy(manifest.get("protectedByUser")) || !automatic {
                continue;
            }
            manifest["protected"] = json!(false);
            manifest["protectionExpired"] = json!(now_iso());
            let temp = temp_path(&manifest_file);
            if write_durable(&temp, &pretty_bytes(&manifest)).is_ok()
                && integrity::rename_durable(&temp, &manifest_file).is_ok()
            {
                entry.protected = false;
            } else {
                let _ = fs::remove_file(&temp);
            }
        }
    }

    /// Count and size of the recovery folder, for Settings › Backups.
    pub fn backup_stats(&self) -> (usize, u64) {
        let mut count = 0;
        let mut bytes = 0;
        if let Ok(dir) = fs::read_dir(&self.backups_path) {
            for entry in dir.flatten() {
                let Ok(meta) = entry.metadata() else { continue };
                if meta.is_file() {
                    bytes += meta.len();
                    if is_revision_name(&entry.file_name().to_string_lossy()) && !superseded(&entry.path()) {
                        count += 1;
                    }
                }
            }
        }
        (count, bytes)
    }

    /// Runs pruning until nothing more can go (or a generous cap), returning how many went.
    pub fn clean_up(&mut self, now: i64) -> usize {
        let mut total = 0;
        for _ in 0..5000 {
            match self.prune_revisions(now) {
                Ok(removed) if !removed.is_empty() => total += removed.len(),
                _ => break,
            }
        }
        total
    }

    pub fn prune_revisions(&mut self, now: i64) -> Result<Vec<String>, String> {
        if !self.backups_path.exists() {
            return Ok(Vec::new());
        }
        self.build_index()?;
        self.expire_auto_protection(now);
        let entries = self.index.as_ref().map(|i| i.entries.clone()).unwrap_or_default();
        let times: Vec<RevisionTime> = entries
            .iter()
            .map(|e| RevisionTime { revision_id: &e.revision_id, timestamp: &e.timestamp, protected: e.protected })
            .collect();
        let keep = integrity::retained_revision_ids(&times, now);
        // A revision only stands in for the ones it replaces if its own bytes check out.
        let verified = |e: &IndexEntry| {
            e.checksum.is_some()
                && parse_revision(&e.path).is_ok_and(|p| Some(jsjson::sha256_hex(&p.bytes)) == e.checksum)
        };
        let mut removed = Vec::new();
        for (index, revision) in entries.iter().enumerate() {
            if !revision.has_manifest || revision.checksum.is_none() || keep.contains(&revision.revision_id) {
                continue;
            }
            // The copy kept in this one's place (the newest in its retention bucket)
            // must verify before this one may go; otherwise keep both.
            let bucket = integrity::retention_bucket(&times[index], now);
            let survivor_ok = entries
                .iter()
                .enumerate()
                .filter(|(i, e)| {
                    *i != index
                        && keep.contains(&e.revision_id)
                        && integrity::retention_bucket(&times[*i], now) == bucket
                })
                .any(|(_, e)| verified(e));
            if !survivor_ok {
                continue;
            }
            let manifest_file = manifest_path(&revision.path);
            let Some(manifest) = read_json(&manifest_file) else { continue };
            if jsjson::truthy(manifest.get("protected"))
                || manifest.get("revisionId").map(jsjson::js_string).as_deref() != Some(revision.revision_id.as_str())
                || manifest.get("checksum").map(jsjson::js_string) != revision.checksum
            {
                continue;
            }
            let Ok(verify) = parse_revision(&revision.path) else { continue };
            if Some(jsjson::sha256_hex(&verify.bytes)) != revision.checksum {
                continue;
            }
            if fs::remove_file(&revision.path).is_err() {
                continue;
            }
            let _ = fs::remove_file(&manifest_file);
            removed.push(revision.revision_id.clone());
            // Keep save latency bounded; later passes continue the cleanup.
            if !removed.is_empty() {
                break;
            }
        }
        if let Some(index) = self.index.as_mut() {
            index.entries.retain(|e| !removed.contains(&e.revision_id));
            index.folder_modified = stat(&self.backups_path).and_then(|(_, m)| m);
        }
        Ok(removed)
    }

    fn verify_snapshot(
        &mut self,
        revision_path: &Path,
        len: u64,
        modified: Option<SystemTime>,
        manifest: Option<&Map<String, Value>>,
    ) -> Result<(String, Option<Value>), String> {
        let key = format!("{}|{}|{}", revision_path.display(), mtime_ms(modified), len);
        if let Some(hit) = self.verification_cache.get(&key) {
            return hit.clone();
        }
        let result = match manifest {
            Some(manifest) => match read_revision(revision_path) {
                Ok(bytes) => {
                    let checksum = jsjson::sha256_hex(&bytes);
                    if Some(checksum.as_str()) == manifest.get("checksum").and_then(Value::as_str) {
                        Ok((checksum, manifest.get("summary").filter(|v| jsjson::truthy(Some(v))).cloned()))
                    } else {
                        Err("This recovery point no longer matches its recorded checksum.".to_string())
                    }
                }
                Err(e) => Err(e),
            },
            None => parse_revision(revision_path)
                .map(|p| (jsjson::sha256_hex(&p.bytes), Some(p.validation.summary.to_value()))),
        };
        if self.verification_cache.len() > 500 {
            self.verification_cache.clear();
        }
        self.verification_cache.insert(key, result.clone());
        result
    }

    /// Recovery points newest first; only the newest `verify_limit` are verified.
    pub fn list_revisions(&mut self, verify_limit: usize) -> Vec<Value> {
        let Ok(read) = fs::read_dir(&self.backups_path) else { return Vec::new() };
        type Listed = (Value, Option<(u64, Option<SystemTime>, Option<Map<String, Value>>)>);
        let mut entries: Vec<Listed> = Vec::new();
        for item in read.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            let revision_path = item.path();
            if !is_revision_name(&name) || superseded(&revision_path) {
                continue;
            }
            let Ok(meta) = fs::metadata(&revision_path) else { continue };
            let modified = meta.modified().ok();
            let fallback = modified.map(iso_from_system_time).unwrap_or_default();
            let manifest_file = manifest_path(&revision_path);
            let mut manifest: Option<Map<String, Value>> = None;
            if manifest_file.exists() {
                match read_json(&manifest_file) {
                    Some(Value::Object(m)) if m.get("checksum").is_some_and(Value::is_string) => manifest = Some(m),
                    _ => {
                        entries.push((
                            json!({ "revisionId": name, "timestamp": fallback, "path": revision_path.to_string_lossy(), "valid": false, "error": "This recovery point’s integrity record is damaged." }),
                            None,
                        ));
                        continue;
                    }
                }
            }
            let m = manifest.as_ref();
            let get = |key: &str| m.and_then(|m| m.get(key)).filter(|v| jsjson::truthy(Some(v))).cloned();
            let timestamp = match m.and_then(|m| m.get("timestamp")) {
                Some(Value::String(t)) if integrity::parse_timestamp_ms(t).is_some() => t.clone(),
                _ => fallback,
            };
            let checksum = get("checksum");
            let entry = json!({
                "revisionId": get("revisionId").map(|v| jsjson::js_string(&v)).unwrap_or(name),
                "timestamp": timestamp,
                "applicationVersion": get("applicationVersion").unwrap_or(json!("legacy backup")),
                "schemaVersion": get("schemaVersion").unwrap_or(Value::Null),
                "checksum": checksum.clone().unwrap_or(Value::Null),
                "checksumVerified": checksum.is_some() && !jsjson::truthy(m.and_then(|m| m.get("legacyUnverified"))),
                "fileSize": meta.len(),
                "summary": get("summary").unwrap_or(Value::Null),
                "reason": get("reason").unwrap_or(json!("legacy backup")),
                "protected": jsjson::truthy(m.and_then(|m| m.get("protected"))),
                "parentRevisionId": get("parentRevisionId").unwrap_or(Value::Null),
                "path": revision_path.to_string_lossy(),
                "valid": true,
                "verified": false,
            });
            entries.push((entry, Some((meta.len(), modified, manifest))));
        }
        entries.sort_by(|a, b| b.0["timestamp"].as_str().unwrap_or("").cmp(a.0["timestamp"].as_str().unwrap_or("")));
        let mut verified = 0;
        let mut out = Vec::with_capacity(entries.len());
        for (mut entry, extra) in entries {
            if let Some((len, modified, manifest)) = extra {
                if verified < verify_limit {
                    verified += 1;
                    let path = PathBuf::from(entry["path"].as_str().unwrap_or(""));
                    match self.verify_snapshot(&path, len, modified, manifest.as_ref()) {
                        Ok((checksum, summary)) => {
                            entry["checksum"] = json!(checksum);
                            if let Some(summary) = summary {
                                entry["summary"] = summary;
                            }
                            entry["verified"] = json!(true);
                        }
                        Err(error) => {
                            entry["valid"] = json!(false);
                            entry["error"] = json!(error);
                        }
                    }
                }
            }
            out.push(entry);
        }
        out
    }

    /// The newest recovery point whose bytes check out: verified newest first, stopping at the
    /// first good one. The recovery prompt used to verify every point first, with no window on
    /// screen (audit 2026-11-27, B-10).
    pub fn newest_valid_revision(&mut self) -> Option<Value> {
        let listed = self.list_revisions(0);
        for mut entry in listed.into_iter().filter(|r| r["valid"] == json!(true)) {
            let path = PathBuf::from(entry["path"].as_str().unwrap_or(""));
            let Ok(meta) = fs::metadata(&path) else { continue };
            let manifest = read_json(&manifest_path(&path)).and_then(|v| v.as_object().cloned());
            if let Ok((checksum, summary)) =
                self.verify_snapshot(&path, meta.len(), meta.modified().ok(), manifest.as_ref())
            {
                entry["checksum"] = json!(checksum);
                if let Some(summary) = summary {
                    entry["summary"] = summary;
                }
                entry["verified"] = json!(true);
                return Some(entry);
            }
        }
        None
    }

    pub fn resolve_revision(&mut self, revision_id: &str) -> Result<(Value, integrity::Parsed), String> {
        let mut revision = self
            .list_revisions(0)
            .into_iter()
            .find(|r| r["revisionId"].as_str() == Some(revision_id))
            .filter(|r| r["valid"] == json!(true))
            .ok_or("That recovery revision is missing or invalid.")?;
        // Always a full check here: parse, validate, and match the recorded checksum.
        let parsed = parse_revision(Path::new(revision["path"].as_str().unwrap_or("")))?;
        let checksum = jsjson::sha256_hex(&parsed.bytes);
        if let Some(recorded) = revision["checksum"].as_str() {
            if recorded != checksum {
                return Err("That recovery revision failed its checksum check.".into());
            }
        }
        revision["summary"] = parsed.validation.summary.to_value();
        revision["checksum"] = json!(checksum);
        revision["fileSize"] = json!(parsed.bytes.len());
        Ok((revision, parsed))
    }

    pub fn restore(&mut self, revision_id: &str) -> Result<Value, String> {
        let (revision, parsed) = self.resolve_revision(revision_id)?;
        let mut previous_snapshot: Option<PathBuf> = None;
        if self.exists() {
            match self.create_snapshot("before-restore", true) {
                Ok(snapshot) => {
                    previous_snapshot = snapshot.and_then(|s| s.get("path").and_then(Value::as_str).map(PathBuf::from))
                }
                Err(_) => {
                    fs::create_dir_all(&self.backups_path).map_err(|e| e.to_string())?;
                    let damaged = self.backups_path.join(format!(
                        "invalid-current-{}-{}.json",
                        safe_timestamp(),
                        uuid::Uuid::new_v4()
                    ));
                    let raw = fs::read(&self.file_path).map_err(|e| e.to_string())?;
                    write_durable(&damaged, &raw)?;
                }
            }
        }
        let rid = revision["revisionId"].as_str().unwrap_or(revision_id).to_string();
        let committed =
            with_revision_metadata(&parsed.payload, Some(rid.clone()), &self.app_version, &format!("restore:{rid}"));
        let result = match atomic_write_verified(&self.file_path, &committed) {
            Ok(result) => result,
            Err(error) => {
                self.current = None;
                if let Some(path) = previous_snapshot {
                    if let Ok(previous) = parse_revision(&path) {
                        let _ = atomic_write_verified(&self.file_path, &previous.payload);
                    }
                }
                return Err(error);
            }
        };
        let hash = content_hash(&committed);
        let mut out = write_result_value(&result, committed.get("_chrono"));
        self.remember_written(committed.clone(), result.bytes, hash);
        out["payload"] = committed;
        // The restore is committed; a failed follow-up checkpoint is only a warning.
        if let Err(error) = self.create_snapshot(&format!("restored-{rid}"), true) {
            out["warning"] = json!(format!(
                "The recovery point was restored, but a follow-up checkpoint could not be written ({error})."
            ));
        }
        Ok(out)
    }

    /// Compresses one recovery point an older build wrote as plain `.json` (B-02), and returns
    /// its file name, or None when none is left. A point is only replaced by a copy that
    /// decompresses to its recorded checksum, and the manifest is written last: a crash at any
    /// step leaves the plain point, or both (the next call finishes it). Points without a
    /// manifest, or whose bytes no longer match it, are left alone and added to `skip`.
    /// The caller holds the repository lock for one point at a time, so saves carry on.
    pub fn compact_plain_revision(
        &mut self,
        skip: &mut std::collections::HashSet<PathBuf>,
    ) -> Result<Option<String>, String> {
        let Ok(read) = fs::read_dir(&self.backups_path) else { return Ok(None) };
        let mut plain: Vec<PathBuf> = read
            .flatten()
            .map(|item| item.path())
            .filter(|path| {
                let name = file_name(path);
                name.starts_with("revision-") && is_revision_name(&name) && is_plain(path) && !skip.contains(path)
            })
            .collect();
        plain.sort();
        for path in plain {
            let manifest_file = manifest_path(&path);
            let checksum_of = |manifest: &Option<Value>| {
                manifest.as_ref().and_then(|m| m.get("checksum")).and_then(Value::as_str).map(str::to_string)
            };
            let manifest = read_json(&manifest_file);
            let bytes = fs::read(&path).ok();
            let intact = match (checksum_of(&manifest), &bytes) {
                (Some(checksum), Some(bytes)) => jsjson::sha256_hex(bytes) == checksum,
                _ => false,
            };
            let compressed = gzip_path(&path);
            let compressed_manifest = manifest_path(&compressed);
            if compressed_manifest.exists() {
                // A crash after the compressed copy was finished: it replaces this one if it checks out.
                let kept = read_json(&compressed_manifest);
                let good = checksum_of(&kept)
                    .is_some_and(|c| read_revision(&compressed).is_ok_and(|b| jsjson::sha256_hex(&b) == c));
                if good {
                    let _ = fs::remove_file(&manifest_file);
                    fs::remove_file(&path).map_err(|e| e.to_string())?;
                    self.repoint_index(&path, &compressed);
                    return Ok(Some(file_name(&compressed)));
                }
                if !intact {
                    skip.insert(path);
                    continue;
                }
                // Our own unfinished copy, and the plain point is good: start again from it.
                let _ = fs::remove_file(&compressed_manifest);
            }
            let (Some(mut manifest), Some(bytes), true) = (manifest, bytes, intact) else {
                skip.insert(path);
                continue;
            };
            let _ = fs::remove_file(&compressed);
            let stored = gzip(&bytes)?;
            write_durable(&compressed, &stored)?;
            let checksum = checksum_of(&Some(manifest.clone())).unwrap_or_default();
            if read_revision(&compressed).map(|b| jsjson::sha256_hex(&b)).as_deref() != Ok(checksum.as_str()) {
                let _ = fs::remove_file(&compressed);
                return Err(format!("The compressed copy of {} did not match it.", file_name(&path)));
            }
            manifest["encoding"] = json!("gzip");
            manifest["storedSize"] = json!(stored.len());
            manifest["compressedAt"] = json!(now_iso());
            let temp = temp_path(&compressed_manifest);
            write_durable(&temp, &pretty_bytes(&manifest))?;
            integrity::rename_durable(&temp, &compressed_manifest)?;
            let written = read_json(&compressed_manifest);
            if checksum_of(&written).as_deref() != Some(checksum.as_str())
                || written.as_ref().and_then(|m| m.get("revisionId")) != manifest.get("revisionId")
            {
                let _ = fs::remove_file(&compressed_manifest);
                let _ = fs::remove_file(&compressed);
                return Err(format!("The compressed copy's record of {} did not match it.", file_name(&path)));
            }
            // The manifest goes first: a plain point left without one is still listed and kept.
            let _ = fs::remove_file(&manifest_file);
            fs::remove_file(&path).map_err(|e| e.to_string())?;
            self.repoint_index(&path, &compressed);
            return Ok(Some(file_name(&compressed)));
        }
        Ok(None)
    }

    /// After `compact_plain_revision`: the index entry for `from` now lives at `to`.
    fn repoint_index(&mut self, from: &Path, to: &Path) {
        if let Some(index) = self.index.as_mut() {
            for entry in index.entries.iter_mut().filter(|e| e.path == from) {
                entry.path = to.to_path_buf();
            }
            index.folder_modified = stat(&self.backups_path).and_then(|(_, m)| m);
        }
    }

    pub fn export_revision(&mut self, revision_id: &str, destination: &Path) -> Result<String, String> {
        let (_, parsed) = self.resolve_revision(revision_id)?;
        integrity::atomic_write_verified_pretty(destination, &parsed.payload)?;
        Ok(destination.to_string_lossy().into_owned())
    }

    pub fn set_protected(&mut self, revision_id: &str, is_protected: bool) -> Result<Value, String> {
        let (revision, _) = self.resolve_revision(revision_id)?;
        let path = PathBuf::from(revision["path"].as_str().unwrap_or(""));
        let manifest_file = manifest_path(&path);
        let mut manifest = if manifest_file.exists() {
            read_json(&manifest_file).ok_or("This recovery point’s integrity record is damaged.")?
        } else {
            json!({
                "revisionId": uuid::Uuid::new_v4().to_string(),
                "timestamp": revision["timestamp"],
                "applicationVersion": "legacy backup",
                "schemaVersion": null,
                "checksum": revision["checksum"],
                "fileSize": revision["fileSize"],
                "summary": revision["summary"],
                "reason": "legacy backup",
                "source": file_name(&path),
                // Recorded now: it pins today's bytes but proves nothing about earlier ones.
                "legacyUnverified": true,
            })
        };
        manifest["protected"] = json!(is_protected);
        manifest["protectedByUser"] = json!(is_protected);
        let temp = temp_path(&manifest_file);
        write_durable(&temp, &pretty_bytes(&manifest))?;
        integrity::rename_durable(&temp, &manifest_file)?;
        self.index = None;
        let mut out = manifest;
        out["path"] = json!(path.to_string_lossy());
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::integrity::CheckedTracker;

    fn checked(payload: Value) -> CheckedTracker {
        CheckedTracker::check(payload).expect("test tracker is valid")
    }

    fn tracker() -> Value {
        let mut slots = vec![Value::Null; 48];
        slots[3] = json!("R");
        json!({
            "schemaVersion": 7,
            "year": 2026,
            "categories": [{ "code": "R", "name": "Rest", "group": "Life", "color": "#b4a7d6", "active": true }, { "code": "S", "name": "Study", "group": "School", "color": "#1155cc", "active": true }],
            "days": [{ "date": "2026-09-14", "slots": slots, "secondarySlots": vec![Value::Null; 48], "notes": vec![Value::Null; 48], "planned": vec![false; 48] }],
            "preferences": {},
            "goals": {},
            "updatedAt": "2026-09-14T00:00:00.000Z"
        })
    }

    fn repo(dir: &Path) -> Repository {
        Repository::new(dir.join("time-tracker.json"), dir.join("backups"), "test".into())
    }

    #[test]
    fn a_panic_holding_the_tracker_lock_does_not_stop_later_saves() {
        let dir = tempfile::tempdir().unwrap();
        let shared = std::sync::Arc::new(std::sync::Mutex::new(repo(dir.path())));
        crate::lock_repo(&shared)
            .save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false })
            .unwrap();
        let held = shared.clone();
        let _ = std::thread::spawn(move || {
            let _guard = held.lock().unwrap();
            panic!("a bug while the tracker is locked");
        })
        .join();
        assert!(shared.is_poisoned());
        let mut edited = tracker();
        edited["days"][0]["slots"][4] = json!("S");
        crate::lock_repo(&shared)
            .save(&checked(edited), SaveOptions { reason: "save", protected_snapshot: false })
            .unwrap();
        assert!(!shared.is_poisoned(), "the poison is cleared once handled");
        let stored = crate::lock_repo(&shared).load().unwrap().unwrap();
        assert_eq!(stored["days"][0]["slots"][4], json!("S"));
    }

    #[test]
    fn automatic_protection_expires_after_30_days_but_manual_stays() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let auto = r.create_snapshot("bulk-edit", true).unwrap().unwrap();
        let manual = r.create_snapshot("manual", true).unwrap().unwrap();
        let mine = r.create_snapshot("drive-sync", true).unwrap().unwrap();
        let mine_id = mine["revisionId"].as_str().unwrap().to_string();
        r.set_protected(&mine_id, true).unwrap(); // protected by the person: kept
        let later = now_ms() + 31 * 24 * 60 * 60 * 1000;
        r.build_index().unwrap();
        r.expire_auto_protection(later);
        let read = |v: &Value| read_json(&manifest_path(Path::new(v["path"].as_str().unwrap()))).unwrap();
        assert_eq!(read(&auto)["protected"], json!(false), "automatic protection lapsed");
        assert_eq!(read(&manual)["protected"], json!(true), "Create Recovery Point stays protected");
        assert_eq!(read(&mine)["protected"], json!(true), "Protect button stays protected");
        // and nothing expires before 30 days
        let auto2 = r.create_snapshot("bulk-edit", true).unwrap().unwrap();
        r.build_index().unwrap();
        r.expire_auto_protection(now_ms() + 29 * 24 * 60 * 60 * 1000);
        assert_eq!(read(&auto2)["protected"], json!(true));
        let (count, bytes) = r.backup_stats();
        assert!(count >= 4 && bytes > 0);
    }

    #[test]
    fn copies_kept_around_restores_and_refused_saves_expire_too() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let restored = r.create_snapshot("restored-abc", true).unwrap().unwrap();
        let refused = r.snapshot_payload(&tracker(), "unsaved-edit-during-sync").unwrap();
        r.build_index().unwrap();
        r.expire_auto_protection(now_ms() + 31 * 24 * 60 * 60 * 1000);
        let read = |v: &Value| read_json(&manifest_path(Path::new(v["path"].as_str().unwrap()))).unwrap();
        assert_eq!(read(&restored)["protected"], json!(false));
        assert_eq!(read(&refused)["protected"], json!(false));
    }

    #[test]
    fn save_checkpoint_restore_and_export_preserve_data() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        let first = tracker();
        r.save(&checked(first.clone()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let mut second = first.clone();
        second["days"][0]["slots"][4] = json!("S");
        second["days"][0]["notes"][4] = json!("Synthetic note");
        r.save(&checked(second.clone()), SaveOptions { reason: "bulk-edit", protected_snapshot: true }).unwrap();
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&second));
        let revisions = r.list_revisions(25);
        assert_eq!(revisions.len(), 1);
        assert_eq!(revisions[0]["protected"], json!(true));
        let id = revisions[0]["revisionId"].as_str().unwrap().to_string();
        let restored = r.restore(&id).unwrap();
        assert_eq!(content_hash(&restored["payload"]), content_hash(&first));
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&first));
        let out = dir.path().join("export.json");
        r.export_revision(&id, &out).unwrap();
        assert_eq!(content_hash(&parse_file(&out).unwrap().payload), content_hash(&first));
    }

    #[test]
    fn a_checked_tracker_keeps_unknown_fields_and_key_order() {
        let mut payload = tracker();
        payload["zFutureField"] = json!({ "kept": true });
        let order: Vec<String> = payload.as_object().unwrap().keys().cloned().collect();
        let checked = checked(payload.clone());
        assert_eq!(checked.payload(), &payload);
        assert_eq!(checked.into_payload().as_object().unwrap().keys().cloned().collect::<Vec<_>>(), order);
    }

    #[test]
    fn an_invalid_tracker_says_why() {
        let mut bad = tracker();
        bad["days"][0]["date"] = json!("2026-02-30");
        let invalid = CheckedTracker::check(bad).unwrap_err();
        assert_eq!(invalid.errors, vec!["Day 1 has an invalid date.".to_string()]);
        assert_eq!(String::from(invalid), "Refusing to save invalid tracker data: Day 1 has an invalid date.");
    }

    #[test]
    fn invalid_save_cannot_change_saved_tracker() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let before = fs::read(&r.file_path).unwrap();
        let mut bad = tracker();
        bad["days"][0]["date"] = json!("2026-02-30");
        // An invalid tracker can't become a CheckedTracker, so it can't reach save at all.
        assert!(CheckedTracker::check(bad).is_err());
        assert_eq!(fs::read(&r.file_path).unwrap(), before);
    }

    #[test]
    fn bom_tracker_can_be_checkpointed_edited_and_restored() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        let original = tracker();
        let original_bytes = [vec![0xef, 0xbb, 0xbf], pretty_bytes(&original)].concat();
        fs::write(&r.file_path, &original_bytes).unwrap();
        assert_eq!(r.load().unwrap().unwrap(), original);

        let checkpoint = r.create_snapshot("manual", true).unwrap().unwrap();
        let checkpoint_path = Path::new(checkpoint["path"].as_str().unwrap());
        assert_eq!(read_revision(checkpoint_path).unwrap(), original_bytes);

        let mut edited = original.clone();
        edited["days"][0]["slots"][4] = json!("S");
        r.save(&checked(edited.clone()), SaveOptions { reason: "bulk-edit", protected_snapshot: true }).unwrap();
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&edited));
        r.restore(checkpoint["revisionId"].as_str().unwrap()).unwrap();
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&original));
    }

    #[test]
    fn bom_legacy_migration_preserves_source_and_exact_recovery_copy() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        let original = tracker();
        let original_bytes = [vec![0xef, 0xbb, 0xbf], pretty_bytes(&original)].concat();
        let source = dir.path().join("legacy.json");
        fs::write(&source, &original_bytes).unwrap();

        assert_eq!(r.migrate_from(&source).unwrap().unwrap(), original);
        assert_eq!(fs::read(&source).unwrap(), original_bytes);
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&original));
        let revisions = r.list_revisions(25);
        assert_eq!(revisions.len(), 1);
        assert_eq!(revisions[0]["valid"], json!(true));
        assert_eq!(read_revision(Path::new(revisions[0]["path"].as_str().unwrap())).unwrap(), original_bytes);
    }

    #[test]
    fn corrupt_recovery_contents_cannot_be_restored() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let snap = r.create_snapshot("manual", true).unwrap().unwrap();
        let path = PathBuf::from(snap["path"].as_str().unwrap());
        fs::write(&path, b"{\"schemaVersion\":7,\"categories\":[],\"days\":[{\"date\":\"nope\"}]}\n").unwrap();
        let id = snap["revisionId"].as_str().unwrap();
        assert!(r.restore(id).is_err());
    }

    #[test]
    fn damaged_manifest_cannot_crash_listing_or_retention() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let snap = r.create_snapshot("manual", false).unwrap().unwrap();
        let path = PathBuf::from(snap["path"].as_str().unwrap());
        fs::write(manifest_path(&path), b"{not json").unwrap();
        let list = r.list_revisions(25);
        assert_eq!(list[0]["valid"], json!(false));
        assert!(r.prune_revisions(now_ms() + 400 * 24 * 3_600_000).unwrap().is_empty());
    }

    #[test]
    fn retention_never_deletes_the_last_good_copy_for_a_damaged_one() {
        let later = |r: &mut Repository| r.prune_revisions(now_ms() + 3 * 24 * 3_600_000).unwrap();
        for damage_survivor in [true, false] {
            let dir = tempfile::tempdir().unwrap();
            let mut r = repo(dir.path());
            r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
            // Two routine recovery points in the same retention bucket: the newer one is the survivor.
            let older = r.create_snapshot("manual", false).unwrap().unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
            let newer = r.create_snapshot("manual", false).unwrap().unwrap();
            if damage_survivor {
                fs::write(PathBuf::from(newer["path"].as_str().unwrap()), b"{\"damaged\":true}\n").unwrap();
            }
            let removed = later(&mut r);
            let older_id = older["revisionId"].as_str().unwrap().to_string();
            if damage_survivor {
                assert!(removed.is_empty(), "the verified older copy must stay while the newer one is damaged");
                assert!(PathBuf::from(older["path"].as_str().unwrap()).exists());
            } else {
                assert_eq!(removed, vec![older_id], "with a good survivor the older copy is pruned as before");
            }
        }
    }

    #[test]
    fn unsaved_edits_are_kept_without_touching_the_tracker() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let before = fs::read(&r.file_path).unwrap();
        let mut edit = tracker();
        edit["days"][0]["slots"][7] = json!("S");
        let kept = r.snapshot_payload(&edit, "unsaved-edit-during-sync").unwrap();
        assert_eq!(kept["protected"], json!(true));
        assert_eq!(fs::read(&r.file_path).unwrap(), before);
        let restored = parse_revision(&PathBuf::from(kept["path"].as_str().unwrap())).unwrap();
        assert_eq!(content_hash(&restored.payload), content_hash(&edit));
    }

    #[test]
    fn external_edit_is_noticed() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let mut other = tracker();
        other["days"][0]["slots"][9] = json!("S");
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&r.file_path, pretty_bytes(&other)).unwrap();
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&other));
    }

    /// A recovery point as builds before the B-02 fix wrote it: plain `.json` and a manifest.
    fn plain_point(r: &Repository, bytes: &[u8], reason: &str, stamp: &str) -> (PathBuf, String) {
        fs::create_dir_all(&r.backups_path).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let path = r.backups_path.join(format!("revision-{stamp}-{id}.json"));
        fs::write(&path, bytes).unwrap();
        let manifest = json!({ "revisionId": id, "timestamp": "2026-11-01T10:00:00.000Z", "checksum": jsjson::sha256_hex(bytes), "fileSize": bytes.len(), "reason": reason, "protected": true, "summary": { "dateCount": 1 } });
        fs::write(manifest_path(&path), pretty_bytes(&manifest)).unwrap();
        (path, id)
    }

    fn compact_all(r: &mut Repository) -> (usize, std::collections::HashSet<PathBuf>) {
        let (mut skip, mut done) = (std::collections::HashSet::new(), 0);
        while r.compact_plain_revision(&mut skip).unwrap().is_some() {
            done += 1;
        }
        (done, skip)
    }

    #[test]
    fn new_recovery_points_are_stored_compressed_and_restore_as_before() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        // A tracker that is mostly empty half-hours, like the real one.
        let mut big = tracker();
        big["days"] = json!((1..=28).map(|d| json!({ "date": format!("2026-02-{d:02}"), "slots": vec![Value::Null; 48], "secondarySlots": vec![Value::Null; 48], "notes": vec![Value::Null; 48], "planned": vec![false; 48] })).collect::<Vec<_>>());
        big["days"][3]["slots"][10] = json!("R");
        r.save(&checked(big.clone()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let stored = fs::read(&r.file_path).unwrap();
        let point = r.create_snapshot("manual", true).unwrap().unwrap();
        let path = PathBuf::from(point["path"].as_str().unwrap());
        assert!(path.to_string_lossy().ends_with(".json.gz"), "{path:?}");
        assert_eq!(point["encoding"], json!("gzip"));
        assert_eq!(point["fileSize"], json!(stored.len()), "fileSize is still the tracker's size");
        let on_disk = fs::metadata(&path).unwrap().len() as usize;
        assert!(on_disk * 20 < stored.len(), "{on_disk} bytes on disk for a {} byte tracker", stored.len());
        assert_eq!(read_revision(&path).unwrap(), stored, "an exact copy once decompressed");
        assert_eq!(point["checksum"], json!(jsjson::sha256_hex(&stored)));
        let listed = r.list_revisions(25);
        assert_eq!((listed.len(), &listed[0]["verified"], &listed[0]["valid"]), (1, &json!(true), &json!(true)));
        let mut edited = big.clone();
        edited["days"][3]["slots"][11] = json!("S");
        r.save(&checked(edited), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        r.restore(point["revisionId"].as_str().unwrap()).unwrap();
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&big));
    }

    #[test]
    fn plain_points_from_older_builds_are_compressed_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let bytes = fs::read(&r.file_path).unwrap();
        let (plain, id) = plain_point(&r, &bytes, "bulk-edit", "2026-11-01T10-00-00-000Z");
        // Damaged since it was written, and a legacy copy with no manifest: both left as they are.
        let (damaged, _) = plain_point(&r, &bytes, "save", "2026-11-02T10-00-00-000Z");
        fs::write(&damaged, b"{\"changed\":true}").unwrap();
        let legacy = r.backups_path.join("revision-2026-11-03T10-00-00-000Z-legacy.json");
        fs::write(&legacy, &bytes).unwrap();
        r.build_index().unwrap();
        let original = read_json(&manifest_path(&plain)).unwrap();

        let (done, skip) = compact_all(&mut r);
        assert_eq!(done, 1);
        assert!(skip.contains(&damaged) && skip.contains(&legacy));
        assert!(!plain.exists() && !manifest_path(&plain).exists(), "the plain copy and its record are gone");
        let compressed = gzip_path(&plain);
        assert_eq!(read_revision(&compressed).unwrap(), bytes);
        let manifest = read_json(&manifest_path(&compressed)).unwrap();
        for key in ["revisionId", "timestamp", "checksum", "fileSize", "reason", "protected", "summary"] {
            assert_eq!(manifest[key], original[key], "{key} is kept");
        }
        assert_eq!((&manifest["revisionId"], &manifest["protected"]), (&json!(id), &json!(true)));
        assert_eq!(manifest["encoding"], json!("gzip"));
        assert!(damaged.exists() && legacy.exists());
        // Listed once, verified, and it restores; the index points at the new file.
        let listed: Vec<Value> = r.list_revisions(25).into_iter().filter(|v| v["revisionId"] == json!(id)).collect();
        assert_eq!((listed.len(), &listed[0]["valid"]), (1, &json!(true)));
        assert!(r.index.as_ref().unwrap().entries.iter().any(|e| e.path == compressed));
        r.restore(&id).unwrap();
        assert_eq!(content_hash(&r.load().unwrap().unwrap()), content_hash(&tracker()));
        // Nothing left to do on the next start.
        assert_eq!(compact_all(&mut r).0, 0);
    }

    #[test]
    fn a_compression_cut_short_is_finished_or_started_again() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let bytes = fs::read(&r.file_path).unwrap();

        // 1. Cut short after the compressed copy was finished: listed once, and the plain one goes.
        let (finished, id) = plain_point(&r, &bytes, "manual", "2026-11-01T10-00-00-000Z");
        let mut manifest = read_json(&manifest_path(&finished)).unwrap();
        fs::write(gzip_path(&finished), gzip(&bytes).unwrap()).unwrap();
        manifest["encoding"] = json!("gzip");
        fs::write(manifest_path(&gzip_path(&finished)), pretty_bytes(&manifest)).unwrap();
        assert_eq!(r.list_revisions(25).iter().filter(|v| v["revisionId"] == json!(id)).count(), 1);
        assert_eq!(r.backup_stats().0, 1);

        // 2. Cut short while writing the compressed copy: no record yet, half a file.
        let (half, _) = plain_point(&r, &bytes, "manual", "2026-11-02T10-00-00-000Z");
        fs::write(gzip_path(&half), &gzip(&bytes).unwrap()[..20]).unwrap();

        // 3. A compressed copy with a record that doesn't check out, next to a good plain point.
        let (bad, _) = plain_point(&r, &bytes, "manual", "2026-11-03T10-00-00-000Z");
        fs::write(gzip_path(&bad), b"not gzip").unwrap();
        fs::write(manifest_path(&gzip_path(&bad)), pretty_bytes(&manifest)).unwrap();

        let (done, skip) = compact_all(&mut r);
        assert_eq!((done, skip.len()), (3, 0));
        for plain in [&finished, &half, &bad] {
            assert!(!plain.exists(), "{plain:?}");
            assert_eq!(read_revision(&gzip_path(plain)).unwrap(), bytes, "{plain:?}");
        }
        assert_eq!(r.list_revisions(25).iter().filter(|v| v["valid"] == json!(true)).count(), 3);
    }

    #[test]
    fn the_recovery_prompt_takes_the_newest_point_that_checks_out() {
        // B-10: verified newest first, stopping at the first good one.
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        r.save(&checked(tracker()), SaveOptions { reason: "save", protected_snapshot: false }).unwrap();
        let older = r.create_snapshot("manual", true).unwrap().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        let newer = r.create_snapshot("manual", true).unwrap().unwrap();
        assert_eq!(r.newest_valid_revision().unwrap()["revisionId"], newer["revisionId"]);
        fs::write(newer["path"].as_str().unwrap(), b"not gzip").unwrap();
        r.verification_cache.clear();
        let chosen = r.newest_valid_revision().unwrap();
        assert_eq!(chosen["revisionId"], older["revisionId"], "the damaged newest point is passed over");
        assert_eq!(chosen["verified"], json!(true));
    }

    #[test]
    fn a_blocked_recovery_folder_stops_large_changes_but_not_everyday_edits() {
        // I-03: the recovery folder can't be written; the tracker itself can.
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        let routine = || SaveOptions { reason: "save", protected_snapshot: false };
        r.save(&checked(tracker()), routine()).unwrap();
        let backups = dir.path().join("backups");
        let _ = fs::remove_dir_all(&backups);
        fs::write(&backups, b"in the way").unwrap();
        let mut edited = tracker();
        edited["days"][0]["slots"][4] = json!("S");
        let saved = r.save(&checked(edited.clone()), routine()).expect("the edit is saved");
        assert!(saved["recoveryError"].is_string(), "and says recovery points aren't being made");
        assert_eq!(r.load().unwrap().unwrap()["days"][0]["slots"][4], json!("S"));
        edited["days"][0]["slots"][5] = json!("S");
        let import = SaveOptions { reason: "import", protected_snapshot: true };
        assert!(r.save(&checked(edited.clone()), import).is_err(), "an import needs its recovery point");
        assert_eq!(r.load().unwrap().unwrap()["days"][0]["slots"][5], Value::Null);
        // Working again: tried at the very next save, and the warning goes.
        fs::remove_file(&backups).unwrap();
        let saved = r.save(&checked(edited), routine()).unwrap();
        assert!(saved.get("recoveryError").is_none());
        assert!(r.recovery_error().is_none());
    }

    #[test]
    fn a_recovery_point_that_fails_part_way_leaves_nothing_behind() {
        // I-13: the revision is written, then its manifest can't be.
        let dir = tempfile::tempdir().unwrap();
        let mut r = repo(dir.path());
        let backups = dir.path().join("backups");
        let revision = backups.join(format!("revision-test{GZIP_SUFFIX}"));
        let bytes = integrity::compact_bytes(&tracker());
        fs::create_dir_all(manifest_path(&revision)).unwrap();
        assert!(r.write_snapshot(&bytes, "save", false, None, "test".into(), &revision).is_err());
        assert!(revision.exists(), "the half-made point the wrapper has to clear");
        fs::remove_dir_all(&backups).unwrap();
        fs::create_dir_all(&backups).unwrap();
        assert!(r.snapshot_bytes(b"not a tracker", "save", false, None).is_err());
        assert_eq!(fs::read_dir(&backups).unwrap().count(), 0);
    }
}
