use std::sync::Arc;

use tauri::{AppHandle, Manager, State};

mod config;
mod dns;
mod draft;
mod proxy;
mod store;
mod trackers;
mod tunnel;

use crate::torrent::TorrentState;
pub(crate) use config::VpnFile;
#[cfg(desktop)]
use config::MAX_DOCUMENT_BYTES;
use draft::VpnDraft;
pub(crate) use store::{VpnOffer, VpnState, VpnStatus};
pub(crate) use trackers::{route_magnet, route_saved, route_torrent};

pub(crate) fn start(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let path = app.path().app_local_data_dir()?.join("vpn-v1.bin");
    let load = std::thread::spawn(move || VpnState::load(path));
    let state = load.join().map_err(|_| "loading the VPN configuration")?;
    app.manage(Arc::new(state));
    Ok(())
}

async fn change(
    app: &AppHandle,
    task: impl FnOnce(&VpnState) -> Result<VpnStatus, String> + Send + 'static,
) -> Result<VpnStatus, String> {
    let state = app.state::<Arc<VpnState>>().inner().clone();
    let saving = state.clone();
    tauri::async_runtime::spawn_blocking(move || task(&saving))
        .await
        .map_err(|_| "The VPN configuration could not be saved.".to_string())??;
    app.state::<TorrentState>().apply_vpn(&state).await?;
    Ok(state.status())
}

pub(crate) async fn set_file(app: &AppHandle, file: VpnFile) -> Result<VpnStatus, String> {
    change(app, move |state| state.set(file)).await
}

#[tauri::command]
pub fn vpn_status(state: State<'_, Arc<VpnState>>) -> VpnStatus {
    state.status()
}

#[tauri::command]
pub async fn vpn_set(app: AppHandle, draft: VpnDraft) -> Result<VpnStatus, String> {
    set_file(&app, draft.file()?).await
}

#[tauri::command]
pub async fn vpn_choose(app: AppHandle) -> Result<Option<VpnDraft>, String> {
    let file = choose(app).await?;
    file.map(|file| VpnDraft::read(&file)).transpose()
}

#[tauri::command]
pub async fn vpn_enable(app: AppHandle, enabled: bool) -> Result<VpnStatus, String> {
    change(&app, move |state| state.enable(enabled)).await
}

#[tauri::command]
pub async fn vpn_remove(app: AppHandle) -> Result<VpnStatus, String> {
    change(&app, VpnState::remove).await
}

#[cfg(desktop)]
fn pick(app: &AppHandle) -> Result<Option<VpnFile>, String> {
    use crate::library_file::{pick_file, read_source};
    let title = "Choose a WireGuard configuration";
    let Some(path) = pick_file(app, title, "WireGuard", "conf")? else {
        return Ok(None);
    };
    let document = read_source(&path, MAX_DOCUMENT_BYTES, "WireGuard configuration")?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    Ok(Some(VpnFile::new(&name, document)))
}

#[cfg(desktop)]
async fn choose(app: AppHandle) -> Result<Option<VpnFile>, String> {
    tauri::async_runtime::spawn_blocking(move || pick(&app))
        .await
        .map_err(|_| "The file could not be opened.".to_string())?
}

#[cfg(target_os = "android")]
async fn choose(app: AppHandle) -> Result<Option<VpnFile>, String> {
    let args = serde_json::json!({});
    let file: Option<VpnFile> =
        tauri_plugin_streamsplease_mobile::send(&app, "chooseVpn", args).await?;
    Ok(file.map(|file| VpnFile::new(&file.name, file.document)))
}

#[cfg(test)]
pub(crate) mod tests;
