use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;

mod media;
use media::{
    matches_requested_season, normalize_jikan_anime, normalize_jikan_recommendation,
    validate_jikan_anime,
};

use super::{
    http::{
        interpret_json, ProviderHttp, ProviderPolicy, MAX_JSON_RESPONSE_BYTES, NETWORK_COOLDOWN,
    },
    identity::{IdentityResolver, ProviderId},
    mapping::{self, page_size, page_warnings, ProviderItem},
    push_skipped_items_warning,
    recommendations::{self, Ranked, Seeds},
    valid_text, AdapterFuture, CatalogAdapter, CatalogCapability, CatalogMedia, CatalogProvider,
    CatalogRequest, CatalogResponse, CatalogResults, CatalogSeason,
};

const JIKAN_API_BASE: &str = "https://api.jikan.moe/v4/";
static JIKAN_POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed("Jikan"),
    accept: "application/json",
    max_concurrent_requests: 1,
    request_interval: Duration::from_millis(2_100),
    cache_ttl: Duration::from_secs(5 * 60),
    cache_limit: 128,
    max_response_bytes: MAX_JSON_RESPONSE_BYTES,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_json,
};
const JIKAN_SEARCH_LIMIT: usize = 25;
const JIKAN_SEASON_PAGE_LIMIT: usize = 25;
const JIKAN_MAX_SEASON_PAGES: usize = 4;
const JIKAN_MAX_RECOMMENDATIONS_PER_SEED: usize = 500;
const JIKAN_MAX_REPORTED_PAGES: u64 = 10_000;

const CAPABILITIES: &[CatalogCapability] = &[
    CatalogCapability::Search,
    CatalogCapability::Season,
    CatalogCapability::Recommendations,
];

pub(super) struct JikanAdapter {
    client: ProviderHttp,
    identity: Arc<IdentityResolver>,
}

#[derive(Deserialize)]
struct JikanPage {
    pagination: JikanPagination,
    data: Vec<JikanAnime>,
}

#[derive(Deserialize)]
struct JikanPagination {
    last_visible_page: u64,
    has_next_page: bool,
    current_page: u64,
}

#[derive(Deserialize)]
struct JikanAnime {
    mal_id: i64,
    title: String,
    #[serde(default)]
    title_english: Option<String>,
    #[serde(default)]
    title_japanese: Option<String>,
    #[serde(default)]
    title_synonyms: Vec<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    images: JikanImages,
    #[serde(default)]
    trailer: JikanTrailer,
    #[serde(rename = "type", default)]
    media_type: Option<String>,
    #[serde(default)]
    episodes: Option<i64>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    aired: JikanAired,
    #[serde(default)]
    score: Option<f64>,
    #[serde(default)]
    members: Option<i64>,
    #[serde(default)]
    synopsis: Option<String>,
    #[serde(default)]
    season: Option<String>,
    #[serde(default)]
    year: Option<i32>,
    #[serde(default)]
    genres: Vec<JikanGenre>,
}

#[derive(Default, Deserialize)]
struct JikanImages {
    #[serde(default)]
    jpg: JikanImageSet,
}

#[derive(Default, Deserialize)]
struct JikanImageSet {
    #[serde(default)]
    image_url: Option<String>,
    #[serde(default)]
    large_image_url: Option<String>,
}

#[derive(Default, Deserialize)]
struct JikanTrailer {
    #[serde(default)]
    youtube_id: Option<String>,
    #[serde(default)]
    images: JikanTrailerImages,
}

#[derive(Default, Deserialize)]
struct JikanTrailerImages {
    #[serde(default)]
    maximum_image_url: Option<String>,
    #[serde(default)]
    large_image_url: Option<String>,
}

#[derive(Default, Deserialize)]
struct JikanAired {
    #[serde(default)]
    from: Option<String>,
    #[serde(default)]
    to: Option<String>,
}

#[derive(Deserialize)]
struct JikanGenre {
    name: String,
}

#[derive(Deserialize)]
struct JikanRecommendationPage {
    data: Vec<JikanRecommendation>,
}

#[derive(Deserialize)]
struct JikanRecommendation {
    entry: JikanRecommendationEntry,
    votes: i64,
}

#[derive(Deserialize)]
struct JikanRecommendationEntry {
    mal_id: i64,
    title: String,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    images: JikanImages,
}

impl JikanAdapter {
    pub(super) fn new(http: reqwest::Client, identity: Arc<IdentityResolver>) -> Self {
        Self {
            client: ProviderHttp::new(http, &JIKAN_POLICY),
            identity,
        }
    }

    async fn search(&self, query: &str, cache_dir: &Path) -> CatalogResults {
        let url = jikan_search_url(query)?;
        let payload = self.client.get_json(url).await?;
        let page = parse_jikan_page(payload, 1, JIKAN_SEARCH_LIMIT)?;
        let warnings = page_warnings(
            "Jikan",
            "search",
            JIKAN_SEARCH_LIMIT,
            page.pagination.has_next_page,
        );
        self.map_results(page.data, None, cache_dir, warnings).await
    }

    async fn season(&self, season: CatalogSeason, year: i32, dir: &Path) -> CatalogResults {
        let mut anime = Vec::new();
        let mut warnings = Vec::new();
        for number in 1..=JIKAN_MAX_SEASON_PAGES {
            let page = self.season_page(season, year, number).await?;
            anime.extend(page.data);
            if !page.pagination.has_next_page {
                break;
            }
            warn_if_truncated(number, &mut warnings);
        }
        self.map_results(anime, Some((season, year)), dir, warnings)
            .await
    }

    async fn season_page(
        &self,
        season: CatalogSeason,
        year: i32,
        number: usize,
    ) -> Result<JikanPage, String> {
        let url = jikan_season_url(season, year, number)?;
        let payload = self.client.get_json(url).await?;
        parse_jikan_page(payload, number, JIKAN_SEASON_PAGE_LIMIT)
    }

    async fn recommendations(&self, ids: &[i64], dir: &Path) -> CatalogResults {
        let mut seeds = Seeds::resolve("Jikan", &self.identity, ids, dir).await?;
        let results = seeds
            .load(&self.client, jikan_recommendations_url, |data, _| {
                parse_jikan_recommendations(data)
            })
            .await?;
        let ranked = aggregate_jikan_recommendations(results, &seeds.excluded);
        let count = ranked.len();
        let mut warnings = seeds.warnings;
        let mapped =
            recommendations::map_candidates(&self.identity, ranked, dir, &mut warnings).await?;
        finish_recommendations(count, mapped, warnings)
    }

    async fn map_results(
        &self,
        data: Vec<JikanAnime>,
        season: Option<(CatalogSeason, i32)>,
        cache_dir: &Path,
        warnings: Vec<String>,
    ) -> CatalogResults {
        mapping::map_results(&self.identity, data, season, cache_dir, warnings).await
    }
}

fn warn_if_truncated(number: usize, warnings: &mut Vec<String>) {
    if number == JIKAN_MAX_SEASON_PAGES {
        warnings.push(format!(
            "Jikan season results were truncated after {JIKAN_MAX_SEASON_PAGES} pages ({} items maximum).",
            JIKAN_MAX_SEASON_PAGES * JIKAN_SEASON_PAGE_LIMIT
        ));
    }
}

fn finish_recommendations(
    count: usize,
    mapped: Vec<(JikanRecommendationEntry, i64)>,
    mut warnings: Vec<String>,
) -> CatalogResults {
    let missing = count - mapped.len();
    let mut items = valid_recommendations(mapped);
    let skipped = count - missing - items.len();
    push_skipped_items_warning(&mut warnings, "Jikan", skipped);
    recommendations::limit("Jikan", &mut items, &mut warnings);
    mapping::ResultKind::Recommendation.check("Jikan", missing, items.is_empty(), &mut warnings)?;
    Ok((items, warnings))
}

fn valid_recommendations(mapped: Vec<(JikanRecommendationEntry, i64)>) -> Vec<CatalogMedia> {
    mapped
        .into_iter()
        .map(|(entry, id)| normalize_jikan_recommendation(entry, id))
        .filter(|item| item.validate("Jikan").is_ok())
        .collect()
}

impl ProviderItem for JikanAnime {
    const PROVIDER: &'static str = "Jikan";
    const SEASON_FILTER: &'static str = "season, year, or supported TV/TV_SHORT/ONA formats";

    fn validated_id(&self) -> Result<ProviderId, String> {
        validate_jikan_anime(self)?;
        Ok(ProviderId::mal(self.mal_id))
    }

    fn matches(&self, season: CatalogSeason, year: i32) -> bool {
        matches_requested_season(self, season, year)
    }

    fn normalize(self, anilist_id: i64) -> Result<CatalogMedia, String> {
        normalize_jikan_anime(self, anilist_id)
    }
}

impl CatalogAdapter for JikanAdapter {
    fn descriptor(&self) -> CatalogProvider {
        CatalogProvider::new("jikan", "Jikan", CAPABILITIES)
    }

    fn request<'a>(&'a self, request: CatalogRequest, cache_dir: PathBuf) -> AdapterFuture<'a> {
        Box::pin(async move {
            let dir = cache_dir.as_path();
            let (items, warnings) = match &request {
                CatalogRequest::Search { query } => self.search(query, dir).await?,
                CatalogRequest::Season { season, year } => self.season(*season, *year, dir).await?,
                CatalogRequest::Recommendations { ids } => self.recommendations(ids, dir).await?,
            };
            Ok(CatalogResponse::new("jikan", &request, items, warnings))
        })
    }
}

fn jikan_search_url(query: &str) -> Result<Url, String> {
    jikan_url(
        &["anime"],
        &[
            ("q", query.trim().to_owned()),
            ("sfw", "true".into()),
            ("limit", JIKAN_SEARCH_LIMIT.to_string()),
            ("page", "1".into()),
        ],
    )
}

fn jikan_season_url(season: CatalogSeason, year: i32, page_number: usize) -> Result<Url, String> {
    jikan_url(
        &[
            "seasons",
            &year.to_string(),
            &season.as_str().to_ascii_lowercase(),
        ],
        &[
            ("sfw", "true".into()),
            ("limit", JIKAN_SEASON_PAGE_LIMIT.to_string()),
            ("page", page_number.to_string()),
        ],
    )
}

fn jikan_recommendations_url(mal_id: i64) -> Result<Url, String> {
    jikan_url(&["anime", &mal_id.to_string(), "recommendations"], &[])
}

fn jikan_url(segments: &[&str], query: &[(&str, String)]) -> Result<Url, String> {
    let mut url = Url::parse(JIKAN_API_BASE)
        .map_err(|error| format!("The Jikan endpoint is invalid: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "The Jikan endpoint cannot contain path segments.".to_string())?
        .pop_if_empty()
        .extend(segments);
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    Ok(url)
}

fn aggregate_jikan_recommendations(
    seeds: Vec<(i64, Vec<JikanRecommendation>)>,
    excluded: &HashSet<i64>,
) -> Vec<Ranked<JikanRecommendationEntry>> {
    recommendations::aggregate(seeds, excluded, |item| {
        (item.entry.mal_id, item.votes, item.entry)
    })
}

fn check_recommendation_count(value: &Value) -> Result<(), String> {
    let data_len = value
        .get("data")
        .and_then(Value::as_array)
        .map(Vec::len)
        .ok_or_else(|| "Jikan returned invalid recommendation data.".to_string())?;
    if data_len > JIKAN_MAX_RECOMMENDATIONS_PER_SEED {
        return Err("Jikan returned too many recommendations.".into());
    }
    Ok(())
}

fn parse_jikan_recommendations(value: Value) -> Result<Vec<JikanRecommendation>, String> {
    check_recommendation_count(&value)?;
    let page: JikanRecommendationPage = serde_json::from_value(value)
        .map_err(|error| format!("Jikan returned invalid recommendation data: {error}"))?;
    if !page.data.iter().all(valid_recommendation) {
        return Err("Jikan returned an invalid recommendation item.".into());
    }
    Ok(page.data)
}

fn valid_recommendation(item: &JikanRecommendation) -> bool {
    let entry = &item.entry;
    (0..=i64::from(i32::MAX)).contains(&item.votes)
        && super::valid_catalog_id(entry.mal_id)
        && !entry.title.trim().is_empty()
        && valid_text(&entry.title, 500)
        && entry.valid_links()
}

impl JikanRecommendationEntry {
    fn valid_links(&self) -> bool {
        let images = &self.images.jpg;
        [
            self.url.as_deref(),
            images.image_url.as_deref(),
            images.large_image_url.as_deref(),
        ]
        .into_iter()
        .flatten()
        .all(super::valid_https_url)
    }
}

fn parse_jikan_page(
    value: Value,
    expected_page: usize,
    item_limit: usize,
) -> Result<JikanPage, String> {
    let data_len = page_size(&value, "Jikan", item_limit)?;
    let page: JikanPage = serde_json::from_value(value)
        .map_err(|error| format!("Jikan returned invalid pagination or media data: {error}"))?;
    validate_pagination(&page.pagination, expected_page, data_len)?;
    Ok(page)
}

fn validate_pagination(
    page: &JikanPagination,
    expected: usize,
    count: usize,
) -> Result<(), String> {
    if expected == 1 && count == 0 && page.is_empty() {
        return Ok(());
    }
    if page.current_page != expected as u64 || !page.valid_range(count) {
        return Err("Jikan returned invalid pagination metadata.".into());
    }
    Ok(())
}

impl JikanPagination {
    fn valid_range(&self, count: usize) -> bool {
        self.current_page != 0
            && self.last_visible_page >= self.current_page
            && self.last_visible_page <= JIKAN_MAX_REPORTED_PAGES
            && self.has_next_page == (self.current_page < self.last_visible_page)
            && (!self.has_next_page || count != 0)
    }

    fn is_empty(&self) -> bool {
        self.current_page == 1 && self.last_visible_page == 0 && !self.has_next_page
    }
}

#[cfg(test)]
mod tests;
