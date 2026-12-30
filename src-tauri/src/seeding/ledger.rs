use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    normalize_info_hash, now_millis,
    policy::{validate_target_ratio, validate_upload_limit, DEFAULT_TARGET_RATIO},
    snapshot::TorrentSnapshot,
    SeedingManager, SeedingState,
};

pub(super) const LEDGER_FILE_NAME: &str = "seeding.json";
const LEDGER_SAVE_INTERVAL: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct LedgerEntry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) name: Option<String>,
    pub(super) added_at: u64,
    pub(super) last_active_at: u64,
    pub(super) uploaded_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Ledger {
    pub(super) target_ratio: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) upload_limit_bps: Option<u32>,
    pub(super) episodes: HashMap<String, LedgerEntry>,
}

impl Default for Ledger {
    fn default() -> Self {
        Self {
            target_ratio: DEFAULT_TARGET_RATIO,
            upload_limit_bps: None,
            episodes: HashMap::new(),
        }
    }
}

impl LedgerEntry {
    fn parse(value: &Value) -> Option<Self> {
        let entry = value.as_object()?;
        let number = |key: &str| entry.get(key).and_then(Value::as_u64).unwrap_or(0);
        let name = entry
            .get("name")
            .and_then(Value::as_str)
            .map(|name| name.chars().take(512).collect::<String>())
            .filter(|name| !name.trim().is_empty());
        Some(Self {
            name,
            added_at: number("addedAt"),
            last_active_at: number("lastActiveAt"),
            uploaded_bytes: number("uploadedBytes"),
        })
    }

    fn record_upload(&mut self, snapshot: &TorrentSnapshot, previous: Option<u64>) -> bool {
        if self.name.is_none() {
            self.name = snapshot.name.clone();
        }
        let total = accumulate_upload(
            self.uploaded_bytes,
            previous,
            snapshot.session_uploaded_bytes,
        );
        let changed = self.uploaded_bytes != total;
        self.uploaded_bytes = total;
        changed
    }
}

pub(super) fn parse_ledger(source: &str) -> Ledger {
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(source) else {
        return Ledger::default();
    };
    let ratio = root.get("targetRatio").and_then(Value::as_f64);
    let limit = root.get("uploadLimitBps").and_then(Value::as_u64);
    Ledger {
        target_ratio: ratio
            .and_then(|ratio| validate_target_ratio(ratio).ok())
            .unwrap_or(DEFAULT_TARGET_RATIO),
        upload_limit_bps: validate_upload_limit(limit).ok().flatten(),
        episodes: parse_episodes(root.get("episodes")),
    }
}

fn parse_episodes(value: Option<&Value>) -> HashMap<String, LedgerEntry> {
    let Some(episodes) = value.and_then(Value::as_object) else {
        return HashMap::new();
    };
    episodes
        .iter()
        .filter_map(|(hash, value)| Some((normalize_info_hash(hash)?, LedgerEntry::parse(value)?)))
        .collect()
}

pub(super) fn accumulate_upload(total: u64, last_seen: Option<u64>, current: u64) -> u64 {
    let delta = match last_seen {
        Some(previous) if current >= previous => current - previous,
        _ => current,
    };
    total.saturating_add(delta)
}

impl Ledger {
    pub(super) fn read(path: &Path) -> Self {
        fs::read_to_string(path)
            .map(|source| parse_ledger(&source))
            .unwrap_or_default()
    }

    pub(super) fn entry(&mut self, hash: &str, now: u64) -> &mut LedgerEntry {
        self.episodes
            .entry(hash.into())
            .or_insert_with(|| LedgerEntry {
                added_at: now,
                last_active_at: now,
                ..Default::default()
            })
    }
}

impl SeedingState {
    pub(super) fn record_uploads(&mut self, snapshots: &[TorrentSnapshot]) {
        let now = now_millis();
        for snapshot in snapshots {
            let hash = &snapshot.info_hash;
            let previous = self
                .seen_uploaded
                .insert(hash.clone(), snapshot.session_uploaded_bytes);
            let entry = self.ledger.entry(hash, now);
            self.dirty |= entry.record_upload(snapshot, previous);
        }
    }

    pub(super) fn retain_managed(&mut self, snapshots: &[TorrentSnapshot]) {
        let managed: HashSet<_> = snapshots
            .iter()
            .map(|snapshot| &snapshot.info_hash)
            .collect();
        let before = self.ledger.episodes.len();
        self.ledger
            .episodes
            .retain(|hash, _| managed.contains(hash) || self.active.contains(hash));
        self.dirty |= self.ledger.episodes.len() != before;
    }
}

impl SeedingManager {
    pub(super) async fn save_locked(&self, inner: &mut SeedingState, force: bool) {
        if !inner.dirty || (!force && inner.last_saved.elapsed() < LEDGER_SAVE_INTERVAL) {
            return;
        }
        let Ok(contents) = serde_json::to_string(&inner.ledger) else {
            return;
        };
        match save(self.ledger_path.clone(), contents).await {
            Ok(()) => {
                inner.dirty = false;
                inner.last_saved = Instant::now();
            }
            Err(error) => eprintln!("could not save the seeding ledger: {error}"),
        }
    }
}

async fn save(path: PathBuf, contents: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let temporary = path.with_extension("json.tmp");
        fs::write(&temporary, contents)?;
        fs::rename(&temporary, &path)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}
