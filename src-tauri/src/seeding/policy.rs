use librqbit::TorrentStatsState;

pub(super) const DEFAULT_TARGET_RATIO: f64 = 1.5;
const GIB: u64 = 1024 * 1024 * 1024;
const CACHE_LIMIT_BYTES: u64 = 60 * GIB;
pub(super) const RESERVE_BYTES: u64 = 2 * GIB;
const MIN_TARGET_RATIO: f64 = 0.5;
const MAX_TARGET_RATIO: f64 = 10.0;
pub(super) const MIN_UPLOAD_LIMIT_BPS: u32 = 64 * 1024;
pub(super) const MAX_UPLOAD_LIMIT_BPS: u32 = 1024 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SeedAction {
    Keep,
    Resume,
    Pause,
    Remove,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct PolicyInput {
    pub(super) active: bool,
    pub(super) state: TorrentStatsState,
    pub(super) paused: bool,
    pub(super) finished: bool,
    pub(super) ratio: f64,
}

#[derive(Clone, Debug)]
pub(super) struct CacheItem {
    pub(super) info_hash: String,
    pub(super) size_bytes: u64,
    pub(super) last_active_at: u64,
    pub(super) active: bool,
}

pub(super) fn cache_limit(available: Option<u64>, cached: u64) -> u64 {
    let Some(free) = available else {
        return CACHE_LIMIT_BYTES;
    };
    free.saturating_add(cached)
        .saturating_sub(RESERVE_BYTES)
        .min(CACHE_LIMIT_BYTES)
}

pub(super) fn validate_target_ratio(ratio: f64) -> Result<f64, String> {
    if !ratio.is_finite() || !(MIN_TARGET_RATIO..=MAX_TARGET_RATIO).contains(&ratio) {
        return Err(format!(
            "Choose a seeding ratio between {MIN_TARGET_RATIO} and {MAX_TARGET_RATIO}."
        ));
    }
    Ok((ratio * 100.0).round() / 100.0)
}

pub(super) fn validate_upload_limit(bytes_per_second: Option<u64>) -> Result<Option<u32>, String> {
    let Some(bytes_per_second) = bytes_per_second else {
        return Ok(None);
    };
    u32::try_from(bytes_per_second)
        .ok()
        .filter(|limit| (MIN_UPLOAD_LIMIT_BPS..=MAX_UPLOAD_LIMIT_BPS).contains(limit))
        .map(Some)
        .ok_or_else(upload_limit_error)
}

fn upload_limit_error() -> String {
    format!(
        "Choose an upload limit between {} KiB/s and {} MiB/s, or remove the limit.",
        MIN_UPLOAD_LIMIT_BPS / 1024,
        MAX_UPLOAD_LIMIT_BPS / 1024 / 1024
    )
}

pub(super) fn share_ratio(uploaded_bytes: u64, size_bytes: u64) -> f64 {
    if size_bytes == 0 {
        return 0.0;
    }
    uploaded_bytes as f64 / size_bytes as f64
}

pub(super) fn decide(input: PolicyInput, target_ratio: f64) -> SeedAction {
    if input.active {
        return SeedAction::Keep;
    }
    match input.state {
        TorrentStatsState::Initializing | TorrentStatsState::Error => SeedAction::Keep,
        _ if input.finished && input.ratio >= target_ratio => SeedAction::Remove,
        _ if input.finished && input.paused => SeedAction::Resume,
        _ if input.finished || input.paused => SeedAction::Keep,
        _ => SeedAction::Pause,
    }
}

pub(super) fn plan_evictions(items: &[CacheItem], limit: u64) -> Vec<String> {
    let used = items
        .iter()
        .fold(0u64, |total, item| total.saturating_add(item.size_bytes));
    if used <= limit {
        return Vec::new();
    }
    let mut candidates: Vec<_> = items.iter().filter(|item| !item.active).collect();
    candidates.sort_by_key(|item| item.last_active_at);
    oldest_first(candidates, used, limit)
}

fn oldest_first(candidates: Vec<&CacheItem>, mut used: u64, limit: u64) -> Vec<String> {
    let mut evicted = Vec::new();
    for item in candidates {
        if used <= limit {
            break;
        }
        used = used.saturating_sub(item.size_bytes);
        evicted.push(item.info_hash.clone());
    }
    evicted
}
