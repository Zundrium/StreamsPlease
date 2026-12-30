use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{Manager, State};

use crate::torrent::TorrentState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    app_version: String,
    engine: &'static str,
    engine_version: &'static str,
    stream_port: u16,
    download_dir: String,
    mpv_available: bool,
    mpv_version: Option<String>,
    trailer_available: bool,
    trailer_runtime_version: Option<String>,
}

fn runtime_search_dirs(app: Option<&tauri::AppHandle>) -> Vec<PathBuf> {
    let resources = app.and_then(|app| app.path().resource_dir().ok());
    let executable = std::env::current_exe().ok();
    let executable_dir = executable.as_deref().and_then(Path::parent);
    let source = cfg!(debug_assertions).then(|| Path::new(env!("CARGO_MANIFEST_DIR")));
    [resources.as_deref(), executable_dir, source]
        .into_iter()
        .flatten()
        .map(|dir| dir.join("lib"))
        .collect()
}

#[cfg(target_os = "android")]
fn libmpv_available(_: &tauri::AppHandle) -> bool {
    true
}

#[cfg(desktop)]
fn libmpv_available(app: &tauri::AppHandle) -> bool {
    runtime_search_dirs(Some(app))
        .iter()
        .any(|dir| has_libmpv(dir))
}

#[cfg(desktop)]
fn has_libmpv(directory: &Path) -> bool {
    if cfg!(target_os = "windows") {
        directory.join("libmpv-wrapper.dll").is_file() && directory.join("libmpv-2.dll").is_file()
    } else if cfg!(target_os = "macos") {
        directory.join("libmpv-wrapper.dylib").is_file()
    } else if cfg!(target_os = "linux") {
        directory.join("libmpv-wrapper.so").is_file()
    } else {
        false
    }
}

fn trailer_runtime_dir(app: Option<&tauri::AppHandle>) -> Option<PathBuf> {
    runtime_search_dirs(app).into_iter().find(|directory| {
        #[cfg(target_os = "windows")]
        return directory.join("yt-dlp.exe").is_file() && directory.join("deno.exe").is_file();

        #[cfg(not(target_os = "windows"))]
        return directory.join("yt-dlp").is_file() && directory.join("deno").is_file();
    })
}

#[cfg(desktop)]
pub fn configure_bundled_media_tools() {
    let Some(directory) = trailer_runtime_dir(None) else {
        return;
    };
    let mut paths = vec![directory];
    if let Some(current_path) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&current_path));
    }
    if let Ok(path) = std::env::join_paths(paths) {
        std::env::set_var("PATH", path);
    }
}

#[tauri::command]
pub async fn runtime_info(
    app: tauri::AppHandle,
    state: State<'_, TorrentState>,
) -> Result<RuntimeInfo, String> {
    let app_version = app.package_info().version.to_string();
    let tools = tauri::async_runtime::spawn_blocking(move || MediaTools::detect(&app))
        .await
        .map_err(|error| format!("The bundled runtimes could not be inspected: {error}"))?;
    Ok(RuntimeInfo::new(app_version, &state, tools))
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn is_television(app: tauri::AppHandle) -> Result<bool, String> {
    tauri_plugin_streamsplease_mobile::send(&app, "television", serde_json::json!({})).await
}

struct MediaTools {
    mpv: bool,
    trailer: bool,
}

impl MediaTools {
    fn detect(app: &tauri::AppHandle) -> Self {
        Self {
            mpv: libmpv_available(app),
            trailer: trailer_runtime_dir(Some(app)).is_some(),
        }
    }
}

impl RuntimeInfo {
    fn new(app_version: String, state: &TorrentState, tools: MediaTools) -> Self {
        Self {
            app_version,
            engine: "librqbit",
            engine_version: librqbit::version(),
            stream_port: state.stream_port(),
            download_dir: state.download_dir().to_string_lossy().into_owned(),
            mpv_available: tools.mpv,
            mpv_version: tools.mpv.then(|| "libmpv (in-process)".to_string()),
            trailer_available: tools.trailer,
            trailer_runtime_version: tools
                .trailer
                .then(|| "yt-dlp 2026.08.19 + Deno 2.9.3".to_string()),
        }
    }
}

#[cfg(test)]
mod tests;
