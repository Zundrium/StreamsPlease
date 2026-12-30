use super::network::{check_url, PublicDns};
use super::*;
use librqbit::Magnet;
use reqwest::dns::{Name, Resolve};

const HASH: &str = "08ada5a7a6183aae1e09d831df6748d566095a10";

fn torrent(name: &str, extra: &str) -> Vec<u8> {
    let tracker = "udp://tracker.example.com:1337/announce";
    format!(
        "d8:announce{}:{tracker}4:infod6:lengthi5e4:name{}:{name}12:piece lengthi16384e6:pieces20:12345678901234567890{extra}ee",
        tracker.len(),
        name.len()
    )
    .into_bytes()
}

#[test]
fn only_public_https_links_are_opened() {
    for link in [
        "https://example.com/a.torrent",
        "https://example.com/download?id=5",
        "https://1.1.1.1/a.torrent",
        "https://[2606:4700::1111]/a.torrent",
    ] {
        assert!(check_url(&Url::parse(link).unwrap()).is_ok(), "{link}");
    }
}

#[test]
fn rejects_plain_http_file_links_and_embedded_credentials() {
    for link in [
        "http://example.com/a.torrent",
        "file:///C:/a.torrent",
        "https://user:secret@example.com/a.torrent",
    ] {
        assert!(check_url(&Url::parse(link).unwrap()).is_err(), "{link}");
    }
}

#[test]
fn rejects_private_addresses_and_noncanonical_loopback_addresses() {
    for link in [
        "https://127.0.0.1/a.torrent",
        "https://2130706433/a.torrent",
        "https://192.168.1.1/a.torrent",
        "https://100.64.0.1/a.torrent",
        "https://169.254.169.254/a.torrent",
        "https://[::1]/a.torrent",
        "https://[fd00::1]/a.torrent",
        "https://[::ffff:10.0.0.1]/a.torrent",
        "https://[64:ff9b::a00:1]/a.torrent",
    ] {
        assert!(check_url(&Url::parse(link).unwrap()).is_err(), "{link}");
    }
}

#[tokio::test]
async fn names_that_resolve_to_this_device_are_refused() {
    let name = "localhost".parse::<Name>().unwrap();
    assert!(PublicDns.resolve(name).await.is_err());
}

#[test]
fn a_torrent_file_becomes_a_magnet_with_its_name_and_trackers() {
    let link = from_torrent(&torrent("Big Movie.mkv", "")).unwrap();
    assert_eq!(link.title, "Big Movie");
    let magnet = Magnet::parse(&link.magnet).unwrap();
    assert_eq!(magnet.as_id20().unwrap().as_string(), link.info_hash);
    assert_eq!(magnet.trackers, ["udp://tracker.example.com:1337/announce"]);
    crate::torrent::validate_magnet(&link.magnet).unwrap();
    assert_eq!(
        crate::torrent::magnet_info_hash(&link.magnet).unwrap(),
        link.info_hash
    );
}

#[test]
fn unusable_torrent_files_are_refused() {
    for bad in [
        torrent("notes.txt", ""),
        torrent("..", ""),
        torrent("Movie.mkv", "7:privatei1e"),
        b"<html>sign in</html>".to_vec(),
    ] {
        assert!(from_torrent(&bad).is_err());
    }
}

#[test]
fn deeply_nested_torrent_files_are_refused_before_parsing() {
    let nested = |depth: usize| {
        let lists = format!("{}{}", "l".repeat(depth), "e".repeat(depth));
        let file = String::from_utf8(torrent("Movie.mkv", "")).unwrap();
        format!("d1:a{lists}{}", &file[1..]).into_bytes()
    };
    assert!(from_torrent(&nested(10)).is_ok());
    assert!(from_torrent(&nested(100_000)).is_err());
}

#[test]
fn a_magnet_keeps_only_its_hash_name_and_public_trackers() {
    let link = from_magnet(&format!(
        "magnet:?xt=urn:btih:{}&dn=Sintel+%26+friends&so=0-5&xs=http%3A%2F%2F10.0.0.1%2Fa&x.pe=10.0.0.1:5&tr=udp%3A%2F%2Ftracker.example.com%3A80&tr=http%3A%2F%2F127.0.0.1%2Fannounce&tr=file%3A%2F%2F%2Fa",
        HASH.to_uppercase()
    ))
    .unwrap();
    assert_eq!(link.info_hash, HASH);
    assert_eq!(link.title, "Sintel & friends");
    assert_eq!(
        link.magnet,
        format!("magnet:?xt=urn:btih:{HASH}&dn=Sintel+%26+friends&tr=udp%3A%2F%2Ftracker.example.com%3A80")
    );
    assert!(from_magnet("magnet:?xt=urn:btih:0123").is_err());
}

#[test]
fn trackers_on_private_hosts_are_dropped() {
    for tracker in [
        "udp://127.1:80",
        "udp://2130706433:80",
        "udp://LOCALHOST:80",
        "udp://localhost.:80",
        "udp://[::1]:80",
        "http://192.168.1.1/announce",
    ] {
        assert!(!is_public_tracker(tracker), "{tracker}");
    }
    assert!(is_public_tracker("udp://tracker.example.com:1337/announce"));
    assert!(is_public_tracker("udp://[2606:4700::1111]:80"));
}

#[test]
fn a_shared_magnet_stays_within_the_room_limit() {
    let trackers = (0..50).map(|id| format!("https://t{id}.com/{}", "?".repeat(480)));
    let link = shared_link(HASH, &"語".repeat(300), trackers).unwrap();
    assert!(link.magnet.len() <= MAX_ROOM_MAGNET_BYTES);
    assert_eq!(link.title.chars().count(), MAX_TITLE_CHARS);
}
