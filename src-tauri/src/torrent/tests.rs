use std::{path::Path, time::Duration};

use librqbit::{
    api::{ApiAddTorrentResponse, TorrentIdOrHash},
    create_torrent,
    dht::{PersistentDht, PersistentDhtConfig},
    AddTorrent, AddTorrentOptions, Api, Session, SessionOptions,
};

use super::{
    parse_have_pieces, session::restore_api, source::SourceTorrents,
    streaming::start_streaming_torrent,
};
use crate::providers::tests::configured;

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
    pub sources: SourceTorrents,
    pub magnet: String,
    hash: String,
}

impl Season {
    pub(super) async fn new(downloads: &Path, hash: String) -> Self {
        Self {
            api: offline_api(downloads).await,
            sources: SourceTorrents::new(configured(downloads)),
            magnet: format!("magnet:?xt=urn:btih:{hash}"),
            hash,
        }
    }

    pub(super) async fn open(
        &self,
        episode: Option<&str>,
    ) -> Result<ApiAddTorrentResponse, String> {
        start_streaming_torrent(&self.api, &self.sources, &self.magnet, &self.hash, episode).await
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
    let api = restore_api(root, &download_dir).await.unwrap();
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
    assert!(parse_have_pieces("] [1").is_empty());
    assert!(parse_have_pieces("[]").is_empty());
    assert_eq!(parse_have_pieces("[0] [1, ?, 0]"), vec![true, false]);
}
