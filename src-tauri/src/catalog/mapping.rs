use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

use super::{
    identity::{IdentityResolver, ProviderId},
    push_skipped_items_warning, CatalogMedia, CatalogResults, CatalogSeason,
};

type RequestedSeason = Option<(CatalogSeason, i32)>;

pub(super) trait ProviderItem: Sized {
    const PROVIDER: &'static str;
    const SEASON_FILTER: &'static str;
    const ADULT_LABEL: &'static str = "adult item(s)";

    fn validated_id(&self) -> Result<ProviderId, String>;
    fn is_adult(&self) -> bool {
        false
    }
    fn matches(&self, season: CatalogSeason, year: i32) -> bool;
    fn normalize(self, anilist_id: i64) -> Result<CatalogMedia, String>;
}

#[derive(Default)]
struct Exclusions {
    skipped: usize,
    adult: usize,
    outside_season: usize,
}

impl Exclusions {
    fn check<T: ProviderItem>(&mut self, item: &T, season: RequestedSeason) -> Option<ProviderId> {
        let Ok(id) = item.validated_id() else {
            self.skipped += 1;
            return None;
        };
        if item.is_adult() {
            self.adult += 1;
        } else if season.is_some_and(|(season, year)| !item.matches(season, year)) {
            self.outside_season += 1;
        } else {
            return Some(id);
        }
        None
    }

    fn warn<T: ProviderItem>(&self, warnings: &mut Vec<String>) {
        if self.adult > 0 {
            self.warn_adult::<T>(warnings);
        }
        if self.outside_season > 0 {
            let count = self.outside_season;
            let filter = T::SEASON_FILTER;
            warnings.push(format!(
                "{} returned {count} item(s) outside the requested {filter}; they were omitted.",
                T::PROVIDER
            ));
        }
    }

    fn warn_adult<T: ProviderItem>(&self, warnings: &mut Vec<String>) {
        warnings.push(format!(
            "{} returned {} {}; they were omitted.",
            T::PROVIDER,
            self.adult,
            T::ADULT_LABEL
        ));
    }
}

struct Batch<T> {
    ids: HashSet<ProviderId>,
    items: Vec<(ProviderId, T)>,
    excluded: Exclusions,
}

impl<T: ProviderItem> Batch<T> {
    fn filter(items: impl IntoIterator<Item = T>, season: RequestedSeason) -> Self {
        let mut batch = Self {
            ids: HashSet::new(),
            items: Vec::new(),
            excluded: Exclusions::default(),
        };
        for item in items {
            let id = batch.excluded.check(&item, season);
            if let Some(id) = id.filter(|id| batch.ids.insert(id.clone())) {
                batch.items.push((id, item));
            }
        }
        batch
    }

    async fn resolve(
        &self,
        identity: &IdentityResolver,
        cache_dir: &Path,
        warnings: &mut Vec<String>,
    ) -> Result<HashMap<ProviderId, i64>, String> {
        if self.ids.is_empty() {
            return Ok(HashMap::new());
        }
        let resolution = identity.resolve_ids(&self.ids, cache_dir).await?;
        extend_unique(warnings, resolution.warnings);
        Ok(resolution.anilist_by_provider_id)
    }

    fn normalize(self, ids: HashMap<ProviderId, i64>, mut warnings: Vec<String>) -> CatalogResults {
        let missing = self.items.len() - ids.len();
        let items: Vec<_> = self
            .items
            .into_iter()
            .filter_map(|(id, item)| item.normalize(*ids.get(&id)?).ok())
            .filter(|media| media.validate(T::PROVIDER).is_ok())
            .collect();
        let skipped = self.excluded.skipped + ids.len() - items.len();
        push_skipped_items_warning(&mut warnings, T::PROVIDER, skipped);
        ResultKind::Item.check(T::PROVIDER, missing, items.is_empty(), &mut warnings)?;
        Ok((items, warnings))
    }
}

pub(super) async fn map_results<T: ProviderItem>(
    identity: &IdentityResolver,
    items: impl IntoIterator<Item = T>,
    season: RequestedSeason,
    cache_dir: &Path,
    mut warnings: Vec<String>,
) -> CatalogResults {
    let batch = Batch::filter(items, season);
    batch.excluded.warn::<T>(&mut warnings);
    let ids = batch.resolve(identity, cache_dir, &mut warnings).await?;
    batch.normalize(ids, warnings)
}

pub(super) enum ResultKind {
    Item,
    Recommendation,
}

impl ResultKind {
    fn label(&self) -> &'static str {
        match self {
            Self::Item => "item",
            Self::Recommendation => "recommendation",
        }
    }

    pub(super) fn check(
        self,
        provider: &str,
        missing: usize,
        empty: bool,
        warnings: &mut Vec<String>,
    ) -> Result<(), String> {
        if missing > 0 {
            warnings.push(missing_warning(provider, self.label(), missing));
            if empty {
                return Err(missing_error(provider, self.label(), warnings));
            }
        }
        Ok(())
    }
}

fn missing_warning(provider: &str, kind: &str, missing: usize) -> String {
    format!("{missing} {provider} {kind}(s) were omitted because no verified canonical AniList mapping was available.")
}

fn missing_error(provider: &str, kind: &str, warnings: &[String]) -> String {
    format!(
        "{provider} returned {kind}s, but none had verified canonical AniList mappings. {}",
        warnings.join(" ")
    )
}

pub(super) fn extend_unique(target: &mut Vec<String>, values: Vec<String>) {
    for value in values {
        if !target.contains(&value) {
            target.push(value);
        }
    }
}

pub(super) fn page_size(
    value: &serde_json::Value,
    provider: &str,
    limit: usize,
) -> Result<usize, String> {
    let len = value
        .get("data")
        .and_then(serde_json::Value::as_array)
        .map(Vec::len)
        .ok_or_else(|| format!("{provider} returned an invalid data page."))?;
    if len > limit {
        return Err(format!("{provider} returned more items than requested."));
    }
    Ok(len)
}

pub(super) fn page_warnings(
    provider: &str,
    kind: &str,
    limit: usize,
    has_next: bool,
) -> Vec<String> {
    if has_next {
        vec![format!(
            "{provider} {kind} results were limited to {limit} items."
        )]
    } else {
        Vec::new()
    }
}
