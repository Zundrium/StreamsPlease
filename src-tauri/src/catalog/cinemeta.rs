use std::{
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;

mod media;

use media::{listing, movie, seasons, Meta};

use super::{
    http::{interpret_json, ProviderHttp, ProviderPolicy, NETWORK_COOLDOWN},
    push_skipped_items_warning, AdapterFuture, CatalogAdapter, CatalogCapability, CatalogCategory,
    CatalogMedia, CatalogProvider, CatalogRequest, CatalogResponse, CatalogResults,
};

const PROVIDER_ID: &str = "cinemeta";
const LABEL: &str = "Cinemeta";
const API_BASE: &str = "https://v3-cinemeta.strem.io/";
const MAX_ITEMS_PER_KIND: usize = 25;
const PAGE_SIZE: usize = 50;
const MAX_SKIP: usize = 1_000;
const GENRES: &[&str] = &[
    "Action",
    "Adventure",
    "Animation",
    "Biography",
    "Comedy",
    "Crime",
    "Documentary",
    "Drama",
    "Family",
    "Fantasy",
    "History",
    "Horror",
    "Mystery",
    "Romance",
    "Sci-Fi",
    "Sport",
    "Thriller",
    "War",
    "Western",
];
const SERIES_GENRES: &[&str] = &["Reality-TV", "Talk-Show", "Game-Show"];
const CAPABILITIES: &[CatalogCapability] = &[CatalogCapability::Search];
static POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed(LABEL),
    accept: "application/json",
    max_concurrent_requests: 2,
    request_interval: Duration::from_millis(250),
    cache_ttl: Duration::from_secs(5 * 60),
    cache_limit: 32,
    max_response_bytes: 8 * 1024 * 1024,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_json,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Movie,
    Series,
}

impl Kind {
    fn new(series: bool) -> Self {
        if series {
            Self::Series
        } else {
            Self::Movie
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Movie => "movie",
            Self::Series => "series",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PopularRequest {
    series: bool,
    genre: Option<String>,
    skip: usize,
}

impl PopularRequest {
    fn kind(&self) -> Kind {
        Kind::new(self.series)
    }

    fn valid_genre(&self) -> bool {
        self.genre.as_deref().is_none_or(|genre| {
            GENRES.contains(&genre) || (self.series && SERIES_GENRES.contains(&genre))
        })
    }

    fn url(&self) -> Result<Url, String> {
        if !self.valid_genre() || self.skip > MAX_SKIP || self.skip % PAGE_SIZE != 0 {
            return Err("Invalid filter for popular titles.".into());
        }
        let genre = self.genre.as_ref().map(|genre| format!("genre={genre}"));
        let skip = (self.skip > 0).then(|| format!("skip={}", self.skip));
        let filters: Vec<_> = genre.into_iter().chain(skip).collect();
        if filters.is_empty() {
            return api_url(&["catalog", self.kind().as_str(), "top.json"]);
        }
        let filters = format!("{}.json", filters.join("&"));
        api_url(&["catalog", self.kind().as_str(), "top", &filters])
    }
}

pub(super) struct CinemetaAdapter {
    client: ProviderHttp,
}

impl CinemetaAdapter {
    pub(super) fn new(http: reqwest::Client) -> Self {
        Self {
            client: ProviderHttp::new(http, &POLICY),
        }
    }

    async fn list(&self, kind: Kind, query: &str) -> CatalogResults {
        let payload = self.client.get_json(search_url(kind, query)?).await?;
        read_list(payload, kind, MAX_ITEMS_PER_KIND)
    }

    async fn lists(&self, query: &str) -> CatalogResults {
        let (movies, series) = tokio::join!(
            self.list(Kind::Movie, query),
            self.list(Kind::Series, query)
        );
        combine(movies, series)
    }

    pub(super) async fn popular(&self, request: &PopularRequest) -> Titles {
        let payload = self.client.get_json(request.url()?).await?;
        Ok(read_list(payload, request.kind(), PAGE_SIZE)?.0)
    }

    pub(super) async fn titles(&self, id: &str, series: bool) -> Titles {
        if !valid_imdb_id(id) {
            return Err("Invalid IMDb ID.".into());
        }
        let kind = Kind::new(series);
        let payload = self.client.get_json(meta_url(kind, id)?).await?;
        read_titles(payload, kind, id, unix_now())
    }
}

impl CatalogAdapter for CinemetaAdapter {
    fn descriptor(&self) -> CatalogProvider {
        CatalogProvider {
            category: CatalogCategory::General,
            ..CatalogProvider::new(PROVIDER_ID, LABEL, CAPABILITIES)
        }
    }

    fn request<'a>(&'a self, request: CatalogRequest, _cache_dir: PathBuf) -> AdapterFuture<'a> {
        Box::pin(async move {
            let CatalogRequest::Search { query } = &request else {
                return Err("Cinemeta only supports search.".into());
            };
            let (items, warnings) = self.lists(query.trim()).await?;
            Ok(CatalogResponse::new(PROVIDER_ID, &request, items, warnings))
        })
    }
}

fn valid_imdb_id(id: &str) -> bool {
    id.strip_prefix("tt").is_some_and(|digits| {
        (7..=10).contains(&digits.len()) && digits.bytes().all(|byte| byte.is_ascii_digit())
    })
}

fn unix_now() -> i64 {
    let elapsed = SystemTime::now().duration_since(UNIX_EPOCH);
    elapsed.map_or(0, |time| time.as_secs() as i64)
}

fn api_url(segments: &[&str]) -> Result<Url, String> {
    let mut url = Url::parse(API_BASE)
        .map_err(|error| format!("The Cinemeta endpoint is invalid: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "The Cinemeta endpoint cannot contain path segments.".to_string())?
        .pop_if_empty()
        .extend(segments);
    Ok(url)
}

fn search_url(kind: Kind, query: &str) -> Result<Url, String> {
    let search = format!("search={query}.json");
    api_url(&["catalog", kind.as_str(), "top", &search])
}

fn meta_url(kind: Kind, id: &str) -> Result<Url, String> {
    api_url(&["meta", kind.as_str(), &format!("{id}.json")])
}

fn read_meta(value: Value, kind: Kind) -> Option<Meta> {
    let meta: Meta = serde_json::from_value(value).ok()?;
    (meta.kind == kind.as_str() && valid_imdb_id(&meta.id)).then_some(meta)
}

fn read_list(payload: Value, kind: Kind, limit: usize) -> CatalogResults {
    let Some(Value::Array(rows)) = payload.get("metas") else {
        return Err("Cinemeta returned an invalid list.".into());
    };
    let now = unix_now();
    let rows = &rows[..rows.len().min(limit)];
    let read = |row: &Value| listing(read_meta(row.clone(), kind)?, now);
    let items: Vec<_> = rows.iter().filter_map(read).collect();
    let mut warnings = Vec::new();
    push_skipped_items_warning(&mut warnings, LABEL, rows.len() - items.len());
    Ok((items, warnings))
}

fn combine(movies: CatalogResults, series: CatalogResults) -> CatalogResults {
    let (movies, series) = match (movies, series) {
        (Ok(movies), Ok(series)) => (movies, series),
        (Ok((items, mut warnings)), Err(error)) | (Err(error), Ok((items, mut warnings))) => {
            warnings.push(format!("Some titles could not be loaded: {error}"));
            return Ok((items, warnings));
        }
        (Err(error), Err(_)) => return Err(error),
    };
    let warnings = [movies.1, series.1].concat();
    Ok((alternate(movies.0, series.0), warnings))
}

fn alternate<T>(left: Vec<T>, right: Vec<T>) -> Vec<T> {
    let (mut left, mut right) = (left.into_iter(), right.into_iter());
    let mut items = Vec::with_capacity(left.len() + right.len());
    while left.len() + right.len() > 0 {
        items.extend(left.next());
        items.extend(right.next());
    }
    items
}

type Titles = Result<Vec<CatalogMedia>, String>;

fn read_titles(mut payload: Value, kind: Kind, id: &str, now: i64) -> Titles {
    let meta = payload.get_mut("meta").map(Value::take);
    let meta = meta.and_then(|value| read_meta(value, kind));
    let meta = meta.filter(|meta| meta.id == id);
    let meta = meta.ok_or("This title could not be found on Cinemeta.")?;
    let titles = match kind {
        Kind::Movie => movie(meta, now).into_iter().collect(),
        Kind::Series => seasons(meta, now),
    };
    if titles.is_empty() {
        return Err("Cinemeta returned invalid details for this title.".into());
    }
    Ok(titles)
}

#[cfg(test)]
mod tests;
