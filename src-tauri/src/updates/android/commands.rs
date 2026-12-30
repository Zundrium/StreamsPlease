use std::path::PathBuf;

use tauri::{ipc::Channel, AppHandle, Manager, State};

use super::{apk_architecture, download::download, newest_update, AndroidUpdate, ReleaseVersion};
use crate::updates::{fetch_releases, UpdateCheckResult, UpdateDownloadEvent, UpdateState};

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateCheckResult, String> {
    if cfg!(debug_assertions) {
        return Ok(UpdateCheckResult::NotConfigured);
    }
    let architecture = apk_architecture(std::env::consts::ARCH)
        .ok_or_else(|| "This device has no matching update package.".to_string())?;
    let current = current_version(&app);
    let update = newest_update(fetch_releases(&state.client).await?, current, architecture);
    state.remember(update, |update| describe(&app, update))
}

fn current_version(app: &AppHandle) -> ReleaseVersion {
    let version = &app.package_info().version;
    (
        version.major,
        version.minor,
        version.patch,
        version.pre.is_empty(),
    )
}

fn describe(app: &AppHandle, update: &AndroidUpdate) -> UpdateCheckResult {
    UpdateCheckResult::Available {
        version: update.version.clone(),
        current_version: app.package_info().version.to_string(),
        notes: update.notes.clone(),
    }
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
    on_event: Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let update = state.take_pending()?;
    let path = apk_path(&app)?;
    download(&state.client, &update, &path, &on_event).await?;
    let _ = on_event.send(UpdateDownloadEvent::Finished);
    let args = serde_json::json!({"path": path, "sha256": update.sha256});
    tauri_plugin_streamsplease_mobile::send(&app, "installUpdate", args).await
}

fn apk_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("update.apk"))
        .map_err(|error| format!("The update folder is unavailable: {error}"))
}
