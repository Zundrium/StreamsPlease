use std::path::Path;

use super::{
    policy::{cache_limit, plan_evictions, CacheItem, RESERVE_BYTES},
    snapshot::TorrentSnapshot,
    SeedingManager, SeedingState,
};

const NO_SPACE: &str =
    "This video needs more storage. Free up space or choose a smaller release. StreamsPlease keeps 2 GB free.";

#[cfg(unix)]
fn free_bytes(path: &Path) -> Option<u64> {
    let stats = rustix::fs::statvfs(path).ok()?;
    Some(stats.f_bavail.saturating_mul(stats.f_frsize))
}

#[cfg(windows)]
fn free_bytes(path: &Path) -> Option<u64> {
    use windows::{core::HSTRING, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    let mut available = 0;
    let path = HSTRING::from(path);
    unsafe { GetDiskFreeSpaceExW(&path, Some(&mut available), None, None) }.ok()?;
    Some(available)
}

fn reclaim(items: &[CacheItem], missing: u64) -> Result<Vec<String>, String> {
    let total = items
        .iter()
        .fold(0u64, |sum, item| sum.saturating_add(item.size_bytes));
    let inactive = items.iter().filter(|item| !item.active);
    let removable = inactive.fold(0u64, |sum, item| sum.saturating_add(item.size_bytes));
    if removable < missing {
        return Err(NO_SPACE.into());
    }
    Ok(plan_evictions(items, total - missing))
}

impl SeedingManager {
    async fn available(&self) -> Result<u64, String> {
        let path = self.download_dir.clone();
        tokio::task::spawn_blocking(move || free_bytes(&path))
            .await
            .ok()
            .flatten()
            .ok_or_else(|| "Could not check the space available for this video. Try again.".into())
    }

    pub(super) async fn limit(&self, snapshots: &[TorrentSnapshot]) -> u64 {
        let sizes = snapshots.iter().map(|item| item.transfer.downloaded_bytes);
        cache_limit(
            self.available().await.ok(),
            sizes.fold(0, u64::saturating_add),
        )
    }

    pub(crate) async fn make_space(&self, remaining: u64) -> Result<(), String> {
        if remaining == 0 {
            return Ok(());
        }
        let mut inner = self.inner.lock().await;
        let needed = remaining.saturating_add(RESERVE_BYTES);
        let missing = needed.saturating_sub(self.available().await?);
        if missing == 0 {
            return Ok(());
        }
        let evictions = reclaim(&inner.downloaded(&self.snapshots()), missing)?;
        self.clear_space(&mut inner, evictions, needed).await
    }

    async fn clear_space(
        &self,
        inner: &mut SeedingState,
        evictions: Vec<String>,
        needed: u64,
    ) -> Result<(), String> {
        for hash in evictions {
            self.delete_locked(inner, &hash).await?;
            if self.available().await? >= needed {
                return Ok(());
            }
        }
        Err(NO_SPACE.into())
    }
}

impl SeedingState {
    fn downloaded(&self, snapshots: &[TorrentSnapshot]) -> Vec<CacheItem> {
        snapshots
            .iter()
            .filter(|item| item.transfer.downloaded_bytes > 0)
            .map(|item| CacheItem {
                size_bytes: item.transfer.downloaded_bytes,
                ..self.cache_item(item)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(hash: &str, size_bytes: u64, active: bool) -> CacheItem {
        CacheItem {
            info_hash: hash.into(),
            size_bytes,
            active,
            last_active_at: size_bytes,
        }
    }

    #[test]
    fn storage_pressure_never_removes_active_media_or_purges_an_insufficient_cache() {
        let items = [
            item("active", 1, true),
            item("new", 5, false),
            item("old", 3, false),
        ];
        assert_eq!(reclaim(&items, 0).unwrap(), Vec::<String>::new());
        assert_eq!(reclaim(&items, 3).unwrap(), vec!["old"]);
        assert_eq!(reclaim(&items, 8).unwrap(), vec!["old", "new"]);
        assert_eq!(reclaim(&items, 9), Err(NO_SPACE.to_owned()));
        assert!(reclaim(&items, u64::MAX).is_err());
    }

    #[test]
    fn reads_available_space_on_the_cache_volume() {
        let dir = tempfile::tempdir().unwrap();
        assert!(free_bytes(dir.path()).is_some());
        assert!(free_bytes(&dir.path().join("missing")).is_none());
    }
}
