use std::{sync::Arc, time::Duration};

use librqbit::{
    api::{Api, TorrentIdOrHash},
    ManagedTorrent, TorrentStatsState,
};

use super::{
    cache,
    policy::{decide, plan_evictions, share_ratio, CacheItem, PolicyInput, SeedAction},
    snapshot::TorrentSnapshot,
    SeedingManager, SeedingState,
};

const RECONCILE_INTERVAL: Duration = Duration::from_secs(5);

impl SeedingState {
    fn action(&self, snapshot: &TorrentSnapshot) -> SeedAction {
        let entry = self.ledger.episodes.get(&snapshot.info_hash);
        let uploaded = entry.map(|entry| entry.uploaded_bytes).unwrap_or(0);
        let input = PolicyInput {
            active: self.active.contains(&snapshot.info_hash),
            state: snapshot.state,
            paused: snapshot.paused,
            finished: snapshot.finished,
            ratio: share_ratio(uploaded, snapshot.transfer.size_bytes),
        };
        decide(input, self.ledger.target_ratio)
    }

    fn evictions(
        &self,
        snapshots: &[TorrentSnapshot],
        removals: &[String],
        limit: u64,
    ) -> Vec<String> {
        let retained: Vec<_> = snapshots
            .iter()
            .filter(|snapshot| !removals.contains(&snapshot.info_hash))
            .map(|snapshot| self.cache_item(snapshot))
            .collect();
        plan_evictions(&retained, limit)
    }

    pub(super) fn cache_item(&self, snapshot: &TorrentSnapshot) -> CacheItem {
        let entry = self.ledger.episodes.get(&snapshot.info_hash);
        CacheItem {
            info_hash: snapshot.info_hash.clone(),
            size_bytes: snapshot.transfer.size_bytes,
            last_active_at: entry.map(|entry| entry.last_active_at).unwrap_or(0),
            active: self.active.contains(&snapshot.info_hash),
        }
    }
}

fn is_downloading(handle: &ManagedTorrent) -> bool {
    let stats = handle.stats();
    matches!(stats.state, TorrentStatsState::Live) && !stats.finished
}

// librqbit backs off from a lost peer for up to an hour. Only a new live state starts over.
async fn renew_peers(api: &Api, id: TorrentIdOrHash) -> Result<(), String> {
    let failed = |error| format!("The download could not reconnect: {error}");
    api.api_torrent_action_pause(id).await.map_err(failed)?;
    if api.mgr_handle(id).is_ok_and(|handle| handle.is_paused()) {
        api.api_torrent_action_start(id).await.map_err(failed)?;
    }
    Ok(())
}

impl SeedingManager {
    // The lock keeps the reconciler and a VPN switch away from the briefly paused torrent.
    pub async fn reconnect(&self, id: usize) -> Result<(), String> {
        let mut inner = self.inner.lock().await;
        let api = self.engine.api();
        let id = TorrentIdOrHash::Id(id);
        let handle = api.mgr_handle(id).map_err(|error| error.to_string())?;
        let info_hash = handle.info_hash().as_string();
        if !inner.active.contains(&info_hash) || !is_downloading(&handle) {
            return Ok(());
        }
        inner.record_uploads(&self.snapshots());
        inner.seen_uploaded.remove(&info_hash);
        renew_peers(&api, id).await
    }

    pub fn spawn_reconciler(self: &Arc<Self>) {
        let manager = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                manager.reconcile().await;
                tokio::time::sleep(RECONCILE_INTERVAL).await;
            }
        });
    }

    pub async fn reconcile(&self) {
        let mut inner = self.inner.lock().await;
        let snapshots = self.snapshots();
        inner.record_uploads(&snapshots);
        inner.retain_managed(&snapshots);
        let removals = self.removals(&inner, &snapshots).await;
        for info_hash in removals {
            if let Err(error) = self.delete_locked(&mut inner, &info_hash).await {
                eprintln!("could not remove cached episode {info_hash}: {error}");
            }
        }
        self.save_locked(&mut inner, false).await;
    }

    async fn removals(&self, inner: &SeedingState, snapshots: &[TorrentSnapshot]) -> Vec<String> {
        let mut removals = Vec::new();
        for snapshot in snapshots {
            match inner.action(snapshot) {
                SeedAction::Remove => removals.push(snapshot.info_hash.clone()),
                action => self.update_activity(snapshot, action).await,
            }
        }
        if snapshots.len() > removals.len() {
            let limit = self.limit(snapshots).await;
            removals.extend(inner.evictions(snapshots, &removals, limit));
        }
        removals
    }

    async fn update_activity(&self, snapshot: &TorrentSnapshot, action: SeedAction) {
        let id = TorrentIdOrHash::Id(snapshot.id);
        let result = match action {
            SeedAction::Resume => self.engine.api().api_torrent_action_start(id).await,
            SeedAction::Pause => self.engine.api().api_torrent_action_pause(id).await,
            SeedAction::Keep | SeedAction::Remove => return,
        };
        if let Err(error) = result {
            eprintln!(
                "seeding policy could not update torrent {}: {error}",
                snapshot.info_hash
            );
        }
    }

    pub(super) async fn delete_locked(
        &self,
        inner: &mut SeedingState,
        info_hash: &str,
    ) -> Result<(), String> {
        self.delete_torrent(info_hash).await?;
        cache::remove_episode(self.download_dir.join(info_hash)).await?;
        inner.ledger.episodes.remove(info_hash);
        inner.seen_uploaded.remove(info_hash);
        inner.dirty = true;
        Ok(())
    }

    async fn delete_torrent(&self, info_hash: &str) -> Result<(), String> {
        let id20 = TorrentIdOrHash::parse(info_hash)
            .map_err(|error| format!("The episode identifier is invalid: {error}"))?;
        if self.engine.api().mgr_handle(id20).is_ok() {
            self.engine
                .api()
                .api_torrent_action_delete(id20)
                .await
                .map_err(|error| format!("The cached episode could not be removed: {error}"))?;
        }
        Ok(())
    }
}
