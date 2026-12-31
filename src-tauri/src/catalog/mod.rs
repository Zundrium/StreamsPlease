use std::{
    collections::HashSet,
    future::Future,
    path::PathBuf,
    pin::Pin,
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{Manager, State};

pub mod anilist;
pub mod aniskip;
mod cinemeta;
pub(crate) mod http;
mod identity;
mod jikan;
mod kitsu;
mod mapping;
mod media;
mod myanimelist;
pub mod ratings;
mod recommendations;
pub mod series;
pub(crate) mod show_metadata;

use cinemeta::{CinemetaAdapter, PopularRequest};
use identity::IdentityResolver;
use media::{CatalogCoverImage, CatalogMedia, CatalogTitle};
use myanimelist::MyAnimeListAdapter;

use crate::torrent::link::network::is_public_host;

const MAX_CATALOG_QUERY_LENGTH: usize = 160;
const MAX_RECOMMENDATION_SEEDS: usize = 10;
const MIN_CATALOG_YEAR: i32 = 1940;
const MAX_CATALOG_YEAR: i32 = 2200;

type CatalogResults = Result<(Vec<CatalogMedia>, Vec<String>), String>;
type AdapterFuture<'a> = Pin<Box<dyn Future<Output = Result<CatalogResponse, String>> + Send + 'a>>;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CatalogSeason {
    Winter,
    Spring,
    Summer,
    Fall,
}

impl CatalogSeason {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Winter => "WINTER",
            Self::Spring => "SPRING",
            Self::Summer => "SUMMER",
            Self::Fall => "FALL",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum CatalogRequest {
    Search { query: String },
    Season { season: CatalogSeason, year: i32 },
    Recommendations { ids: Vec<i64> },
}

impl CatalogRequest {
    fn validate(&self) -> Result<(), String> {
        match self {
            Self::Search { query } => validate_catalog_query(query),
            Self::Season { year, .. } if !valid_catalog_year(*year) => {
                Err("Invalid catalog season year.".into())
            }
            Self::Season { .. } => Ok(()),
            Self::Recommendations { ids } => validate_recommendation_ids(ids),
        }
    }

    fn capability(&self) -> CatalogCapability {
        match self {
            Self::Search { .. } => CatalogCapability::Search,
            Self::Season { .. } => CatalogCapability::Season,
            Self::Recommendations { .. } => CatalogCapability::Recommendations,
        }
    }

    fn season_context(&self) -> (Option<CatalogSeason>, Option<i32>) {
        match self {
            Self::Search { .. } | Self::Recommendations { .. } => (None, None),
            Self::Season { season, year } => (Some(*season), Some(*year)),
        }
    }
}

pub(crate) fn validate_catalog_query(query: &str) -> Result<(), String> {
    let trimmed = query.trim();
    if trimmed.len() < 2
        || trimmed.len() > MAX_CATALOG_QUERY_LENGTH
        || trimmed.chars().any(char::is_control)
    {
        return Err("Enter between 2 and 160 characters to search the catalog.".into());
    }
    Ok(())
}

fn validate_recommendation_ids(ids: &[i64]) -> Result<(), String> {
    if ids.is_empty()
        || ids.len() > MAX_RECOMMENDATION_SEEDS
        || ids.iter().any(|id| !valid_catalog_id(*id))
        || ids.iter().copied().collect::<HashSet<_>>().len() != ids.len()
    {
        return Err(format!(
            "Choose between 1 and {MAX_RECOMMENDATION_SEEDS} unique valid AniList IDs for recommendations."
        ));
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CatalogCapability {
    Search,
    Season,
    Recommendations,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum CatalogCategory {
    #[default]
    Anime,
    General,
}

#[derive(Clone, Debug, Serialize)]
pub struct CatalogProvider {
    id: &'static str,
    label: &'static str,
    category: CatalogCategory,
    capabilities: &'static [CatalogCapability],
}

impl CatalogProvider {
    const fn new(
        id: &'static str,
        label: &'static str,
        capabilities: &'static [CatalogCapability],
    ) -> Self {
        Self {
            id,
            label,
            category: CatalogCategory::Anime,
            capabilities,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct CatalogResponse {
    provider: &'static str,
    items: Vec<CatalogMedia>,
    warnings: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    season: Option<CatalogSeason>,
    #[serde(skip_serializing_if = "Option::is_none")]
    year: Option<i32>,
}

impl CatalogResponse {
    fn new(
        provider: &'static str,
        request: &CatalogRequest,
        items: Vec<CatalogMedia>,
        warnings: Vec<String>,
    ) -> Self {
        let (season, year) = request.season_context();
        Self {
            provider,
            items,
            warnings,
            season,
            year,
        }
    }
}

fn valid_catalog_id(id: i64) -> bool {
    (1..=i64::from(i32::MAX)).contains(&id)
}

pub(crate) fn valid_text(value: &str, max_len: usize) -> bool {
    value.len() <= max_len && !value.chars().any(char::is_control)
}

fn valid_description(value: &str) -> bool {
    value.len() <= 100_000
        && !value
            .chars()
            .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
}

pub(crate) fn valid_https_url(value: &str) -> bool {
    value.len() <= 2_000
        && reqwest::Url::parse(value).is_ok_and(|url| {
            url.scheme() == "https"
                && url.host_str().is_some_and(is_public_host)
                && url.port_or_known_default() == Some(443)
                && url.username().is_empty()
                && url.password().is_none()
        })
}

fn valid_catalog_year(year: i32) -> bool {
    (MIN_CATALOG_YEAR..=MAX_CATALOG_YEAR).contains(&year)
}

fn days_in_month(year: i32, month: u32) -> Option<u32> {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => Some(31),
        4 | 6 | 9 | 11 => Some(30),
        2 if year % 400 == 0 || (year % 4 == 0 && year % 100 != 0) => Some(29),
        2 => Some(28),
        _ => None,
    }
}

fn nonempty(value: Option<String>) -> Option<String> {
    value.filter(|value| !value.trim().is_empty())
}

fn push_skipped_items_warning(warnings: &mut Vec<String>, provider: &str, skipped: usize) {
    if skipped > 0 {
        warnings.push(format!(
            "{skipped} catalog item(s) from {provider} were skipped because they were invalid."
        ));
    }
}

trait CatalogAdapter: Send + Sync {
    fn descriptor(&self) -> CatalogProvider;
    fn request<'a>(&'a self, request: CatalogRequest, cache_dir: PathBuf) -> AdapterFuture<'a>;
}

type MyAnimeListSession = (String, Arc<MyAnimeListAdapter>);

pub struct CatalogState {
    http: reqwest::Client,
    aniskip: http::ProviderHttp,
    anilist: Arc<anilist::AniListClient>,
    identity: Arc<IdentityResolver>,
    myanimelist: Mutex<Option<MyAnimeListSession>>,
    cinemeta: Arc<CinemetaAdapter>,
    adapters: Vec<Arc<dyn CatalogAdapter>>,
    providers: Vec<CatalogProvider>,
}

fn catalog_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!(
            "StreamsPlease/",
            env!("CARGO_PKG_VERSION"),
            " (+local desktop client)"
        ))
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())
}

fn catalog_adapters(
    http: &reqwest::Client,
    anilist: &Arc<anilist::AniListClient>,
    identity: &Arc<IdentityResolver>,
) -> (Arc<CinemetaAdapter>, Vec<Arc<dyn CatalogAdapter>>) {
    let anilist = anilist::AniListAdapter::new(anilist.clone(), identity.clone());
    let cinemeta = Arc::new(CinemetaAdapter::new(http.clone()));
    let adapters: Vec<Arc<dyn CatalogAdapter>> = vec![
        Arc::new(anilist),
        Arc::new(jikan::JikanAdapter::new(http.clone(), identity.clone())),
        Arc::new(kitsu::KitsuAdapter::new(http.clone(), identity.clone())),
        cinemeta.clone(),
    ];
    (cinemeta, adapters)
}

fn descriptors(adapters: &[Arc<dyn CatalogAdapter>]) -> Result<Vec<CatalogProvider>, String> {
    let mut providers: Vec<_> = adapters
        .iter()
        .map(|adapter| adapter.descriptor())
        .collect();
    providers.insert(1, myanimelist::descriptor());
    let mut ids = HashSet::new();
    for provider in &providers {
        if !valid_provider_id(provider.id) || !ids.insert(provider.id) {
            return Err("The catalog provider registry is invalid.".into());
        }
    }
    Ok(providers)
}

impl CatalogState {
    pub fn new() -> Result<Self, String> {
        Self::with_http(catalog_client()?)
    }

    fn with_http(http: reqwest::Client) -> Result<Self, String> {
        let anilist = Arc::new(anilist::AniListClient::new(http.clone()));
        let identity = Arc::new(IdentityResolver::new(http.clone()));
        let (cinemeta, adapters) = catalog_adapters(&http, &anilist, &identity);
        Ok(Self {
            aniskip: aniskip::client()?,
            http,
            anilist,
            identity,
            cinemeta,
            myanimelist: Mutex::default(),
            providers: descriptors(&adapters)?,
            adapters,
        })
    }

    fn myanimelist_adapter(&self, client_id: &str) -> Result<Arc<MyAnimeListAdapter>, String> {
        let mut session = self
            .myanimelist
            .lock()
            .map_err(|_| "The MyAnimeList client state is unavailable.".to_string())?;
        if let Some((_, adapter)) = session.as_ref().filter(|(id, _)| id == client_id) {
            return Ok(adapter.clone());
        }
        let adapter = self.create_myanimelist_adapter(client_id)?;
        *session = Some((client_id.to_owned(), adapter.clone()));
        Ok(adapter)
    }

    fn create_myanimelist_adapter(&self, id: &str) -> Result<Arc<MyAnimeListAdapter>, String> {
        MyAnimeListAdapter::new(self.http.clone(), self.identity.clone(), id).map(Arc::new)
    }

    fn provider(&self, provider: &str) -> Result<&CatalogProvider, String> {
        if !valid_provider_id(provider) {
            return Err("Invalid catalog provider.".into());
        }
        self.providers
            .iter()
            .find(|descriptor| descriptor.id == provider)
            .ok_or_else(|| format!("Unknown catalog provider: {provider}."))
    }

    fn check_capability(&self, provider: &str, request: &CatalogRequest) -> Result<(), String> {
        let descriptor = self.provider(provider)?;
        if !descriptor.capabilities.contains(&request.capability()) {
            return Err(format!(
                "{provider} does not support this catalog operation."
            ));
        }
        Ok(())
    }

    fn adapter(
        &self,
        provider: &str,
        client_id: Option<&str>,
    ) -> Result<Arc<dyn CatalogAdapter>, String> {
        if provider == myanimelist::PROVIDER_ID {
            let client_id = myanimelist::validate_client_id(client_id)?;
            return Ok(self.myanimelist_adapter(&client_id)?);
        }
        self.adapters
            .iter()
            .find(|adapter| adapter.descriptor().id == provider)
            .cloned()
            .ok_or_else(|| format!("Unknown catalog provider: {provider}."))
    }
}

fn valid_provider_id(provider: &str) -> bool {
    !provider.is_empty()
        && provider.len() <= 32
        && provider
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

#[tauri::command(rename_all = "camelCase")]
pub async fn catalog_request(
    app: tauri::AppHandle,
    state: State<'_, CatalogState>,
    provider: String,
    request: CatalogRequest,
    my_anime_list_client_id: Option<String>,
) -> Result<CatalogResponse, String> {
    request.validate()?;
    state.check_capability(&provider, &request)?;
    let cache_dir = catalog_cache_dir(&app)?;
    let adapter = state.adapter(&provider, my_anime_list_client_id.as_deref())?;
    adapter.request(request, cache_dir).await
}

fn catalog_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map(|path| path.join("catalog"))
        .map_err(|error| format!("The catalog cache directory is unavailable: {error}"))
}

#[tauri::command]
pub async fn catalog_media(
    state: State<'_, CatalogState>,
    anilist_id: i64,
) -> Result<Value, String> {
    let value = state
        .anilist
        .metadata_by_id(anilist_id)
        .await?
        .ok_or_else(|| "This series could not be found on AniList.".to_string())?;
    let media = CatalogMedia::from_anilist(value)?;
    if media.id != anilist_id {
        return Err("AniList returned a different series.".into());
    }
    serde_json::to_value(media).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn catalog_popular(
    state: State<'_, CatalogState>,
    request: PopularRequest,
) -> Result<Vec<CatalogMedia>, String> {
    state.cinemeta.popular(&request).await
}

#[tauri::command]
pub async fn catalog_titles(
    state: State<'_, CatalogState>,
    id: String,
    series: bool,
) -> Result<Vec<CatalogMedia>, String> {
    state.cinemeta.titles(&id, series).await
}

#[tauri::command]
pub fn catalog_providers(state: State<'_, CatalogState>) -> Vec<CatalogProvider> {
    state.providers.clone()
}

#[cfg(test)]
mod tests;
