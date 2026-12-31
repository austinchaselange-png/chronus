//! Google Drive and folder sync, and the host that lets the sync engines read and replace
//! the tracker.

use crate::*;

pub(crate) fn drive_err(error: drive::DriveError) -> String {
    error.message
}

#[tauri::command]
pub async fn drive_status(app: Shared<'_>) -> Res<Value> {
    Ok(app.drive().status())
}

#[tauri::command]
pub async fn drive_set_credentials(app: Shared<'_>, value: Value) -> Res<Value> {
    let id = value.get("clientId").map(jsjson::js_string).unwrap_or_default();
    let secret = value.get("clientSecret").map(jsjson::js_string).unwrap_or_default();
    app.drive().set_credentials(&id, &secret).map_err(|e| drive_err(e).into())
}

#[tauri::command]
pub async fn drive_set_auto(app: Shared<'_>, enabled: bool) -> Res<Value> {
    app.drive().set_auto_sync(enabled).map_err(|e| drive_err(e).into())
}

#[tauri::command]
pub async fn drive_connect(app: Shared<'_>) -> Res<Value> {
    app.drive().connect().await.map_err(|e| drive_err(e).into())
}

#[tauri::command]
pub async fn drive_disconnect(app: Shared<'_>) -> Res<Value> {
    app.drive().disconnect().await.map_err(|e| drive_err(e).into())
}

#[tauri::command]
pub async fn drive_sync(app: Shared<'_>, options: Option<Value>) -> Res<Value> {
    let options = options.unwrap_or(Value::Null);
    let interactive = jsjson::truthy(options.get("interactive"));
    let push_only = jsjson::truthy(options.get("pushOnly"));
    // Settings › Beta › Merge changes from both sides.
    let merge = jsjson::truthy(options.get("merge"));
    Ok(app.drive().sync(interactive, push_only, merge).await)
}

// ---------- Folder sync (Beta: Google Drive for desktop, no sign-in) ----------

pub(crate) type FolderState<'a> = tauri::State<'a, Arc<folder_sync::FolderSync>>;

#[tauri::command]
pub async fn folder_sync_status(folder: FolderState<'_>) -> Res<Value> {
    Ok(folder.status())
}

#[tauri::command]
pub async fn folder_sync_set(folder: FolderState<'_>, path: Option<String>) -> Res<Value> {
    let folder = Arc::clone(folder.inner());
    blocking(move || folder.set_folder(path).map_err(Into::into)).await
}

/// Lets the person pick the folder (Drive for desktop's "My Drive", or any synced folder).
#[tauri::command]
pub async fn folder_sync_pick(handle: AppHandle, folder: FolderState<'_>) -> Res<Value> {
    let folder = Arc::clone(folder.inner());
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Choose the folder to sync Chronus through");
        if let Some(start) =
            folder_sync::suggest().and_then(|s| std::path::Path::new(&s).parent().map(|p| p.to_path_buf()))
        {
            dialog = dialog.set_directory(start);
        }
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        match dialog.pick_folder() {
            Some(path) => folder.set_folder(Some(path.to_string_lossy().into_owned())).map_err(Into::into),
            None => Ok(folder.status()),
        }
    })
    .await
}

#[tauri::command]
pub async fn folder_sync_run(folder: FolderState<'_>, options: Option<Value>) -> Res<Value> {
    let options = options.unwrap_or(Value::Null);
    let (interactive, push_only, merge) = (
        jsjson::truthy(options.get("interactive")),
        jsjson::truthy(options.get("pushOnly")),
        jsjson::truthy(options.get("merge")),
    );
    let folder = Arc::clone(folder.inner());
    blocking(move || Ok(folder.sync(interactive, push_only, merge))).await
}

#[tauri::command]
pub async fn folder_sync_open_conflicts(folder: FolderState<'_>) -> Res<String> {
    let path = folder.conflicts_path.clone();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(platform::open_path(&path).err().unwrap_or_default())
}

// ---------- Sync health and encrypted copies (1.2) ----------

/// Settings › Sync and the sidebar: whether this computer's tracker has a copy off this PC,
/// through Google Drive or the sync folder, and when that was last confirmed.
#[tauri::command]
pub async fn sync_health(app: Shared<'_>, folder: FolderState<'_>) -> Res<Value> {
    let app = app.inner().clone();
    let folder = Arc::clone(folder.inner());
    blocking(move || {
        let local = lock_repo(&app.repo).current_hash()?;
        Ok(json!({
            "hasTracker": local.is_some(),
            "drive": app.drive().health(local.as_deref()),
            "folder": folder.health(local.as_deref()),
            "unsyncedSince": app.unsynced_since(),
        }))
    })
    .await
}

/// Below this, Chronus warns: saves, recovery points and Google Drive's own cache all need
/// room, and in December 2026 sync failed 42 times on a full disk without a word (I-01).
pub(crate) const LOW_DISK_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// Free space on the drive that holds the tracker, and whether that is too little.
#[tauri::command]
pub async fn disk_space(app: Shared<'_>) -> Res<Value> {
    static WAS_LOW: AtomicBool = AtomicBool::new(false);
    let app = app.inner().clone();
    blocking(move || {
        let free = platform::free_bytes(&app.data_dir);
        let low = free.is_some_and(|f| f < LOW_DISK_BYTES);
        if WAS_LOW.swap(low, Ordering::SeqCst) != low {
            let mb = free.unwrap_or(0) / (1024 * 1024);
            app.log(&format!("disk space: {mb} MB free{}", if low { ", low" } else { "" }));
        }
        Ok(json!({ "freeBytes": free, "low": low }))
    })
    .await
}

pub(crate) type CryptoState<'a> = tauri::State<'a, Arc<sync_crypto::SyncCrypto>>;

/// Lines waiting in the sync folder's inbox.txt (logging from a phone, 1.2.1).
#[tauri::command]
pub async fn inbox_read(folder: FolderState<'_>) -> Res<Value> {
    let folder = Arc::clone(folder.inner());
    blocking(move || Ok(folder.inbox_read())).await
}

/// Removes lines that were logged or discarded from inbox.txt.
#[tauri::command]
pub async fn inbox_remove(folder: FolderState<'_>, lines: Vec<String>) -> Res<usize> {
    let folder = Arc::clone(folder.inner());
    blocking(move || folder.inbox_remove(&lines).map_err(Into::into)).await
}

#[tauri::command]
pub async fn sync_encryption_status(crypto: CryptoState<'_>) -> Res<Value> {
    Ok(crypto.status())
}

/// Sets the sync passphrase (or with none, forgets it) and turns encryption on or off. A new
/// passphrase must open the copy already in the sync folder, if that one is sealed.
#[tauri::command]
pub async fn sync_encryption_set(
    crypto: CryptoState<'_>,
    folder: FolderState<'_>,
    passphrase: Option<String>,
    enabled: bool,
) -> Res<Value> {
    let (crypto, folder) = (Arc::clone(crypto.inner()), Arc::clone(folder.inner()));
    blocking(move || {
        let passphrase = passphrase.filter(|p| !p.is_empty());
        if let Some(candidate) = &passphrase {
            let trial = sync_crypto::SyncCrypto::disabled();
            trial.set(Some(candidate.clone()), false)?;
            folder.check_passphrase(&trial).map_err(|_| {
                "That passphrase doesn’t open the copy in your sync folder. Use the one you set on your other PC."
                    .to_string()
            })?;
        }
        crypto.set(passphrase, enabled).map_err(Into::into)
    })
    .await
}

// ---------- Active-app suggestions (Beta) ----------

#[tauri::command]
pub async fn drive_open_conflicts(app: Shared<'_>) -> Res<String> {
    let path = app.drive().conflicts_path.clone();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(platform::open_path(&path).err().unwrap_or_default())
}

pub(crate) struct DriveHost {
    pub(crate) handle: AppHandle,
    pub(crate) app: Arc<App>,
    pub(crate) remote: SyncRemote,
}

/// Where the other copy lives, so the conflict dialog names it correctly.
pub(crate) enum SyncRemote {
    GoogleDrive,
    Folder,
}

impl drive::Host for DriveHost {
    fn repository(&self) -> Arc<Mutex<Repository>> {
        self.app.repo.clone()
    }
    fn ask_conflict(&self, message: String, detail: String) -> usize {
        let window = main_window(&self.handle);
        let (title, use_remote) = match self.remote {
            SyncRemote::GoogleDrive => ("Google Drive sync", "Use Google Drive version"),
            SyncRemote::Folder => ("Folder sync", "Use sync folder version"),
        };
        platform::message_box(
            hwnd(window.as_ref()),
            Kind::Question,
            title,
            &message,
            &detail,
            &[use_remote, "Keep this computer’s version", "Decide later"],
            0,
            2,
        )
    }
    fn focus_window(&self) {
        if let Some(window) = main_window(&self.handle) {
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
            let _ = window.set_focus();
        }
    }
    fn advance_generation(&self) -> u64 {
        self.app.replaced(match self.remote {
            SyncRemote::GoogleDrive => ReplacedBy::GoogleDrive,
            SyncRemote::Folder => ReplacedBy::SyncFolder,
        })
    }
    fn on_applied(&self, generation: u64) {
        // The page names the source in its message (B-07).
        let source = match self.remote {
            SyncRemote::GoogleDrive => "drive",
            SyncRemote::Folder => "folder",
        };
        let _ = self.handle.emit("drive:applied", json!({ "generation": generation, "source": source }));
    }
    fn on_status(&self, status: Value) {
        let _ = self.handle.emit("drive:status", status);
    }
    fn log(&self, message: &str) {
        self.app.log(message);
    }
    fn on_synced(&self) {
        self.app.mark_synced();
    }
}
