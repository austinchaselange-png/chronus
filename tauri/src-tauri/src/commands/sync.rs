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
        self.app.generation.fetch_add(1, Ordering::SeqCst) + 1
    }
    fn on_applied(&self, generation: u64) {
        let _ = self.handle.emit("drive:applied", json!({ "generation": generation }));
    }
    fn on_status(&self, status: Value) {
        let _ = self.handle.emit("drive:status", status);
    }
    fn log(&self, message: &str) {
        self.app.log(message);
    }
}
