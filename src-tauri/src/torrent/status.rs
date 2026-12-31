use std::sync::{Mutex, PoisonError};

use librqbit::{
    api::{Api, LiveStats, TorrentIdOrHash},
    dht::Id20,
    ApiError, TorrentStats, TorrentStatsState,
};
use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub(super) struct Pieces {
    piece_count: u32,
    piece_ranges: Vec<u32>,
}

impl Pieces {
    pub(super) fn parse(debug_bitfield: &str) -> Self {
        let mut pieces = Self::default();
        for value in piece_list(debug_bitfield).unwrap_or_default().split(',') {
            match value.trim() {
                "0" => pieces.push(false),
                "1" => pieces.push(true),
                _ => {}
            }
        }
        pieces
    }

    fn push(&mut self, have: bool) {
        let index = self.piece_count;
        self.piece_count += 1;
        if !have {
            return;
        }
        match self.piece_ranges.last_mut() {
            Some(end) if *end == index => *end += 1,
            _ => self.piece_ranges.extend([index, index + 1]),
        }
    }
}

fn piece_list(debug_bitfield: &str) -> Option<&str> {
    let (_, values) = debug_bitfield.rsplit_once('[')?;
    let (values, _) = values.rsplit_once(']')?;
    Some(values)
}

type PieceKey = (Id20, u64);

#[derive(Default)]
pub(super) struct PieceCache(Mutex<Option<(PieceKey, Pieces)>>);

impl PieceCache {
    pub(super) fn get(&self, key: PieceKey, load: impl FnOnce() -> Option<Pieces>) -> Pieces {
        let mut cached = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if cached.as_ref().is_none_or(|(current, _)| *current != key) {
            *cached = load().map(|pieces| (key, pieces));
        }
        cached
            .as_ref()
            .map(|(_, pieces)| pieces.clone())
            .unwrap_or_default()
    }
}

#[derive(Serialize)]
struct Speed {
    mbps: f64,
    human_readable: String,
}

#[derive(Serialize)]
struct Live {
    download_speed: Speed,
    peers: usize,
}

impl From<&LiveStats> for Live {
    fn from(live: &LiveStats) -> Self {
        Self {
            download_speed: Speed {
                mbps: (live.download_speed.mbps * 100.0).round() / 100.0,
                human_readable: live.download_speed.to_string(),
            },
            peers: live.snapshot.peer_stats.live,
        }
    }
}

#[derive(Serialize)]
pub struct StreamStatus {
    state: TorrentStatsState,
    error: Option<String>,
    file_bytes: Option<u64>,
    progress_bytes: u64,
    finished: bool,
    #[serde(flatten)]
    pieces: Pieces,
    live: Option<Live>,
}

impl StreamStatus {
    pub(super) fn read(
        api: &Api,
        cache: &PieceCache,
        id: TorrentIdOrHash,
        file_id: usize,
    ) -> Result<Self, ApiError> {
        let handle = api.mgr_handle(id)?;
        let stats = handle.stats();
        let have_bytes = stats.file_progress.iter().sum();
        let key = (handle.info_hash(), have_bytes);
        let load = || Some(Pieces::parse(&api.api_dump_haves(id).ok()?));
        Ok(Self::new(stats, cache.get(key, load), file_id))
    }

    fn new(stats: TorrentStats, pieces: Pieces, file_id: usize) -> Self {
        Self {
            state: stats.state,
            error: stats.error,
            file_bytes: stats.file_progress.get(file_id).copied(),
            progress_bytes: stats.progress_bytes,
            finished: stats.finished,
            pieces,
            live: stats.live.as_ref().map(Live::from),
        }
    }
}
