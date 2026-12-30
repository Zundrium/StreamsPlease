use std::time::Duration;

use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

use super::{
    fetch_releases, GithubRelease, UpdateCheckResult, UpdateDownloadEvent, UpdateState,
    GITHUB_API_VERSION,
};

fn latest_manifest_url(releases: Vec<GithubRelease>) -> Option<String> {
    releases
        .into_iter()
        .filter(|release| !release.draft)
        .flat_map(|release| release.assets)
        .find(|asset| asset.name == "latest.json")
        .map(|asset| asset.url)
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateCheckResult, String> {
    if cfg!(debug_assertions) {
        return Ok(UpdateCheckResult::NotConfigured);
    }
    let releases = fetch_releases(&state.client).await?;
    let update = match latest_manifest_url(releases) {
        Some(url) => check_manifest(&app, &url).await?,
        None => None,
    };
    state.remember(update, describe)
}

fn describe(update: &Update) -> UpdateCheckResult {
    UpdateCheckResult::Available {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone(),
    }
}

async fn check_manifest(app: &AppHandle, url: &str) -> Result<Option<Update>, String> {
    let endpoint = url
        .parse()
        .map_err(|error| format!("GitHub returned an invalid update URL: {error}"))?;
    let updater = manifest_updater(app, endpoint).map_err(|error| error.to_string())?;
    updater.check().await.map_err(|error| error.to_string())
}

fn manifest_updater(
    app: &AppHandle,
    endpoint: reqwest::Url,
) -> tauri_plugin_updater::Result<Updater> {
    app.updater_builder()
        .endpoints(vec![endpoint])?
        .header("Accept", "application/octet-stream")?
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)?
        .timeout(Duration::from_secs(30))
        .build()
}

#[tauri::command]
pub async fn install_update(
    state: State<'_, UpdateState>,
    on_event: Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let update = state.take_pending()?;
    let progress = report_progress(on_event.clone());
    let finished = move || {
        let _ = on_event.send(UpdateDownloadEvent::Finished);
    };
    update
        .download_and_install(progress, finished)
        .await
        .map_err(|error| format!("The update could not be installed: {error}"))
}

fn report_progress(channel: Channel<UpdateDownloadEvent>) -> impl FnMut(usize, Option<u64>) {
    let mut started = false;
    move |chunk_length, content_length| {
        if !started {
            let _ = channel.send(UpdateDownloadEvent::Started { content_length });
            started = true;
        }
        let _ = channel.send(UpdateDownloadEvent::Progress { chunk_length });
    }
}

#[cfg(test)]
mod tests;
