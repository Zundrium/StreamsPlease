use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

mod media;

#[cfg(test)]
use media::{kitsu_season, parse_kitsu_date};
use media::{matches_requested_season, normalize_kitsu_anime, validate_kitsu_anime};

use super::{
    http::{
        interpret_json, ProviderHttp, ProviderPolicy, MAX_JSON_RESPONSE_BYTES, NETWORK_COOLDOWN,
    },
    identity::{IdentityResolver, ProviderId},
    mapping::{self, page_size, page_warnings, ProviderItem},
    AdapterFuture, CatalogAdapter, CatalogCapability, CatalogMedia, CatalogProvider,
    CatalogRequest, CatalogResponse, CatalogResults, CatalogSeason,
};

const KITSU_API_BASE: &str = "https://kitsu.io/api/edge/";
static KITSU_POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed("Kitsu"),
    accept: "application/vnd.api+json",
    max_concurrent_requests: 1,
    request_interval: Duration::from_millis(1_100),
    cache_ttl: Duration::from_secs(5 * 60),
    cache_limit: 128,
    max_response_bytes: MAX_JSON_RESPONSE_BYTES,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_json,
};
const KITSU_PAGE_LIMIT: usize = 20;
const KITSU_MAX_SEASON_PAGES: usize = 4;
const KITSU_MAX_REPORTED_OFFSET: usize = 1_000_000;

const CAPABILITIES: &[CatalogCapability] = &[CatalogCapability::Search, CatalogCapability::Season];

pub(super) struct KitsuAdapter {
    client: ProviderHttp,
    identity: Arc<IdentityResolver>,
}

#[derive(Deserialize)]
struct KitsuPage {
    data: Vec<KitsuAnime>,
    links: KitsuLinks,
}

#[derive(Deserialize)]
struct KitsuLinks {
    first: String,
    #[serde(default)]
    next: Option<String>,
    last: String,
}

#[derive(Deserialize, Serialize)]
struct KitsuAnime {
    id: String,
    #[serde(rename = "type")]
    resource_type: String,
    attributes: KitsuAttributes,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct KitsuAttributes {
    slug: String,
    #[serde(default)]
    synopsis: Option<String>,
    #[serde(default)]
    description: Option<String>,
    titles: BTreeMap<String, String>,
    canonical_title: String,
    #[serde(default)]
    abbreviated_titles: Vec<String>,
    #[serde(default)]
    average_rating: Option<String>,
    user_count: i64,
    #[serde(default)]
    start_date: Option<String>,
    #[serde(default)]
    end_date: Option<String>,
    subtype: String,
    status: String,
    #[serde(default)]
    poster_image: Option<KitsuImageSet>,
    #[serde(default)]
    cover_image: Option<KitsuImageSet>,
    #[serde(default)]
    episode_count: Option<i64>,
    #[serde(default)]
    episode_length: Option<i64>,
    #[serde(default)]
    youtube_video_id: Option<String>,
    nsfw: bool,
}

#[derive(Default, Deserialize, Serialize)]
struct KitsuImageSet {
    #[serde(default)]
    tiny: Option<String>,
    #[serde(default)]
    small: Option<String>,
    #[serde(default)]
    medium: Option<String>,
    #[serde(default)]
    large: Option<String>,
    #[serde(default)]
    original: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct KitsuDate {
    year: i32,
    month: u32,
    day: u32,
}

impl KitsuAdapter {
    pub(super) fn new(http: reqwest::Client, identity: Arc<IdentityResolver>) -> Self {
        Self {
            client: ProviderHttp::new(http, &KITSU_POLICY),
            identity,
        }
    }

    async fn search(&self, query: &str, cache_dir: &Path) -> CatalogResults {
        let url = kitsu_search_url(query)?;
        let page = self.page(url, 0).await?;
        let warnings = page_warnings(
            "Kitsu",
            "search",
            KITSU_PAGE_LIMIT,
            page.links.next.is_some(),
        );
        self.map_results(page.data, None, cache_dir, warnings).await
    }

    async fn season(&self, season: CatalogSeason, year: i32, cache_dir: &Path) -> CatalogResults {
        let mut pages = SeasonPages::default();
        for number in 0..KITSU_MAX_SEASON_PAGES {
            let offset = number * KITSU_PAGE_LIMIT;
            let url = kitsu_season_url(season, year, offset)?;
            let result = self.page(url, offset).await;
            if !pages.append(result, number)? {
                break;
            }
        }
        let context = Some((season, year));
        self.map_results(pages.items, context, cache_dir, pages.warnings)
            .await
    }

    async fn page(&self, url: Url, offset: usize) -> Result<KitsuPage, String> {
        let payload = self.client.get_json(url.clone()).await?;
        parse_kitsu_page(payload, &url, offset, KITSU_PAGE_LIMIT)
    }

    async fn map_results(
        &self,
        data: Vec<KitsuAnime>,
        season: Option<(CatalogSeason, i32)>,
        cache_dir: &Path,
        warnings: Vec<String>,
    ) -> CatalogResults {
        mapping::map_results(&self.identity, data, season, cache_dir, warnings).await
    }
}

#[derive(Default)]
struct SeasonPages {
    items: Vec<KitsuAnime>,
    warnings: Vec<String>,
}

impl SeasonPages {
    fn append(&mut self, result: Result<KitsuPage, String>, number: usize) -> Result<bool, String> {
        match result {
            Ok(page) => {
                self.items.extend(page.data);
                let more = page.links.next.is_some();
                if more && number + 1 == KITSU_MAX_SEASON_PAGES {
                    self.warn_truncated();
                }
                Ok(more)
            }
            Err(error) => self.partial(error),
        }
    }

    fn partial(&mut self, error: String) -> Result<bool, String> {
        let warning = kitsu_season_page_failure(self.items.len(), error)?;
        self.warnings.push(warning);
        Ok(false)
    }

    fn warn_truncated(&mut self) {
        self.warnings.push(format!(
            "Kitsu season results were truncated after {KITSU_MAX_SEASON_PAGES} pages ({} items maximum).",
            KITSU_MAX_SEASON_PAGES * KITSU_PAGE_LIMIT
        ));
    }
}

impl ProviderItem for KitsuAnime {
    const PROVIDER: &'static str = "Kitsu";
    const SEASON_FILTER: &'static str = "season, season year, or supported TV/ONA formats";

    fn validated_id(&self) -> Result<ProviderId, String> {
        validate_kitsu_anime(self).map(ProviderId::kitsu)
    }

    fn is_adult(&self) -> bool {
        self.attributes.nsfw
    }

    fn matches(&self, season: CatalogSeason, year: i32) -> bool {
        matches_requested_season(self, season, year)
    }

    fn normalize(self, anilist_id: i64) -> Result<CatalogMedia, String> {
        normalize_kitsu_anime(self, anilist_id)
    }
}

impl CatalogAdapter for KitsuAdapter {
    fn descriptor(&self) -> CatalogProvider {
        CatalogProvider::new("kitsu", "Kitsu", CAPABILITIES)
    }

    fn request<'a>(&'a self, request: CatalogRequest, cache_dir: PathBuf) -> AdapterFuture<'a> {
        Box::pin(async move {
            let dir = cache_dir.as_path();
            let (items, warnings) = match &request {
                CatalogRequest::Search { query } => self.search(query, dir).await?,
                CatalogRequest::Season { season, year } => self.season(*season, *year, dir).await?,
                CatalogRequest::Recommendations { .. } => {
                    return Err("Kitsu does not support recommendations.".into())
                }
            };
            Ok(CatalogResponse::new("kitsu", &request, items, warnings))
        })
    }
}

fn kitsu_season_page_failure(loaded_items: usize, error: String) -> Result<String, String> {
    if loaded_items == 0 {
        Err(error)
    } else {
        Ok(format!(
            "Kitsu season results are partial because a later page was unavailable: {error}"
        ))
    }
}

fn kitsu_search_url(query: &str) -> Result<Url, String> {
    kitsu_url(&[
        ("filter[text]", query.trim().to_owned()),
        ("page[limit]", KITSU_PAGE_LIMIT.to_string()),
        ("page[offset]", "0".into()),
    ])
}

fn kitsu_season_url(season: CatalogSeason, year: i32, offset: usize) -> Result<Url, String> {
    kitsu_url(&[
        ("filter[season]", season.as_str().to_ascii_lowercase()),
        ("filter[seasonYear]", year.to_string()),
        ("filter[subtype]", "TV,ONA".into()),
        ("page[limit]", KITSU_PAGE_LIMIT.to_string()),
        ("page[offset]", offset.to_string()),
        ("sort", "-userCount".into()),
    ])
}

fn kitsu_url(query: &[(&str, String)]) -> Result<Url, String> {
    let mut url = Url::parse(KITSU_API_BASE)
        .map_err(|error| format!("The Kitsu endpoint is invalid: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "The Kitsu endpoint cannot contain path segments.".to_string())?
        .pop_if_empty()
        .push("anime");
    {
        let mut pairs = url.query_pairs_mut();
        for (key, value) in query {
            pairs.append_pair(key, value);
        }
    }
    Ok(url)
}

fn parse_kitsu_page(
    value: Value,
    request_url: &Url,
    expected_offset: usize,
    item_limit: usize,
) -> Result<KitsuPage, String> {
    let count = page_size(&value, "Kitsu", item_limit)?;
    let page: KitsuPage = serde_json::from_value(value)
        .map_err(|error| format!("Kitsu returned invalid pagination or media data: {error}"))?;
    page.links
        .validate(request_url, expected_offset, item_limit, count)?;
    Ok(page)
}

const INVALID_PAGING: &str = "Kitsu returned invalid pagination metadata.";

impl KitsuLinks {
    fn validate(&self, url: &Url, offset: usize, limit: usize, count: usize) -> Result<(), String> {
        if pagination_offset(&self.first, url)? != 0
            || pagination_offset(&self.last, url)? > KITSU_MAX_REPORTED_OFFSET
        {
            return Err(INVALID_PAGING.into());
        }
        if let Some(next) = &self.next {
            let expected = offset.checked_add(limit).ok_or(INVALID_PAGING)?;
            if count != limit || pagination_offset(next, url)? != expected {
                return Err(INVALID_PAGING.into());
            }
        }
        Ok(())
    }
}

fn pagination_offset(link: &str, request_url: &Url) -> Result<usize, String> {
    let link = pagination_url(link)?;
    let mut expected = query_parameters(request_url)?;
    let mut actual = query_parameters(&link)?;
    expected.remove("page[offset]");
    let offset = actual
        .remove("page[offset]")
        .and_then(|value| value.parse::<usize>().ok())
        .ok_or(INVALID_PAGING)?;
    if expected != actual {
        return Err(INVALID_PAGING.into());
    }
    Ok(offset)
}

fn pagination_url(link: &str) -> Result<Url, String> {
    if !super::valid_https_url(link) {
        return Err(INVALID_PAGING.into());
    }
    let url = Url::parse(link).map_err(|_| INVALID_PAGING.to_string())?;
    if url.host_str() != Some("kitsu.io")
        || url.path() != "/api/edge/anime"
        || url.fragment().is_some()
    {
        return Err(INVALID_PAGING.into());
    }
    Ok(url)
}

fn query_parameters(url: &Url) -> Result<BTreeMap<String, String>, String> {
    let mut parameters = BTreeMap::new();
    for (key, value) in url.query_pairs() {
        if parameters
            .insert(key.into_owned(), value.into_owned())
            .is_some()
        {
            return Err(INVALID_PAGING.into());
        }
    }
    Ok(parameters)
}

#[cfg(test)]
mod tests;
