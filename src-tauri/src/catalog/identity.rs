use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

mod cache;
mod index;
mod source;

#[cfg(test)]
use cache::{parse_stored_source, write_cache_file};
use index::{build_index, entries_from_pairs, pairs_from_entries};
#[cfg(test)]
use source::{parse_fribb_source, source_covers_providers};

const FRIBB_IDENTITY_URL: &str = "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-offline-database-reduced.json";
const SOURCE_CACHE_FILE: &str = "identity-fribb-v1.json";
const LEARNED_CACHE_FILE: &str = "identity-learned-v1.json";
const CACHE_VERSION: u32 = 1;
const SOURCE_CACHE_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const MAX_SOURCE_RESPONSE_BYTES: usize = 20 * 1024 * 1024;
const MAX_SOURCE_CACHE_BYTES: usize = 20 * 1024 * 1024;
const MAX_LEARNED_CACHE_BYTES: usize = 2 * 1024 * 1024;
const MAX_SOURCE_ENTRIES: usize = 100_000;
const MAX_LEARNED_ENTRIES: usize = 10_000;
const MAX_PROVIDER_IDS_PER_ENTRY: usize = 8;
const MAX_PROVIDER_NAME_LENGTH: usize = 32;
const MAX_CLOCK_SKEW_SECONDS: u64 = 5 * 60;

#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub(super) struct ProviderId {
    pub(super) provider: String,
    pub(super) id: i64,
}

impl ProviderId {
    pub(super) fn mal(id: i64) -> Self {
        Self {
            provider: "mal".into(),
            id,
        }
    }

    pub(super) fn kitsu(id: i64) -> Self {
        Self {
            provider: "kitsu".into(),
            id,
        }
    }
}

#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
struct IdentityPair {
    anilist_id: i64,
    provider_id: ProviderId,
}

#[derive(Default)]
struct ResolverState {
    cache_dir: Option<PathBuf>,
    source: Option<StoredSource>,
    learned: BTreeSet<IdentityPair>,
    learned_unsaved: bool,
    index: Option<Arc<IdentityIndex>>,
    files_loaded: bool,
    source_retry_at: Option<Instant>,
    source_warnings: Vec<String>,
    load_warnings: Vec<String>,
}

pub(super) struct IdentityResolver {
    http: reqwest::Client,
    state: Mutex<ResolverState>,
}

pub(super) struct IdentityResolution {
    pub(super) anilist_by_provider_id: HashMap<ProviderId, i64>,
    pub(super) warnings: Vec<String>,
}

pub(super) struct ProviderResolution {
    pub(super) provider_id_by_anilist_id: HashMap<i64, i64>,
    pub(super) warnings: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredSource {
    version: u32,
    fetched_at: u64,
    entries: Vec<StoredIdentityEntry>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredLearned {
    version: u32,
    entries: Vec<StoredIdentityEntry>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredIdentityEntry {
    anilist_id: i64,
    provider_ids: BTreeMap<String, i64>,
}

#[derive(Deserialize)]
struct FribbIdentityEntry {
    anilist_id: Option<i64>,
    mal_id: Option<i64>,
    kitsu_id: Option<i64>,
}

#[derive(Default)]
struct IdentityIndex {
    by_provider_id: HashMap<ProviderId, i64>,
    provider_id_by_anilist_and_provider: HashMap<(i64, String), i64>,
    conflicts: usize,
}

impl IdentityResolver {
    pub(super) fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            state: Mutex::new(ResolverState::default()),
        }
    }

    pub(super) async fn resolve_ids(
        &self,
        provider_ids: &HashSet<ProviderId>,
        cache_dir: &Path,
    ) -> Result<IdentityResolution, String> {
        if provider_ids.len() > 200 || !provider_ids.iter().all(ProviderId::valid) {
            return Err("Invalid provider identity lookup.".into());
        }
        let providers = provider_ids.iter().map(|id| id.provider.clone()).collect();
        let (index, warnings) = self.resolve_index(cache_dir, &providers).await?;
        Ok(IdentityResolution {
            anilist_by_provider_id: index.anilist_ids(provider_ids),
            warnings,
        })
    }

    pub(super) async fn resolve_anilist_ids(
        &self,
        anilist_ids: &HashSet<i64>,
        provider: &str,
        cache_dir: &Path,
    ) -> Result<ProviderResolution, String> {
        validate_lookup(anilist_ids, provider)?;
        let providers = HashSet::from([provider.to_owned()]);
        let (index, warnings) = self.resolve_index(cache_dir, &providers).await?;
        Ok(ProviderResolution {
            provider_id_by_anilist_id: index.provider_ids(anilist_ids, provider),
            warnings,
        })
    }

    async fn resolve_index(
        &self,
        cache_dir: &Path,
        providers: &HashSet<String>,
    ) -> Result<(Arc<IdentityIndex>, Vec<String>), String> {
        let mut state = self.state.lock().await;
        state.load_files(cache_dir).await?;
        state
            .refresh_if_needed(&self.http, cache_dir, providers)
            .await;
        let index = state.current_index()?;
        let warnings = state.warnings(index.conflicts);
        Ok((index, warnings))
    }

    pub(super) async fn learn_anilist_mappings(
        &self,
        mappings: &[(i64, i64)],
        cache_dir: &Path,
    ) -> Result<(), String> {
        if mappings.is_empty() {
            return Ok(());
        }
        let additions = learned_pairs(mappings)?;
        let mut state = self.state.lock().await;
        state.load_files(cache_dir).await?;
        state.add_mappings(additions)?;
        state.save_learned(cache_dir).await
    }
}

impl ProviderId {
    fn valid(&self) -> bool {
        valid_provider_name(&self.provider) && valid_identity_id(self.id)
    }
}

impl ResolverState {
    fn current_index(&mut self) -> Result<Arc<IdentityIndex>, String> {
        if let Some(index) = &self.index {
            return Ok(index.clone());
        }
        let mut pairs = match &self.source {
            Some(source) => pairs_from_entries(&source.entries)?,
            None => Vec::new(),
        };
        pairs.extend(self.learned.iter().cloned());
        let index = Arc::new(build_index(pairs)?);
        self.index = Some(index.clone());
        Ok(index)
    }

    fn warnings(&self, conflicts: usize) -> Vec<String> {
        let mut warnings = self.load_warnings.clone();
        warnings.extend(self.source_warnings.iter().cloned());
        if conflicts > 0 {
            warnings.push(format!(
                "The identity database contained {conflicts} conflicting mapping pair(s); those mappings were excluded."
            ));
        }
        warnings
    }

    fn add_mappings(&mut self, additions: BTreeSet<IdentityPair>) -> Result<(), String> {
        let count = additions.difference(&self.learned).count();
        if count > MAX_LEARNED_ENTRIES.saturating_sub(self.learned.len()) {
            return Err("The learned identity cache reached its safety limit.".into());
        }
        if count > 0 {
            self.learned.extend(additions);
            self.learned_unsaved = true;
            self.index = None;
        }
        Ok(())
    }
}

fn validate_lookup(ids: &HashSet<i64>, provider: &str) -> Result<(), String> {
    if ids.is_empty()
        || ids.len() > 200
        || ids.iter().any(|id| !valid_identity_id(*id))
        || !valid_provider_name(provider)
    {
        return Err("Invalid canonical identity lookup.".into());
    }
    Ok(())
}

fn learned_pairs(mappings: &[(i64, i64)]) -> Result<BTreeSet<IdentityPair>, String> {
    let invalid = |&(id, mal)| !valid_identity_id(id) || !valid_identity_id(mal);
    if mappings.len() > 200 || mappings.iter().any(invalid) {
        return Err("AniList returned invalid identity mappings.".into());
    }
    Ok(mappings
        .iter()
        .map(|&(anilist_id, mal_id)| IdentityPair {
            anilist_id,
            provider_id: ProviderId::mal(mal_id),
        })
        .collect())
}

fn valid_identity_id(id: i64) -> bool {
    (1..=i64::from(i32::MAX)).contains(&id)
}

fn valid_provider_name(provider: &str) -> bool {
    !provider.is_empty()
        && provider.len() <= MAX_PROVIDER_NAME_LENGTH
        && provider
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn unix_timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
mod tests;
