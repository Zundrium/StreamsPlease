use librqbit::Magnet;
use serde_json::json;

use super::{active, changed, configured, Active, HASH};
use crate::torrent::{validate_magnet, MAX_ROOM_MAGNET_BYTES};

const TRACKER: &str = "udp://tracker.example.com:1337/announce";
const FILE: &str = "https%3A%2F%2Findex.example.com%2Fdownload%2F12.torrent";

#[test]
fn matches_only_torrent_links_of_a_configured_provider() {
    let link = "https://index.example.com/download/12.torrent";
    let source = active().match_torrent(link).unwrap();
    assert_eq!(source.label(), "Example Index");
    assert_eq!(source.file_url().unwrap().as_str(), link);
    let page = source.page_url().unwrap();
    assert_eq!(page.as_str(), "https://index.example.com/view/12");
    assert_eq!(source.trackers(), [TRACKER]);
}

#[test]
fn refuses_other_torrent_links() {
    for link in [
        "http://index.example.com/download/12.torrent",
        "https://index.example.com@evil.example.org/download/12.torrent",
        "https://index.example.com/download/../12.torrent",
        "https://index.example.com/download/12.torrent?next=x",
        "https://index.example.com/download/012.torrent",
        "https://index.example.com/download/0.torrent",
        "https://index.example.com/download/.torrent",
        "https://other.example.com/download/12.torrent",
        HASH,
    ] {
        assert!(active().match_torrent(link).is_none(), "{link}");
    }
}

#[test]
fn releases_carry_their_torrent_file_and_the_provider_trackers() {
    let mut releases = json!([
        { "infoHash": HASH, "torrentId": "12" },
        { "infoHash": HASH }
    ]);
    active().providers[1].add_magnets(&mut releases).unwrap();
    let file = format!("magnet:?xt=urn:btih:{HASH}&xs={FILE}&tr=");
    assert!(releases[0]["magnet"].as_str().unwrap().starts_with(&file));
    for release in releases.as_array().unwrap() {
        let magnet = Magnet::parse(release["magnet"].as_str().unwrap()).unwrap();
        assert_eq!(magnet.as_id20().unwrap().as_string(), HASH);
        assert_eq!(magnet.trackers, [TRACKER]);
    }
}

#[test]
fn magnets_with_many_long_trackers_fit_in_a_room() {
    let tracker = |id| format!("https://t{id}.example.com/{}", "?".repeat(480));
    let trackers: Vec<_> = (0..16).map(tracker).collect();
    let document = changed("/providers/1/trackers", json!(trackers));
    let active = Active::parse(&document).unwrap();
    for id in [None, Some("12")] {
        let magnet = active.providers[1].magnet(HASH, id).unwrap();
        assert!(magnet.len() <= MAX_ROOM_MAGNET_BYTES && validate_magnet(&magnet).is_ok());
        let kept = Magnet::parse(&magnet).unwrap().trackers;
        assert!(!kept.is_empty() && trackers.starts_with(&kept));
    }
}

#[test]
fn release_pages_need_one_matching_source_and_a_configuration() {
    let directory = tempfile::tempdir().unwrap();
    let state = configured(directory.path());
    let magnet = format!("magnet:?xt=urn:btih:{HASH}&xs={FILE}");
    let page = state.release_page(&magnet).unwrap();
    assert_eq!(page.as_str(), "https://index.example.com/view/12");
    let other = magnet.replace("index.example", "other.example");
    let twice = format!("{magnet}&xs={FILE}");
    let plain = format!("magnet:?xt=urn:btih:{HASH}");
    for magnet in [other, twice, plain, format!("https://a/?xs={FILE}")] {
        assert!(state.release_page(&magnet).is_none(), "{magnet}");
    }
    state.remove().unwrap();
    assert!(state.release_page(&magnet).is_none());
}
