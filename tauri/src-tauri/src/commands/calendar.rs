//! Google Calendar (read-only side panel).

use crate::*;

pub(crate) type CalState<'a> = tauri::State<'a, Arc<gcal::GCal>>;

pub(crate) async fn cal_blocking<T: Send + 'static>(
    c: &CalState<'_>,
    f: impl FnOnce(&gcal::GCal) -> gcal::Res<T> + Send + 'static,
) -> gcal::Res<T> {
    let c = Arc::clone(c.inner());
    tauri::async_runtime::spawn_blocking(move || f(&c))
        .await
        .unwrap_or_else(|e| Err(json!({ "code": "storage", "message": format!("internal error: {e}") })))
}

#[tauri::command]
pub async fn gcal_status(cal: CalState<'_>) -> gcal::Res<gcal::CalStatus> {
    cal_blocking(&cal, |c| Ok(c.status())).await
}

#[tauri::command]
pub async fn gcal_set_client(
    cal: CalState<'_>,
    client_id: String,
    client_secret: String,
) -> gcal::Res<gcal::CalStatus> {
    cal_blocking(&cal, move |c| c.set_client(client_id, client_secret)).await
}

#[tauri::command]
pub async fn gcal_connect(handle: AppHandle, cal: CalState<'_>) -> gcal::Res<gcal::CalStatus> {
    let result = cal_blocking(&cal, |c| c.connect()).await;
    if let Some(window) = main_window(&handle) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    result
}

#[tauri::command]
pub async fn gcal_disconnect(cal: CalState<'_>) -> gcal::Res<gcal::CalStatus> {
    cal_blocking(&cal, |c| c.disconnect()).await
}

#[tauri::command]
pub async fn gcal_calendars(cal: CalState<'_>) -> gcal::Res<Vec<gcal::CalendarInfo>> {
    cal_blocking(&cal, |c| c.calendars()).await
}

#[tauri::command]
pub async fn gcal_set_visible(cal: CalState<'_>, id: String, visible: bool) -> gcal::Res<Vec<gcal::CalendarInfo>> {
    cal_blocking(&cal, move |c| c.set_visible(id, visible)).await
}

#[tauri::command]
pub async fn gcal_events(cal: CalState<'_>, time_min: String, time_max: String) -> gcal::Res<gcal::EventsResult> {
    cal_blocking(&cal, move |c| c.events(time_min, time_max)).await
}

// ---------- Things side panel (Today / Upcoming, check-off only) ----------
