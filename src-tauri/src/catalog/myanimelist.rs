use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use reqwest::{
    header::{HeaderName, HeaderValue},
    StatusCode, Url,
};
use serde::Deserialize;
use serde_json::Value;

mod details;
mod media;

#[cfg(test)]
use media::parse_mal_date;
use media::{
    mal_is_safe, mal_start_season, matches_requested_season, normalize_mal_anime,
    validate_mal_anime, validate_mal_identity,
};

use super::{
    http::{
        interpret_json, ProviderFailure, ProviderHttp, ProviderPolicy, ProviderResponse,
        MAX_JSON_RESPONSE_BYTES, NETWORK_COOLDOWN, REJECTED_COOLDOWN,
    },
    identity::{IdentityResolver, ProviderId},
    mapping::{self, page_size, page_warnings, ProviderItem},
    recommendations::{self, Ranked, Seeds},
    AdapterFuture, CatalogAdapter, CatalogCapability, CatalogMedia, CatalogProvider,
    CatalogRequest, CatalogResponse, CatalogResults, CatalogSeason,
};

pub(super) const PROVIDER_ID: &str = "myanimelist";

const MAL_API_BASE: &str = "https://api.myanimelist.net/v2/";
const MAL_CLIENT_ID_HEADER: &str = "x-mal-client-id";
const MAL_CLIENT_ID_MAX_BYTES: usize = 128;
static MAL_POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed("MyAnimeList"),
    accept: "application/json",
    max_concurrent_requests: 1,
    request_interval: Duration::from_millis(1_100),
    cache_ttl: Duration::from_secs(5 * 60),
    cache_limit: 32,
    max_response_bytes: MAX_JSON_RESPONSE_BYTES,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_mal_response,
};
const MAL_SEARCH_LIMIT: usize = 50;
const MAL_SEASON_LIMIT: usize = 100;
const MAL_MAX_RECOMMENDATIONS_PER_SEED: usize = 500;
const MAL_FIELDS: &str = "id,title,main_picture,alternative_titles,start_date,end_date,synopsis,mean,num_list_users,nsfw,media_type,status,genres,num_episodes,start_season,average_episode_duration";

const CAPABILITIES: &[CatalogCapability] = &[
    CatalogCapability::Search,
    CatalogCapability::Season,
    CatalogCapability::Recommendations,
];

struct MyAnimeListClient {
    api_base: Url,
    http: ProviderHttp,
}

pub(super) struct MyAnimeListAdapter {
    client: MyAnimeListClient,
    identity: Arc<IdentityResolver>,
}

#[derive(Deserialize)]
struct MalPage {
    data: Vec<MalEdge>,
    paging: MalPaging,
    #[serde(default)]
    season: Option<MalStartSeason>,
}

#[derive(Deserialize)]
struct MalEdge {
    node: MalAnime,
}

#[derive(Clone, Deserialize)]
struct MalAnime {
    id: i64,
    title: String,
    #[serde(default)]
    main_picture: Option<MalPicture>,
    #[serde(default)]
    alternative_titles: Option<MalAlternativeTitles>,
    #[serde(default)]
    start_date: Option<String>,
    #[serde(default)]
    end_date: Option<String>,
    #[serde(default)]
    synopsis: Option<String>,
    #[serde(default)]
    mean: Option<f64>,
    #[serde(default)]
    num_list_users: Option<i64>,
    #[serde(default)]
    nsfw: Option<String>,
    #[serde(default)]
    media_type: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    genres: Vec<MalGenre>,
    #[serde(default)]
    num_episodes: Option<i64>,
    #[serde(default)]
    start_season: Option<MalStartSeason>,
    #[serde(default)]
    average_episode_duration: Option<i64>,
    #[serde(default)]
    recommendations: Vec<MalRecommendation>,
}

#[derive(Clone, Deserialize)]
struct MalPicture {
    #[serde(default)]
    medium: Option<String>,
    #[serde(default)]
    large: Option<String>,
}

#[derive(Clone, Default, Deserialize)]
struct MalAlternativeTitles {
    #[serde(default)]
    synonyms: Vec<String>,
    #[serde(default)]
    en: Option<String>,
    #[serde(default)]
    ja: Option<String>,
}

#[derive(Clone, Deserialize)]
struct MalGenre {
    id: i64,
    name: String,
}

#[derive(Clone, Deserialize)]
struct MalStartSeason {
    year: i32,
    season: String,
}

#[derive(Clone, Deserialize)]
struct MalRecommendation {
    node: MalAnime,
    num_recommendations: i64,
}

#[derive(Deserialize)]
struct MalPaging {
    #[serde(default)]
    previous: Option<String>,
    #[serde(default)]
    next: Option<String>,
}

pub(super) fn descriptor() -> CatalogProvider {
    CatalogProvider::new(PROVIDER_ID, "MyAnimeList", CAPABILITIES)
}

const CLIENT_ID_REQUIRED: &str =
    "MyAnimeList requires a Client ID. Add one in Settings or choose another catalog provider.";
const INVALID_CLIENT_ID: &str =
    "The MyAnimeList Client ID is invalid. Use the printable Client ID from MyAnimeList without spaces.";

pub(super) fn validate_client_id(value: Option<&str>) -> Result<String, String> {
    let value = value
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or(CLIENT_ID_REQUIRED)?;
    if value.len() > MAL_CLIENT_ID_MAX_BYTES || !value.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err(INVALID_CLIENT_ID.into());
    }
    client_header(value)?;
    Ok(value.to_owned())
}

fn client_header(value: &str) -> Result<HeaderValue, String> {
    HeaderValue::from_str(value).map_err(|_| {
        "The MyAnimeList Client ID cannot be used as an HTTP header. Check it in Settings."
            .to_string()
    })
}

impl MyAnimeListAdapter {
    pub(super) fn new(
        http: reqwest::Client,
        identity: Arc<IdentityResolver>,
        client_id: &str,
    ) -> Result<Self, String> {
        Self::with_api_base(http, identity, client_id, MAL_API_BASE)
    }

    fn with_api_base(
        http: reqwest::Client,
        identity: Arc<IdentityResolver>,
        client_id: &str,
        api_base: &str,
    ) -> Result<Self, String> {
        let client_id = validate_client_id(Some(client_id))?;
        let client_id = client_header(&client_id)?;
        let api_base = Url::parse(api_base)
            .map_err(|error| format!("The MyAnimeList endpoint is invalid: {error}"))?;
        Ok(Self {
            client: MyAnimeListClient::new(http, api_base, client_id),
            identity,
        })
    }

    async fn search(&self, query: &str, cache_dir: &Path) -> CatalogResults {
        let url = mal_search_url(&self.client.api_base, query)?;
        let payload = self.client.http.get_json(url).await?;
        let page = parse_mal_page(payload, MAL_SEARCH_LIMIT)?;
        let warnings = page_warnings(
            "MyAnimeList",
            "search",
            MAL_SEARCH_LIMIT,
            page.paging.next.is_some(),
        );
        self.map_results(page.data, None, cache_dir, warnings).await
    }

    async fn season(&self, season: CatalogSeason, year: i32, cache_dir: &Path) -> CatalogResults {
        let url = mal_season_url(&self.client.api_base, season, year)?;
        let payload = self.client.http.get_json(url).await?;
        let page = parse_mal_page(payload, MAL_SEASON_LIMIT)?;
        let context = Some((season, year));
        if page.season.as_ref().and_then(mal_start_season) != context {
            return Err("MyAnimeList returned season metadata for a different season.".into());
        }
        let more = page.paging.next.is_some();
        let warnings = page_warnings("MyAnimeList", "season", MAL_SEASON_LIMIT, more);
        self.map_results(page.data, context, cache_dir, warnings)
            .await
    }

    async fn recommendations(&self, ids: &[i64], dir: &Path) -> CatalogResults {
        let mut seeds = Seeds::resolve("MyAnimeList", &self.identity, ids, dir).await?;
        let url = |id| mal_recommendations_url(&self.client.api_base, id);
        let results = seeds
            .load(&self.client.http, url, parse_mal_recommendations)
            .await?;
        let ranked = aggregate_mal_recommendations(results, &seeds.excluded);
        let count = ranked.len();
        let mut warnings = seeds.warnings;
        let mapped =
            recommendations::map_candidates(&self.identity, ranked, dir, &mut warnings).await?;
        self.client
            .recommendation_details(mapped, count, warnings)
            .await
    }

    async fn map_results(
        &self,
        data: Vec<MalEdge>,
        season: Option<(CatalogSeason, i32)>,
        cache_dir: &Path,
        warnings: Vec<String>,
    ) -> CatalogResults {
        let items = data.into_iter().map(|edge| edge.node);
        mapping::map_results(&self.identity, items, season, cache_dir, warnings).await
    }
}

impl ProviderItem for MalAnime {
    const PROVIDER: &'static str = "MyAnimeList";
    const SEASON_FILTER: &'static str = "season, year, or supported TV/ONA formats";
    const ADULT_LABEL: &'static str = "item(s) not marked safe for work";

    fn validated_id(&self) -> Result<ProviderId, String> {
        validate_mal_anime(self)?;
        Ok(ProviderId::mal(self.id))
    }

    fn is_adult(&self) -> bool {
        !mal_is_safe(self)
    }

    fn matches(&self, season: CatalogSeason, year: i32) -> bool {
        matches_requested_season(self, season, year)
    }

    fn normalize(self, anilist_id: i64) -> Result<CatalogMedia, String> {
        normalize_mal_anime(self, anilist_id)
    }
}

impl CatalogAdapter for MyAnimeListAdapter {
    fn descriptor(&self) -> CatalogProvider {
        descriptor()
    }

    fn request<'a>(&'a self, request: CatalogRequest, cache_dir: PathBuf) -> AdapterFuture<'a> {
        Box::pin(async move {
            let dir = cache_dir.as_path();
            let (items, warnings) = match &request {
                CatalogRequest::Search { query } => self.search(query, dir).await?,
                CatalogRequest::Season { season, year } => self.season(*season, *year, dir).await?,
                CatalogRequest::Recommendations { ids } => self.recommendations(ids, dir).await?,
            };
            Ok(CatalogResponse::new(PROVIDER_ID, &request, items, warnings))
        })
    }
}

impl MyAnimeListClient {
    fn new(http: reqwest::Client, api_base: Url, client_id: HeaderValue) -> Self {
        Self {
            api_base,
            http: ProviderHttp::new(http, &MAL_POLICY)
                .with_header(HeaderName::from_static(MAL_CLIENT_ID_HEADER), client_id),
        }
    }
}

fn interpret_mal_response(
    policy: &ProviderPolicy,
    response: &ProviderResponse,
) -> Result<Value, ProviderFailure> {
    let status = response.status;
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
        let message = format!(
            "MyAnimeList rejected the configured Client ID (HTTP {status}). Check it in Settings."
        );
        return Err(ProviderFailure::cooldown(REJECTED_COOLDOWN, message));
    }
    interpret_json(policy, response)
}

fn mal_search_url(api_base: &Url, query: &str) -> Result<Url, String> {
    mal_url(
        api_base,
        &["anime"],
        &[
            ("q", query.trim().to_owned()),
            ("limit", MAL_SEARCH_LIMIT.to_string()),
            ("offset", "0".into()),
            ("fields", MAL_FIELDS.into()),
        ],
    )
}

fn mal_season_url(api_base: &Url, season: CatalogSeason, year: i32) -> Result<Url, String> {
    let season = season.as_str().to_ascii_lowercase();
    mal_url(
        api_base,
        &["anime", "season", &year.to_string(), &season],
        &[
            ("sort", "anime_num_list_users".into()),
            ("limit", MAL_SEASON_LIMIT.to_string()),
            ("offset", "0".into()),
            ("fields", MAL_FIELDS.into()),
        ],
    )
}

fn mal_recommendations_url(api_base: &Url, mal_id: i64) -> Result<Url, String> {
    mal_url(
        api_base,
        &["anime", &mal_id.to_string()],
        &[("fields", "recommendations".into())],
    )
}

fn mal_details_url(api_base: &Url, mal_id: i64) -> Result<Url, String> {
    mal_url(
        api_base,
        &["anime", &mal_id.to_string()],
        &[("fields", MAL_FIELDS.into())],
    )
}

fn mal_url(api_base: &Url, segments: &[&str], query: &[(&str, String)]) -> Result<Url, String> {
    let mut url = api_base.clone();
    url.path_segments_mut()
        .map_err(|_| "The MyAnimeList endpoint cannot contain path segments.".to_string())?
        .pop_if_empty()
        .extend(segments);
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    Ok(url)
}

fn parse_mal_page(value: Value, item_limit: usize) -> Result<MalPage, String> {
    page_size(&value, "MyAnimeList", item_limit)?;
    let page: MalPage = serde_json::from_value(value)
        .map_err(|error| format!("MyAnimeList returned invalid media data: {error}"))?;
    for link in [page.paging.previous.as_deref(), page.paging.next.as_deref()]
        .into_iter()
        .flatten()
    {
        validate_mal_paging_url(link)?;
    }
    Ok(page)
}

fn parse_mal_anime(value: Value, expected_id: i64) -> Result<MalAnime, String> {
    let anime: MalAnime = serde_json::from_value(value)
        .map_err(|error| format!("MyAnimeList returned invalid anime details: {error}"))?;
    if anime.id != expected_id {
        return Err("MyAnimeList returned details for a different anime.".into());
    }
    validate_mal_anime(&anime)?;
    Ok(anime)
}

fn parse_mal_recommendations(
    value: Value,
    expected_id: i64,
) -> Result<Vec<MalRecommendation>, String> {
    let anime: MalAnime = serde_json::from_value(value)
        .map_err(|error| format!("MyAnimeList returned invalid recommendation data: {error}"))?;
    if anime.id != expected_id || anime.recommendations.len() > MAL_MAX_RECOMMENDATIONS_PER_SEED {
        return Err("MyAnimeList returned invalid recommendation data.".into());
    }
    if !anime.recommendations.iter().all(valid_recommendation) {
        return Err("MyAnimeList returned an invalid recommendation item.".into());
    }
    Ok(anime.recommendations)
}

fn valid_recommendation(item: &MalRecommendation) -> bool {
    (0..=i64::from(i32::MAX)).contains(&item.num_recommendations)
        && validate_mal_identity(&item.node).is_ok()
}

fn validate_mal_paging_url(value: &str) -> Result<(), String> {
    if !super::valid_https_url(value)
        || !Url::parse(value).is_ok_and(|url| {
            url.host_str() == Some("api.myanimelist.net")
                && url.path().starts_with("/v2/anime")
                && url.fragment().is_none()
        })
    {
        return Err("MyAnimeList returned invalid pagination metadata.".into());
    }
    Ok(())
}

fn aggregate_mal_recommendations(
    seeds: Vec<(i64, Vec<MalRecommendation>)>,
    excluded: &HashSet<i64>,
) -> Vec<Ranked<i64>> {
    recommendations::aggregate(seeds, excluded, |item| {
        (item.node.id, item.num_recommendations, item.node.id)
    })
}

#[cfg(test)]
mod tests;
