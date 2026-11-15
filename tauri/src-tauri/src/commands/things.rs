//! The optional Things panel.

use crate::*;

pub(crate) type ThingsState<'a> = tauri::State<'a, Arc<things::Things>>;

pub(crate) async fn things_blocking<T: Send + 'static>(
    t: &ThingsState<'_>,
    f: impl FnOnce(&things::Things) -> things::Res<T> + Send + 'static,
) -> things::Res<T> {
    let t = Arc::clone(t.inner());
    tauri::async_runtime::spawn_blocking(move || f(&t))
        .await
        .unwrap_or_else(|e| Err(json!({ "code": "storage", "message": format!("internal error: {e}") })))
}

#[tauri::command]
pub async fn things_status(t: ThingsState<'_>) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, |t| Ok(t.status())).await
}

#[tauri::command]
pub async fn things_connect(t: ThingsState<'_>, email: String, password: String) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, move |t| t.connect(email, password)).await
}

#[tauri::command]
pub async fn things_connect_from_things3(t: ThingsState<'_>) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, |t| t.connect_from_things3()).await
}

#[tauri::command]
pub async fn things_disconnect(t: ThingsState<'_>) -> things::Res<things::ThingsStatus> {
    things_blocking(&t, |t| t.disconnect()).await
}

#[tauri::command]
pub async fn things_view(t: ThingsState<'_>) -> things::Res<things::ThingsView> {
    things_blocking(&t, |t| Ok(t.view())).await
}

#[tauri::command]
pub async fn things_refresh(t: ThingsState<'_>) -> things::Res<things::ThingsView> {
    things_blocking(&t, |t| t.refresh()).await
}

#[tauri::command]
pub async fn things_set_done(
    t: ThingsState<'_>,
    id: String,
    done: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_done(id, done, base_rev)).await
}

#[tauri::command]
pub async fn things_set_checklist(
    t: ThingsState<'_>,
    id: String,
    done: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_checklist(id, done, base_rev)).await
}

#[tauri::command]
pub async fn things_schedule(
    t: ThingsState<'_>,
    id: String,
    when: String,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.schedule(id, when, base_rev)).await
}

#[tauri::command]
pub async fn things_create(
    t: ThingsState<'_>,
    title: String,
    evening: bool,
    when: Option<String>,
    notes: Option<String>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.create(title, evening, when, notes)).await
}

/// `deadline`: left out keeps it, null clears it, "YYYY-MM-DD" sets it.
#[tauri::command]
pub async fn things_update(
    t: ThingsState<'_>,
    id: String,
    base_rev: Option<u64>,
    title: Option<String>,
    notes: Option<String>,
    deadline: Option<Value>,
) -> things::Res<things::ThingsView> {
    let deadline = deadline.map(|d| d.as_str().map(str::to_string));
    things_blocking(&t, move |t| t.update(id, base_rev, title, notes, deadline)).await
}

#[tauri::command]
pub async fn things_set_trashed(
    t: ThingsState<'_>,
    id: String,
    trashed: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_trashed(id, trashed, base_rev)).await
}

#[tauri::command]
pub async fn things_set_canceled(
    t: ThingsState<'_>,
    id: String,
    canceled: bool,
    base_rev: Option<u64>,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.set_canceled(id, canceled, base_rev)).await
}

#[tauri::command]
pub async fn things_add_checklist(
    t: ThingsState<'_>,
    task_id: String,
    title: String,
) -> things::Res<things::ThingsView> {
    things_blocking(&t, move |t| t.add_checklist(task_id, title)).await
}

#[tauri::command]
pub async fn things_open(id: String) -> Res<()> {
    platform::open_things(&id).map_err(Into::into)
}
