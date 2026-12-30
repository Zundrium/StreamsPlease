use std::{
    cmp::Reverse,
    collections::{HashMap, HashSet},
    path::Path,
};

use reqwest::Url;
use serde_json::Value;

use super::{
    http::ProviderHttp,
    identity::{IdentityResolver, ProviderId, ProviderResolution},
    mapping::extend_unique,
};

const MAPPING_LIMIT: usize = 200;
const RESULT_LIMIT: usize = 50;

pub(super) struct Seeds {
    provider: &'static str,
    ordered: Vec<(i64, i64)>,
    pub(super) excluded: HashSet<i64>,
    pub(super) warnings: Vec<String>,
}

impl Seeds {
    pub(super) async fn resolve(
        provider: &'static str,
        identity: &IdentityResolver,
        ids: &[i64],
        cache_dir: &Path,
    ) -> Result<Self, String> {
        let requested = ids.iter().copied().collect();
        let resolution = identity
            .resolve_anilist_ids(&requested, "mal", cache_dir)
            .await?;
        Self::from_resolution(provider, ids, resolution)
    }

    fn from_resolution(
        provider: &'static str,
        ids: &[i64],
        resolution: ProviderResolution,
    ) -> Result<Self, String> {
        let mapped = resolution.provider_id_by_anilist_id;
        let mut warnings = resolution.warnings;
        check_seeds(provider, &mut warnings, ids.len(), mapped.len())?;
        Ok(Self {
            provider,
            ordered: ordered_mappings(ids, &mapped),
            excluded: mapped.into_values().collect(),
            warnings,
        })
    }

    pub(super) async fn load<T>(
        &mut self,
        http: &ProviderHttp,
        url: impl Fn(i64) -> Result<Url, String>,
        parse: impl Fn(Value, i64) -> Result<Vec<T>, String>,
    ) -> Result<Vec<(i64, Vec<T>)>, String> {
        let mut batch = SeedBatch::new();
        for &(id, mal_id) in &self.ordered {
            let payload = http.get_json(url(mal_id)?).await;
            let result = payload.and_then(|data| parse(data, mal_id));
            batch.record(id, result);
        }
        self.check_failures(&batch.failures)?;
        Ok(batch.results)
    }

    fn check_failures(&mut self, failures: &[String]) -> Result<(), String> {
        let Some(first) = failures.first() else {
            return Ok(());
        };
        if failures.len() == self.ordered.len() {
            return Err(all_seeds_failed(self.provider, first));
        }
        self.warnings.push(format!(
            "{} recommendations were unavailable for {} of {} mapped seed(s); partial recommendations are shown. First failure: {first}",
            self.provider, failures.len(), self.ordered.len()
        ));
        Ok(())
    }
}

struct SeedBatch<T> {
    results: Vec<(i64, Vec<T>)>,
    failures: Vec<String>,
}

impl<T> SeedBatch<T> {
    fn new() -> Self {
        Self {
            results: Vec::new(),
            failures: Vec::new(),
        }
    }

    fn record(&mut self, id: i64, result: Result<Vec<T>, String>) {
        match result {
            Ok(items) => self.results.push((id, items)),
            Err(error) => self.failures.push(error),
        }
    }
}

fn ordered_mappings(ids: &[i64], mapped: &HashMap<i64, i64>) -> Vec<(i64, i64)> {
    ids.iter()
        .filter_map(|id| Some((*id, *mapped.get(id)?)))
        .collect()
}

fn all_seeds_failed(provider: &str, first: &str) -> String {
    format!(
        "{provider} recommendations were unavailable for every mapped seed. First failure: {first}"
    )
}

fn check_seeds(
    provider: &str,
    warnings: &mut Vec<String>,
    requested: usize,
    mapped: usize,
) -> Result<(), String> {
    let missing = requested - mapped;
    if missing > 0 {
        warnings.push(missing_seeds(missing));
    }
    if mapped == 0 {
        return Err(no_mapped_seeds(provider, warnings));
    }
    Ok(())
}

fn missing_seeds(missing: usize) -> String {
    format!("{missing} recommendation seed(s) were omitted because no verified MyAnimeList mapping was available.")
}

fn no_mapped_seeds(provider: &str, warnings: &[String]) -> String {
    format!(
        "{provider} could not recommend anime because none of the AniList seeds had verified MyAnimeList mappings. {}",
        warnings.join(" ")
    )
}

pub(super) struct Ranked<T> {
    pub(super) mal_id: i64,
    pub(super) entry: T,
    pub(super) seed_ids: HashSet<i64>,
    pub(super) votes: i64,
}

impl<T> Ranked<T> {
    fn new(mal_id: i64, entry: T) -> Self {
        Self {
            mal_id,
            entry,
            seed_ids: HashSet::new(),
            votes: 0,
        }
    }

    fn add(&mut self, seed_id: i64, votes: i64) {
        if self.seed_ids.insert(seed_id) {
            self.votes = self.votes.saturating_add(votes);
        }
    }

    fn provider_id(&self) -> ProviderId {
        ProviderId::mal(self.mal_id)
    }

    fn rank(&self) -> (Reverse<usize>, Reverse<i64>, i64) {
        (
            Reverse(self.seed_ids.len()),
            Reverse(self.votes),
            self.mal_id,
        )
    }
}

pub(super) fn aggregate<T, E>(
    seeds: Vec<(i64, Vec<T>)>,
    excluded: &HashSet<i64>,
    candidate: impl Fn(T) -> (i64, i64, E),
) -> Vec<Ranked<E>> {
    let mut ranked = HashMap::new();
    for (seed_id, recommendations) in seeds {
        for (id, votes, entry) in recommendations.into_iter().map(&candidate) {
            if !excluded.contains(&id) {
                add_candidate(&mut ranked, id, entry, seed_id, votes);
            }
        }
    }
    top_candidates(ranked)
}

fn add_candidate<T>(
    ranked: &mut HashMap<i64, Ranked<T>>,
    id: i64,
    entry: T,
    seed_id: i64,
    votes: i64,
) {
    ranked
        .entry(id)
        .or_insert_with(|| Ranked::new(id, entry))
        .add(seed_id, votes);
}

fn top_candidates<T>(ranked: HashMap<i64, Ranked<T>>) -> Vec<Ranked<T>> {
    let mut ranked = ranked.into_values().collect::<Vec<_>>();
    ranked.sort_by_key(Ranked::rank);
    ranked.truncate(MAPPING_LIMIT);
    ranked
}

pub(super) async fn map_candidates<T>(
    identity: &IdentityResolver,
    ranked: Vec<Ranked<T>>,
    cache_dir: &Path,
    warnings: &mut Vec<String>,
) -> Result<Vec<(T, i64)>, String> {
    if ranked.is_empty() {
        return Ok(Vec::new());
    }
    let ids = ranked.iter().map(Ranked::provider_id).collect();
    let resolution = identity.resolve_ids(&ids, cache_dir).await?;
    extend_unique(warnings, resolution.warnings);
    Ok(mapped_entries(ranked, &resolution.anilist_by_provider_id))
}

fn mapped_entries<T>(ranked: Vec<Ranked<T>>, ids: &HashMap<ProviderId, i64>) -> Vec<(T, i64)> {
    ranked
        .into_iter()
        .filter_map(|item| {
            let id = ids.get(&ProviderId::mal(item.mal_id))?;
            Some((item.entry, *id))
        })
        .collect()
}

pub(super) fn limit<T>(provider: &str, items: &mut Vec<T>, warnings: &mut Vec<String>) {
    if items.len() > RESULT_LIMIT {
        let omitted = items.len() - RESULT_LIMIT;
        items.truncate(RESULT_LIMIT);
        warnings.push(format!(
            "{provider} recommendations were limited to {RESULT_LIMIT} items; {omitted} additional mapped recommendation(s) were omitted."
        ));
    }
}
