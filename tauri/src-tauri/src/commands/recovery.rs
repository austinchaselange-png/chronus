//! Recovery points: list, create, restore, protect, compare, export and clean up.

use crate::*;

#[tauri::command]
pub async fn recovery_list(app: Shared<'_>) -> Res<Vec<Value>> {
    let repo = app.repo.clone();
    // Settings shows the newest 25; only those are verified when the list opens.
    blocking(move || Ok(repo.lock().unwrap().list_revisions(25))).await
}

#[tauri::command]
pub async fn recovery_create(app: Shared<'_>, payload: Option<Value>) -> Res<Option<Value>> {
    let repo = app.repo.clone();
    blocking(move || {
        let mut repo = repo.lock().unwrap();
        if !repo.exists() {
            let initial = match payload.filter(|p| !p.is_null()) {
                Some(p) => p,
                None => initial_payload()?,
            };
            let initial = CheckedTracker::check(initial)?;
            repo.save(&initial, SaveOptions { reason: "manual-initial-checkpoint", protected_snapshot: true })?;
        }
        repo.create_snapshot("manual", true).map_err(Into::into)
    })
    .await
}

/// Keeps edits the page couldn't save (e.g. made while Drive replaced the
/// tracker) as a protected recovery point. The stored tracker is not changed.
#[tauri::command]
pub async fn recovery_keep_unsaved(app: Shared<'_>, payload: Value) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let payload = with_stored_history(&repo, payload)?;
        let validation = validate_payload(&payload);
        if !validation.valid {
            return Err(format!("Those edits can't be kept: {}", validation.errors.join(" ")).into());
        }
        repo.lock().unwrap().snapshot_payload(&payload, "unsaved-edit-during-sync").map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn recovery_restore(app: Shared<'_>, revision_id: String) -> Res<Value> {
    let app = app.inner().clone();
    blocking(move || {
        let mut repo = app.repo.lock().unwrap();
        // The whole restored tracker goes to the page, older days included.
        let mut restored = repo.restore(&revision_id)?;
        // A restore replaces the tracker too: saves queued against the old data are refused.
        // The page adopts the new generation with the restored payload, so its next edit saves.
        let generation = app.generation.fetch_add(1, Ordering::SeqCst) + 1;
        restored["generation"] = json!(generation);
        Ok(restored)
    })
    .await
}

/// Settings › Backups: how many recovery points there are and their total size.
#[tauri::command]
pub async fn recovery_stats(app: Shared<'_>) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let (count, bytes) = repo.lock().unwrap().backup_stats();
        Ok(json!({ "count": count, "bytes": bytes }))
    })
    .await
}

/// Settings › Backups › Clean Up Now: prunes everything the retention rules allow.
#[tauri::command]
pub async fn recovery_cleanup(app: Shared<'_>) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let mut repo = repo.lock().unwrap();
        let removed = repo.clean_up(now);
        let (count, bytes) = repo.backup_stats();
        Ok(json!({ "removed": removed, "count": count, "bytes": bytes }))
    })
    .await
}

#[tauri::command]
pub async fn recovery_protect(app: Shared<'_>, revision_id: String, is_protected: bool) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || repo.lock().unwrap().set_protected(&revision_id, is_protected).map_err(Into::into)).await
}

#[tauri::command]
pub async fn recovery_export_revision(handle: AppHandle, app: Shared<'_>, revision_id: String) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Export recovery point")
            .set_file_name(format!("chronus-recovery-{}.json", today_local()))
            .add_filter("Chronus tracker backup", &["json"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(json!({ "canceled": true })) };
        repo.lock().unwrap().export_revision(&revision_id, &path)?;
        Ok(json!({ "canceled": false, "filePath": path.to_string_lossy() }))
    })
    .await
}

#[tauri::command]
pub async fn recovery_open_folder(app: Shared<'_>) -> Res<String> {
    let path = app.backups_path();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    // shell.openPath resolves to "" on success or an error message.
    Ok(platform::open_path(&path).err().unwrap_or_default())
}

#[tauri::command]
pub async fn recovery_data_path(app: Shared<'_>) -> Res<String> {
    Ok(app.store_path().to_string_lossy().into_owned())
}

/// Compares a recovery point with the tracker now (or with another recovery point).
#[tauri::command]
pub async fn recovery_compare(app: Shared<'_>, revision_id: String, against: Option<String>) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let mut repo = repo.lock().unwrap();
        let (_, revision) = repo.resolve_revision(&revision_id)?;
        let other = match against.filter(|a| !a.is_empty()) {
            Some(id) => repo.resolve_revision(&id)?.1.payload,
            None => repo.load()?.ok_or("There is no saved tracker to compare with.")?,
        };
        Ok(integrity::describe_changes(&revision.payload, &other))
    })
    .await
}
