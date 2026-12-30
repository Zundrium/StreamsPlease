use std::{
    collections::{HashSet, VecDeque},
    sync::Arc,
    time::Duration,
};

use librqbit::{ByteBuf, ParsedTorrent, TorrentMetaV1Info};
use reqwest::Url;
use tokio::sync::Mutex;

use super::{
    bencode::parse_torrent,
    link::{named_magnet, network::is_public_tracker},
};
use crate::providers::{ProviderState, TorrentSource};

const MAX_CACHED: usize = 6;

fn magnet_trackers(magnet: &str) -> Vec<String> {
    let Ok(url) = Url::parse(magnet) else {
        return Vec::new();
    };
    url.query_pairs()
        .filter(|(key, tracker)| key == "tr" && is_public_tracker(tracker))
        .map(|(_, tracker)| tracker.into_owned())
        .collect()
}

pub(super) fn fallback_magnet(
    magnet: &str,
    hash: &str,
    source: &TorrentSource,
) -> Result<String, String> {
    let mut fallback = named_magnet(hash, "")?;
    let listed = magnet_trackers(magnet);
    let mut seen = HashSet::new();
    for tracker in listed.iter().chain(source.trackers()) {
        if seen.insert(tracker) {
            fallback.query_pairs_mut().append_pair("tr", tracker);
        }
    }
    Ok(fallback.into())
}

pub(crate) struct VerifiedTorrent {
    pub bytes: Vec<u8>,
    pub files: Vec<(String, u64)>,
    hash: String,
    source: TorrentSource,
}

type Verified = Result<VerifiedTorrent, String>;

fn verify_torrent(body: &[u8], hash: &str, source: TorrentSource) -> Verified {
    let parsed = parse_torrent(body)
        .map_err(|_| format!("{} returned invalid torrent metadata.", source.label()))?;
    if parsed.meta.info_hash.as_string() != hash {
        return Err("The torrent file does not match the selected release.".into());
    }
    Ok(VerifiedTorrent {
        files: verified_files(&parsed.meta.info)?,
        bytes: filtered_torrent(&parsed, source.trackers()),
        hash: hash.into(),
        source,
    })
}

fn verified_files(info: &TorrentMetaV1Info<ByteBuf<'_>>) -> Result<Vec<(String, u64)>, String> {
    if info.private
        || info.piece_length == 0
        || info.pieces.is_empty()
        || info.pieces.len() % 20 != 0
    {
        return Err("The torrent file is private or has unsupported metadata.".into());
    }
    let files = super::files::checked_files(info)?;
    verify_piece_count(info)?;
    Ok(files)
}

fn verify_piece_count(info: &TorrentMetaV1Info<ByteBuf<'_>>) -> Result<(), String> {
    let total = info
        .iter_file_lengths()
        .map_err(|error| error.to_string())?
        .try_fold(0_u64, u64::checked_add);
    if total.map(|len| len.div_ceil(u64::from(info.piece_length)))
        != Some((info.pieces.len() / 20) as u64)
    {
        return Err("The torrent file has an invalid piece count.".into());
    }
    Ok(())
}

fn filtered_torrent(parsed: &ParsedTorrent<ByteBuf<'_>>, trackers: &[String]) -> Vec<u8> {
    let mut bytes = tracker_list(parsed, trackers);
    bytes.extend_from_slice(b"e4:info");
    bytes.extend_from_slice(parsed.info_bytes.as_ref());
    bytes.push(b'e');
    bytes
}

fn tracker_list(parsed: &ParsedTorrent<ByteBuf<'_>>, trackers: &[String]) -> Vec<u8> {
    let mut bytes = b"d13:announce-listl".to_vec();
    let listed = |tracker: &str| {
        parsed
            .meta
            .iter_announce()
            .any(|url| url.as_ref() == tracker.as_bytes())
    };
    for tracker in trackers {
        if listed(tracker) {
            bytes.extend_from_slice(format!("l{}:{tracker}e", tracker.len()).as_bytes());
        }
    }
    bytes
}

pub(crate) struct SourceTorrents {
    pub(super) providers: Arc<ProviderState>,
    cache: Mutex<VecDeque<Arc<VerifiedTorrent>>>,
}

impl SourceTorrents {
    pub(crate) fn new(providers: Arc<ProviderState>) -> Self {
        Self {
            providers,
            cache: Mutex::new(VecDeque::new()),
        }
    }

    pub(crate) async fn get(
        &self,
        source: &TorrentSource,
        hash: &str,
    ) -> Result<Arc<VerifiedTorrent>, String> {
        let mut cache = tokio::time::timeout(Duration::from_secs(2), self.cache.lock())
            .await
            .map_err(|_| "Another torrent file is still loading.".to_string())?;
        if let Some(torrent) = cache.iter().find(|torrent| torrent.serves(source, hash)) {
            return Ok(Arc::clone(torrent));
        }
        let torrent = Arc::new(download(source, hash).await?);
        remember(&mut cache, Arc::clone(&torrent));
        Ok(torrent)
    }
}

fn remember(cache: &mut VecDeque<Arc<VerifiedTorrent>>, torrent: Arc<VerifiedTorrent>) {
    cache.push_front(torrent);
    cache.truncate(MAX_CACHED);
}

impl VerifiedTorrent {
    fn serves(&self, source: &TorrentSource, hash: &str) -> bool {
        self.hash == hash && self.source.same_provider(source)
    }
}

async fn download(source: &TorrentSource, hash: &str) -> Verified {
    let bytes = source.download().await?;
    let (source, hash) = (source.clone(), hash.to_owned());
    tokio::task::spawn_blocking(move || verify_torrent(&bytes, &hash, source))
        .await
        .map_err(|_| "Unable to inspect the torrent file.".to_string())?
}

#[cfg(test)]
mod tests;
