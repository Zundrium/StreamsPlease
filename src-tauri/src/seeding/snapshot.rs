use std::sync::Arc;

use librqbit::{ManagedTorrent, TorrentStats, TorrentStatsState};
use serde::Serialize;

use super::SeedingManager;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Transfer {
    pub(super) size_bytes: u64,
    pub(super) downloaded_bytes: u64,
    pub(super) upload_speed_mbps: f64,
    pub(super) peers: usize,
}

impl From<&TorrentStats> for Transfer {
    fn from(stats: &TorrentStats) -> Self {
        let live = stats.live.as_ref();
        let per_file = stats.file_progress.iter().copied().sum::<u64>();
        let downloaded_bytes = per_file.max(stats.progress_bytes);
        let remaining = stats.total_bytes.saturating_sub(stats.progress_bytes);
        Self {
            size_bytes: downloaded_bytes.saturating_add(remaining),
            downloaded_bytes,
            upload_speed_mbps: live.map(|live| live.upload_speed.mbps).unwrap_or(0.0),
            peers: live.map(|live| live.snapshot.peer_stats.live).unwrap_or(0),
        }
    }
}

pub(super) struct TorrentSnapshot {
    pub(super) id: usize,
    pub(super) info_hash: String,
    pub(super) name: Option<String>,
    pub(super) state: TorrentStatsState,
    pub(super) paused: bool,
    pub(super) finished: bool,
    pub(super) transfer: Transfer,
    pub(super) session_uploaded_bytes: u64,
    pub(super) error: Option<String>,
}

fn snapshot(id: usize, handle: &ManagedTorrent) -> TorrentSnapshot {
    let stats = handle.stats();
    TorrentSnapshot {
        id,
        info_hash: handle.info_hash().as_string(),
        name: handle.name(),
        state: stats.state,
        paused: handle.is_paused(),
        finished: stats.finished,
        transfer: Transfer::from(&stats),
        session_uploaded_bytes: stats.uploaded_bytes,
        error: stats.error,
    }
}

impl SeedingManager {
    pub(super) fn snapshots(&self) -> Vec<TorrentSnapshot> {
        let handles = self.engine.api().session().with_torrents(|torrents| {
            torrents
                .map(|(id, handle)| (id, Arc::clone(handle)))
                .collect::<Vec<_>>()
        });
        handles
            .iter()
            .map(|(id, handle)| snapshot(*id, handle))
            .collect()
    }
}
