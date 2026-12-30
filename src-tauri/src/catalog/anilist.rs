use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use reqwest::{StatusCode, Url};
use serde_json::Value;

use super::{
    http::{
        rate_limit_cooldown, retry_after_seconds, ProviderFailure, ProviderHttp, ProviderPolicy,
        ProviderResponse,
    },
    identity::IdentityResolver,
    push_skipped_items_warning, validate_recommendation_ids, AdapterFuture, CatalogAdapter,
    CatalogCapability, CatalogMedia, CatalogProvider, CatalogRequest, CatalogResponse,
    CatalogResults,
};

mod matching;
mod queries;
mod recommendations;

use matching::best_metadata_match;
use queries::{
    metadata_by_id_request, metadata_by_title_request, recommendations_request, search_request,
    season_request,
};
use recommendations::{recommendation_shows, AniListRecommendations};

const ANILIST_ENDPOINT: &str = "https://graphql.anilist.co";
const ANILIST_BLOCKED_COOLDOWN: Duration = Duration::from_secs(5 * 60);
const ANILIST_MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
static ANILIST_POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed("AniList"),
    accept: "application/json",
    max_concurrent_requests: 2,
    request_interval: Duration::from_millis(2_100),
    cache_ttl: Duration::from_secs(5 * 60),
    cache_limit: 128,
    max_response_bytes: ANILIST_MAX_RESPONSE_BYTES,
    network_cooldown: None,
    interpret: interpret_anilist_response,
};
const MAX_SEASON_PAGES: usize = 3;
const ANILIST_RECOMMENDATIONS_PER_SEED: usize = 10;
const ANILIST_RECOMMENDATION_LIMIT: usize = 50;
const CAPABILITIES: &[CatalogCapability] = &[
    CatalogCapability::Search,
    CatalogCapability::Season,
    CatalogCapability::Recommendations,
];
pub(super) struct AniListClient {
    http: ProviderHttp,
}

pub(super) struct AniListAdapter {
    client: Arc<AniListClient>,
    identity: Arc<IdentityResolver>,
}

impl AniListClient {
    pub(super) fn new(http: reqwest::Client) -> Self {
        Self {
            http: ProviderHttp::new(http, &ANILIST_POLICY),
        }
    }

    pub(super) async fn request(&self, query: &str, variables: Value) -> Result<Value, String> {
        let endpoint = Url::parse(ANILIST_ENDPOINT)
            .map_err(|error| format!("The AniList endpoint is invalid: {error}"))?;
        let body = serde_json::json!({ "query": query, "variables": variables });
        self.http.post_json(endpoint, &body).await
    }

    pub(super) async fn metadata_by_title(&self, title: &str) -> Result<Option<Value>, String> {
        validate_anilist_search(title)?;
        let (query, variables) = metadata_by_title_request(title);
        let response = self.request(&query, variables).await?;
        best_metadata_match(title, &response)
    }

    pub(super) async fn metadata_by_id(&self, id: i64) -> Result<Option<Value>, String> {
        validate_anilist_id(id)?;
        let (query, variables) = metadata_by_id_request(id);
        media_from_response(&self.request(&query, variables).await?)
    }

    async fn season(&self, season: &str, year: i32) -> Result<Vec<Value>, String> {
        let (query, variables) = season_request(season, year);
        let response = self.request(query, variables).await?;
        season_shows(&response)
    }

    async fn search(&self, query: &str) -> Result<Vec<Value>, String> {
        validate_anilist_search(query)?;
        let (request, variables) = search_request(query);
        let response = self.request(request, variables).await?;
        Ok(media_array(&response, "/data/Page/media", "search results")?.clone())
    }

    async fn recommendations(&self, ids: &[i64]) -> Result<AniListRecommendations, String> {
        validate_recommendation_ids(ids)?;
        let (query, variables) = recommendations_request(ids);
        let response = self.request(&query, variables).await?;
        recommendation_shows(&response, ids)
    }
}

impl AniListAdapter {
    pub(super) fn new(client: Arc<AniListClient>, identity: Arc<IdentityResolver>) -> Self {
        Self { client, identity }
    }

    async fn resolve(&self, request: &CatalogRequest, dir: &Path) -> CatalogResults {
        let values = match request {
            CatalogRequest::Search { query } => self.client.search(query).await?,
            CatalogRequest::Season { season, year } => {
                self.client.season(season.as_str(), *year).await?
            }
            CatalogRequest::Recommendations { ids } => return self.recommendations(ids, dir).await,
        };
        Ok(self.normalize_and_learn(values, dir).await)
    }

    async fn recommendations(&self, ids: &[i64], dir: &Path) -> CatalogResults {
        let result = self.client.recommendations(ids).await?;
        let extra = result.warnings(ids.len());
        let (items, mut warnings) = self.normalize_and_learn(result.values, dir).await;
        warnings.extend(extra);
        Ok((items, warnings))
    }

    async fn normalize_and_learn(
        &self,
        values: Vec<Value>,
        dir: &Path,
    ) -> (Vec<CatalogMedia>, Vec<String>) {
        let count = values.len();
        let items: Vec<_> = values
            .into_iter()
            .filter_map(|value| CatalogMedia::from_anilist(value).ok())
            .collect();
        let mut warnings = Vec::new();
        push_skipped_items_warning(&mut warnings, "AniList", count - items.len());
        self.learn_mappings(&items, dir, &mut warnings).await;
        (items, warnings)
    }

    async fn learn_mappings(&self, items: &[CatalogMedia], dir: &Path, warnings: &mut Vec<String>) {
        let mappings = items
            .iter()
            .filter_map(|item| item.id_mal.map(|mal_id| (item.id, mal_id)))
            .collect::<Vec<_>>();
        if let Err(error) = self.identity.learn_anilist_mappings(&mappings, dir).await {
            warnings.push(format!(
                "AniList identity mappings could not be saved: {error}"
            ));
        }
    }
}

impl CatalogAdapter for AniListAdapter {
    fn descriptor(&self) -> CatalogProvider {
        CatalogProvider::new("anilist", "AniList", CAPABILITIES)
    }

    fn request<'a>(&'a self, request: CatalogRequest, cache_dir: PathBuf) -> AdapterFuture<'a> {
        Box::pin(async move {
            let (items, warnings) = self.resolve(&request, &cache_dir).await?;
            Ok(CatalogResponse::new("anilist", &request, items, warnings))
        })
    }
}

fn interpret_anilist_response(
    _policy: &ProviderPolicy,
    response: &ProviderResponse,
) -> Result<Value, ProviderFailure> {
    let retry_after = response.retry_after.as_deref();
    let body = String::from_utf8_lossy(&response.body);
    parse_anilist_response(response.status, retry_after, &body)
        .map_err(|message| anilist_failure(response.status, retry_after, message))
}

fn anilist_failure(
    status: StatusCode,
    retry_after: Option<&str>,
    message: String,
) -> ProviderFailure {
    match status {
        StatusCode::TOO_MANY_REQUESTS => {
            ProviderFailure::cooldown(rate_limit_cooldown(retry_after), message)
        }
        StatusCode::FORBIDDEN => ProviderFailure::block(ANILIST_BLOCKED_COOLDOWN, message),
        _ => ProviderFailure::new(message),
    }
}

fn anilist_rate_limit_message(retry_after: Option<&str>) -> String {
    match retry_after_seconds(retry_after) {
        Some(seconds) => {
            format!("AniList is rate limiting requests. Try again in {seconds} seconds.")
        }
        None => "AniList is rate limiting requests. Try again shortly.".into(),
    }
}

fn graphql_error_message(payload: &Value) -> Option<String> {
    let messages = payload
        .get("errors")?
        .as_array()?
        .iter()
        .filter_map(|error| error.get("message").and_then(Value::as_str))
        .map(|message| message.trim().chars().take(240).collect::<String>())
        .filter(|message| !message.is_empty())
        .take(3)
        .collect::<Vec<_>>();
    (!messages.is_empty()).then(|| messages.join("; "))
}

fn anilist_blocked_message(body: &str) -> String {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .as_ref()
        .and_then(graphql_error_message)
        .map(|message| format!(" AniList says: {message}"))
        .unwrap_or_default();
    format!(
        "AniList rejected this request (HTTP 403). HTTP 403 is distinct from HTTP 429 rate limiting and may have several causes. Use cached results if available or browse the archive of a configured source; this request will not retry automatically.{detail}"
    )
}

fn parse_anilist_response(
    status: StatusCode,
    retry_after: Option<&str>,
    body: &str,
) -> Result<Value, String> {
    match status {
        StatusCode::TOO_MANY_REQUESTS => Err(anilist_rate_limit_message(retry_after)),
        StatusCode::FORBIDDEN => Err(anilist_blocked_message(body)),
        status if !status.is_success() => Err(format!("AniList returned an HTTP {status} error.")),
        _ => parse_graphql_data(body),
    }
}

fn parse_graphql_data(body: &str) -> Result<Value, String> {
    let payload: Value = serde_json::from_str(body)
        .map_err(|error| format!("The AniList response could not be read: {error}"))?;
    check_graphql_errors(&payload)?;
    if !payload.get("data").is_some_and(Value::is_object) {
        return Err("AniList did not return valid GraphQL data.".into());
    }
    Ok(payload)
}

fn check_graphql_errors(payload: &Value) -> Result<(), String> {
    if payload
        .get("errors")
        .is_some_and(|errors| !matches!(errors, Value::Array(items) if items.is_empty()))
    {
        return match graphql_error_message(payload) {
            Some(error) => Err(format!("AniList returned a GraphQL error: {error}")),
            None => Err("AniList returned a GraphQL error without details.".into()),
        };
    }
    Ok(())
}

pub(super) fn validate_anilist_id(id: i64) -> Result<(), String> {
    if id <= 0 || id > i64::from(i32::MAX) {
        return Err("Invalid AniList ID.".into());
    }
    Ok(())
}

fn validate_anilist_search(query: &str) -> Result<(), String> {
    let trimmed = query.trim();
    if trimmed.len() < 2 || trimmed.len() > 160 || trimmed.chars().any(char::is_control) {
        return Err("Enter at least two characters to search AniList.".into());
    }
    Ok(())
}

fn media_from_response(response: &Value) -> Result<Option<Value>, String> {
    let data = response
        .get("data")
        .and_then(Value::as_object)
        .ok_or_else(|| "AniList did not return valid media data.".to_string())?;
    match data.get("Media") {
        Some(Value::Null) => Ok(None),
        Some(media @ Value::Object(_)) => Ok(Some(media.clone())),
        _ => Err("AniList did not return valid media details.".into()),
    }
}

fn media_array<'a>(response: &'a Value, path: &str, label: &str) -> Result<&'a Vec<Value>, String> {
    response
        .pointer(path)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("AniList did not return valid {label}."))
}

pub(super) fn has_series_prequel(metadata: &Value) -> bool {
    metadata
        .pointer("/relations/edges")
        .and_then(Value::as_array)
        .is_some_and(|edges| edges.iter().any(is_series_prequel))
}

fn is_series_prequel(edge: &Value) -> bool {
    matches!(
        edge.get("relationType").and_then(Value::as_str),
        Some("PREQUEL" | "PARENT")
    ) && edge.pointer("/node/type").and_then(Value::as_str) == Some("ANIME")
        && matches!(
            edge.pointer("/node/format").and_then(Value::as_str),
            Some("TV" | "TV_SHORT" | "ONA")
        )
}

fn season_shows(response: &Value) -> Result<Vec<Value>, String> {
    let mut shows = Vec::new();
    for page in 1..=MAX_SEASON_PAGES {
        shows.extend(
            media_array(
                response,
                &format!("/data/page{page}/media"),
                "season results",
            )?
            .iter()
            .cloned(),
        );
    }
    Ok(shows)
}

#[cfg(test)]
mod tests;
