use std::cmp::Reverse;

use librqbit::TorrentStatsState;
use serde::Serialize;

use super::{
    ledger::{Ledger, LedgerEntry},
    policy::{share_ratio, DEFAULT_TARGET_RATIO},
    snapshot::{TorrentSnapshot, Transfer},
    SeedingManager, SeedingState,
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SeedingEpisode {
    info_hash: String,
    name: String,
    status: &'static str,
    #[serde(flatten)]
    transfer: Transfer,
    uploaded_bytes: u64,
    ratio: f64,
    added_at: u64,
    last_active_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedingOverview {
    target_ratio: f64,
    default_target_ratio: f64,
    cache_limit_bytes: u64,
    cache_used_bytes: u64,
    total_uploaded_bytes: u64,
    upload_speed_mbps: f64,
    upload_limit_bps: Option<u32>,
    episodes: Vec<SeedingEpisode>,
}

fn status_label(snapshot: &TorrentSnapshot, active: bool) -> &'static str {
    if active {
        return "streaming";
    }
    match snapshot.state {
        TorrentStatsState::Error => "error",
        TorrentStatsState::Initializing => "checking",
        _ if snapshot.finished => "seeding",
        _ if snapshot.paused => "partial",
        _ => "downloading",
    }
}

fn episode_name(snapshot: &TorrentSnapshot, entry: &LedgerEntry) -> String {
    entry
        .name
        .as_ref()
        .or(snapshot.name.as_ref())
        .cloned()
        .unwrap_or_else(|| snapshot.info_hash[..12].to_string())
}

impl SeedingEpisode {
    fn new(snapshot: &TorrentSnapshot, entry: &LedgerEntry, active: bool) -> Self {
        Self {
            info_hash: snapshot.info_hash.clone(),
            name: episode_name(snapshot, entry),
            status: status_label(snapshot, active),
            transfer: snapshot.transfer,
            uploaded_bytes: entry.uploaded_bytes,
            ratio: share_ratio(entry.uploaded_bytes, snapshot.transfer.size_bytes),
            added_at: entry.added_at,
            last_active_at: entry.last_active_at,
            error: snapshot.error.clone(),
        }
    }
}

impl SeedingState {
    fn episode(&self, snapshot: &TorrentSnapshot) -> SeedingEpisode {
        let active = self.active.contains(&snapshot.info_hash);
        let entry = self.ledger.episodes.get(&snapshot.info_hash);
        SeedingEpisode::new(snapshot, entry.unwrap_or(&LedgerEntry::default()), active)
    }

    pub(super) fn overview(&self, snapshots: &[TorrentSnapshot], limit: u64) -> SeedingOverview {
        let mut episodes: Vec<_> = snapshots
            .iter()
            .map(|snapshot| self.episode(snapshot))
            .collect();
        episodes.sort_by_key(|episode| {
            Reverse((episode.status == "streaming", episode.last_active_at))
        });
        SeedingOverview::new(&self.ledger, episodes, limit)
    }
}

fn total_speed(episodes: &[SeedingEpisode]) -> f64 {
    episodes
        .iter()
        .map(|episode| episode.transfer.upload_speed_mbps)
        .sum()
}

impl SeedingOverview {
    fn new(ledger: &Ledger, episodes: Vec<SeedingEpisode>, cache_limit_bytes: u64) -> Self {
        let sizes = episodes.iter().map(|episode| episode.transfer.size_bytes);
        let uploads = episodes.iter().map(|episode| episode.uploaded_bytes);
        Self {
            target_ratio: ledger.target_ratio,
            default_target_ratio: DEFAULT_TARGET_RATIO,
            cache_limit_bytes,
            cache_used_bytes: sizes.fold(0, u64::saturating_add),
            total_uploaded_bytes: uploads.fold(0, u64::saturating_add),
            upload_speed_mbps: total_speed(&episodes),
            upload_limit_bps: ledger.upload_limit_bps,
            episodes,
        }
    }
}

impl SeedingManager {
    pub async fn overview(&self) -> SeedingOverview {
        let mut inner = self.inner.lock().await;
        let snapshots = self.snapshots();
        inner.record_uploads(&snapshots);
        inner.overview(&snapshots, self.limit(&snapshots).await)
    }
}
