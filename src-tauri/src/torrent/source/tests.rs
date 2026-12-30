use std::path::Path;

use super::*;
use crate::{
    providers::tests::{configure, configured, FIXTURE},
    torrent::{
        episode,
        tests::{create_season, included_file, Season},
    },
};
use librqbit::{AddTorrent, AddTorrentOptions, Magnet};

const HASH: &str = "0123456789abcdef0123456789abcdef01234567";

const TRACKER: &str = "udp://tracker.example.com:1337/announce";
const FILE: &str = "https%3A%2F%2Findex.example.com%2Fdownload%2F123.torrent";

fn sources(directory: &Path) -> SourceTorrents {
    SourceTorrents::new(configured(directory))
}

fn source() -> TorrentSource {
    let directory = tempfile::tempdir().unwrap();
    let providers = configured(directory.path());
    providers.torrent("index", "123").unwrap()
}

fn verify(body: &[u8], hash: &str) -> Result<VerifiedTorrent, String> {
    verify_torrent(body, hash, source())
}

#[test]
fn fallback_keeps_the_hash_and_the_public_trackers_of_both() {
    let own = "https://tracker.example.org/announce";
    let magnet = format!(
        "magnet:?xt=urn:btih:{HASH}&xs={FILE}&tr={own}&tr={TRACKER}&tr=http://127.0.0.1/&tr={own}"
    );
    let fallback = fallback_magnet(&magnet, HASH, &source()).unwrap();
    assert!(!fallback.contains("xs="));
    let fallback = Magnet::parse(&fallback).unwrap();
    assert_eq!(fallback.as_id20().unwrap().as_string(), HASH);
    assert_eq!(fallback.trackers, [own, TRACKER]);
    let plain = format!("magnet:?xt=urn:btih:{HASH}&xs={FILE}");
    let fallback = fallback_magnet(&plain, HASH, &source()).unwrap();
    assert_eq!(Magnet::parse(&fallback).unwrap().trackers, [TRACKER]);
}

fn single_file(name: &str) -> Vec<u8> {
    format!("d8:announce{}:{}4:infod6:lengthi5e4:name{}:{}12:piece lengthi16384e6:pieces20:12345678901234567890ee", TRACKER.len(), TRACKER, name.len(), name).into_bytes()
}

fn info_hash(bytes: &[u8]) -> String {
    librqbit::torrent_from_bytes::<ByteBuf>(bytes)
        .unwrap()
        .info_hash
        .as_string()
}

#[test]
fn verifies_the_raw_info_hash_and_preserves_known_trackers() {
    let original = single_file("Series - 01.mkv");
    let hash = info_hash(&original);
    assert!(verify(&original, HASH).is_err());
    assert!(verify(b"<html>not a torrent</html>", &hash).is_err());
    let safe = verify(&original, &hash).unwrap();
    let parsed = librqbit::torrent_from_bytes::<ByteBuf>(&safe.bytes).unwrap();
    assert_eq!(parsed.info_hash.as_string(), hash);
    assert_eq!(
        parsed.iter_announce().next().unwrap().as_ref(),
        TRACKER.as_bytes()
    );
}

#[test]
fn rejects_oversized_nesting_even_with_a_matching_info_hash() {
    let original = single_file("Series - 01.mkv");
    let hash = info_hash(&original);
    let nested = |depth: usize| {
        let lists = format!("{}{}", "l".repeat(depth), "e".repeat(depth));
        let mut bytes = format!("d1:a{lists}").into_bytes();
        bytes.extend_from_slice(&original[1..]);
        bytes
    };
    assert!(verify(&nested(63), &hash).is_ok());
    assert!(verify(&nested(64), &hash).is_err());
}

#[test]
fn drops_untrusted_trackers_without_changing_the_info_hash() {
    let original = single_file("Series - 01.mkv");
    let hash = info_hash(&original);
    let untrusted = String::from_utf8(original).unwrap().replace(
        &format!("{}:{}", TRACKER.len(), TRACKER),
        "16:http://127.0.0.1",
    );
    let safe = verify(untrusted.as_bytes(), &hash).unwrap();
    let parsed = librqbit::torrent_from_bytes::<ByteBuf>(&safe.bytes).unwrap();
    assert_eq!(parsed.iter_announce().count(), 0);
    assert_eq!(parsed.info_hash.as_string(), hash);
}

#[test]
fn rejects_unsafe_paths_and_inconsistent_piece_counts() {
    let invalid = String::from_utf8(single_file("Series - 01.mkv"))
        .unwrap()
        .replace("lengthi5e", "lengthi32768e");
    for bad in [
        single_file(".."),
        single_file("AUX.mkv"),
        invalid.into_bytes(),
    ] {
        assert!(verify(&bad, &info_hash(&bad)).is_err());
    }
}

#[test]
fn rejects_private_torrents_with_a_matching_hash() {
    let body = String::from_utf8(single_file("Series - 01.mkv")).unwrap();
    let private = body.replace("01234567890ee", "01234567890");
    let private = private.trim_end_matches('e').to_owned() + "7:privatei1eee";
    let hash = info_hash(private.as_bytes());
    let error = verify(private.as_bytes(), &hash).err().unwrap();
    assert!(error.contains("private"), "{error}");
}

#[tokio::test]
async fn a_changed_configuration_stops_using_its_verified_torrents() {
    let directory = tempfile::tempdir().unwrap();
    let sources = sources(directory.path());
    let body = single_file("Series - 01.mkv");
    let hash = info_hash(&body);
    let current = || sources.providers.torrent("index", "123").unwrap();
    let old = current();
    let verified = verify_torrent(&body, &hash, old.clone()).unwrap();
    sources.cache.lock().await.push_back(Arc::new(verified));
    let torrent = sources.get(&current(), &hash).await.unwrap();
    assert!(torrent.serves(&current(), &hash) && !torrent.serves(&current(), HASH));
    configure(&sources.providers, FIXTURE);
    assert!(torrent.serves(&old, &hash) && !torrent.serves(&current(), &hash));
}

async fn verified_season(root: &Path) -> Season {
    let files = [(1, 10_000), (2, 20_000), (12, 120_000)];
    let (hash, bytes) = create_season(&root.join("pack"), &files, |number| {
        format!("Fool Night - {number:02} [1080p].mkv")
    })
    .await;
    let season = Season::new(&root.join("downloads"), hash.clone()).await;
    let source = season.sources.providers.torrent("index", "123").unwrap();
    let verified = verify_torrent(&bytes, &hash, source).unwrap();
    let numbers = episode::pack_episodes(&verified.files).unwrap();
    assert_eq!(numbers, vec![1, 2, 12]);
    remember(&mut *season.sources.cache.lock().await, Arc::new(verified));
    season
}

async fn assert_no_peer_metadata(season: &Season) {
    let options = AddTorrentOptions {
        list_only: true,
        ..Default::default()
    };
    let magnet = AddTorrent::from_url(&season.magnet);
    let listing = season
        .api
        .session()
        .add_torrent(magnet, Some(options))
        .await;
    assert!(listing.is_err());
}

#[tokio::test]
async fn opens_verified_season_without_dht_and_selects_only_the_requested_file() {
    let root = tempfile::tempdir().unwrap();
    let mut season = verified_season(root.path()).await;
    assert_no_peer_metadata(&season).await;
    season.magnet.push_str(&format!("&xs={FILE}"));
    let mut torrent_id = None;
    for episode in ["01", "12", "02"] {
        let result = season.open(Some(episode)).await.unwrap();
        assert_eq!(*torrent_id.get_or_insert(result.id), result.id);
        assert!(included_file(result).contains(&format!(" - {episode} ")));
    }
    season.api.session().stop().await;
}

#[tokio::test]
async fn an_unknown_exact_source_only_uses_the_info_hash() {
    let root = tempfile::tempdir().unwrap();
    let mut season = verified_season(root.path()).await;
    let file = FILE.replace("index.example", "other.example");
    season.magnet.push_str(&format!("&xs={file}"));
    assert!(season
        .sources
        .providers
        .match_magnet(&season.magnet)
        .is_none());
    let error = season.open(Some("01")).await.err().unwrap();
    assert!(error.contains("metadata"), "{error}");
    season.api.session().stop().await;
}
