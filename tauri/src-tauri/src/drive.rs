//! Google Drive sync, ported from Chrono 1.x `drive-sync.js`.
//!
//! The tracker is mirrored to one file in the account's hidden app folder
//! (drive.appdata scope). Change detection uses contentHash, which ignores save
//! metadata, so every sync asks which side differs from the content both sides
//! last agreed on (lastSyncedHash):
//!   neither     -> nothing to do         local only -> upload
//!   remote only -> download and apply    both       -> ask (the loser is kept)

use crate::integrity::{self, summarize, validate_payload};
use crate::jsjson::{self, content_hash};
use crate::platform;
use crate::repository::{Repository, SaveOptions};
use crate::{lock_repo, LockExt};
use base64::Engine;
use rand::RngCore;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const DRIVE: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";
pub const FILE_NAME: &str = "chrono-tracker.json";
const FILE_FIELDS: &str = "id,name,modifiedTime,createdTime,size,appProperties,headRevisionId";
/// How long one loopback connection may take to send its request during sign-in.
const AUTH_READ_TIMEOUT: Duration = Duration::from_secs(5);
const AUTH_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct DriveError {
    pub message: String,
    pub status: u16,
    pub code: String,
}

impl DriveError {
    fn new(message: impl Into<String>) -> Self {
        DriveError { message: message.into(), status: 0, code: String::new() }
    }
    fn code(message: impl Into<String>, code: &str) -> Self {
        DriveError { message: message.into(), status: 0, code: code.into() }
    }
}

impl From<reqwest::Error> for DriveError {
    fn from(error: reqwest::Error) -> Self {
        if error.is_timeout() {
            return DriveError::code("Google Drive did not respond. Chronus will try again.", "timeout");
        }
        // No network, DNS or a dropped connection: say so plainly, not reqwest's "error sending request for url …".
        if error.is_connect() || error.is_request() {
            return DriveError::code(
                "Can't reach Google Drive. Check the internet connection; Chronus will try again.",
                "offline",
            );
        }
        DriveError::new(error.to_string())
    }
}

impl From<String> for DriveError {
    fn from(message: String) -> Self {
        DriveError::new(message)
    }
}

/// What the sync engine needs from the app around it.
pub trait Host: Send + Sync {
    fn repository(&self) -> Arc<Mutex<Repository>>;
    /// 0, 1 or 2 for the three conflict buttons.
    fn ask_conflict(&self, message: String, detail: String) -> usize;
    fn focus_window(&self);
    /// Marks the stored tracker as replaced from outside the page. Called while
    /// the repository lock is still held, so no save can slip in between.
    fn advance_generation(&self) -> u64;
    /// Tells the page, after the lock is released.
    fn on_applied(&self, generation: u64);
    fn on_status(&self, status: Value);
    fn log(&self, message: &str);
    /// A sync left the copy off this PC matching this PC's tracker (pushed, pulled, merged or
    /// already in sync). Sync health clears "only on this PC since" (audit 2026-12-01 #2, D-02).
    fn on_synced(&self) {}
}

struct Inner {
    state: Map<String, Value>,
    access_token: Option<String>,
    access_token_expires_at: Instant,
    busy: bool,
    connecting: bool,
}

pub struct DriveSync {
    pub state_path: PathBuf,
    pub conflicts_path: PathBuf,
    /// The tracker both sides last agreed on (content hash = lastSyncedHash), kept so
    /// edits on both sides can be merged cell by cell (Beta › Merge changes).
    base_path: PathBuf,
    bundled_credentials_path: Option<PathBuf>,
    app_version: String,
    hostname: String,
    http: reqwest::Client,
    inner: Mutex<Inner>,
    queue: tokio::sync::Mutex<()>,
    connect_lock: tokio::sync::Mutex<()>,
    host: Arc<dyn Host>,
    /// Seals what is uploaded and opens what is downloaded (encrypted sync copies, 1.2).
    crypto: Arc<crate::sync_crypto::SyncCrypto>,
}

fn base64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn random_bytes(n: usize) -> Vec<u8> {
    let mut bytes = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes
}

fn str_of(map: &Map<String, Value>, key: &str) -> Option<String> {
    map.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

/// `(n).toLocaleString(undefined, { maximumFractionDigits: 1 })` for en-US.
fn locale_number(value: f64) -> String {
    let rounded = (value * 10.0).round() / 10.0;
    let whole = rounded.trunc() as i64;
    let tenth = ((rounded - whole as f64).abs() * 10.0).round() as i64;
    let digits = whole.abs().to_string();
    let mut grouped = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(c);
    }
    let sign = if whole < 0 { "-" } else { "" };
    if tenth == 0 {
        format!("{sign}{grouped}")
    } else {
        format!("{sign}{grouped}.{tenth}")
    }
}

/// `new Date(value).toLocaleString()` for en-US.
pub fn locale_datetime(value: &str) -> String {
    match crate::time::parse_rfc3339(value) {
        Some(ts) => crate::time::local_text(ts),
        None => "Invalid Date".into(),
    }
}

fn describe(payload: &Value, when: Option<&str>) -> String {
    let summary = summarize(Some(payload));
    let mut dates: Vec<String> = payload
        .get("days")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|d| d.get("date"))
        .filter(|d| jsjson::truthy(Some(d)))
        .map(jsjson::js_string)
        .collect();
    dates.sort();
    let hours = locale_number(summary.assigned_blocks as f64 / 2.0);
    let range =
        if dates.is_empty() { "no days".to_string() } else { format!("{} to {}", dates[0], dates[dates.len() - 1]) };
    let saved = when.map(|w| format!(", last saved {}", locale_datetime(w))).unwrap_or_default();
    format!("{hours} logged hours, {range}{saved}")
}

/// "849 logged hours, 2025-11-01 to 2026-11-07, last saved …", for conflict dialogs.
pub fn describe_tracker(payload: &Value) -> String {
    describe(payload, payload.get("_chrono").and_then(|c| c.get("savedAt")).and_then(Value::as_str))
}

fn page(title: &str, text: &str) -> String {
    format!("<!doctype html><meta charset=\"utf-8\"><title>{title}</title><body style=\"font:15px -apple-system,'Segoe UI',system-ui,sans-serif;background:#ffffff;color:#1f2124;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h1 style=\"font-size:22px;margin:0 0 8px\">{title}</h1><p style=\"color:#8a8f98;margin:0\">{text}</p></div>")
}

impl DriveSync {
    pub fn new(
        user_data: PathBuf,
        bundled_credentials_path: Option<PathBuf>,
        app_version: String,
        host: Arc<dyn Host>,
    ) -> Self {
        let state_path = user_data.join("drive-sync.json");
        let state = std::fs::read_to_string(&state_path)
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        DriveSync {
            conflicts_path: user_data.join("drive-conflicts"),
            base_path: user_data.join("drive-base.json"),
            state_path,
            bundled_credentials_path,
            app_version,
            hostname: gethostname::gethostname().to_string_lossy().into_owned(),
            http: reqwest::Client::builder().timeout(REQUEST_TIMEOUT).build().expect("http client"),
            inner: Mutex::new(Inner {
                state,
                access_token: None,
                access_token_expires_at: Instant::now(),
                busy: false,
                connecting: false,
            }),
            queue: tokio::sync::Mutex::new(()),
            connect_lock: tokio::sync::Mutex::new(()),
            host,
            crypto: Arc::new(crate::sync_crypto::SyncCrypto::disabled()),
        }
    }

    /// Opens a downloaded copy off the async runtime: the passphrase's key derivation takes a
    /// noticeable moment the first time each run (audit 2026-12-01 #2, D-10).
    async fn open_copy(&self, bytes: Vec<u8>) -> Result<Vec<u8>, String> {
        let crypto = self.crypto.clone();
        tauri::async_runtime::spawn_blocking(move || crypto.open(&bytes)).await.map_err(|e| e.to_string())?
    }

    /// Seals a copy for upload, off the async runtime like [`Self::open_copy`].
    async fn seal_copy(&self, bytes: Vec<u8>) -> Result<Vec<u8>, String> {
        let crypto = self.crypto.clone();
        tauri::async_runtime::spawn_blocking(move || crypto.seal(bytes)).await.map_err(|e| e.to_string())?
    }

    /// Encrypts the copy on Google Drive with this PC's sync passphrase (Settings › Sync).
    pub fn with_crypto(mut self, crypto: Arc<crate::sync_crypto::SyncCrypto>) -> Self {
        self.crypto = crypto;
        self
    }

    /// For the sync health card: is Drive's copy this computer's tracker, and when was that
    /// last confirmed?
    pub fn health(&self, local_hash: Option<&str>) -> Value {
        let state = self.state();
        let connected = jsjson::truthy(state.get("refreshTokenEnc"));
        json!({
            "on": connected && state.get("autoSync") != Some(&Value::Bool(false)),
            "connected": connected,
            "current": local_hash.is_some() && str_of(&state, "lastSyncedHash").as_deref() == local_hash,
            "lastSyncAt": state.get("lastSyncAt").cloned().unwrap_or(Value::Null),
            "lastError": state.get("lastError").cloned().unwrap_or(Value::Null),
            "conflict": jsjson::truthy(state.get("conflict")),
            // Whether the copy on Drive was encrypted when last seen (Settings › Sync, 1.2.1).
            "sealed": state.get("remoteEncrypted").cloned().unwrap_or(Value::Null),
        })
    }

    fn state(&self) -> Map<String, Value> {
        self.inner.lock_ok().state.clone()
    }

    fn write_state(&self, patch: Value) -> Result<(), DriveError> {
        // Keep the whole state transaction serialized, including the rename.
        // Otherwise an older writer can persist its snapshot after a newer one.
        let mut inner = self.inner.lock_ok();
        let mut state = inner.state.clone();
        if let Value::Object(patch) = patch {
            for (k, v) in patch {
                state.insert(k, v);
            }
        }
        if let Some(parent) = self.state_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let temp = integrity::temp_path(&self.state_path);
        let persist = || -> Result<(), String> {
            integrity::write_durable(&temp, &integrity::pretty_bytes(&Value::Object(state.clone())))?;
            integrity::rename_durable(&temp, &self.state_path)
        };
        if let Err(error) = persist() {
            let _ = std::fs::remove_file(&temp);
            return Err(error.into());
        }
        // A failed write leaves both the committed memory and file unchanged.
        inner.state = state;
        drop(inner);
        self.emit_status();
        Ok(())
    }

    fn bundled_credentials(&self) -> Option<(String, String)> {
        let path = self.bundled_credentials_path.as_ref()?;
        let raw: Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        let source = raw.get("installed").or_else(|| raw.get("web")).unwrap_or(&raw);
        let id = source.get("client_id").filter(|v| jsjson::truthy(Some(v)))?;
        Some((
            jsjson::js_string(id),
            source.get("client_secret").filter(|v| jsjson::truthy(Some(v))).map(jsjson::js_string).unwrap_or_default(),
        ))
    }

    fn credentials(&self) -> Result<Option<(String, String)>, DriveError> {
        let state = self.state();
        if let Some(id) = str_of(&state, "clientId") {
            let secret = match str_of(&state, "clientSecretEnc") {
                Some(enc) => platform::decrypt(&enc)?,
                None => String::new(),
            };
            return Ok(Some((id, secret)));
        }
        Ok(self.bundled_credentials())
    }

    fn refresh_token(&self) -> Option<String> {
        str_of(&self.state(), "refreshTokenEnc").and_then(|enc| platform::decrypt(&enc).ok())
    }

    pub fn status(&self) -> Value {
        let state = self.state();
        let (busy, connecting) = {
            let inner = self.inner.lock_ok();
            (inner.busy, inner.connecting)
        };
        let configured = self.credentials().ok().flatten().is_some_and(|(id, _)| !id.is_empty());
        let get = |k: &str| state.get(k).filter(|v| jsjson::truthy(Some(v))).cloned().unwrap_or(Value::Null);
        json!({
            "configured": configured,
            "bundledCredentials": self.bundled_credentials().is_some(),
            "clientId": str_of(&state, "clientId").unwrap_or_default(),
            "connected": jsjson::truthy(state.get("refreshTokenEnc")),
            // Google stopped accepting the saved sign-in: sync is off until it's connected again.
            // (Before 1.1.2 there was no flag; an account still named with an error means the same.)
            "needsReconnect": !jsjson::truthy(state.get("refreshTokenEnc"))
                && (jsjson::truthy(state.get("needsReconnect"))
                    || (jsjson::truthy(state.get("email")) && jsjson::truthy(state.get("lastError")))),
            "email": get("email"),
            "name": get("name"),
            "autoSync": state.get("autoSync") != Some(&Value::Bool(false)),
            "lastSyncAt": get("lastSyncAt"),
            "lastAction": get("lastAction"),
            "lastError": get("lastError"),
            "conflict": jsjson::truthy(state.get("conflict")),
            "busy": busy || connecting,
            "remoteModifiedTime": get("remoteModifiedTime"),
        })
    }

    fn emit_status(&self) {
        self.host.on_status(self.status());
    }

    // ---------- HTTP ----------
    async fn request(
        &self,
        url: &str,
        method: reqwest::Method,
        headers: Vec<(&str, String)>,
        body: Option<String>,
    ) -> Result<reqwest::Response, DriveError> {
        let send = |token: String| {
            let mut builder = self.http.request(method.clone(), url).bearer_auth(token);
            for (k, v) in &headers {
                builder = builder.header(*k, v.clone());
            }
            if let Some(body) = &body {
                builder = builder.body(body.clone());
            }
            builder.send()
        };
        let mut response = send(self.access_token().await?).await?;
        if response.status().as_u16() == 401 {
            self.inner.lock_ok().access_token = None;
            response = send(self.access_token().await?).await?;
        }
        if !response.status().is_success() {
            let status = response.status().as_u16();
            let detail = response.json::<Value>().await.ok().map(|json| {
                let pick = |v: Option<&Value>| v.filter(|v| jsjson::truthy(Some(v))).map(jsjson::js_string);
                pick(json.get("error").and_then(|e| e.get("message")))
                    .or_else(|| pick(json.get("error_description")))
                    .or_else(|| pick(json.get("error")))
                    .unwrap_or_default()
            });
            let detail = detail.filter(|d| !d.is_empty()).map(|d| format!(": {d}")).unwrap_or_default();
            return Err(DriveError {
                message: format!("Google Drive {method} failed ({status}){detail}"),
                status,
                code: String::new(),
            });
        }
        Ok(response)
    }

    async fn request_json(
        &self,
        url: &str,
        method: reqwest::Method,
        headers: Vec<(&str, String)>,
        body: Option<String>,
    ) -> Result<Value, DriveError> {
        let response = self.request(url, method, headers, body).await?;
        if response.status().as_u16() == 204 {
            return Ok(Value::Null);
        }
        Ok(response.json::<Value>().await?)
    }

    async fn token_request(&self, params: &[(&str, &str)]) -> Result<Value, DriveError> {
        let response = self.http.post(TOKEN_URL).form(params).send().await?;
        let status = response.status();
        let json = response.json::<Value>().await.unwrap_or(json!({}));
        if !status.is_success() {
            let error =
                json.get("error").filter(|v| jsjson::truthy(Some(v))).map(jsjson::js_string).unwrap_or_default();
            let message = json
                .get("error_description")
                .filter(|v| jsjson::truthy(Some(v)))
                .map(jsjson::js_string)
                .unwrap_or_else(|| {
                    if error.is_empty() {
                        format!("Google sign-in failed ({})", status.as_u16())
                    } else {
                        error.clone()
                    }
                });
            return Err(DriveError { message, status: status.as_u16(), code: error });
        }
        Ok(json)
    }

    async fn access_token(&self) -> Result<String, DriveError> {
        {
            let inner = self.inner.lock_ok();
            if let Some(token) = &inner.access_token {
                if Instant::now() + Duration::from_secs(60) < inner.access_token_expires_at {
                    return Ok(token.clone());
                }
            }
        }
        let refresh = self.refresh_token();
        let saved = jsjson::truthy(self.state().get("refreshTokenEnc"));
        if refresh.is_none() && saved {
            // Saved on another computer or Windows account: the key differs.
            let message =
                "Chronus couldn’t read the saved Google sign-in on this computer. Connect Google Drive again.";
            self.write_state(json!({ "refreshTokenEnc": null, "needsReconnect": true, "lastError": message }))?;
            return Err(DriveError::code(message, "unreadable_token"));
        }
        let creds = self.credentials()?;
        let (Some(refresh), Some((id, secret))) = (refresh, creds) else {
            return Err(DriveError::code("Google Drive is not connected.", "not_connected"));
        };
        match self
            .token_request(&[
                ("client_id", &id),
                ("client_secret", &secret),
                ("refresh_token", &refresh),
                ("grant_type", "refresh_token"),
            ])
            .await
        {
            Ok(json) => {
                let token = jsjson::js_string(json.get("access_token").unwrap_or(&Value::Null));
                let expires = json
                    .get("expires_in")
                    .map(|v| jsjson::to_number(Some(v)))
                    .filter(|n| n.is_finite() && *n > 0.0)
                    .unwrap_or(3600.0);
                let mut inner = self.inner.lock_ok();
                inner.access_token = Some(token.clone());
                inner.access_token_expires_at = Instant::now() + Duration::from_secs_f64(expires);
                Ok(token)
            }
            Err(error) if error.code == "invalid_grant" => {
                let message = "Google access was removed or expired. Connect Google Drive again.";
                self.write_state(json!({ "refreshTokenEnc": null, "needsReconnect": true, "lastError": message }))?;
                Err(DriveError::code(message, "invalid_grant"))
            }
            Err(error) => Err(error),
        }
    }

    // ---------- OAuth (loopback + PKCE) ----------
    async fn authorize(&self, client_id: &str, client_secret: &str) -> Result<Value, DriveError> {
        let verifier = base64url(&random_bytes(48));
        let challenge = base64url(&Sha256::digest(verifier.as_bytes()));
        let expected_state = base64url(&random_bytes(18));
        let listener =
            tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| DriveError::new(e.to_string()))?;
        let redirect_uri =
            format!("http://127.0.0.1:{}", listener.local_addr().map_err(|e| DriveError::new(e.to_string()))?.port());
        let mut auth = url::Url::parse(AUTH_URL).unwrap();
        auth.query_pairs_mut()
            .append_pair("client_id", client_id)
            .append_pair("redirect_uri", &redirect_uri)
            .append_pair("response_type", "code")
            .append_pair("scope", SCOPE)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", &expected_state)
            .append_pair("access_type", "offline")
            .append_pair("prompt", "consent");
        platform::open_url(auth.as_str())?;
        let wait = async {
            loop {
                let (mut socket, _) = listener.accept().await.map_err(|e| DriveError::new(e.to_string()))?;
                let mut buffer = vec![0u8; 8192];
                // A connection that sends nothing must not hold up Google's redirect.
                let n = match tokio::time::timeout(AUTH_READ_TIMEOUT, socket.read(&mut buffer)).await {
                    Ok(Ok(n)) => n,
                    _ => continue,
                };
                let request = String::from_utf8_lossy(&buffer[..n]).into_owned();
                let target =
                    request.lines().next().and_then(|line| line.split_whitespace().nth(1)).unwrap_or("/").to_string();
                let parsed = url::Url::parse(&format!("{redirect_uri}{target}")).ok();
                let respond = |status: &str, body: String| {
                    format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                };
                let Some(parsed) = parsed.filter(|u| u.path() == "/") else {
                    let _ = socket
                        .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                        .await;
                    continue;
                };
                let query: std::collections::HashMap<String, String> = parsed.query_pairs().into_owned().collect();
                if query.get("state") != Some(&expected_state) {
                    let _ = socket
                        .write_all(
                            respond(
                                "200 OK",
                                page(
                                    "Chronus could not connect",
                                    "The sign-in response did not match. Try again from Chronus.",
                                ),
                            )
                            .as_bytes(),
                        )
                        .await;
                    continue;
                }
                if let Some(error) = query.get("error") {
                    let _ = socket
                        .write_all(
                            respond("200 OK", page("Chronus could not connect", "Google sign-in was canceled."))
                                .as_bytes(),
                        )
                        .await;
                    let message = if error == "access_denied" {
                        "Google sign-in was canceled.".to_string()
                    } else {
                        format!("Google sign-in failed: {error}")
                    };
                    return Err(DriveError::code(message, error));
                }
                let _ = socket
                    .write_all(
                        respond(
                            "200 OK",
                            page("Chronus is connected", "You can close this tab and return to Chronus."),
                        )
                        .as_bytes(),
                    )
                    .await;
                return Ok(query.get("code").cloned().unwrap_or_default());
            }
        };
        let code = match tokio::time::timeout(AUTH_TIMEOUT, wait).await {
            Ok(result) => result?,
            Err(_) => return Err(DriveError::code("Google sign-in timed out. Try connecting again.", "timeout")),
        };
        self.token_request(&[
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("code", &code),
            ("code_verifier", &verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &redirect_uri),
        ])
        .await
    }

    pub async fn connect(&self) -> Result<Value, DriveError> {
        let Some((id, secret)) = self.credentials()?.filter(|(id, _)| !id.is_empty()) else {
            return Err(DriveError::code("Add a Google OAuth client ID first.", "not_configured"));
        };
        {
            let _guard = self.connect_lock.lock().await;
            self.inner.lock_ok().connecting = true;
            self.emit_status();
            let result = async {
                let tokens = self.authorize(&id, &secret).await?;
                let refresh = tokens.get("refresh_token").filter(|v| jsjson::truthy(Some(v))).map(jsjson::js_string).ok_or_else(|| DriveError::new("Google did not return offline access. Remove Chronus from your Google account’s third-party access, then connect again."))?;
                // Wait for any sync of the previous account to finish, so it can't
                // write that account's file or sync point into the new account's state.
                let _turn = self.queue.lock().await;
                {
                    let mut inner = self.inner.lock_ok();
                    inner.access_token = tokens.get("access_token").map(jsjson::js_string);
                    let expires = tokens.get("expires_in").map(|v| jsjson::to_number(Some(v))).filter(|n| n.is_finite() && *n > 0.0).unwrap_or(3600.0);
                    inner.access_token_expires_at = Instant::now() + Duration::from_secs_f64(expires);
                }
                // A different account starts from scratch: its file is unrelated to the last one.
                self.write_state(json!({ "refreshTokenEnc": platform::encrypt(&refresh)?, "needsReconnect": null, "fileId": null, "lastSyncedHash": null, "conflict": false, "lastError": null }))?;
                match self.request_json(&format!("{DRIVE}/about?fields=user(displayName,emailAddress)"), reqwest::Method::GET, vec![], None).await {
                    Ok(about) => {
                        let user = about.get("user");
                        let pick = |k: &str| user.and_then(|u| u.get(k)).filter(|v| jsjson::truthy(Some(v))).cloned().unwrap_or(Value::Null);
                        self.write_state(json!({ "email": pick("emailAddress"), "name": pick("displayName") }))?;
                    }
                    Err(error) => self.host.log(&format!("drive about failed: {}", error.message)),
                }
                self.host.focus_window();
                Ok::<(), DriveError>(())
            }
            .await;
            self.inner.lock_ok().connecting = false;
            self.emit_status();
            result?;
        }
        Ok(self.sync(true, false, false).await)
    }

    pub async fn disconnect(&self) -> Result<Value, DriveError> {
        // A sync in flight finishes first; otherwise it would write its file and
        // sync point back into the state this clears.
        let _turn = self.queue.lock().await;
        let refresh = self.refresh_token();
        self.inner.lock_ok().access_token = None;
        self.write_state(json!({ "refreshTokenEnc": null, "needsReconnect": null, "email": null, "name": null, "fileId": null, "lastSyncedHash": null, "conflict": false, "lastError": null, "lastAction": null, "remoteModifiedTime": null }))?;
        if let Some(token) = refresh {
            // Signed out on this PC regardless; say so if Google didn't confirm the revoke.
            // (400 means the token was already invalid, so there's nothing left to revoke.)
            let problem = match self.http.post(REVOKE_URL).form(&[("token", token.as_str())]).send().await {
                Ok(r) if r.status().is_success() || r.status().as_u16() == 400 => None,
                Ok(r) => Some(format!("Google answered {}", r.status())),
                Err(error) => Some(error.to_string()),
            };
            if let Some(problem) = problem {
                self.host.log(&format!("drive revoke failed: {problem}"));
                let _ = self.write_state(json!({ "lastError": format!("Disconnected on this computer, but Google didn’t confirm that Chronus’s access was removed ({problem}). You can remove it at myaccount.google.com/permissions.") }));
            }
        }
        Ok(self.status())
    }

    pub fn set_credentials(&self, client_id: &str, client_secret: &str) -> Result<Value, DriveError> {
        let id = client_id.trim();
        let secret = client_secret.trim();
        let valid_id = id.strip_suffix(".apps.googleusercontent.com").is_some_and(|head| {
            !head.is_empty() && head.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
        });
        if !id.is_empty() && !valid_id {
            return Err(DriveError::new(
                "That doesn’t look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).",
            ));
        }
        let changed = id != str_of(&self.state(), "clientId").unwrap_or_default();
        self.inner.lock_ok().access_token = None;
        let mut patch = json!({ "clientId": if id.is_empty() { Value::Null } else { json!(id) }, "clientSecretEnc": if secret.is_empty() { Value::Null } else { json!(platform::encrypt(secret)?) } });
        if changed {
            for key in ["refreshTokenEnc", "needsReconnect", "email", "name", "fileId", "lastSyncedHash"] {
                patch[key] = Value::Null;
            }
        }
        self.write_state(patch)?;
        Ok(self.status())
    }

    pub fn set_auto_sync(&self, enabled: bool) -> Result<Value, DriveError> {
        self.write_state(json!({ "autoSync": enabled }))?;
        Ok(self.status())
    }

    // ---------- Drive file ----------
    async fn find_remote(&self) -> Result<Option<Value>, DriveError> {
        if let Some(file_id) = str_of(&self.state(), "fileId") {
            let url = format!("{DRIVE}/files/{}?fields={FILE_FIELDS},trashed", urlencode(&file_id));
            match self.request_json(&url, reqwest::Method::GET, vec![], None).await {
                Ok(file) if !file.is_null() && !jsjson::truthy(file.get("trashed")) => return Ok(Some(file)),
                Ok(_) => {}
                Err(error) if error.status == 404 => {}
                Err(error) => return Err(error),
            }
        }
        let q = urlencode(&format!("name='{FILE_NAME}' and trashed=false"));
        // Oldest first, as settle_duplicates() agrees on, so two PCs pick the same file (B-09).
        let list = self.request_json(&format!("{DRIVE}/files?spaces=appDataFolder&q={q}&orderBy=createdTime&pageSize=10&fields=files({FILE_FIELDS})"), reqwest::Method::GET, vec![], None).await?;
        Ok(list.get("files").and_then(Value::as_array).and_then(|f| f.first()).cloned())
    }

    async fn download(&self, file_id: &str) -> Result<Value, DriveError> {
        let response = self
            .request(&format!("{DRIVE}/files/{}?alt=media", urlencode(file_id)), reqwest::Method::GET, vec![], None)
            .await?;
        let sealed = response.bytes().await?;
        let opened = self.open_copy(sealed.to_vec()).await.map_err(DriveError::new)?;
        let text = String::from_utf8_lossy(&opened);
        let payload: Value = serde_json::from_str(&text)
            .map_err(|e| DriveError::new(format!("The tracker on Google Drive could not be read: {e}")))?;
        let validation = validate_payload(&payload);
        if !validation.valid {
            return Err(DriveError::new(format!(
                "The tracker on Google Drive failed validation and was not applied: {}",
                validation.errors.join(" ")
            )));
        }
        Ok(payload)
    }

    async fn upload(&self, payload: &Value, hash: &str, file_id: Option<&str>) -> Result<Value, DriveError> {
        let boundary = format!("chrono-{}", uuid::Uuid::new_v4());
        let device: String = self.hostname.chars().take(60).collect();
        let version: String = self.app_version.chars().take(30).collect();
        // "encrypted" says whether the copy is sealed, so turning encryption on or off rewrites
        // it even when its content already matches (sync_crypto.rs).
        let encrypted = if self.crypto.enabled() { "1" } else { "0" };
        let mut metadata = json!({ "name": FILE_NAME, "mimeType": "application/json", "appProperties": { "contentHash": hash, "device": device, "appVersion": version, "encrypted": encrypted } });
        let content = self.seal_copy(jsjson::stringify(payload).into_bytes()).await.map_err(DriveError::new)?;
        let content = String::from_utf8(content).map_err(|e| DriveError::new(e.to_string()))?;
        if file_id.is_none() {
            metadata["parents"] = json!(["appDataFolder"]);
        }
        let body = format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}--",
            jsjson::stringify(&metadata),
            content.trim_end()
        );
        let (url, method) = match file_id {
            Some(id) => (
                format!("{UPLOAD}/files/{}?uploadType=multipart&fields={FILE_FIELDS}", urlencode(id)),
                reqwest::Method::PATCH,
            ),
            None => (format!("{UPLOAD}/files?uploadType=multipart&fields={FILE_FIELDS}"), reqwest::Method::POST),
        };
        self.request_json(
            &url,
            method,
            vec![("Content-Type", format!("multipart/related; boundary={boundary}"))],
            Some(body),
        )
        .await
    }

    /// Uploads over `remote` only while it is still the version this sync read.
    ///
    /// Drive v3 has no conditional update, so this checks the head revision right
    /// before the upload, then reads the revision history after it: if another
    /// device's upload landed in between, its version is kept in the conflicts
    /// folder instead of being lost without a trace.
    async fn push_over(&self, payload: &Value, hash: &str, remote: &Value) -> Result<Value, DriveError> {
        let id = remote.get("id").map(jsjson::js_string).unwrap_or_default();
        let expected =
            remote.get("headRevisionId").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
        if let Some(expected) = &expected {
            let now = self
                .request_json(
                    &format!("{DRIVE}/files/{}?fields=headRevisionId", urlencode(&id)),
                    reqwest::Method::GET,
                    vec![],
                    None,
                )
                .await?;
            if now.get("headRevisionId").and_then(Value::as_str) != Some(expected.as_str()) {
                return Err(DriveError::code(
                    "Google Drive changed while Chronus was syncing. It will sync again shortly.",
                    "remote_moved",
                ));
            }
        }
        let uploaded = self.upload(payload, hash, Some(&id)).await?;
        if let Some(expected) = &expected {
            if let Err(error) = self.keep_overwritten(&id, expected, &uploaded).await {
                self.host.log(&format!("drive overwrite check failed: {}", error.message));
            }
        }
        Ok(uploaded)
    }

    /// After an upload: any revision between the one this sync read and the one it
    /// just wrote came from another device in that moment. Keep a copy of each.
    async fn keep_overwritten(&self, file_id: &str, expected: &str, uploaded: &Value) -> Result<(), DriveError> {
        let Some(mine) = uploaded.get("headRevisionId").and_then(Value::as_str) else { return Ok(()) };
        let mut ids: Vec<String> = Vec::new();
        let mut page: Option<String> = None;
        for _ in 0..20 {
            let mut url = format!(
                "{DRIVE}/files/{}/revisions?pageSize=1000&fields=nextPageToken,revisions(id)",
                urlencode(file_id)
            );
            if let Some(token) = &page {
                url.push_str(&format!("&pageToken={}", urlencode(token)));
            }
            let list = self.request_json(&url, reqwest::Method::GET, vec![], None).await?;
            ids.extend(
                list.get("revisions")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|r| r.get("id").and_then(Value::as_str))
                    .map(str::to_string),
            );
            page = list.get("nextPageToken").and_then(Value::as_str).map(str::to_string);
            if page.is_none() {
                break;
            }
        }
        let others = revisions_between(&ids, expected, mine);
        for revision in &others {
            let response = self
                .request(
                    &format!("{DRIVE}/files/{}/revisions/{}?alt=media", urlencode(file_id), urlencode(revision)),
                    reqwest::Method::GET,
                    vec![],
                    None,
                )
                .await?;
            let Ok(opened) = self.open_copy(response.bytes().await?.to_vec()).await else { continue };
            let Ok(payload) = serde_json::from_slice::<Value>(&opened) else { continue };
            let copy = self.keep_conflict_copy(&payload)?;
            self.host.log(&format!(
                "drive: another device saved during this upload; its version was kept at {}",
                copy.display()
            ));
        }
        if !others.is_empty() {
            self.write_state(json!({ "lastError": "Another device saved to Google Drive at the same moment as this computer. Its version was kept in the Drive conflicts folder (Settings › Google Drive › Open conflicts), so nothing was lost." }))?;
        }
        Ok(())
    }

    /// Another device's file created at the same moment as ours: every device keeps
    /// the oldest one, so they all end up on the same file. Returns true when this
    /// computer switched to another device's file (and removed its own new one).
    async fn settle_duplicates(&self, mine: &str) -> Result<bool, DriveError> {
        let q = urlencode(&format!("name='{FILE_NAME}' and trashed=false"));
        let list = self.request_json(&format!("{DRIVE}/files?spaces=appDataFolder&q={q}&orderBy=createdTime&pageSize=10&fields=files(id,createdTime)"), reqwest::Method::GET, vec![], None).await?;
        let Some(oldest) = list
            .get("files")
            .and_then(Value::as_array)
            .and_then(|f| f.first())
            .and_then(|f| f.get("id"))
            .and_then(Value::as_str)
            .map(str::to_string)
        else {
            return Ok(false);
        };
        if oldest == mine {
            return Ok(false);
        }
        self.host.log("drive: another device created the Drive file at the same time; using its file");
        // Ours holds only this computer's tracker, which is still here.
        if let Err(error) =
            self.request(&format!("{DRIVE}/files/{}", urlencode(mine)), reqwest::Method::DELETE, vec![], None).await
        {
            self.host.log(&format!("drive: could not remove the duplicate file: {}", error.message));
        }
        // No shared sync point with that file yet: the next sync compares the two.
        self.write_state(json!({ "fileId": oldest, "lastSyncedHash": null }))?;
        Ok(true)
    }

    // ---------- Sync ----------
    /// Keeps the version both sides now agree on, for the next merge. Best effort:
    /// without it a later conflict is simply asked about, as before.
    fn remember_base(&self, payload: &Value) {
        let _ = integrity::write_file_atomic(&self.base_path, &integrity::compact_bytes(payload));
    }

    /// The agreed version, only if it really is the one `lastSyncedHash` names.
    fn load_base(&self, expected_hash: &str) -> Option<Value> {
        let bytes = std::fs::read(&self.base_path).ok()?;
        let value: Value = serde_json::from_slice(&bytes).ok()?;
        (content_hash(&value) == expected_hash).then_some(value)
    }

    /// Both sides changed: merge them cell by cell if they never changed the same cell.
    /// Returns None (ask as before) when there is no base or a cell conflicts.
    async fn try_merge(
        &self,
        base_hash: &str,
        local: &Value,
        local_hash: &str,
        remote: &Value,
        remote_payload: &Value,
    ) -> Result<Option<&'static str>, DriveError> {
        let Some(base) = self.load_base(base_hash) else {
            self.host.log("drive merge: no saved sync point to merge from; asking instead");
            return Ok(None);
        };
        let merged = crate::merge::three_way(&base, local, remote_payload);
        if !merged.conflicts.is_empty() {
            self.host.log(&format!(
                "drive merge: {} cell(s) changed on both sides (first: {}); asking instead",
                merged.conflicts.len(),
                merged.conflicts[0]
            ));
            return Ok(None);
        }
        let merged_hash = content_hash(&merged.payload);
        // This computer's version before the merge is kept as a protected recovery point (apply_remote).
        self.apply_remote(&merged.payload, Some(local_hash))?;
        let uploaded = self.push_over(&merged.payload, &merged_hash, remote).await?;
        self.write_state(json!({ "lastSyncedHash": merged_hash, "fileId": uploaded.get("id").cloned().unwrap_or(Value::Null), "conflict": false, "remoteModifiedTime": Self::remote_time(&uploaded) }))?;
        self.remember_base(&merged.payload);
        self.host.log(&format!(
            "drive merge: {} change(s) from Google Drive merged with this computer's",
            merged.from_remote
        ));
        if let Some(note) = crate::merge::kept_local_note(&merged) {
            self.host.log(&format!("drive merge: {note}"));
        }
        Ok(Some("merged"))
    }

    fn load_local(&self) -> Result<(Option<Value>, Option<String>), DriveError> {
        let repository = self.host.repository();
        let mut repo = lock_repo(&repository);
        let local = repo.load()?;
        let hash = local.as_ref().map(content_hash);
        Ok((local, hash))
    }

    fn apply_remote(&self, payload: &Value, expected_local_hash: Option<&str>) -> Result<(), DriveError> {
        let repository = self.host.repository();
        let mut repo = lock_repo(&repository);
        let current_hash = repo.current_hash()?;
        if current_hash.as_deref() != expected_local_hash {
            return Err(DriveError::code(
                "Chronus saved a new edit while syncing. It will sync again shortly.",
                "local_moved",
            ));
        }
        let mut content = payload.as_object().cloned().unwrap_or_default();
        content.remove("_chrono");
        repo.save(
            &integrity::CheckedTracker::check(Value::Object(content)).map_err(String::from)?,
            SaveOptions { reason: "drive-sync", protected_snapshot: current_hash.is_some() },
        )?;
        let generation = self.host.advance_generation();
        drop(repo);
        self.host.on_applied(generation);
        Ok(())
    }

    fn keep_conflict_copy(&self, payload: &Value) -> Result<PathBuf, DriveError> {
        std::fs::create_dir_all(&self.conflicts_path).map_err(|e| e.to_string())?;
        let file =
            self.conflicts_path.join(format!("drive-copy-{}.json", integrity::now_iso().replace([':', '.'], "-")));
        integrity::atomic_write_verified_pretty(&file, payload)?;
        Ok(file)
    }

    fn remote_time(remote: &Value) -> Value {
        remote.get("modifiedTime").filter(|v| jsjson::truthy(Some(v))).cloned().unwrap_or(Value::Null)
    }

    async fn resolve_conflict(
        &self,
        local: &Value,
        local_hash: &str,
        remote: &Value,
        remote_payload: &Value,
        remote_hash: &str,
        first_link: bool,
    ) -> Result<&'static str, DriveError> {
        let message = if first_link {
            "Google Drive already has a Chronus tracker."
        } else {
            "Your tracker changed on this computer and on another device."
        };
        let device = remote
            .get("appProperties")
            .and_then(|p| p.get("device"))
            .filter(|v| jsjson::truthy(Some(v)))
            .map(|d| format!(" (from {})", jsjson::js_string(d)))
            .unwrap_or_default();
        let local_saved = local.get("_chrono").and_then(|c| c.get("savedAt")).and_then(Value::as_str);
        let detail = format!(
            "Google Drive: {}{device}\nThis computer: {}\n\nChoose which tracker to keep. The other one is saved as a recovery copy, so nothing is lost.",
            describe(remote_payload, remote.get("modifiedTime").and_then(Value::as_str)),
            describe(local, local_saved)
        );
        let host = self.host.clone();
        let response =
            tokio::task::spawn_blocking(move || host.ask_conflict(message.to_string(), detail)).await.unwrap_or(2);
        let remote_id = remote.get("id").map(jsjson::js_string).unwrap_or_default();
        match response {
            0 => {
                self.apply_remote(remote_payload, Some(local_hash))?;
                self.write_state(json!({ "lastSyncedHash": remote_hash, "fileId": remote_id, "conflict": false, "remoteModifiedTime": Self::remote_time(remote) }))?;
                self.remember_base(remote_payload);
                Ok("pulled")
            }
            1 => {
                let copy = self.keep_conflict_copy(remote_payload)?;
                self.host.log(&format!("drive conflict: kept local; Drive copy saved to {}", copy.display()));
                // The dialog may have been open for minutes: only overwrite Drive if it is
                // still the version shown. Otherwise the next sync asks again.
                let uploaded = match self.push_over(local, local_hash, remote).await {
                    Err(error) if error.code == "remote_moved" => {
                        return Err(DriveError::code("Google Drive changed again while you were choosing. Chronus will ask again with the newer version.", "remote_moved"));
                    }
                    other => other?,
                };
                self.write_state(json!({ "lastSyncedHash": local_hash, "fileId": uploaded.get("id").cloned().unwrap_or(Value::Null), "conflict": false, "remoteModifiedTime": Self::remote_time(&uploaded) }))?;
                self.remember_base(local);
                Ok("pushed")
            }
            _ => {
                self.write_state(json!({ "conflict": true }))?;
                Ok("conflict")
            }
        }
    }

    async fn run_sync(&self, interactive: bool, push_only: bool, merge: bool) -> Result<&'static str, DriveError> {
        let state = self.state();
        if !jsjson::truthy(state.get("refreshTokenEnc")) {
            return Ok("off");
        }
        if jsjson::truthy(state.get("conflict")) && !interactive {
            return Ok("conflict");
        }
        let (local, local_hash) = self.load_local()?;
        let base = str_of(&state, "lastSyncedHash");
        let remote = self.find_remote().await?;
        let Some(remote) = remote else {
            let Some(local) = local else { return Ok("none") };
            let hash = local_hash.unwrap();
            let uploaded = self.upload(&local, &hash, None).await?;
            let mine = uploaded.get("id").map(jsjson::js_string).unwrap_or_default();
            if self.settle_duplicates(&mine).await? {
                return Ok("relinked");
            }
            self.write_state(json!({ "lastSyncedHash": hash, "fileId": uploaded.get("id").cloned().unwrap_or(Value::Null), "remoteModifiedTime": Self::remote_time(&uploaded) }))?;
            self.remember_base(&local);
            return Ok("pushed");
        };
        let remote_id = remote.get("id").map(jsjson::js_string).unwrap_or_default();
        let claimed = remote
            .get("appProperties")
            .and_then(|p| p.get("contentHash"))
            .filter(|v| jsjson::truthy(Some(v)))
            .map(jsjson::js_string);
        // Sealed or not as this PC is set to write it (encryption turned on or off since).
        let sealed = remote.get("appProperties").and_then(|p| p.get("encrypted")).and_then(Value::as_str) == Some("1");
        if state.get("remoteEncrypted").and_then(Value::as_bool) != Some(sealed) {
            let _ = self.write_state(json!({ "remoteEncrypted": sealed }));
        }
        if claimed.is_some() && claimed == local_hash && sealed != self.crypto.enabled() {
            if let Some(local) = &local {
                let hash = local_hash.clone().unwrap_or_default();
                let uploaded = self.push_over(local, &hash, &remote).await?;
                self.write_state(json!({ "lastSyncedHash": hash, "fileId": uploaded.get("id").cloned().unwrap_or(Value::Null), "conflict": false, "remoteModifiedTime": Self::remote_time(&uploaded) }))?;
                self.remember_base(local);
                return Ok("pushed");
            }
        }
        if claimed.is_some() && claimed == local_hash {
            if let Some(local) = &local {
                if base.as_deref() != local_hash.as_deref() || !self.base_path.exists() {
                    self.remember_base(local);
                }
            }
            self.write_state(json!({ "lastSyncedHash": local_hash, "fileId": remote_id, "conflict": false, "remoteModifiedTime": Self::remote_time(&remote) }))?;
            return Ok("in-sync");
        }
        let local_changed = local_hash != base;
        let remote_changed = claimed.is_none() || claimed != base;
        if !remote_changed {
            let Some(local) = local.filter(|_| local_changed) else { return Ok("in-sync") };
            let hash = local_hash.unwrap();
            let uploaded = self.push_over(&local, &hash, &remote).await?;
            self.write_state(json!({ "lastSyncedHash": hash, "fileId": uploaded.get("id").cloned().unwrap_or(Value::Null), "remoteModifiedTime": Self::remote_time(&uploaded) }))?;
            self.remember_base(&local);
            return Ok("pushed");
        }
        if push_only {
            return Ok("deferred");
        }
        let remote_payload = self.download(&remote_id).await?;
        let remote_hash = content_hash(&remote_payload);
        if Some(&remote_hash) == local_hash.as_ref() {
            self.write_state(json!({ "lastSyncedHash": local_hash, "fileId": remote_id, "conflict": false, "remoteModifiedTime": Self::remote_time(&remote) }))?;
            self.remember_base(&remote_payload);
            return Ok("in-sync");
        }
        match local {
            Some(local) if local_changed => {
                if let (true, Some(base_hash)) = (merge, base.as_deref()) {
                    if let Some(action) = self
                        .try_merge(base_hash, &local, local_hash.as_deref().unwrap(), &remote, &remote_payload)
                        .await?
                    {
                        return Ok(action);
                    }
                }
                self.resolve_conflict(
                    &local,
                    local_hash.as_deref().unwrap(),
                    &remote,
                    &remote_payload,
                    &remote_hash,
                    base.is_none(),
                )
                .await
            }
            _ => {
                self.apply_remote(&remote_payload, local_hash.as_deref())?;
                self.write_state(json!({ "lastSyncedHash": remote_hash, "fileId": remote_id, "conflict": false, "remoteModifiedTime": Self::remote_time(&remote) }))?;
                self.remember_base(&remote_payload);
                Ok("pulled")
            }
        }
    }

    pub async fn sync(&self, interactive: bool, push_only: bool, merge: bool) -> Value {
        let _turn = self.queue.lock().await;
        let started = std::time::Instant::now();
        self.inner.lock_ok().busy = true;
        self.emit_status();
        let mut outcome = self.run_sync(interactive, push_only, merge).await;
        // Switched to another device's file: compare with it straight away.
        if matches!(outcome, Ok("relinked")) {
            outcome = self.run_sync(interactive, push_only, merge).await;
        }
        let result = match outcome {
            Ok(action) => {
                if action != "off" {
                    // What ran, and for how long, so the log shows what was going on before a crash.
                    self.host.log(&format!("drive sync: {action} ({} ms)", started.elapsed().as_millis()));
                }
                if !["off", "conflict", "deferred"].contains(&action) {
                    let _ = self.write_state(
                        json!({ "lastSyncAt": integrity::now_iso(), "lastAction": action, "lastError": null }),
                    );
                }
                if ["pushed", "pulled", "merged", "in-sync"].contains(&action) {
                    self.host.on_synced();
                }
                (json!(action), None)
            }
            Err(error) => {
                self.host.log(&format!("drive sync failed: {}", error.message));
                if error.code != "local_moved" && error.code != "remote_moved" {
                    let _ = self.write_state(json!({ "lastError": error.message }));
                }
                (json!("error"), Some(error.message))
            }
        };
        self.inner.lock_ok().busy = false;
        self.emit_status();
        let mut out = json!({ "action": result.0, "status": self.status() });
        if let Some(error) = result.1 {
            out["error"] = json!(error);
        }
        out
    }
}

/// Revision ids strictly between `from` and `to` in a file's history (oldest
/// first). Empty when either is missing, since then nothing can be told.
fn revisions_between(ids: &[String], from: &str, to: &str) -> Vec<String> {
    let (Some(a), Some(b)) = (ids.iter().position(|i| i == from), ids.iter().position(|i| i == to)) else {
        return Vec::new();
    };
    if b <= a + 1 {
        return Vec::new();
    }
    ids[a + 1..b].to_vec()
}

/// `encodeURIComponent`.
fn urlencode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestHost;

    impl Host for TestHost {
        fn repository(&self) -> Arc<Mutex<Repository>> {
            panic!("state tests do not use a tracker")
        }
        fn ask_conflict(&self, _: String, _: String) -> usize {
            panic!("state tests do not sync")
        }
        fn focus_window(&self) {}
        fn advance_generation(&self) -> u64 {
            0
        }
        fn on_applied(&self, _: u64) {}
        fn on_status(&self, _: Value) {}
        fn log(&self, _: &str) {}
    }

    #[test]
    fn failed_state_write_does_not_commit_memory_or_replace_saved_state() {
        let dir = tempfile::tempdir().unwrap();
        let mut sync = DriveSync::new(dir.path().to_path_buf(), None, "test".into(), Arc::new(TestHost));
        sync.write_state(json!({ "autoSync": true, "email": "synthetic@example.test" })).unwrap();
        let committed_path = sync.state_path.clone();
        let before_file = std::fs::read(&committed_path).unwrap();
        let before_state = sync.state();
        // Renaming a file over a directory fails deterministically on every platform.
        let blocked = dir.path().join("not-a-state-file");
        std::fs::create_dir(&blocked).unwrap();
        sync.state_path = blocked;
        assert!(sync.write_state(json!({ "autoSync": false, "email": null })).is_err());
        assert_eq!(sync.state(), before_state);
        assert_eq!(std::fs::read(committed_path).unwrap(), before_file);
        assert!(!std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".tmp-")));
    }

    #[test]
    fn concurrent_state_updates_persist_every_committed_patch() {
        let dir = tempfile::tempdir().unwrap();
        let sync = Arc::new(DriveSync::new(dir.path().to_path_buf(), None, "test".into(), Arc::new(TestHost)));
        let start = Arc::new(std::sync::Barrier::new(8));
        std::thread::scope(|scope| {
            for i in 0..8 {
                let sync = sync.clone();
                let start = start.clone();
                scope.spawn(move || {
                    start.wait();
                    let mut patch = Map::new();
                    patch.insert(format!("setting-{i}"), json!(i));
                    sync.write_state(Value::Object(patch)).unwrap();
                });
            }
        });
        let disk: Value = serde_json::from_slice(&std::fs::read(&sync.state_path).unwrap()).unwrap();
        assert_eq!(disk, Value::Object(sync.state()));
        for i in 0..8 {
            assert_eq!(disk[format!("setting-{i}")], json!(i));
        }
    }

    #[test]
    fn lost_google_access_is_reported_until_connected_again() {
        let dir = tempfile::tempdir().unwrap();
        let sync = DriveSync::new(dir.path().to_path_buf(), None, "test".into(), Arc::new(TestHost));
        // A state written before 1.1.2: token gone, account and error kept, no flag.
        sync.write_state(json!({ "email": "synthetic@example.test", "refreshTokenEnc": null, "lastError": "Google access was removed or expired. Connect Google Drive again." })).unwrap();
        assert_eq!(sync.status()["needsReconnect"], json!(true));
        // Disconnected on purpose: nothing to reconnect.
        sync.write_state(json!({ "needsReconnect": null, "email": null, "lastError": null })).unwrap();
        assert_eq!(sync.status()["needsReconnect"], json!(false));
        // The flag written on invalid_grant.
        sync.write_state(json!({ "needsReconnect": true })).unwrap();
        assert_eq!(sync.status()["needsReconnect"], json!(true));
        // Connected again (a token is saved): no longer reported.
        sync.write_state(json!({ "refreshTokenEnc": "dpapi:x" })).unwrap();
        assert_eq!(sync.status()["needsReconnect"], json!(false));
    }

    #[test]
    fn finds_revisions_written_in_between() {
        let ids: Vec<String> = ["r1", "r2", "r3", "r4"].iter().map(|s| s.to_string()).collect();
        assert_eq!(revisions_between(&ids, "r2", "r3"), Vec::<String>::new(), "nothing in between");
        assert_eq!(revisions_between(&ids, "r1", "r4"), vec!["r2".to_string(), "r3".to_string()]);
        assert!(revisions_between(&ids, "gone", "r4").is_empty(), "pruned history tells nothing");
        assert!(revisions_between(&ids, "r4", "r2").is_empty());
    }

    #[test]
    fn locale_number_groups_and_rounds() {
        assert_eq!(locale_number(1234.5), "1,234.5");
        assert_eq!(locale_number(849.0), "849");
        assert_eq!(locale_number(0.25), "0.3");
    }

    #[test]
    fn encodes_like_encode_uri_component() {
        assert_eq!(urlencode("name='a b' and x"), "name%3D'a%20b'%20and%20x");
    }
}
