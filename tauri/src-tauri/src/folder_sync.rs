//! Folder sync (Settings › Beta): mirrors the tracker to one file in a folder that
//! another program syncs, normally Google Drive for desktop
//! (`G:\My Drive\Chronus\chronus-tracker.json`). No Google sign-in or Cloud project.
//!
//! Same rules as Drive sync: content hashes against the version both sides last
//! agreed on decide who changed. One side changed: copy it over. Both changed:
//! merge cell by cell when that's on and nothing conflicts, otherwise ask which to
//! keep. The losing copy always goes to `folder-conflicts`, and a pulled version is
//! saved with a protected recovery point of what it replaced.

use crate::drive::Host;
use crate::integrity::{self, validate_payload};
use crate::jsjson::content_hash;
use crate::repository::SaveOptions;
use crate::{lock_repo, LockExt};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const FILE_NAME: &str = "chronus-tracker.json";
/// Lines a phone adds to log from it (1.2.1): one entry a line, such as "2-4pm study".
pub const INBOX_NAME: &str = "inbox.txt";
/// More than any phone sends between two syncs.
const INBOX_MAX_BYTES: usize = 256 * 1024;

fn inbox_lines(text: &str) -> Vec<String> {
    text.trim_start_matches('\u{feff}').lines().map(str::trim).filter(|l| !l.is_empty()).map(str::to_string).collect()
}

pub struct FolderSync {
    state_path: PathBuf,
    base_path: PathBuf,
    pub conflicts_path: PathBuf,
    state: Mutex<Map<String, Value>>,
    turn: Mutex<()>,
    host: Arc<dyn Host>,
    /// Seals what goes into the folder and opens what comes out (encrypted sync copies, 1.2).
    crypto: Arc<crate::sync_crypto::SyncCrypto>,
}

fn err(message: impl Into<String>) -> String {
    message.into()
}

/// `G:\My Drive\Chronus` (or wherever Drive for desktop put "My Drive"), if found.
pub fn suggest() -> Option<String> {
    let mut candidates: Vec<PathBuf> = ('D'..='Z').map(|l| PathBuf::from(format!("{l}:\\My Drive"))).collect();
    if let Some(home) = std::env::var_os("USERPROFILE") {
        candidates.push(PathBuf::from(&home).join("My Drive"));
        candidates.push(PathBuf::from(&home).join("Google Drive").join("My Drive"));
    }
    candidates.into_iter().find(|p| p.is_dir()).map(|p| p.join("Chronus").to_string_lossy().into_owned())
}

impl FolderSync {
    pub fn new(data_dir: &Path, host: Arc<dyn Host>) -> Self {
        let state_path = data_dir.join("folder-sync.json");
        let state = std::fs::read(&state_path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        FolderSync {
            base_path: data_dir.join("folder-base.json"),
            conflicts_path: data_dir.join("folder-conflicts"),
            state_path,
            state: Mutex::new(state),
            turn: Mutex::new(()),
            host,
            crypto: Arc::new(crate::sync_crypto::SyncCrypto::disabled()),
        }
    }

    /// Encrypts the copy in the folder with this PC's sync passphrase (Settings › Sync).
    pub fn with_crypto(mut self, crypto: Arc<crate::sync_crypto::SyncCrypto>) -> Self {
        self.crypto = crypto;
        self
    }

    /// For the sync health card: is the folder's copy this computer's tracker, and when was
    /// that last confirmed?
    pub fn health(&self, local_hash: Option<&str>) -> Value {
        let state = self.state.lock_ok().clone();
        let folder = state.get("folder").and_then(Value::as_str).map(str::to_string);
        json!({
            "folder": folder,
            "current": local_hash.is_some() && state.get("lastSyncedHash").and_then(Value::as_str) == local_hash,
            "lastSyncAt": state.get("lastSyncAt").cloned().unwrap_or(Value::Null),
            "lastError": state.get("lastError").cloned().unwrap_or(Value::Null),
            "conflict": state.get("conflict").and_then(Value::as_bool).unwrap_or(false),
            // Encrypted or not, and whether this PC can open it (Settings › Sync, 1.2.1).
            "sealed": folder.as_deref().and_then(|f| std::fs::read(Path::new(f).join(FILE_NAME)).ok()).map(|b| crate::sync_crypto::is_envelope(&b)),
            "opens": folder.as_deref().and_then(|f| std::fs::read(Path::new(f).join(FILE_NAME)).ok()).map(|b| self.crypto.open(&b).is_ok()),
        })
    }

    /// The lines waiting in the sync folder's inbox.txt (logging from a phone).
    pub fn inbox_read(&self) -> Value {
        let Some(folder) = self.get("folder").as_str().map(PathBuf::from) else {
            return json!({ "folder": false, "lines": [] });
        };
        let mut bytes = std::fs::read(folder.join(INBOX_NAME)).unwrap_or_default();
        bytes.truncate(INBOX_MAX_BYTES);
        json!({ "folder": true, "lines": inbox_lines(&String::from_utf8_lossy(&bytes)).into_iter().take(200).collect::<Vec<_>>() })
    }

    /// Removes `done` (each line once) from inbox.txt. Read again just before writing, so a
    /// line the phone added meanwhile stays.
    pub fn inbox_remove(&self, done: &[String]) -> Result<usize, String> {
        let _turn = self.turn.lock_ok();
        let Some(folder) = self.get("folder").as_str().map(PathBuf::from) else { return Ok(0) };
        let file = folder.join(INBOX_NAME);
        let Ok(bytes) = std::fs::read(&file) else { return Ok(0) };
        let mut lines = inbox_lines(&String::from_utf8_lossy(&bytes));
        let mut removed = 0;
        for line in done {
            if let Some(at) = lines.iter().position(|l| l == line.trim()) {
                lines.remove(at);
                removed += 1;
            }
        }
        let mut text = lines.join("\n");
        if !text.is_empty() {
            text.push('\n');
        }
        integrity::write_file_atomic(&file, text.as_bytes())
            .map_err(|e| format!("Couldn't update inbox.txt in the sync folder ({e})."))?;
        Ok(removed)
    }

    /// Whether the copy in the folder opens with `crypto`'s passphrase (checked when it's set).
    pub fn check_passphrase(&self, crypto: &crate::sync_crypto::SyncCrypto) -> Result<(), String> {
        let Some(folder) = self.get("folder").as_str().map(PathBuf::from) else { return Ok(()) };
        match std::fs::read(folder.join(FILE_NAME)) {
            Ok(bytes) if crate::sync_crypto::is_envelope(&bytes) => crypto.open(&bytes).map(|_| ()),
            _ => Ok(()),
        }
    }

    fn get(&self, key: &str) -> Value {
        self.state.lock_ok().get(key).cloned().unwrap_or(Value::Null)
    }

    fn write_state(&self, patch: Value) -> Result<(), String> {
        let mut state = self.state.lock_ok();
        let mut next = state.clone();
        if let Value::Object(patch) = patch {
            for (k, v) in patch {
                next.insert(k, v);
            }
        }
        integrity::write_file_atomic(&self.state_path, &integrity::pretty_bytes(&Value::Object(next.clone())))?;
        *state = next;
        Ok(())
    }

    pub fn status(&self) -> Value {
        let state = self.state.lock_ok().clone();
        let folder = state.get("folder").and_then(Value::as_str).map(str::to_string);
        let available =
            folder.as_deref().is_some_and(|f| Path::new(f).is_dir() || Path::new(f).parent().is_some_and(Path::is_dir));
        json!({
            "folder": folder,
            "available": available,
            "suggested": suggest(),
            "lastSyncAt": state.get("lastSyncAt").cloned().unwrap_or(Value::Null),
            "lastAction": state.get("lastAction").cloned().unwrap_or(Value::Null),
            "lastError": state.get("lastError").cloned().unwrap_or(Value::Null),
            "conflict": state.get("conflict").and_then(Value::as_bool).unwrap_or(false),
        })
    }

    /// A different folder starts from scratch: its file is unrelated to the last one.
    pub fn set_folder(&self, folder: Option<String>) -> Result<Value, String> {
        let _turn = self.turn.lock_ok();
        let folder = folder.map(|f| f.trim().to_string()).filter(|f| !f.is_empty());
        if let Some(f) = &folder {
            if !Path::new(f).is_absolute() {
                return Err(err("Choose a full folder path, such as G:\\My Drive\\Chronus."));
            }
        }
        let _ = std::fs::remove_file(&self.base_path);
        self.write_state(json!({ "folder": folder, "lastSyncedHash": null, "conflict": false, "lastError": null, "lastAction": null }))?;
        Ok(self.status())
    }

    fn remember_base(&self, payload: &Value) {
        let _ = integrity::write_file_atomic(&self.base_path, &integrity::compact_bytes(payload));
    }

    fn load_base(&self, expected: &str) -> Option<Value> {
        let value: Value = serde_json::from_slice(&std::fs::read(&self.base_path).ok()?).ok()?;
        (content_hash(&value) == expected).then_some(value)
    }

    fn keep_copy(&self, payload: &Value, label: &str) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.conflicts_path).map_err(|e| e.to_string())?;
        let file = self.conflicts_path.join(format!("{label}-{}.json", integrity::now_iso().replace([':', '.'], "-")));
        integrity::atomic_write_verified_pretty(&file, payload)?;
        Ok(file)
    }

    /// The copy in the folder, or `None` when there is none. A copy that is there but can't be
    /// read (still online-only, held by a scanner) is an error, never "none": taking it for
    /// missing replaced the other PC's copy with this one's (audit 2026-12-27, I-02).
    fn read_copy(file: &Path) -> Result<Option<Vec<u8>>, String> {
        match std::fs::read(file) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => {
                Err(format!("The tracker in the sync folder can't be read right now ({e}). Chronus will try again."))
            }
        }
    }

    /// Writes the tracker into the folder, unless the file there changed since `read`.
    fn push(&self, file: &Path, payload: &Value, read: Option<&[u8]>) -> Result<(), String> {
        let now = Self::read_copy(file)?;
        if now.as_deref() != read {
            return Err("moved".into());
        }
        let bytes = self.crypto.seal(integrity::compact_bytes(payload))?;
        integrity::write_file_atomic(file, &bytes)
            .map_err(|e| format!("Couldn't write to the sync folder ({e}). Chronus will try again."))
    }

    /// Saves a version from the folder (or a merge) as this computer's tracker.
    fn apply(&self, payload: &Value, expected_local_hash: Option<&str>) -> Result<(), String> {
        let repository = self.host.repository();
        let mut repo = lock_repo(&repository);
        let current = repo.current_hash()?;
        if current.as_deref() != expected_local_hash {
            return Err("local_moved".into());
        }
        let mut content = payload.as_object().cloned().unwrap_or_default();
        content.remove("_chrono");
        repo.save(
            &integrity::CheckedTracker::check(Value::Object(content)).map_err(String::from)?,
            SaveOptions { reason: "folder-sync", protected_snapshot: current.is_some() },
        )?;
        let generation = self.host.advance_generation();
        drop(repo);
        self.host.on_applied(generation);
        Ok(())
    }

    fn run(&self, interactive: bool, push_only: bool, merge: bool) -> Result<&'static str, String> {
        let Some(folder) = self.get("folder").as_str().map(PathBuf::from) else { return Ok("off") };
        if self.get("conflict").as_bool() == Some(true) && !interactive {
            return Ok("conflict");
        }
        if !folder.is_dir() {
            // Create "Chronus" inside an existing synced folder; a missing drive means Drive isn't running.
            match folder.parent() {
                Some(parent) if parent.is_dir() => std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?,
                _ => {
                    return Err(err(format!(
                        "The sync folder {} isn't available. Is Google Drive for desktop running?",
                        folder.display()
                    )))
                }
            }
        }
        let file = folder.join(FILE_NAME);
        // A push cut short leaves its temp file in the synced folder (B-08).
        let removed = integrity::remove_stale_temps(&folder, FILE_NAME, std::time::Duration::from_secs(10 * 60));
        if removed > 0 {
            self.host.log(&format!("folder sync: removed {removed} unfinished temporary file(s) from the sync folder"));
        }
        let (local, local_hash) = {
            let repository = self.host.repository();
            let mut repo = lock_repo(&repository);
            let local = repo.load()?;
            let hash = local.as_ref().map(content_hash);
            (local, hash)
        };
        let base = self.get("lastSyncedHash").as_str().map(str::to_string);
        let Some(bytes) = Self::read_copy(&file)? else {
            let Some(local) = local else { return Ok("none") };
            self.push(&file, &local, None)?;
            self.write_state(json!({ "lastSyncedHash": local_hash }))?;
            self.remember_base(&local);
            return Ok("pushed");
        };
        let opened = self.crypto.open(&bytes)?;
        let text = std::str::from_utf8(&opened)
            .map_err(|e| format!("The tracker in the sync folder couldn't be read: {e}"))?;
        let remote: Value = serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(text)).map_err(|e| {
            format!("The tracker in the sync folder couldn't be read (it may still be downloading): {e}")
        })?;
        let validation = validate_payload(&remote);
        if !validation.valid {
            return Err(format!(
                "The tracker in the sync folder failed validation and was not used: {}",
                validation.errors.join(" ")
            ));
        }
        let remote_hash = content_hash(&remote);
        if Some(&remote_hash) == local_hash.as_ref() {
            // The same tracker, but sealed when it shouldn't be or the other way round:
            // encryption was turned on or off, so write it again as this PC is set to.
            if self.crypto.needs_rewrite(&bytes) {
                self.push(&file, &remote, Some(&bytes))?;
                self.write_state(json!({ "lastSyncedHash": remote_hash }))?;
                self.remember_base(&remote);
                return Ok("pushed");
            }
            if base.as_ref() != Some(&remote_hash) {
                self.write_state(json!({ "lastSyncedHash": remote_hash }))?;
                self.remember_base(&remote);
            }
            return Ok("in-sync");
        }
        let local_changed = local_hash != base;
        let remote_changed = Some(&remote_hash) != base.as_ref();
        if !remote_changed {
            let Some(local) = local.filter(|_| local_changed) else { return Ok("in-sync") };
            self.push(&file, &local, Some(&bytes))?;
            self.write_state(json!({ "lastSyncedHash": local_hash }))?;
            self.remember_base(&local);
            return Ok("pushed");
        }
        if push_only {
            return Ok("deferred");
        }
        let Some(local) = local.filter(|_| local_changed) else {
            self.apply(&remote, local_hash.as_deref())?;
            self.write_state(json!({ "lastSyncedHash": remote_hash, "conflict": false }))?;
            self.remember_base(&remote);
            return Ok("pulled");
        };
        let local_hash = local_hash.unwrap_or_default();
        // Both changed. Merge first when allowed and nothing conflicts.
        if let (true, Some(base_hash)) = (merge, base.as_deref()) {
            if let Some(base_payload) = self.load_base(base_hash) {
                let merged = crate::merge::three_way(&base_payload, &local, &remote);
                if merged.conflicts.is_empty() {
                    if let Some(note) = crate::merge::kept_local_note(&merged) {
                        self.host.log(&format!("folder merge: {note}"));
                    }
                    let merged_hash = content_hash(&merged.payload);
                    self.apply(&merged.payload, Some(&local_hash))?;
                    self.push(&file, &merged.payload, Some(&bytes))?;
                    self.write_state(json!({ "lastSyncedHash": merged_hash, "conflict": false }))?;
                    self.remember_base(&merged.payload);
                    return Ok("merged");
                }
                self.host.log(&format!(
                    "folder sync: {} cell(s) changed on both sides (first: {}); asking",
                    merged.conflicts.len(),
                    merged.conflicts[0]
                ));
            }
        }
        let detail = format!(
            "Sync folder: {}\nThis computer: {}\n\nChoose which tracker to keep. The other one is saved in the folder-conflicts folder, so nothing is lost.",
            crate::drive::describe_tracker(&remote),
            crate::drive::describe_tracker(&local)
        );
        let host = self.host.clone();
        match host.ask_conflict("Your tracker changed on this computer and in the sync folder.".into(), detail) {
            0 => {
                let copy = self.keep_copy(&local, "this-computer")?;
                self.host.log(&format!(
                    "folder conflict: used the folder version; this computer's kept at {}",
                    copy.display()
                ));
                self.apply(&remote, Some(&local_hash))?;
                self.write_state(json!({ "lastSyncedHash": remote_hash, "conflict": false }))?;
                self.remember_base(&remote);
                Ok("pulled")
            }
            1 => {
                let copy = self.keep_copy(&remote, "sync-folder")?;
                self.host.log(&format!(
                    "folder conflict: kept this computer's; the folder version kept at {}",
                    copy.display()
                ));
                self.push(&file, &local, Some(&bytes))?;
                self.write_state(json!({ "lastSyncedHash": local_hash, "conflict": false }))?;
                self.remember_base(&local);
                Ok("pushed")
            }
            _ => {
                self.write_state(json!({ "conflict": true }))?;
                Ok("conflict")
            }
        }
    }

    pub fn sync(&self, interactive: bool, push_only: bool, merge: bool) -> Value {
        let _turn = self.turn.lock_ok();
        let outcome = self.run(interactive, push_only, merge);
        let (action, error) = match outcome {
            Ok(action) => {
                if !["off", "conflict", "deferred"].contains(&action) {
                    let _ = self.write_state(
                        json!({ "lastSyncAt": integrity::now_iso(), "lastAction": action, "lastError": null }),
                    );
                }
                if ["pushed", "pulled", "merged", "in-sync"].contains(&action) {
                    self.host.on_synced();
                }
                (action, None)
            }
            // Someone (this computer or the folder) changed mid-sync: the next run sorts it out.
            Err(e) if e == "moved" || e == "local_moved" => ("retry", None),
            Err(e) => {
                self.host.log(&format!("folder sync failed: {e}"));
                let _ = self.write_state(json!({ "lastError": e }));
                ("error", Some(e))
            }
        };
        let mut out = json!({ "action": action, "status": self.status() });
        if let Some(e) = error {
            out["error"] = json!(e);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::integrity::CheckedTracker;

    fn checked(payload: Value) -> CheckedTracker {
        CheckedTracker::check(payload).expect("test tracker is valid")
    }
    use crate::repository::Repository;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    struct TestHost {
        repo: Arc<Mutex<Repository>>,
        answer: AtomicUsize,
        generation: AtomicU64,
    }
    impl Host for TestHost {
        fn repository(&self) -> Arc<Mutex<Repository>> {
            self.repo.clone()
        }
        fn ask_conflict(&self, _: String, _: String) -> usize {
            self.answer.load(Ordering::SeqCst)
        }
        fn focus_window(&self) {}
        fn advance_generation(&self) -> u64 {
            self.generation.fetch_add(1, Ordering::SeqCst) + 1
        }
        fn on_applied(&self, _: u64) {}
        fn on_status(&self, _: Value) {}
        fn log(&self, _: &str) {}
    }

    fn tracker(code: &str, slot: usize) -> Value {
        let mut slots = vec![Value::Null; 48];
        slots[slot] = json!(code);
        json!({ "schemaVersion": 7, "year": 2026, "categories": [{ "code": "S", "name": "Sleep", "group": "Life", "color": "#1155cc" }, { "code": "W", "name": "Work", "group": "Work", "color": "#c71634" }],
            "days": [{ "date": "2026-11-01", "slots": slots, "secondarySlots": vec![Value::Null; 48], "notes": vec![Value::Null; 48], "planned": vec![false; 48] }], "preferences": {}, "goals": {} })
    }

    fn setup(dir: &Path) -> (FolderSync, Arc<TestHost>) {
        let repo =
            Arc::new(Mutex::new(Repository::new(dir.join("time-tracker.json"), dir.join("backups"), "test".into())));
        repo.lock()
            .unwrap()
            .save(&checked(tracker("S", 0)), SaveOptions { reason: "save", protected_snapshot: false })
            .unwrap();
        let host = Arc::new(TestHost { repo, answer: AtomicUsize::new(2), generation: AtomicU64::new(0) });
        let sync = FolderSync::new(dir, host.clone());
        sync.set_folder(Some(dir.join("drive").join("Chronus").to_string_lossy().into_owned())).unwrap();
        (sync, host)
    }

    #[test]
    fn pushes_then_pulls_then_merges() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("drive")).unwrap();
        let (sync, host) = setup(dir.path());
        assert_eq!(sync.sync(false, false, true)["action"], "pushed");
        let file = dir.path().join("drive").join("Chronus").join(FILE_NAME);
        assert!(file.exists());
        assert_eq!(sync.sync(false, false, true)["action"], "in-sync");

        // Another device adds Work at 10:00.
        let mut other = tracker("S", 0);
        other["days"][0]["slots"][20] = json!("W");
        std::fs::write(&file, integrity::pretty_bytes(&other)).unwrap();
        assert_eq!(sync.sync(false, false, true)["action"], "pulled");
        assert_eq!(lock_repo(&host.repo).load().unwrap().unwrap()["days"][0]["slots"][20], "W");

        // Both change different cells: merged, both edits kept, no question asked.
        let mut mine = lock_repo(&host.repo).load().unwrap().unwrap();
        mine["days"][0]["slots"][30] = json!("W");
        host.repo
            .lock()
            .unwrap()
            .save(&checked(mine.clone()), SaveOptions { reason: "save", protected_snapshot: false })
            .unwrap();
        let mut theirs = other.clone();
        theirs["days"][0]["slots"][2] = json!("S");
        std::fs::write(&file, integrity::pretty_bytes(&theirs)).unwrap();
        assert_eq!(sync.sync(false, false, true)["action"], "merged");
        let now = lock_repo(&host.repo).load().unwrap().unwrap();
        assert_eq!(now["days"][0]["slots"][30], "W");
        assert_eq!(now["days"][0]["slots"][2], "S");
        let on_disk: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(content_hash(&on_disk), content_hash(&now));
    }

    #[test]
    fn a_real_conflict_asks_and_decide_later_pauses() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("drive")).unwrap();
        let (sync, host) = setup(dir.path());
        sync.sync(false, false, true);
        let file = dir.path().join("drive").join("Chronus").join(FILE_NAME);
        let mut mine = tracker("S", 0);
        mine["days"][0]["slots"][5] = json!("W");
        host.repo
            .lock()
            .unwrap()
            .save(&checked(mine.clone()), SaveOptions { reason: "save", protected_snapshot: false })
            .unwrap();
        let mut theirs = tracker("S", 0);
        theirs["days"][0]["slots"][5] = json!("S");
        std::fs::write(&file, integrity::pretty_bytes(&theirs)).unwrap();
        assert_eq!(sync.sync(true, false, true)["action"], "conflict");
        assert_eq!(sync.sync(false, false, true)["action"], "conflict", "paused until decided");
        host.answer.store(1, Ordering::SeqCst);
        assert_eq!(sync.sync(true, false, true)["action"], "pushed");
        assert!(std::fs::read_dir(&sync.conflicts_path).unwrap().count() == 1, "the folder's version was kept");
    }

    #[test]
    fn a_missing_drive_is_reported_not_created() {
        let dir = tempfile::tempdir().unwrap();
        let (sync, _) = setup(dir.path());
        sync.set_folder(Some("Q:\\No Drive Here\\Chronus".into())).unwrap();
        let out = sync.sync(false, false, false);
        assert_eq!(out["action"], "error");
        assert!(out["error"].as_str().unwrap().contains("isn't available"));
    }

    #[test]
    fn an_encrypted_copy_syncs_like_a_plain_one_and_switches_both_ways() {
        // 1.2: with a passphrase, what's in the sync folder is sealed; this PC's files aren't.
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("drive")).unwrap();
        let (plain_sync, host) = setup(dir.path());
        let file = dir.path().join("drive").join("Chronus").join(FILE_NAME);
        assert_eq!(plain_sync.sync(false, false, true)["action"], "pushed");
        assert!(!crate::sync_crypto::is_envelope(&std::fs::read(&file).unwrap()));

        // Turning encryption on rewrites the copy, though its content already matches.
        let crypto = Arc::new(crate::sync_crypto::SyncCrypto::load(dir.path()));
        crypto.set(Some("a sync passphrase".into()), true).unwrap();
        let sync = FolderSync::new(dir.path(), host.clone()).with_crypto(crypto.clone());
        assert_eq!(sync.sync(false, false, true)["action"], "pushed");
        let sealed = std::fs::read(&file).unwrap();
        assert!(crate::sync_crypto::is_envelope(&sealed));
        assert!(!String::from_utf8_lossy(&sealed).contains("Sleep"), "no activity names in the folder");
        assert_eq!(sync.sync(false, false, true)["action"], "in-sync");
        assert!(!crate::sync_crypto::is_envelope(&std::fs::read(dir.path().join("time-tracker.json")).unwrap()));

        // Another PC with the same passphrase adds Work at 10:00, sealed: it is pulled.
        let other_dir = tempfile::tempdir().unwrap();
        let other = crate::sync_crypto::SyncCrypto::load(other_dir.path());
        other.set(Some("a sync passphrase".into()), true).unwrap();
        let mut theirs = tracker("S", 0);
        theirs["days"][0]["slots"][20] = json!("W");
        std::fs::write(&file, other.seal(integrity::compact_bytes(&theirs)).unwrap()).unwrap();
        assert_eq!(sync.sync(false, false, true)["action"], "pulled");
        assert_eq!(lock_repo(&host.repo).load().unwrap().unwrap()["days"][0]["slots"][20], "W");

        // Without the passphrase the copy isn't read, and the error says what to do.
        let out = plain_sync.sync(false, false, true);
        assert_eq!(out["action"], "error");
        assert!(out["error"].as_str().unwrap().contains("passphrase"), "{out}");

        // Turning it off (passphrase kept) writes it plain again.
        crypto.set(None, false).unwrap();
        let crypto = Arc::new(crate::sync_crypto::SyncCrypto::load(dir.path()));
        crypto.set(Some("a sync passphrase".into()), false).unwrap();
        let sync = FolderSync::new(dir.path(), host).with_crypto(crypto);
        assert_eq!(sync.sync(false, false, true)["action"], "pushed");
        assert!(!crate::sync_crypto::is_envelope(&std::fs::read(&file).unwrap()));
    }

    #[test]
    fn the_inbox_gives_its_lines_and_keeps_what_arrived_meanwhile() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("drive").join("Chronus")).unwrap();
        let (sync, _) = setup(dir.path());
        let inbox = dir.path().join("drive").join("Chronus").join(INBOX_NAME);
        assert_eq!(sync.inbox_read()["lines"], json!([]));
        std::fs::write(&inbox, "\u{feff}2-4pm study\r\n\r\n  last 1h reading  \n").unwrap();
        assert_eq!(sync.inbox_read()["lines"], json!(["2-4pm study", "last 1h reading"]));
        // The phone adds a line before the logged one is removed.
        std::fs::write(&inbox, "2-4pm study\nlast 1h reading\n6-7pm gym\n").unwrap();
        assert_eq!(sync.inbox_remove(&["2-4pm study".into(), "not there".into()]).unwrap(), 1);
        assert_eq!(std::fs::read_to_string(&inbox).unwrap(), "last 1h reading\n6-7pm gym\n");
    }

    #[test]
    fn a_folder_copy_that_cannot_be_read_is_never_overwritten() {
        // I-02: another PC's copy is there, but reading it fails (here: another program holds it).
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("drive")).unwrap();
        let (sync, _host) = setup(dir.path());
        assert_eq!(sync.sync(false, false, true)["action"], "pushed");
        let file = dir.path().join("drive").join("Chronus").join(FILE_NAME);
        let mut other = tracker("S", 0);
        other["days"][0]["slots"][20] = json!("W");
        std::fs::write(&file, integrity::pretty_bytes(&other)).unwrap();
        let before = std::fs::read(&file).unwrap();
        // Others may replace the file but not read it, so a push would succeed if it were tried.
        let held = std::fs::OpenOptions::new().read(true).share_mode(0x4 | 0x2).open(&file).unwrap();
        assert!(std::fs::read(&file).is_err(), "present but unreadable");
        let out = sync.sync(false, false, true);
        assert_eq!(out["action"], "error");
        assert!(out["error"].as_str().unwrap().contains("can't be read right now"));
        drop(held);
        assert_eq!(std::fs::read(&file).unwrap(), before, "the other PC's copy is untouched");
        assert_eq!(sync.sync(false, false, true)["action"], "pulled", "and arrives at the next sync");
    }
}
