mod episode;
mod nyaa;

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use librqbit::{
    api::{Api, ApiAddTorrentResponse, TorrentIdOrHash},
    dht::PersistentDhtConfig,
    http_api::{HttpApi, HttpApiOptions},
    AddTorrent, AddTorrentOptions, AddTorrentResponse, Magnet, Session, SessionOptions,
    SessionPersistenceConfig,
};
use serde::Serialize;
use tauri::{Manager, State};
use tokio::net::TcpListener;

use crate::seeding::{prepare_session_directory, purge_orphaned_media, SeedingManager};

const MAX_MAGNET_LENGTH: usize = 32_768;
const STREAMABLE_FILES_PATTERN: &str =
    r"(?i)\.(mkv|mk3d|mp4|m4v|mov|webm|avi|ts|m2ts|srt|vtt|ass|ssa)$";

pub struct TorrentState {
    api: Api,
    nyaa: nyaa::NyaaTorrents,
    stream_port: u16,
    download_dir: PathBuf,
    seeding: Arc<SeedingManager>,
}

fn session_options(session_dir: &Path, dht_file: &Path) -> SessionOptions {
    SessionOptions {
        fastresume: true,
        persistence: Some(SessionPersistenceConfig::Json {
            folder: Some(session_dir.to_path_buf()),
        }),
        dht_config: Some(PersistentDhtConfig {
            config_filename: Some(dht_file.to_path_buf()),
            ..Default::default()
        }),
        ..Default::default()
    }
}

async fn start_session(
    download_dir: &Path,
    session_dir: &Path,
    dht_file: &Path,
) -> Result<Arc<Session>, String> {
    prepare_session_directory(session_dir, download_dir);
    let open = || {
        Session::new_with_opts(
            download_dir.to_path_buf(),
            session_options(session_dir, dht_file),
        )
    };
    let mut result = open().await;
    for (saved_state, path) in [("DHT state", dht_file), ("torrent session", session_dir)] {
        let Err(error) = &result else { break };
        eprintln!("resetting the saved {saved_state} after a startup failure: {error:#}");
        remove_saved_state(path);
        result = open().await;
    }
    result.map_err(|error| format!("{error:#}"))
}

fn remove_saved_state(path: &Path) {
    let removed = if path.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    };
    if let Err(error) = removed {
        if error.kind() != std::io::ErrorKind::NotFound {
            eprintln!("could not reset {}: {error}", path.display());
        }
    }
}

pub(crate) fn magnet_info_hash(magnet: &str) -> Result<String, String> {
    if reqwest::Url::parse(magnet).is_ok_and(|url| url.query_pairs().any(|(key, _)| key == "so")) {
        return Err("File selection must come from the requested episode.".into());
    }
    Magnet::parse(magnet)
        .ok()
        .and_then(|magnet| magnet.as_id20())
        .map(|id| id.as_string())
        .ok_or_else(|| "Enter a valid BitTorrent magnet link with a v1 info hash.".to_string())
}

impl TorrentState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let cache_dir = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?;
        let download_dir = cache_dir.join("media");
        let session_dir = cache_dir.join("session");
        let dht_file = cache_dir.join("dht").join("dht.json");
        std::fs::create_dir_all(&download_dir).map_err(|error| error.to_string())?;

        tauri::async_runtime::block_on(async {
            let session = start_session(&download_dir, &session_dir, &dht_file).await?;
            let restored: HashSet<String> = session.with_torrents(|torrents| {
                torrents
                    .map(|(_, handle)| handle.info_hash().as_string())
                    .collect()
            });
            purge_orphaned_media(&download_dir, &restored);
            let api = Api::new(session, None, None);
            let seeding = SeedingManager::new(api.clone(), download_dir.clone(), &cache_dir);
            seeding.spawn_reconciler();
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|error| error.to_string())?;
            let stream_port = listener
                .local_addr()
                .map_err(|error| error.to_string())?
                .port();

            let server = HttpApi::new(
                api.clone(),
                Some(HttpApiOptions {
                    read_only: true,
                    basic_auth: None,
                }),
            );
            tauri::async_runtime::spawn(async move {
                if let Err(error) = server.make_http_api_and_run(listener, None).await {
                    eprintln!("local torrent stream server stopped: {error:#}");
                }
            });

            Ok(Self {
                api,
                nyaa: nyaa::NyaaTorrents::new()?,
                stream_port,
                download_dir,
                seeding,
            })
        })
    }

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

pub(crate) fn validate_magnet(magnet: &str) -> Result<(), String> {
    let trimmed = magnet.trim();
    if trimmed.len() > MAX_MAGNET_LENGTH {
        return Err("The magnet link is unexpectedly long.".into());
    }
    if !trimmed.starts_with("magnet:?") || !trimmed.contains("xt=urn:btih:") {
        return Err("Enter a valid BitTorrent magnet link with an info hash.".into());
    }
    Ok(())
}

fn parse_have_pieces(debug_bitfield: &str) -> Vec<bool> {
    let Some(start) = debug_bitfield.rfind('[') else {
        return Vec::new();
    };
    let Some(end) = debug_bitfield.rfind(']') else {
        return Vec::new();
    };
    if end <= start {
        return Vec::new();
    }

    debug_bitfield[start + 1..end]
        .split(',')
        .filter_map(|value| match value.trim() {
            "0" => Some(false),
            "1" => Some(true),
            _ => None,
        })
        .collect()
}

#[tauri::command]
pub async fn nyaa_pack_episodes(
    state: State<'_, TorrentState>,
    torrent_id: u32,
    info_hash: String,
) -> Result<Vec<u32>, String> {
    let hash = crate::seeding::normalize_info_hash(&info_hash)
        .ok_or_else(|| "Invalid Nyaa.si torrent hash.".to_string())?;
    if torrent_id == 0 {
        return Err("Invalid Nyaa.si release ID.".into());
    }
    let torrent = state.nyaa.get(torrent_id, &hash).await?;
    tokio::task::spawn_blocking(move || episode::pack_episodes(&torrent.files))
        .await
        .map_err(|_| "Unable to inspect the Nyaa.si episode list.".to_string())?
}

#[tauri::command]
pub async fn add_magnet(
    state: State<'_, TorrentState>,
    magnet: String,
    episode: Option<String>,
) -> Result<serde_json::Value, String> {
    validate_magnet(&magnet)?;
    if let Some(number) = episode.as_deref() {
        episode::validate_episode(number)?;
    }
    let info_hash = magnet_info_hash(magnet.trim())?;

    state.seeding.begin_stream(&info_hash).await;
    let response = match start_streaming_torrent(
        &state.api,
        &state.nyaa,
        magnet.trim(),
        &info_hash,
        episode.as_deref(),
    )
    .await
    {
        Ok(response) => response,
        Err(error) => {
            state.seeding.stream_failed(&info_hash).await;
            return Err(error);
        }
    };
    state
        .seeding
        .stream_started(&info_hash, response.details.name.clone())
        .await;
    let seeding = Arc::clone(&state.seeding);
    tauri::async_runtime::spawn(async move { seeding.reconcile().await });

    serde_json::to_value(response).map_err(|error| error.to_string())
}

async fn add_episode(
    api: &Api,
    nyaa: &nyaa::NyaaTorrents,
    magnet: &str,
    info_hash: &str,
    episode: &str,
) -> Result<ApiAddTorrentResponse, String> {
    let hash = info_hash
        .parse()
        .map_err(|_| "Invalid torrent hash.".to_string())?;
    if let Some(handle) = api.session().get(TorrentIdOrHash::Hash(hash)) {
        let id = TorrentIdOrHash::Id(handle.id());
        tokio::time::timeout(Duration::from_secs(60), handle.wait_until_initialized())
            .await
            .map_err(|_| "Checking the cached season took too long.".to_string())?
            .map_err(|error| error.to_string())?;
        let mut details = api
            .api_torrent_details(id)
            .map_err(|error| error.to_string())?;
        let files = details.files.as_deref().unwrap_or_default();
        let selected = episode::select_file(
            files.iter().map(|file| {
                let excluded = file.attributes.padding || file.attributes.symlink;
                (file.name.as_str(), if excluded { 0 } else { file.length })
            }),
            episode,
        )?;
        if handle.only_files().as_deref() != Some(&[selected]) {
            api.api_torrent_action_update_only_files(id, &HashSet::from([selected]))
                .await
                .map_err(|error| format!("The episode could not be selected: {error}"))?;
            details = api
                .api_torrent_details(id)
                .map_err(|error| error.to_string())?;
        }
        return Ok(ApiAddTorrentResponse {
            id: details.id,
            output_folder: details.output_folder.clone(),
            details,
            seen_peers: None,
        });
    }
    let source_id = nyaa::source_id(magnet);
    if let Some(id) = source_id {
        if let Ok(torrent) = nyaa.get(id, info_hash).await {
            let selected = episode::select_file(
                torrent
                    .files
                    .iter()
                    .map(|(name, len)| (name.as_str(), *len)),
                episode,
            )?;
            return start_selected_file(
                api,
                AddTorrent::from_bytes(torrent.bytes.clone()),
                info_hash,
                selected,
                None,
            )
            .await;
        }
    }
    let fallback;
    let magnet = if source_id.is_some() {
        fallback = nyaa::fallback_magnet(info_hash)?;
        &fallback
    } else {
        magnet
    };
    let listing = tokio::time::timeout(
        Duration::from_secs(if source_id.is_some() { 20 } else { 45 }),
        api.session().add_torrent(
            AddTorrent::from_url(magnet),
            Some(AddTorrentOptions {
                list_only: true,
                sub_folder: Some(info_hash.into()),
                ..Default::default()
            }),
        ),
    )
    .await
    .map_err(|_| {
        "No peers provided the episode file list in time. Try again or choose another release."
            .to_string()
    })?
    .map_err(|error| format!("Could not retrieve torrent metadata: {error}"))?;
    let AddTorrentResponse::ListOnly(metadata) = listing else {
        return Err("The torrent engine did not return a file list.".into());
    };
    let parsed = librqbit::torrent_from_bytes::<librqbit::ByteBuf>(&metadata.torrent_bytes)
        .map_err(|error| format!("Invalid torrent metadata: {error}"))?;
    if metadata.info_hash != hash || parsed.info_hash != hash {
        return Err("The received metadata does not match the selected torrent.".into());
    }
    let files = episode::checked_files(&metadata.info)?;
    let selected = episode::select_file(
        files.iter().map(|(name, len)| (name.as_str(), *len)),
        episode,
    )?;
    start_selected_file(
        api,
        AddTorrent::from_bytes(metadata.torrent_bytes),
        info_hash,
        selected,
        Some(metadata.seen_peers),
    )
    .await
}

async fn start_selected_file(
    api: &Api,
    torrent: AddTorrent<'_>,
    info_hash: &str,
    selected: usize,
    initial_peers: Option<Vec<std::net::SocketAddr>>,
) -> Result<ApiAddTorrentResponse, String> {
    api.api_add_torrent(
        torrent,
        Some(AddTorrentOptions {
            only_files: Some(vec![selected]),
            initial_peers,
            overwrite: true,
            sub_folder: Some(info_hash.into()),
            ..Default::default()
        }),
    )
    .await
    .map_err(|error| format!("The episode could not be started: {error}"))
}

async fn start_streaming_torrent(
    api: &Api,
    nyaa: &nyaa::NyaaTorrents,
    magnet: &str,
    info_hash: &str,
    episode: Option<&str>,
) -> Result<ApiAddTorrentResponse, String> {
    let response = if let Some(episode) = episode {
        add_episode(api, nyaa, magnet, info_hash, episode).await?
    } else {
        api.api_add_torrent(
            AddTorrent::from_url(magnet),
            Some(AddTorrentOptions {
                only_files_regex: Some(STREAMABLE_FILES_PATTERN.into()),
                overwrite: true,
                sub_folder: Some(info_hash.into()),
                ..Default::default()
            }),
        )
        .await
        .map_err(|error| format!("The torrent could not be started: {error}"))?
    };
    let id = response
        .id
        .ok_or_else(|| "The torrent engine did not return a session ID.".to_string())?;
    let paused = api
        .mgr_handle(TorrentIdOrHash::Id(id))
        .map(|handle| handle.is_paused())
        .unwrap_or(false);
    if paused {
        api.api_torrent_action_start(TorrentIdOrHash::Id(id))
            .await
            .map_err(|error| format!("The cached episode could not be resumed: {error}"))?;
    }
    Ok(response)
}

#[tauri::command]
pub async fn torrent_status(
    state: State<'_, TorrentState>,
    id: usize,
) -> Result<serde_json::Value, String> {
    let response = state
        .api
        .api_stats_v1(TorrentIdOrHash::Id(id))
        .map_err(|error| error.to_string())?;
    let mut value = serde_json::to_value(response).map_err(|error| error.to_string())?;

    if let Ok(debug_bitfield) = state.api.api_dump_haves(TorrentIdOrHash::Id(id)) {
        let pieces = parse_have_pieces(&debug_bitfield);
        if !pieces.is_empty() {
            value
                .as_object_mut()
                .ok_or_else(|| "Torrent stats did not serialize to an object.".to_string())?
                .insert("pieces".to_string(), serde_json::Value::from(pieces));
        }
    }

    Ok(value)
}

#[tauri::command]
pub async fn stream_url(
    state: State<'_, TorrentState>,
    id: usize,
    file_id: usize,
) -> Result<String, String> {
    let stream = state
        .api
        .api_stream(TorrentIdOrHash::Id(id), file_id)
        .map_err(|error| format!("The video file cannot be streamed: {error}"))?;
    if stream.len() == 0 {
        return Err("The selected video file is empty.".into());
    }

    Ok(format!(
        "http://127.0.0.1:{}/torrents/{id}/stream/{file_id}",
        state.stream_port
    ))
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
mod tests {
    use std::time::Duration;

    use librqbit::dht::{PersistentDht, PersistentDhtConfig};

    use super::{magnet_info_hash, parse_have_pieces, start_session, validate_magnet};

    #[tokio::test]
    async fn switches_cached_episodes_without_resolving_the_magnet_or_selecting_the_entire_season()
    {
        use librqbit::{
            create_torrent, AddTorrent, AddTorrentOptions, Api, Session, SessionOptions,
        };

        let root = tempfile::tempdir().unwrap();
        let media = root.path().join("media");
        std::fs::create_dir_all(&media).unwrap();
        for (number, size) in [(1, 20000), (2, 30000), (11, 90000)] {
            std::fs::write(
                media.join(format!("Show - {number:02}.mkv")),
                vec![number; size],
            )
            .unwrap();
        }
        let torrent = create_torrent(&media, Default::default()).await.unwrap();
        let hash = torrent.info_hash().as_string();
        let session = Session::new_with_opts(
            root.path().to_owned(),
            SessionOptions {
                disable_dht: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let api = Api::new(session, None, None);
        let response = api
            .api_add_torrent(
                AddTorrent::from_bytes(torrent.as_bytes().unwrap()),
                Some(AddTorrentOptions {
                    paused: true,
                    overwrite: true,
                    sub_folder: Some("media".into()),
                    ..Default::default()
                }),
            )
            .await
            .unwrap();
        let magnet = format!("magnet:?xt=urn:btih:{hash}");
        let nyaa = super::nyaa::NyaaTorrents::new().unwrap();
        for number in ["01", "02", "01"] {
            let result = super::start_streaming_torrent(&api, &nyaa, &magnet, &hash, Some(number))
                .await
                .unwrap();
            assert_eq!(result.id, response.id);
            let files = result.details.files.unwrap();
            assert_eq!(files.len(), 3);
            let selected: Vec<_> = files.iter().filter(|file| file.included).collect();
            assert_eq!(selected.len(), 1);
            assert_eq!(selected[0].name, format!("Show - {number}.mkv"));
        }
        assert!(
            super::start_streaming_torrent(&api, &nyaa, &magnet, &hash, Some("03"))
                .await
                .is_err()
        );
        api.session().stop().await;
    }

    #[tokio::test]
    async fn starts_when_the_saved_dht_port_is_unavailable() {
        let root = tempfile::tempdir().unwrap();
        let occupied_file = root.path().join("occupied.json");
        let _occupier = PersistentDht::create(
            Some(PersistentDhtConfig {
                dump_interval: Some(Duration::from_millis(20)),
                config_filename: Some(occupied_file.clone()),
            }),
            None,
        )
        .await
        .unwrap();
        for _ in 0..250 {
            if occupied_file.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let dht_file = root.path().join("dht").join("dht.json");
        std::fs::create_dir_all(dht_file.parent().unwrap()).unwrap();
        std::fs::copy(&occupied_file, &dht_file).unwrap();
        let download_dir = root.path().join("media");
        std::fs::create_dir_all(&download_dir).unwrap();

        let session = start_session(&download_dir, &root.path().join("session"), &dht_file)
            .await
            .unwrap();
        session.stop().await;
    }

    #[test]
    fn accepts_v1_magnet_links() {
        assert!(validate_magnet("magnet:?xt=urn:btih:0123456789abcdef").is_ok());
    }

    #[test]
    fn rejects_non_magnet_input() {
        assert!(validate_magnet("https://example.com/video.mkv").is_err());
    }

    #[test]
    fn rejects_oversized_magnet_links() {
        let magnet = format!("magnet:?xt=urn:btih:{}", "a".repeat(32_768));
        assert!(validate_magnet(&magnet).is_err());
    }

    #[test]
    fn file_selection_cannot_be_overridden_by_magnet_parameters() {
        let magnet = format!("magnet:?xt=urn:btih:{}&so=0-5", "a".repeat(40));
        assert!(magnet_info_hash(&magnet).is_err());
    }

    #[test]
    fn extracts_lowercase_info_hash_from_magnets() {
        assert_eq!(
            magnet_info_hash(
                "magnet:?xt=urn:btih:08ADA5A7A6183AAE1E09D831DF6748D566095A10&dn=Sintel"
            )
            .as_deref(),
            Ok("08ada5a7a6183aae1e09d831df6748d566095a10")
        );
        assert!(magnet_info_hash("magnet:?xt=urn:btih:0123").is_err());
    }

    #[test]
    fn parses_librqbit_have_piece_debug_output() {
        let debug =
            "BitSlice<u8, bitvec::order::Msb0> { addr: 0x1, head: 000, bits: 5 } [1, 0, 1, 1, 0]";
        assert_eq!(
            parse_have_pieces(debug),
            vec![true, false, true, true, false]
        );
        assert!(parse_have_pieces("not a bitfield").is_empty());
    }
}
