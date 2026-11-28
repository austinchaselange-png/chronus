//! Files the person picks: export and import of the tracker, CSV and text, PNG images.

use crate::*;

/// Today's date where the person is, for export file names.
pub(crate) fn today_local() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

#[tauri::command]
pub async fn app_open_data_folder(app: Shared<'_>) -> Res<String> {
    Ok(platform::open_path(&app.data_dir).err().unwrap_or_default())
}

#[tauri::command]
pub async fn file_export(handle: AppHandle, app: Shared<'_>, payload: Value) -> Res<Value> {
    let repo = app.repo.clone();
    blocking(move || {
        let payload = with_stored_history(&repo, payload)?;
        let validation = validate_payload(&payload);
        if !validation.valid {
            return Err(format!("Cannot export invalid tracker data: {}", validation.errors.join(" ")).into());
        }
        let mut dialog = rfd::FileDialog::new()
            .set_title("Export time tracker backup")
            .set_file_name(format!("time-tracker-{}.json", today_local()))
            .add_filter("Time Tracker backup", &["json"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(json!({ "canceled": true })) };
        integrity::atomic_write_verified_pretty(&path, &payload)?;
        Ok(json!({ "canceled": false, "filePath": path.to_string_lossy() }))
    })
    .await
}

#[tauri::command]
pub async fn file_import(handle: AppHandle) -> Res<Value> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Restore time tracker backup").add_filter("Time Tracker backup", &["json"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.pick_file() else { return Ok(json!({ "canceled": true })) };
        let imported = integrity::parse_file(&path)?;
        Ok(json!({ "canceled": false, "filePath": path.to_string_lossy(), "payload": imported.payload, "validation": imported.validation }))
    })
    .await
}

/// Weekly Review › Export PNG: asks where to save the image the page drew.
#[tauri::command]
pub async fn save_png(handle: AppHandle, name: String, data: String) -> Res<bool> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    if bytes.len() > 20_000_000 || !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err("That isn't a PNG image.".into());
    }
    let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).take(80).collect();
    blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Save weekly review")
            .set_file_name(&name)
            .add_filter("PNG image", &["png"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(false) };
        integrity::write_file_atomic(&path, &bytes)?;
        Ok(true)
    })
    .await
}

/// Save text (CSV export, phone summary) where the user picks. Only csv/html/txt.
#[tauri::command]
pub async fn save_text(handle: AppHandle, name: String, kind: String, text: String) -> Res<bool> {
    let ext = match kind.as_str() {
        "csv" => "csv",
        "html" => "html",
        _ => "txt",
    };
    if text.len() > 50_000_000 {
        return Err("That's too large to save.".into());
    }
    let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).take(80).collect();
    blocking(move || {
        let label = match ext {
            "csv" => "CSV spreadsheet",
            "html" => "Web page",
            _ => "Text",
        };
        let mut dialog = rfd::FileDialog::new().set_title("Save").set_file_name(&name).add_filter(label, &[ext]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.save_file() else { return Ok(false) };
        integrity::write_file_atomic(&path, text.as_bytes())?;
        Ok(true)
    })
    .await
}

/// Pick a CSV file and return its text (read-only).
#[tauri::command]
pub async fn open_text(handle: AppHandle) -> Res<Option<String>> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Import CSV").add_filter("CSV spreadsheet", &["csv"]);
        if let Some(window) = main_window(&handle) {
            dialog = dialog.set_parent(&window);
        }
        let Some(path) = dialog.pick_file() else { return Ok(None) };
        let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.len() > 50_000_000 {
            return Err("That file is too large.".into());
        }
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        Ok(Some(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string()))
    })
    .await
}
