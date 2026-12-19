use std::{collections::VecDeque, sync::Arc, time::Duration};

use librqbit::{torrent_from_bytes_ext, ByteBuf};
use reqwest::Url;
use tokio::sync::Mutex;

use super::episode;
use crate::catalog::nyaa::{download_torrent, http_client, torrent_id};

const TRACKERS: &[&str] = &[
    "http://nyaa.tracker.wf:7777/announce",
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
];
const MAX_CACHED: usize = 6;

pub(super) fn source_id(magnet: &str) -> Option<u32> {
    let url = Url::parse(magnet).ok()?;
    let mut sources = url.query_pairs().filter(|(key, _)| key == "xs");
    let id = torrent_id(&sources.next()?.1)?;
    sources.next().is_none().then_some(id)
}

pub(super) fn fallback_magnet(hash: &str) -> Result<String, String> {
    let mut magnet =
        Url::parse(&format!("magnet:?xt=urn:btih:{hash}")).map_err(|error| error.to_string())?;
    for tracker in TRACKERS {
        magnet.query_pairs_mut().append_pair("tr", tracker);
    }
    Ok(magnet.into())
}

pub(super) struct VerifiedTorrent {
    pub bytes: Vec<u8>,
    pub files: Vec<(String, u64)>,
    hash: String,
}

fn verify_torrent(body: &[u8], hash: &str) -> Result<VerifiedTorrent, String> {
    let parsed = torrent_from_bytes_ext::<ByteBuf>(body)
        .map_err(|_| "Nyaa.si returned invalid torrent metadata.".to_string())?;
    if parsed.meta.info_hash.as_string() != hash {
        return Err("The Nyaa.si torrent file does not match the selected release.".into());
    }
    let info = &parsed.meta.info;
    if info.private
        || info.piece_length == 0
        || info.pieces.is_empty()
        || info.pieces.len() % 20 != 0
    {
        return Err("Unsupported Nyaa.si torrent metadata.".into());
    }
    let files = episode::checked_files(info)?;
    let total = info
        .iter_file_lengths()
        .map_err(|error| error.to_string())?
        .try_fold(0_u64, u64::checked_add);
    if total.map(|len| len.div_ceil(u64::from(info.piece_length)))
        != Some((info.pieces.len() / 20) as u64)
    {
        return Err("The Nyaa.si torrent file has an invalid piece count.".into());
    }

    let mut bytes = b"d13:announce-listl".to_vec();
    for tracker in TRACKERS {
        if parsed
            .meta
            .iter_announce()
            .any(|url| url.as_ref() == tracker.as_bytes())
        {
            bytes.extend_from_slice(format!("l{}:{tracker}e", tracker.len()).as_bytes());
        }
    }
    bytes.extend_from_slice(b"e4:info");
    bytes.extend_from_slice(parsed.info_bytes.as_ref());
    bytes.push(b'e');
    Ok(VerifiedTorrent {
        bytes,
        files,
        hash: hash.into(),
    })
}

pub(super) struct NyaaTorrents {
    http: reqwest::Client,
    cache: Mutex<VecDeque<Arc<VerifiedTorrent>>>,
}

impl NyaaTorrents {
    pub fn new() -> Result<Self, String> {
        Ok(Self {
            http: http_client()?,
            cache: Mutex::new(VecDeque::new()),
        })
    }

    pub async fn get(&self, id: u32, hash: &str) -> Result<Arc<VerifiedTorrent>, String> {
        let mut cache = tokio::time::timeout(Duration::from_secs(2), self.cache.lock())
            .await
            .map_err(|_| "Another Nyaa.si torrent file is still loading.".to_string())?;
        if let Some(torrent) = cache.iter().find(|torrent| torrent.hash == hash) {
            return Ok(Arc::clone(torrent));
        }
        let bytes = download_torrent(&self.http, id).await?;
        let hash = hash.to_owned();
        let torrent = tokio::task::spawn_blocking(move || verify_torrent(&bytes, &hash))
            .await
            .map_err(|_| "Unable to inspect the Nyaa.si torrent.".to_string())??;
        let torrent = Arc::new(torrent);
        cache.push_front(Arc::clone(&torrent));
        cache.truncate(MAX_CACHED);
        Ok(torrent)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use librqbit::{
        create_torrent, AddTorrent, AddTorrentOptions, Api, Magnet, Session, SessionOptions,
    };

    const HASH: &str = "0123456789abcdef0123456789abcdef01234567";

    #[test]
    fn restricts_the_exact_source_and_keeps_tracker_discovery_on_fallback() {
        let base = format!("magnet:?xt=urn:btih:{HASH}");
        let url = "https%3A%2F%2Fnyaa.si%2Fdownload%2F123.torrent";
        assert_eq!(source_id(&format!("{base}&xs={url}")), Some(123));
        assert_eq!(source_id(&format!("{base}&xs={url}&xs={url}")), None);
        for source in [
            "http://localhost:5000",
            "file:///test",
            "https://nyaa.si:443/download/1.torrent",
            "https://nyaa.si@other.com/download/1.torrent",
        ] {
            assert_eq!(source_id(&format!("{base}&xs={source}")), None);
        }
        let fallback = Magnet::parse(&fallback_magnet(HASH).unwrap()).unwrap();
        assert_eq!(fallback.as_id20().unwrap().as_string(), HASH);
        assert_eq!(fallback.trackers, TRACKERS);
    }

    fn single_file(name: &str) -> Vec<u8> {
        format!("d8:announce{}:{}4:infod6:lengthi5e4:name{}:{}12:piece lengthi16384e6:pieces20:12345678901234567890ee", TRACKERS[0].len(), TRACKERS[0], name.len(), name).into_bytes()
    }

    #[test]
    fn verifies_the_raw_info_hash_paths_piece_count_and_tracker_list() {
        let original = single_file("Series - 01.mkv");
        let hash = librqbit::torrent_from_bytes::<ByteBuf>(&original)
            .unwrap()
            .info_hash
            .as_string();
        assert!(verify_torrent(&original, HASH).is_err());
        assert!(verify_torrent(b"<html>not a torrent</html>", &hash).is_err());
        let safe = verify_torrent(&original, &hash).unwrap();
        let parsed = librqbit::torrent_from_bytes::<ByteBuf>(&safe.bytes).unwrap();
        assert_eq!(parsed.info_hash.as_string(), hash);
        assert_eq!(
            parsed.iter_announce().next().unwrap().as_ref(),
            TRACKERS[0].as_bytes()
        );
        let untrusted = String::from_utf8(original.clone()).unwrap().replace(
            &format!("{}:{}", TRACKERS[0].len(), TRACKERS[0]),
            "16:http://127.0.0.1",
        );
        let safe = verify_torrent(untrusted.as_bytes(), &hash).unwrap();
        let parsed = librqbit::torrent_from_bytes::<ByteBuf>(&safe.bytes).unwrap();
        assert_eq!(parsed.iter_announce().count(), 0);
        let invalid = String::from_utf8(original)
            .unwrap()
            .replace("lengthi5e", "lengthi32768e");
        for bad in [
            single_file(".."),
            single_file("AUX.mkv"),
            invalid.into_bytes(),
        ] {
            let hash = librqbit::torrent_from_bytes::<ByteBuf>(&bad)
                .unwrap()
                .info_hash
                .as_string();
            assert!(verify_torrent(&bad, &hash).is_err());
        }
    }

    #[tokio::test]
    async fn opens_verified_season_without_dht_and_selects_only_the_requested_file() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("pack");
        std::fs::create_dir(&source).unwrap();
        for n in [1, 2, 12] {
            std::fs::write(
                source.join(format!("Fool Night - {n:02} [1080p].mkv")),
                vec![n; n as usize * 10000],
            )
            .unwrap();
        }
        let torrent = create_torrent(&source, Default::default()).await.unwrap();
        let hash = torrent.info_hash().as_string();
        let verified = verify_torrent(&torrent.as_bytes().unwrap(), &hash).unwrap();
        assert_eq!(
            episode::pack_episodes(&verified.files).unwrap(),
            vec![1, 2, 12]
        );
        let nyaa = NyaaTorrents::new().unwrap();
        nyaa.cache.lock().await.push_back(Arc::new(verified));
        let session = Session::new_with_opts(
            root.path().join("downloads"),
            SessionOptions {
                disable_dht: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let base = format!("magnet:?xt=urn:btih:{hash}");
        assert!(session
            .add_torrent(
                AddTorrent::from_url(&base),
                Some(AddTorrentOptions {
                    list_only: true,
                    ..Default::default()
                })
            )
            .await
            .is_err());
        let api = Api::new(session, None, None);
        let magnet = format!("{base}&xs=https%3A%2F%2Fnyaa.si%2Fdownload%2F123.torrent");
        let mut torrent_id = None;
        for episode in ["01", "12", "02"] {
            let result =
                super::super::start_streaming_torrent(&api, &nyaa, &magnet, &hash, Some(episode))
                    .await
                    .unwrap();
            assert_eq!(*torrent_id.get_or_insert(result.id), result.id);
            let selected: Vec<_> = result
                .details
                .files
                .unwrap()
                .into_iter()
                .filter(|file| file.included)
                .collect();
            assert_eq!(selected.len(), 1);
            assert!(selected[0].name.contains(&format!(" - {episode} ")));
        }
        api.session().stop().await;
    }
}
