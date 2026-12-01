//! Encrypted sync copies (1.2). With a passphrase set and encryption on, the tracker Chronus
//! writes to the sync folder and to Google Drive is sealed with XChaCha20-Poly1305, under a
//! key derived from the passphrase with Argon2id. Google, Drive for desktop, or anyone with
//! the folder then sees only an envelope:
//!
//! `{"chronusEncrypted":1,"cipher":"xchacha20poly1305","kdf":{"name":"argon2id","m":…,"t":…,"p":…,"salt":"…"},"nonce":"…","data":"…"}`
//!
//! The salt travels in the envelope, so another PC with the same passphrase derives the same
//! key. The passphrase is kept on this PC encrypted for the Windows account (DPAPI, as the
//! sign-ins are) in `sync-encryption.dat`; it is never written anywhere in the clear.
//! Everything on this PC (the tracker, recovery points, sync bases, conflict copies) stays
//! as it was: this protects the copy that leaves the PC.

use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::LockExt;

const FILE_NAME: &str = "sync-encryption.dat";
/// Bound into every envelope: a sealed tracker can't be passed off as something else.
const AAD: &[u8] = b"chronus-sync-copy-v1";
/// Argon2id cost: about a third of a second on a laptop, once per salt per run.
const KDF_MEMORY_KIB: u32 = 64 * 1024;
const KDF_PASSES: u32 = 3;
const KDF_LANES: u32 = 1;
pub const MIN_PASSPHRASE: usize = 8;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

#[derive(Default)]
struct Inner {
    passphrase: Option<String>,
    /// This PC's salt for what it writes (made when the passphrase is set).
    salt: Vec<u8>,
    enabled: bool,
    /// Keys derived this run, by (salt, cost), so Argon2 runs once per salt.
    keys: HashMap<(Vec<u8>, u32, u32, u32), [u8; 32]>,
}

pub struct SyncCrypto {
    path: Option<PathBuf>,
    inner: Mutex<Inner>,
}

/// The bytes look like a sealed copy.
pub fn is_envelope(bytes: &[u8]) -> bool {
    let text = std::str::from_utf8(bytes).unwrap_or("");
    let text = text.trim_start_matches('\u{feff}').trim_start();
    text.starts_with('{')
        && text.len() < 64 * 1024 * 1024
        && serde_json::from_str::<Value>(text).is_ok_and(|v| v.get("chronusEncrypted").is_some())
}

fn derive(passphrase: &str, salt: &[u8], m: u32, t: u32, p: u32) -> Result<[u8; 32], String> {
    let params = argon2::Params::new(m, t, p, Some(32)).map_err(|e| e.to_string())?;
    let argon = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let mut key = [0u8; 32];
    argon.hash_password_into(passphrase.as_bytes(), salt, &mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

fn random<const N: usize>() -> [u8; N] {
    use rand::RngCore;
    let mut bytes = [0u8; N];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    bytes
}

impl SyncCrypto {
    /// No passphrase and nothing stored: copies are written and read as plain JSON.
    pub fn disabled() -> Self {
        SyncCrypto { path: None, inner: Mutex::new(Inner::default()) }
    }

    /// Reads this PC's setting from `data_dir`. A file that can't be read is treated as no
    /// passphrase: sync then says the copy is encrypted and asks for it.
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join(FILE_NAME);
        let mut inner = Inner::default();
        if let Some(saved) = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| crate::platform::decrypt(text.trim()).ok())
            .and_then(|json| serde_json::from_str::<Value>(&json).ok())
        {
            inner.passphrase = saved.get("passphrase").and_then(Value::as_str).map(str::to_string);
            inner.salt = saved.get("salt").and_then(Value::as_str).and_then(|s| B64.decode(s).ok()).unwrap_or_default();
            inner.enabled =
                saved.get("enabled").and_then(Value::as_bool).unwrap_or(false) && inner.passphrase.is_some();
        }
        SyncCrypto { path: Some(path), inner: Mutex::new(inner) }
    }

    pub fn enabled(&self) -> bool {
        self.inner.lock_ok().enabled
    }

    pub fn status(&self) -> Value {
        let inner = self.inner.lock_ok();
        json!({ "enabled": inner.enabled, "hasPassphrase": inner.passphrase.is_some() })
    }

    /// Sets (or with None, forgets) the passphrase and turns encryption on or off. Keeping the
    /// passphrase with encryption off lets this PC still read copies sealed earlier.
    pub fn set(&self, passphrase: Option<String>, enabled: bool) -> Result<Value, String> {
        let mut inner = self.inner.lock_ok();
        let passphrase = match passphrase {
            Some(p) if p.chars().count() < MIN_PASSPHRASE => {
                return Err(format!("Use a passphrase of at least {MIN_PASSPHRASE} characters."))
            }
            Some(p) => Some(p),
            None if enabled => inner.passphrase.clone(),
            None => None,
        };
        if enabled && passphrase.is_none() {
            return Err("Set a passphrase first.".into());
        }
        let changed = passphrase != inner.passphrase;
        let salt = if changed || inner.salt.is_empty() { random::<16>().to_vec() } else { inner.salt.clone() };
        if let Some(path) = &self.path {
            match &passphrase {
                Some(p) => {
                    let json = json!({ "passphrase": p, "salt": B64.encode(&salt), "enabled": enabled }).to_string();
                    let sealed = crate::platform::encrypt(&json)?;
                    crate::integrity::write_file_atomic(path, sealed.as_bytes())?;
                }
                None => {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
        if changed {
            inner.keys.clear();
        }
        inner.passphrase = passphrase;
        inner.salt = salt;
        inner.enabled = enabled && inner.passphrase.is_some();
        drop(inner);
        Ok(self.status())
    }

    fn key(&self, salt: &[u8], m: u32, t: u32, p: u32) -> Result<[u8; 32], String> {
        let mut inner = self.inner.lock_ok();
        let id = (salt.to_vec(), m, t, p);
        if let Some(key) = inner.keys.get(&id) {
            return Ok(*key);
        }
        let Some(passphrase) = inner.passphrase.clone() else {
            return Err("The synced copy is encrypted. Enter its passphrase in Settings › Sync to read it.".into());
        };
        // Bounded, so a crafted envelope can't make this PC spend minutes or gigabytes.
        if !(8 * 1024..=1024 * 1024).contains(&m) || !(1..=10).contains(&t) || !(1..=8).contains(&p) {
            return Err("The synced copy was encrypted with settings Chronus doesn't accept.".into());
        }
        let key = derive(&passphrase, salt, m, t, p)?;
        inner.keys.insert(id, key);
        Ok(key)
    }

    /// What goes off this PC: sealed when encryption is on, `plain` as it is otherwise.
    pub fn seal(&self, plain: Vec<u8>) -> Result<Vec<u8>, String> {
        let salt = {
            let inner = self.inner.lock_ok();
            if !inner.enabled {
                return Ok(plain);
            }
            inner.salt.clone()
        };
        let key = self.key(&salt, KDF_MEMORY_KIB, KDF_PASSES, KDF_LANES)?;
        let nonce = random::<24>();
        let data = XChaCha20Poly1305::new(&key.into())
            .encrypt(XNonce::from_slice(&nonce), Payload { msg: &plain, aad: AAD })
            .map_err(|_| "Encrypting the synced copy failed.".to_string())?;
        let envelope = json!({
            "chronusEncrypted": 1,
            "cipher": "xchacha20poly1305",
            "kdf": { "name": "argon2id", "m": KDF_MEMORY_KIB, "t": KDF_PASSES, "p": KDF_LANES, "salt": B64.encode(&salt) },
            "nonce": B64.encode(nonce),
            "data": B64.encode(data),
        });
        let mut bytes = envelope.to_string().into_bytes();
        bytes.push(b'\n');
        Ok(bytes)
    }

    /// The tracker bytes in a copy read from off this PC: opened if sealed, as they are if not.
    pub fn open(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
        if !is_envelope(bytes) {
            return Ok(bytes.to_vec());
        }
        let text = std::str::from_utf8(bytes).map_err(|e| e.to_string())?;
        let envelope: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
        let unsupported = || "The synced copy was encrypted by a newer Chronus. Update Chronus to read it.".to_string();
        if envelope["chronusEncrypted"] != json!(1)
            || envelope["cipher"] != json!("xchacha20poly1305")
            || envelope["kdf"]["name"] != json!("argon2id")
        {
            return Err(unsupported());
        }
        let field = |v: &Value| v.as_str().and_then(|s| B64.decode(s).ok()).ok_or_else(unsupported);
        let number = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(unsupported);
        let (salt, nonce, data) =
            (field(&envelope["kdf"]["salt"])?, field(&envelope["nonce"])?, field(&envelope["data"])?);
        if nonce.len() != 24 {
            return Err(unsupported());
        }
        let kdf = &envelope["kdf"];
        let key = self.key(&salt, number(&kdf["m"])?, number(&kdf["t"])?, number(&kdf["p"])?)?;
        XChaCha20Poly1305::new(&key.into())
            .decrypt(XNonce::from_slice(&nonce), Payload { msg: &data, aad: AAD })
            .map_err(|_| {
                "The synced copy is encrypted with a different passphrase. Check the passphrase in Settings › Sync."
                    .to_string()
            })
    }

    /// The copy at `bytes` is sealed and this PC is set to write plain, or the other way
    /// round: it should be written again even if its content already matches.
    pub fn needs_rewrite(&self, bytes: &[u8]) -> bool {
        is_envelope(bytes) != self.enabled()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(dir: &Path, passphrase: &str) -> SyncCrypto {
        let crypto = SyncCrypto::load(dir);
        crypto.set(Some(passphrase.into()), true).unwrap();
        crypto
    }

    #[test]
    fn a_sealed_copy_opens_only_with_the_passphrase() {
        let (a, b, c) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let plain = br#"{"schemaVersion":7,"days":[{"date":"2026-12-01","notes":["a private note"]}]}"#.to_vec();
        let mine = with(a.path(), "correct horse battery");
        let sealed = mine.seal(plain.clone()).unwrap();
        assert!(is_envelope(&sealed));
        assert!(!String::from_utf8_lossy(&sealed).contains("private note"), "nothing readable leaves the PC");
        assert_eq!(mine.open(&sealed).unwrap(), plain);
        // Another PC with the same passphrase (its own salt for writing) reads it.
        assert_eq!(with(b.path(), "correct horse battery").open(&sealed).unwrap(), plain);
        // A wrong passphrase, or none, is told so; nothing is guessed.
        assert!(with(c.path(), "wrong horse battery").open(&sealed).unwrap_err().contains("different passphrase"));
        assert!(SyncCrypto::disabled().open(&sealed).unwrap_err().contains("Enter its passphrase"));
        // Tampering is caught.
        let mut envelope: Value = serde_json::from_slice(&sealed).unwrap();
        envelope["kdf"]["t"] = json!(4);
        assert!(mine.open(envelope.to_string().as_bytes()).is_err());
    }

    #[test]
    fn plain_copies_pass_through_and_the_setting_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let crypto = SyncCrypto::load(dir.path());
        assert_eq!(crypto.seal(b"{}".to_vec()).unwrap(), b"{}", "off: written as it is");
        assert_eq!(crypto.open(b"{\"days\":[]}").unwrap(), b"{\"days\":[]}");
        assert!(crypto.set(Some("short".into()), true).unwrap_err().contains("at least"));
        assert!(crypto.set(None, true).unwrap_err().contains("passphrase first"));
        crypto.set(Some("a long passphrase".into()), true).unwrap();
        let sealed = crypto.seal(b"{}".to_vec()).unwrap();
        assert!(crypto.needs_rewrite(b"{}") && !crypto.needs_rewrite(&sealed));
        let on_disk = std::fs::read_to_string(dir.path().join(FILE_NAME)).unwrap();
        assert!(!on_disk.contains("a long passphrase"), "kept encrypted for the Windows account");
        let again = SyncCrypto::load(dir.path());
        assert_eq!(again.status(), json!({ "enabled": true, "hasPassphrase": true }));
        assert_eq!(again.open(&sealed).unwrap(), b"{}");
        // Off but remembered: still reads sealed copies, writes plain ones.
        again.set(None, false).unwrap();
        assert!(!dir.path().join(FILE_NAME).exists(), "forgotten");
        let kept = SyncCrypto::load(dir.path());
        kept.set(Some("a long passphrase".into()), false).unwrap();
        assert_eq!(kept.open(&sealed).unwrap(), b"{}");
        assert_eq!(kept.seal(b"{}".to_vec()).unwrap(), b"{}");
    }
}
