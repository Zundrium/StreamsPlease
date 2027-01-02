use std::{path::Path, sync::Arc, time::Duration};

use librqbit::{
    api::{ApiAddTorrentResponse, TorrentIdOrHash},
    create_torrent,
    dht::{Id20, PersistentDht, PersistentDhtConfig},
    AddTorrent, AddTorrentOptions, Api, Session, SessionOptions,
};

use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

use super::{
    engine::{EngineSlot, TorrentEngine},
    session::restore_api,
    source::SourceTorrents,
    status::{PieceCache, Pieces, StreamStatus},
    streaming::Engine,
    TorrentState, SWITCHING,
};
use crate::{providers::tests::configured, seeding::SeedingManager, vpn::VpnState};

pub(super) async fn offline_api(path: &Path) -> Api {
    let options = SessionOptions {
        disable_dht: true,
        ..Default::default()
    };
    let session = Session::new_with_opts(path.to_owned(), options)
        .await
        .unwrap();
    Api::new(session, None, None)
}

pub(super) async fn create_season(
    dir: &Path,
    files: &[(u8, usize)],
    filename: impl Fn(u8) -> String,
) -> (String, Vec<u8>) {
    std::fs::create_dir_all(dir).unwrap();
    for &(number, size) in files {
        std::fs::write(dir.join(filename(number)), vec![number; size]).unwrap();
    }
    let torrent = create_torrent(dir, Default::default()).await.unwrap();
    (
        torrent.info_hash().as_string(),
        torrent.as_bytes().unwrap().to_vec(),
    )
}

pub(super) struct Season {
    pub api: Api,
    seeding: Arc<SeedingManager>,
    pub sources: SourceTorrents,
    pub magnet: String,
    hash: String,
}

impl Season {
    pub(super) async fn new(downloads: &Path, hash: String) -> Self {
        let api = offline_api(downloads).await;
        Self {
            seeding: SeedingManager::new(direct_engine(&api), downloads.to_owned(), downloads),
            api,
            sources: SourceTorrents::new(configured(downloads)),
            magnet: format!("magnet:?xt=urn:btih:{hash}"),
            hash,
        }
    }

    pub(super) async fn open(
        &self,
        episode: Option<&str>,
    ) -> Result<ApiAddTorrentResponse, String> {
        let engine = Engine {
            api: &self.api,
            seeding: &self.seeding,
            sources: &self.sources,
            tunnelled: false,
            lookup: Default::default(),
        };
        let result = engine.start(&self.magnet, &self.hash, episode).await;
        result.map_err(super::OpenError::message)
    }
}

pub(super) fn included_file(result: ApiAddTorrentResponse) -> String {
    let files = result.details.files.unwrap();
    let mut selected = files.into_iter().filter(|file| file.included);
    let name = selected.next().expect("one video should be selected").name;
    assert!(selected.next().is_none());
    name
}

async fn cache_pack(api: &Api, bytes: Vec<u8>) -> ApiAddTorrentResponse {
    let options = AddTorrentOptions {
        paused: true,
        overwrite: true,
        sub_folder: Some("media".into()),
        ..Default::default()
    };
    api.api_add_torrent(AddTorrent::from_bytes(bytes), Some(options))
        .await
        .unwrap()
}

async fn cached_season(root: &Path) -> (Season, ApiAddTorrentResponse) {
    let files = [(1, 20000), (2, 30000), (11, 90000)];
    let (hash, bytes) = create_season(&root.join("media"), &files, |number| {
        format!("Show - {number:02}.mkv")
    })
    .await;
    let season = Season::new(root, hash).await;
    let response = cache_pack(&season.api, bytes).await;
    (season, response)
}

#[tokio::test]
async fn cached_torrent_responses_keep_null_fields_on_the_wire() {
    let root = tempfile::tempdir().unwrap();
    let (season, mut response) = cached_season(root.path()).await;
    let id = TorrentIdOrHash::Id(response.id.unwrap());
    let stats = serde_json::to_value(season.api.api_stats_v1(id).unwrap()).unwrap();
    assert_eq!(stats.get("live"), Some(&serde_json::Value::Null));
    assert_eq!(stats.get("error"), Some(&serde_json::Value::Null));
    response.details.name = None;
    let details = serde_json::to_value(response.details).unwrap();
    assert_eq!(details.get("name"), Some(&serde_json::Value::Null));
    season.api.session().stop().await;
}

#[tokio::test]
async fn switches_cached_episodes_without_resolving_the_magnet_or_selecting_the_entire_season() {
    let root = tempfile::tempdir().unwrap();
    let (season, response) = cached_season(root.path()).await;
    for number in ["01", "02", "01"] {
        let result = season.open(Some(number)).await.unwrap();
        assert_eq!(result.id, response.id);
        assert_eq!(result.details.files.as_ref().unwrap().len(), 3);
        assert_eq!(included_file(result), format!("Show - {number}.mkv"));
    }
    let largest = season.open(None).await.unwrap();
    assert_eq!(included_file(largest), "Show - 11.mkv");
    assert!(season.open(Some("03")).await.is_err());
    season.api.session().stop().await;
}

async fn restore_with_saved_port(root: &Path, occupied: &Path) {
    for _ in 0..250 {
        if occupied.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let dht_file = root.join("dht").join("dht.json");
    std::fs::create_dir_all(dht_file.parent().unwrap()).unwrap();
    std::fs::copy(occupied, &dht_file).unwrap();
    let download_dir = root.join("media");
    std::fs::create_dir_all(&download_dir).unwrap();
    let api = restore_api(root, &download_dir, None).await.unwrap();
    api.session().stop().await;
}

#[tokio::test]
async fn starts_when_the_saved_dht_port_is_unavailable() {
    let root = tempfile::tempdir().unwrap();
    let occupied_file = root.path().join("occupied.json");
    let config = PersistentDhtConfig {
        dump_interval: Some(Duration::from_millis(20)),
        config_filename: Some(occupied_file.clone()),
    };
    let _occupier = PersistentDht::create(Some(config), None).await.unwrap();
    restore_with_saved_port(root.path(), &occupied_file).await;
}

async fn reaches_peer(proxy: Option<String>) -> bool {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("source");
    let (hash, bytes) = create_season(&source, &[(1, 20000)], |_| "1.mkv".into()).await;
    let media = root.path().join("media");
    std::fs::create_dir_all(&media).unwrap();
    let api = restore_api(root.path(), &media, proxy).await.unwrap();
    let peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    add_with_peer(&api, &hash, bytes, peer.local_addr().unwrap()).await;
    let contacted = is_contacted(&peer).await;
    api.session().stop().await;
    contacted
}

async fn add_with_peer(api: &Api, hash: &str, bytes: Vec<u8>, peer: std::net::SocketAddr) {
    let options = AddTorrentOptions {
        initial_peers: Some(vec![peer]),
        sub_folder: Some(hash.into()),
        ..Default::default()
    };
    let adding = api.api_add_torrent(AddTorrent::from_bytes(bytes), Some(options));
    adding.await.unwrap();
}

#[tokio::test]
async fn a_blocked_vpn_keeps_the_engine_from_reaching_peers_directly() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("vpn.bin");
    std::fs::write(&path, b"damaged").unwrap();
    let vpn = VpnState::load(path);
    let proxy = vpn.start().await.unwrap();
    assert!(proxy.is_some());
    assert!(!reaches_peer(proxy).await);
    assert!(reaches_peer(None).await);
}

async fn greet(stream: &mut TcpStream, hash: &str) {
    let hash: Id20 = hash.parse().unwrap();
    let protocol = b"\x13BitTorrent protocol\0\0\0\0\0\0\0\0";
    let handshake = [&protocol[..], &hash.0, &[b'p'; 20]].concat();
    stream.write_all(&handshake).await.unwrap();
}

async fn keeps_quiet_connection(peer: &TcpListener, hash: &str) -> bool {
    let (mut stream, _) = peer.accept().await.unwrap();
    greet(&mut stream, hash).await;
    let mut ignored = tokio::io::sink();
    let closing = tokio::io::copy(&mut stream, &mut ignored);
    let waited = tokio::time::timeout(Duration::from_secs(12), closing).await;
    waited.is_err()
}

#[tokio::test]
async fn a_quiet_peer_stays_connected() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("source");
    let (hash, bytes) = create_season(&source, &[(1, 20000)], |_| "1.mkv".into()).await;
    let media = root.path().join("media");
    std::fs::create_dir_all(&media).unwrap();
    let api = restore_api(root.path(), &media, None).await.unwrap();
    let peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    add_with_peer(&api, &hash, bytes, peer.local_addr().unwrap()).await;
    assert!(keeps_quiet_connection(&peer, &hash).await);
    api.session().stop().await;
}

fn direct_engine(api: &Api) -> Arc<EngineSlot> {
    Arc::new(EngineSlot::new(TorrentEngine {
        api: api.clone(),
        tunnelled: false,
    }))
}

async fn open_state(root: &Path, vpn: &VpnState) -> TorrentState {
    let sources = SourceTorrents::new(configured(root));
    TorrentState::open(root.join("cache"), sources, vpn)
        .await
        .unwrap()
}

async fn is_contacted(peer: &TcpListener) -> bool {
    let accepted = tokio::time::timeout(Duration::from_secs(4), peer.accept()).await;
    accepted.is_ok()
}

fn torrent_ids(state: &TorrentState) -> Vec<usize> {
    let list =
        |torrents: &mut dyn Iterator<Item = (usize, &_)>| torrents.map(|(id, _)| id).collect();
    state.engine.api().session().with_torrents(list)
}

async fn add_reachable(state: &TorrentState, source: &Path) -> TcpListener {
    let season = create_season(source, &[(1, 20000)], |_| "1.mkv".into());
    let (hash, bytes) = season.await;
    let peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = peer.local_addr().unwrap();
    add_with_peer(&state.engine.api(), &hash, bytes, address).await;
    assert!(is_contacted(&peer).await);
    peer
}

async fn enable_vpn(state: &TorrentState, vpn: &VpnState) {
    vpn.set(crate::vpn::tests::example()).unwrap();
    state.apply_vpn(vpn).await.unwrap();
}

#[tokio::test]
async fn turning_the_vpn_on_moves_torrents_without_a_restart() {
    let root = tempfile::tempdir().unwrap();
    let vpn = VpnState::load(root.path().join("vpn.bin"));
    let state = open_state(root.path(), &vpn).await;
    let peer = add_reachable(&state, &root.path().join("source")).await;
    let ids = torrent_ids(&state);
    enable_vpn(&state, &vpn).await;
    assert!(state.engine.get().tunnelled);
    assert_eq!(torrent_ids(&state), ids);
    assert!(!is_contacted(&peer).await);
    vpn.remove().unwrap();
    state.apply_vpn(&vpn).await.unwrap();
    assert!(!state.engine.get().tunnelled);
    assert_eq!(torrent_ids(&state), ids);
}

#[tokio::test]
async fn a_stream_that_is_loading_during_a_switch_stops_on_the_old_route() {
    let root = tempfile::tempdir().unwrap();
    let vpn = VpnState::load(root.path().join("vpn.bin"));
    let state = open_state(root.path(), &vpn).await;
    let hash = "a".repeat(40);
    let magnet = format!("magnet:?xt=urn:btih:{hash}&tr=http%3A%2F%2F127.0.0.1%3A9%2F");
    let loading = state.open_stream(&magnet, &hash, None, None);
    let limited = tokio::time::timeout(Duration::from_secs(20), loading);
    let (result, ()) = tokio::join!(limited, enable_vpn(&state, &vpn));
    let error = result.unwrap().err().unwrap().message();
    assert_eq!(error, SWITCHING);
}

fn encoded(debug: &str) -> serde_json::Value {
    serde_json::to_value(Pieces::parse(debug)).unwrap()
}

#[test]
fn merges_librqbit_have_pieces_into_end_exclusive_ranges() {
    let debug =
        "BitSlice<u8, bitvec::order::Msb0> { addr: 0x1, head: 000, bits: 5 } [1, 0, 1, 1, 0]";
    let expected = serde_json::json!({ "piece_count": 5, "piece_ranges": [0, 1, 2, 4] });
    assert_eq!(encoded(debug), expected);
    let complete = serde_json::json!({ "piece_count": 3, "piece_ranges": [0, 3] });
    assert_eq!(encoded("[1, 1, 1]"), complete);
    let missing = serde_json::json!({ "piece_count": 2, "piece_ranges": [] });
    assert_eq!(encoded("[0, 0]"), missing);
}

#[test]
fn rejects_empty_or_excessive_file_lists_and_unsafe_nested_components() {
    use super::files::checked_path;

    let safe = vec!["folder".to_owned(), "Episode 1.mkv".to_owned()];
    assert_eq!(checked_path(&safe, 9_999).unwrap(), "folder/Episode 1.mkv");
    assert!(checked_path(&safe, 10_000).is_err());
    assert!(checked_path(&[], 0).is_err());
    assert!(checked_path(&vec!["show".to_owned(); 64], 0).is_ok());
    assert!(checked_path(&vec!["show".to_owned(); 65], 0).is_err());
    assert!(checked_path(&["show".into(), "LPT2.mkv".into()], 0).is_err());
}

#[test]
fn ignores_incomplete_piece_lists_and_uses_the_last_complete_group() {
    for debug in ["not a bitfield", "] [1", "[]"] {
        assert_eq!(Pieces::parse(debug), Pieces::default());
    }
    assert_eq!(Pieces::parse("[0] [1, ?, 0]"), Pieces::parse("[1, 0]"));
}

#[test]
fn rereads_pieces_only_after_new_bytes_or_another_torrent() {
    let cache = PieceCache::default();
    let (first, second) = (Id20::new([1; 20]), Id20::new([2; 20]));
    let read = |hash, bytes, debug: &str| cache.get((hash, bytes), || Some(Pieces::parse(debug)));
    let initial = read(first, 10, "[1, 0]");
    assert_eq!(read(first, 10, "[1, 1]"), initial);
    assert_eq!(read(first, 20, "[1, 1]"), Pieces::parse("[1, 1]"));
    assert_eq!(read(second, 20, "[0, 1]"), Pieces::parse("[0, 1]"));
    assert_eq!(cache.get((first, 20), || None), Pieces::default());
    assert_eq!(read(first, 20, "[1, 1]"), Pieces::parse("[1, 1]"));
}

async fn status_of(season: &Season, id: usize, file_id: usize) -> serde_json::Value {
    let cache = PieceCache::default();
    let status = StreamStatus::read(&season.api, &cache, TorrentIdOrHash::Id(id), file_id).unwrap();
    serde_json::to_value(status).unwrap()
}

#[tokio::test]
async fn status_reports_the_selected_file_and_its_pieces() {
    let root = tempfile::tempdir().unwrap();
    let (season, response) = cached_season(root.path()).await;
    let id = response.id.unwrap();
    season.open(Some("02")).await.unwrap();
    let status = status_of(&season, id, 1).await;
    assert_eq!(status["file_bytes"], 30_000);
    assert_eq!(status["finished"], true);
    assert_eq!(status["piece_ranges"], serde_json::json!([0, 1]));
    assert!(status_of(&season, id, 99).await["file_bytes"].is_null());
    season.api.session().stop().await;
}

async fn unfinished_season(root: &Path) -> (Season, usize) {
    let files = [(1, 20000), (2, 30000)];
    let (hash, bytes) = create_season(&root.join("source"), &files, |number| {
        format!("{number}.mkv")
    })
    .await;
    let season = Season::new(&root.join("cache"), hash).await;
    let id = cache_pack(&season.api, bytes).await.id.unwrap();
    (season, id)
}

#[tokio::test]
async fn releasing_an_episode_keeps_its_unfinished_pack_running_until_the_next_reconcile() {
    let root = tempfile::tempdir().unwrap();
    let (season, id) = unfinished_season(root.path()).await;
    season.open(Some("1")).await.unwrap();
    let engine = direct_engine(&season.api);
    let seeding = SeedingManager::new(engine, root.path().into(), root.path());
    seeding.begin_stream(&season.hash).await;
    seeding.release(id).await.unwrap();
    let id = TorrentIdOrHash::Id(id);
    let handle = season.api.mgr_handle(id).unwrap();
    assert!(!handle.is_paused());
    seeding.reconcile().await;
    assert!(handle.is_paused());
    season.api.session().stop().await;
}

const HAVE_FIRST_PIECE: &[u8] = &[0, 0, 0, 2, 5, 0x80];
const UNCHOKE: &[u8] = &[0, 0, 0, 1, 1];
const REQUEST: u8 = 6;
const PIECE: u8 = 7;

async fn send_chunk(stream: &mut TcpStream, request: &[u8]) {
    let length = u32::from_be_bytes(request[9..13].try_into().unwrap());
    let size = (9 + length).to_be_bytes();
    let data = vec![1; length as usize];
    let message = [&size[..], &[PIECE], &request[1..9], &data].concat();
    stream.write_all(&message).await.unwrap();
}

async fn seed(mut stream: TcpStream, hash: &str) {
    greet(&mut stream, hash).await;
    stream.read_exact(&mut [0; 68]).await.unwrap();
    let opening = [HAVE_FIRST_PIECE, UNCHOKE].concat();
    stream.write_all(&opening).await.unwrap();
    while let Ok(length) = stream.read_u32().await {
        let mut message = vec![0; length as usize];
        stream.read_exact(&mut message).await.unwrap();
        if message.first() == Some(&REQUEST) {
            send_chunk(&mut stream, &message).await;
        }
    }
}

async fn stalled_state(root: &Path) -> (TorrentState, TcpListener, String) {
    let state = open_state(root, &VpnState::load(root.join("vpn.bin"))).await;
    let peer = add_reachable(&state, &root.join("source")).await;
    let id = TorrentIdOrHash::Id(torrent_ids(&state)[0]);
    let handle = state.engine.api().mgr_handle(id).unwrap();
    let hash = handle.info_hash().as_string();
    state.seeding.begin_stream(&hash).await;
    (state, peer, hash)
}

async fn read_all(mut stream: impl AsyncRead + Unpin) -> Vec<u8> {
    let mut video = Vec::new();
    stream.read_to_end(&mut video).await.unwrap();
    video
}

#[tokio::test]
async fn reconnecting_contacts_a_lost_peer_at_once_and_feeds_the_open_stream() {
    let root = tempfile::tempdir().unwrap();
    let (state, peer, hash) = stalled_state(root.path()).await;
    let id = torrent_ids(&state)[0];
    let stream = state.engine.api().api_stream(TorrentIdOrHash::Id(id), 0);
    let reading = tokio::spawn(read_all(stream.unwrap()));
    assert!(!is_contacted(&peer).await);
    assert!(!reading.is_finished());
    state.seeding.reconnect(id).await.unwrap();
    let contact = tokio::time::timeout(Duration::from_secs(2), peer.accept());
    let (connection, _) = contact.await.unwrap().unwrap();
    tokio::spawn(async move { seed(connection, &hash).await });
    let video = tokio::time::timeout(Duration::from_secs(5), reading).await;
    assert_eq!(video.unwrap().unwrap(), vec![1; 20000]);
}

#[tokio::test]
async fn reconnecting_leaves_a_paused_torrent_paused() {
    let root = tempfile::tempdir().unwrap();
    let (state, _peer, _) = stalled_state(root.path()).await;
    let id = torrent_ids(&state)[0];
    let api = state.engine.api();
    let target = TorrentIdOrHash::Id(id);
    api.api_torrent_action_pause(target).await.unwrap();
    state.seeding.reconnect(id).await.unwrap();
    assert!(api.mgr_handle(target).unwrap().is_paused());
    assert!(state.seeding.reconnect(id + 1).await.is_err());
}

#[tokio::test]
async fn reconnecting_keeps_the_peers_of_a_finished_torrent() {
    let root = tempfile::tempdir().unwrap();
    let (season, response) = cached_season(root.path()).await;
    season.open(Some("01")).await.unwrap();
    season.seeding.begin_stream(&season.hash).await;
    let id = response.id.unwrap();
    let handle = season.api.mgr_handle(TorrentIdOrHash::Id(id)).unwrap();
    let before = handle.live().unwrap();
    season.seeding.reconnect(id).await.unwrap();
    assert!(Arc::ptr_eq(&before, &handle.live().unwrap()));
    season.api.session().stop().await;
}
