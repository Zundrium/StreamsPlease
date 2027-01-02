mod cache;
mod ledger;
mod overview;
mod policy;
mod reconcile;
mod snapshot;
mod space;

use std::{
    collections::{HashMap, HashSet},
    future::Future,
    num::NonZeroU32,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use librqbit::api::{Api, TorrentIdOrHash};
use tauri::State;
use tokio::sync::Mutex;

use crate::torrent::{EngineSlot, TorrentState};
use ledger::{Ledger, LEDGER_FILE_NAME};
use policy::{validate_target_ratio, validate_upload_limit};

pub use cache::{prepare_session_directory, purge_orphaned_media};
pub use overview::SeedingOverview;

const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

struct SeedingState {
    ledger: Ledger,
    active: HashSet<String>,
    seen_uploaded: HashMap<String, u64>,
    dirty: bool,
    last_saved: Instant,
}

impl SeedingState {
    fn new(ledger: Ledger) -> Self {
        Self {
            ledger,
            active: HashSet::new(),
            seen_uploaded: HashMap::new(),
            dirty: true,
            last_saved: Instant::now(),
        }
    }
}

pub struct SeedingManager {
    engine: Arc<EngineSlot>,
    download_dir: PathBuf,
    ledger_path: PathBuf,
    inner: Mutex<SeedingState>,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

pub fn normalize_info_hash(value: &str) -> Option<String> {
    let trimmed = value.trim();
    (trimmed.len() == 40 && trimmed.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| trimmed.to_ascii_lowercase())
}

fn apply_upload_limit(api: &Api, limit: Option<u32>) {
    api.session()
        .ratelimits
        .set_upload_bps(limit.and_then(NonZeroU32::new));
}

impl SeedingManager {
    pub fn new(engine: Arc<EngineSlot>, download_dir: PathBuf, ledger_dir: &Path) -> Arc<Self> {
        let ledger_path = ledger_dir.join(LEDGER_FILE_NAME);
        let ledger = Ledger::read(&ledger_path);
        apply_upload_limit(&engine.api(), ledger.upload_limit_bps);
        Arc::new(Self {
            engine,
            download_dir,
            ledger_path,
            inner: Mutex::new(SeedingState::new(ledger)),
        })
    }

    fn info_hash_for_id(&self, id: usize) -> Option<String> {
        self.engine
            .api()
            .mgr_handle(TorrentIdOrHash::Id(id))
            .ok()
            .map(|handle| handle.info_hash().as_string())
    }

    pub async fn pause_during<T>(&self, change: impl Future<Output = T>) -> T {
        let mut inner = self.inner.lock().await;
        inner.record_uploads(&self.snapshots());
        let result = change.await;
        inner.seen_uploaded.clear();
        apply_upload_limit(&self.engine.api(), inner.ledger.upload_limit_bps);
        result
    }

    pub async fn wait_for_active(&self) {
        let active = self.inner.lock().await.active.clone();
        let api = self.engine.api();
        let ids = active.iter().flat_map(|hash| TorrentIdOrHash::parse(hash));
        for handle in ids.flat_map(|id| api.mgr_handle(id)) {
            let _ = tokio::time::timeout(CHECK_TIMEOUT, handle.wait_until_initialized()).await;
        }
    }

    pub async fn begin_stream(&self, info_hash: &str) {
        let mut inner = self.inner.lock().await;
        inner.active.insert(info_hash.to_string());
        let now = now_millis();
        inner.ledger.entry(info_hash, now).last_active_at = now;
        inner.dirty = true;
    }

    pub async fn stream_started(&self, info_hash: &str, name: Option<String>) {
        let mut inner = self.inner.lock().await;
        if let (Some(entry), Some(name)) = (inner.ledger.episodes.get_mut(info_hash), name) {
            entry.name = Some(name.chars().take(512).collect());
            inner.dirty = true;
        }
    }

    pub async fn stream_failed(&self, info_hash: &str) {
        let mut inner = self.inner.lock().await;
        inner.active.remove(info_hash);
        inner.dirty = true;
    }

    pub async fn release(&self, id: usize) -> Result<(), String> {
        let info_hash = self
            .info_hash_for_id(id)
            .ok_or_else(|| "This episode is no longer in the torrent session.".to_string())?;
        let mut inner = self.inner.lock().await;
        inner.active.remove(&info_hash);
        if let Some(entry) = inner.ledger.episodes.get_mut(&info_hash) {
            entry.last_active_at = now_millis();
        }
        inner.dirty = true;
        Ok(())
    }

    pub async fn remove(&self, info_hash: &str) -> Result<(), String> {
        let info_hash = normalize_info_hash(info_hash)
            .ok_or_else(|| "The episode identifier is not a valid info hash.".to_string())?;
        let mut inner = self.inner.lock().await;
        if inner.active.contains(&info_hash) {
            return Err("This episode is playing. Stop playback before removing it.".into());
        }
        self.delete_locked(&mut inner, &info_hash).await?;
        self.save_locked(&mut inner, true).await;
        Ok(())
    }

    pub async fn set_target_ratio(&self, ratio: f64) -> Result<SeedingOverview, String> {
        let ratio = validate_target_ratio(ratio)?;
        {
            let mut inner = self.inner.lock().await;
            inner.ledger.target_ratio = ratio;
            inner.dirty = true;
            self.save_locked(&mut inner, true).await;
        }
        self.reconcile().await;
        Ok(self.overview().await)
    }

    pub async fn set_upload_limit(
        &self,
        bytes_per_second: Option<u64>,
    ) -> Result<SeedingOverview, String> {
        let limit = validate_upload_limit(bytes_per_second)?;
        {
            let mut inner = self.inner.lock().await;
            inner.ledger.upload_limit_bps = limit;
            apply_upload_limit(&self.engine.api(), limit);
            inner.dirty = true;
            self.save_locked(&mut inner, true).await;
        }
        Ok(self.overview().await)
    }
}

#[tauri::command]
pub async fn seeding_overview(state: State<'_, TorrentState>) -> Result<SeedingOverview, String> {
    Ok(state.seeding().overview().await)
}

#[tauri::command]
pub async fn set_seeding_target_ratio(
    state: State<'_, TorrentState>,
    ratio: f64,
) -> Result<SeedingOverview, String> {
    state.seeding().set_target_ratio(ratio).await
}

#[tauri::command]
pub async fn set_seeding_upload_limit(
    state: State<'_, TorrentState>,
    bytes_per_second: Option<u64>,
) -> Result<SeedingOverview, String> {
    state.seeding().set_upload_limit(bytes_per_second).await
}

#[tauri::command]
pub async fn remove_torrent(
    state: State<'_, TorrentState>,
    info_hash: String,
) -> Result<(), String> {
    state.seeding().remove(&info_hash).await
}

#[cfg(test)]
mod tests;
