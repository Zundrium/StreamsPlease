mod bencode;
mod episode;
mod files;
pub mod link;
pub(crate) mod magnet;
mod server;
mod session;
mod source;
mod streaming;

use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use librqbit::api::{Api, ApiAddTorrentResponse, TorrentIdOrHash};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::seeding::SeedingManager;

pub(crate) use magnet::{magnet_info_hash, validate_magnet, MAX_ROOM_MAGNET_BYTES};
#[cfg(test)]
pub(crate) use source::SourceTorrents;

pub struct TorrentState {
    api: Api,
    sources: source::SourceTorrents,
    stream_port: u16,
    download_dir: PathBuf,
    seeding: Arc<SeedingManager>,
}

impl TorrentState {
    pub fn stream_port(&self) -> u16 {
        self.stream_port
    }

    pub fn download_dir(&self) -> &Path {
        &self.download_dir
    }

    pub fn seeding(&self) -> &SeedingManager {
        &self.seeding
    }
}

fn piece_list(debug_bitfield: &str) -> Option<&str> {
    let (_, values) = debug_bitfield.rsplit_once('[')?;
    let (values, _) = values.rsplit_once(']')?;
    Some(values)
}

fn parse_have_pieces(debug_bitfield: &str) -> Vec<bool> {
    let Some(values) = piece_list(debug_bitfield) else {
        return Vec::new();
    };
    values
        .split(',')
        .filter_map(|value| match value.trim() {
            "0" => Some(false),
            "1" => Some(true),
            _ => None,
        })
        .collect()
}

#[tauri::command]
pub async fn provider_pack_episodes(
    state: State<'_, TorrentState>,
    provider: String,
    torrent_id: String,
    info_hash: String,
) -> Result<Vec<u32>, String> {
    let hash = crate::seeding::normalize_info_hash(&info_hash)
        .ok_or_else(|| "Invalid torrent hash.".to_string())?;
    let source = state.sources.providers.torrent(&provider, &torrent_id)?;
    let torrent = state.sources.get(&source, &hash).await?;
    tokio::task::spawn_blocking(move || episode::pack_episodes(&torrent.files))
        .await
        .map_err(|_| "Unable to inspect the episode list.".to_string())?
}

#[tauri::command]
pub async fn add_magnet(
    state: State<'_, TorrentState>,
    magnet: String,
    episode: Option<String>,
) -> Result<Value, String> {
    validate_magnet(&magnet)?;
    if let Some(number) = episode.as_deref() {
        episode::validate_episode(number)?;
    }
    let info_hash = magnet_info_hash(magnet.trim())?;
    let response = state
        .open_stream(magnet.trim(), &info_hash, episode.as_deref())
        .await?;
    serde_json::to_value(response).map_err(|error| error.to_string())
}

impl TorrentState {
    async fn open_stream(
        &self,
        magnet: &str,
        hash: &str,
        episode: Option<&str>,
    ) -> Result<ApiAddTorrentResponse, String> {
        self.seeding.begin_stream(hash).await;
        let start = streaming::start_streaming_torrent;
        let result = start(&self.api, &self.sources, magnet, hash, episode).await;
        match &result {
            Ok(response) => self.register_stream(hash, response).await,
            Err(_) => self.seeding.stream_failed(hash).await,
        }
        result
    }

    async fn register_stream(&self, hash: &str, response: &ApiAddTorrentResponse) {
        self.seeding
            .stream_started(hash, response.details.name.clone())
            .await;
        let seeding = Arc::clone(&self.seeding);
        tauri::async_runtime::spawn(async move { seeding.reconcile().await });
    }
}

#[tauri::command]
pub async fn torrent_status(state: State<'_, TorrentState>, id: usize) -> Result<Value, String> {
    let id = TorrentIdOrHash::Id(id);
    let response = state
        .api
        .api_stats_v1(id)
        .map_err(|error| error.to_string())?;
    let mut value = serde_json::to_value(response).map_err(|error| error.to_string())?;
    if let Ok(debug_bitfield) = state.api.api_dump_haves(id) {
        include_pieces(&mut value, parse_have_pieces(&debug_bitfield))?;
    }
    Ok(value)
}

fn include_pieces(stats: &mut Value, pieces: Vec<bool>) -> Result<(), String> {
    if !pieces.is_empty() {
        stats
            .as_object_mut()
            .ok_or_else(|| "Torrent stats did not serialize to an object.".to_string())?
            .insert("pieces".to_string(), Value::from(pieces));
    }
    Ok(())
}

#[tauri::command]
pub async fn stream_url(
    state: State<'_, TorrentState>,
    id: usize,
    file_id: usize,
) -> Result<String, String> {
    server::stream_url(&state.api, state.stream_port, id, file_id)
}

#[tauri::command]
pub async fn release_torrent(state: State<'_, TorrentState>, id: usize) -> Result<(), String> {
    state.seeding.release(id).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferSpeeds {
    download_mbps: f64,
    upload_mbps: f64,
}

#[tauri::command]
pub fn transfer_speeds(state: State<'_, TorrentState>) -> TransferSpeeds {
    let stats = state.api.session().stats_snapshot();
    TransferSpeeds {
        download_mbps: stats.download_speed.mbps,
        upload_mbps: stats.upload_speed.mbps,
    }
}

#[cfg(test)]
mod tests;
