use std::{
    collections::HashSet,
    path::Path,
    time::{Duration, Instant},
};

use super::{
    cache::write_cache_file, entries_from_pairs, unix_timestamp, valid_identity_id,
    FribbIdentityEntry, IdentityPair, ProviderId, ResolverState, StoredIdentityEntry, StoredSource,
    CACHE_VERSION, FRIBB_IDENTITY_URL, MAX_SOURCE_CACHE_BYTES, MAX_SOURCE_ENTRIES,
    MAX_SOURCE_RESPONSE_BYTES, SOURCE_CACHE_FILE, SOURCE_CACHE_TTL,
};
use crate::http_body::read_bounded_body;

impl StoredSource {
    fn new(fetched_at: u64, entries: Vec<StoredIdentityEntry>) -> Self {
        Self {
            version: CACHE_VERSION,
            fetched_at,
            entries,
        }
    }
}

impl ResolverState {
    pub(super) async fn refresh_if_needed(
        &mut self,
        http: &reqwest::Client,
        dir: &Path,
        providers: &HashSet<String>,
    ) {
        let now = unix_timestamp();
        if self.can_reuse_source(now, providers) {
            return;
        }
        self.source_retry_at = Some(Instant::now() + Duration::from_secs(5 * 60));
        let result = self.refresh_source(http, dir, now).await;
        self.source_warnings = result.err().into_iter().collect();
    }

    fn can_reuse_source(&self, now: u64, providers: &HashSet<String>) -> bool {
        self.source.as_ref().is_some_and(|source| {
            now.saturating_sub(source.fetched_at) <= SOURCE_CACHE_TTL.as_secs()
                && source_covers_providers(source, providers)
        }) || self
            .source_retry_at
            .is_some_and(|retry| retry > Instant::now())
    }

    async fn refresh_source(
        &mut self,
        http: &reqwest::Client,
        dir: &Path,
        now: u64,
    ) -> Result<(), String> {
        let entries = fetch_source(http)
            .await
            .map_err(|error| self.refresh_warning(error))?;
        let source = StoredSource::new(now, entries);
        self.replace_source(source, dir).await
    }

    async fn replace_source(&mut self, source: StoredSource, dir: &Path) -> Result<(), String> {
        let bytes = serde_json::to_vec(&source).map_err(|error| {
            format!("The refreshed identity database could not be cached: {error}")
        })?;
        if bytes.len() > MAX_SOURCE_CACHE_BYTES {
            return Err("The refreshed identity database exceeded its cache size limit.".into());
        }
        let saved = write_cache_file(dir.join(SOURCE_CACHE_FILE), bytes).await;
        self.source = Some(source);
        self.index = None;
        saved
            .map_err(|error| format!("The refreshed identity database could not be saved: {error}"))
    }

    fn refresh_warning(&self, error: String) -> String {
        if self.source.is_some() {
            format!("The identity database could not be refreshed ({error}); using the validated saved database.")
        } else {
            format!("The identity database is unavailable ({error}); only independently learned mappings can be used.")
        }
    }
}

async fn fetch_source(http: &reqwest::Client) -> Result<Vec<StoredIdentityEntry>, String> {
    let response = http
        .get(FRIBB_IDENTITY_URL)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|error| format!("Fribb is unreachable: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("Fribb returned HTTP {status}"));
    }
    let bytes = read_bounded_body(response, MAX_SOURCE_RESPONSE_BYTES, "identity database").await?;
    entries_from_pairs(parse_fribb_source(&bytes)?)
}

pub(super) fn parse_fribb_source(bytes: &[u8]) -> Result<Vec<IdentityPair>, String> {
    let entries: Vec<FribbIdentityEntry> = serde_json::from_slice(bytes)
        .map_err(|error| format!("Fribb returned invalid identity JSON: {error}"))?;
    if entries.is_empty() || entries.len() > MAX_SOURCE_ENTRIES {
        return Err("Fribb returned an invalid number of identity entries.".into());
    }
    let mut pairs = Vec::new();
    for entry in entries {
        entry.append(&mut pairs)?;
    }
    if pairs.is_empty() || pairs.len() > MAX_SOURCE_ENTRIES {
        return Err("Fribb returned an invalid number of identity mappings.".into());
    }
    Ok(pairs)
}

impl FribbIdentityEntry {
    fn append(self, pairs: &mut Vec<IdentityPair>) -> Result<(), String> {
        let Some(anilist_id) = self.anilist_id else {
            return Ok(());
        };
        let mal = self.mal_id.map(ProviderId::mal);
        let kitsu = self.kitsu_id.map(ProviderId::kitsu);
        for provider_id in [mal, kitsu].into_iter().flatten() {
            append_mapping(pairs, anilist_id, provider_id)?;
        }
        Ok(())
    }
}

fn append_mapping(
    pairs: &mut Vec<IdentityPair>,
    anilist_id: i64,
    provider_id: ProviderId,
) -> Result<(), String> {
    if !valid_identity_id(anilist_id) || !valid_identity_id(provider_id.id) {
        return Err("Fribb returned an out-of-range identity mapping.".into());
    }
    pairs.push(IdentityPair {
        anilist_id,
        provider_id,
    });
    Ok(())
}

pub(super) fn source_covers_providers(source: &StoredSource, providers: &HashSet<String>) -> bool {
    let available = source
        .entries
        .iter()
        .flat_map(|entry| entry.provider_ids.keys().map(String::as_str))
        .collect::<HashSet<_>>();
    providers
        .iter()
        .all(|provider| available.contains(provider.as_str()))
}
