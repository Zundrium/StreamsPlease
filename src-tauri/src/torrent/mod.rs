mod bencode;
mod engine;
mod episode;
mod files;
pub mod link;
mod lookup;
pub(crate) mod magnet;
mod server;
mod session;
mod source;
mod status;
mod streaming;

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use librqbit::api::{ApiAddTorrentResponse, TorrentIdOrHash};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::seeding::SeedingManager;

pub(crate) use bencode::map_trackers;
pub(crate) use engine::EngineSlot;
use lookup::{Lookup, OpenError};
pub(crate) use magnet::{magnet_info_hash, validate_magnet, MAX_ROOM_MAGNET_BYTES};
#[cfg(test)]
pub(crate) use source::SourceTorrents;
use status::{PieceCache, StreamStatus};

const SWITCHING: &str =
    "The VPN connection changed while this episode was loading. Try again in a moment.";

pub struct TorrentState {
    engine: Arc<EngineSlot>,
    sources: source::SourceTorrents,
    cancelled: tokio::sync::watch::Sender<Option<u32>>,
    pieces: PieceCache,
    server: Mutex<server::StreamServer>,
    switching: tokio::sync::Mutex<()>,
    cache_dir: PathBuf,
    download_dir: PathBuf,
    seeding: Arc<SeedingManager>,
}

impl TorrentState {
    pub fn stream_port(&self) -> u16 {
        self.server().port
    }

    fn server(&self) -> MutexGuard<'_, server::StreamServer> {
        self.server.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn download_dir(&self) -> &Path {
        &self.download_dir
    }

    pub fn seeding(&self) -> &SeedingManager {
        &self.seeding
    }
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
    request_id: Option<u32>,
) -> Result<Value, String> {
    validate_magnet(&magnet)?;
    if let Some(number) = episode.as_deref() {
        episode::validate_episode(number)?;
    }
    let info_hash = magnet_info_hash(magnet.trim())?;
    let response = state.open_stream(magnet.trim(), &info_hash, episode.as_deref(), request_id);
    serialize_opening(response.await, request_id.is_some())
}

type Opened = Result<ApiAddTorrentResponse, OpenError>;

fn serialize_opening(result: Opened, retry: bool) -> Result<Value, String> {
    match result {
        Ok(response) => serde_json::to_value(response).map_err(|error| error.to_string()),
        Err(OpenError::Timeout(_)) if retry => Ok(Value::Null),
        Err(error) => Err(error.message()),
    }
}

#[tauri::command]
pub fn cancel_magnet(state: State<'_, TorrentState>, request_id: u32) {
    state.cancelled.send_replace(Some(request_id));
}

impl TorrentState {
    fn playback_engine<'a>(
        &'a self,
        current: &'a engine::TorrentEngine,
        request_id: Option<u32>,
    ) -> streaming::Engine<'a> {
        streaming::Engine {
            api: &current.api,
            seeding: &self.seeding,
            sources: &self.sources,
            tunnelled: current.tunnelled,
            lookup: Lookup::new(request_id, &self.cancelled),
        }
    }

    async fn start_stream(
        &self,
        magnet: &str,
        hash: &str,
        episode: Option<&str>,
        request_id: Option<u32>,
    ) -> Opened {
        let current = self.engine.get();
        let engine = self.playback_engine(&current, request_id);
        tokio::select! {
            biased;
            () = current.stopped() => Err(OpenError::Failed(SWITCHING.into())),
            result = engine.start(magnet, hash, episode) => result,
        }
    }

    async fn open_stream(
        &self,
        magnet: &str,
        hash: &str,
        episode: Option<&str>,
        request_id: Option<u32>,
    ) -> Opened {
        self.seeding.begin_stream(hash).await;
        let result = self.start_stream(magnet, hash, episode, request_id).await;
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
pub async fn torrent_status(
    state: State<'_, TorrentState>,
    id: usize,
    file_id: usize,
) -> Result<StreamStatus, String> {
    StreamStatus::read(
        &state.engine.api(),
        &state.pieces,
        TorrentIdOrHash::Id(id),
        file_id,
    )
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn stream_url(
    state: State<'_, TorrentState>,
    id: usize,
    file_id: usize,
) -> Result<String, String> {
    server::stream_url(&state.engine.api(), state.stream_port(), id, file_id)
}

#[tauri::command]
pub async fn release_torrent(state: State<'_, TorrentState>, id: usize) -> Result<(), String> {
    state.seeding.release(id).await
}

#[tauri::command]
pub async fn reconnect_torrent(state: State<'_, TorrentState>, id: usize) -> Result<(), String> {
    state.seeding.reconnect(id).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferSpeeds {
    download_mbps: f64,
    upload_mbps: f64,
}

#[tauri::command]
pub fn transfer_speeds(state: State<'_, TorrentState>) -> TransferSpeeds {
    let stats = state.engine.api().session().stats_snapshot();
    TransferSpeeds {
        download_mbps: stats.download_speed.mbps,
        upload_mbps: stats.upload_speed.mbps,
    }
}

#[cfg(test)]
mod tests;
