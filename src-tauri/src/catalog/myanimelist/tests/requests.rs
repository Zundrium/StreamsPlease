use std::{collections::HashMap, sync::Arc, time::Duration};

use reqwest::Url;
use serde_json::{json, Value};

use super::server::{response, MockResponse, MockServer};
use super::{anime, recommendation_seed};
use crate::catalog::{
    identity::IdentityResolver,
    myanimelist::{MalPage, MyAnimeListAdapter, MAL_FIELDS},
    tests::identity_cache,
    CatalogResults, CatalogSeason,
};

struct Scenario {
    directory: tempfile::TempDir,
    adapter: MyAnimeListAdapter,
    server: MockServer,
}

impl Scenario {
    fn start(mappings: &[(i64, i64)], responses: Vec<MockResponse>) -> Self {
        let directory = identity_cache("mal", mappings);
        let server = MockServer::start(responses);
        let adapter = adapter_for(&server, directory.path());
        Self {
            directory,
            adapter,
            server,
        }
    }

    async fn search(&self, query: &str) -> CatalogResults {
        self.adapter.search(query, self.directory.path()).await
    }

    async fn summer(&self) -> CatalogResults {
        self.adapter
            .season(CatalogSeason::Summer, 2026, self.directory.path())
            .await
    }

    async fn recommendations(&self, seeds: &[i64]) -> CatalogResults {
        self.adapter
            .recommendations(seeds, self.directory.path())
            .await
    }

    fn requests(self) -> Vec<Url> {
        self.server
            .finish()
            .iter()
            .map(|request| request_url(request))
            .collect()
    }
}

fn adapter_for(server: &MockServer, directory: &std::path::Path) -> MyAnimeListAdapter {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    let identity = Arc::new(IdentityResolver::new(http.clone()));
    assert!(directory.exists());
    MyAnimeListAdapter::with_api_base(http, identity, "client-id_123", &server.base).unwrap()
}

fn request_target(request: &str) -> &str {
    request
        .lines()
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
}

fn assert_client_id(request: &str) {
    let request = request.to_ascii_lowercase();
    assert!(request.contains("\r\nx-mal-client-id: client-id_123\r\n"));
    assert!(!request.contains("\r\nauthorization:"));
}

fn request_url(request: &str) -> Url {
    assert_client_id(request);
    Url::parse(&format!("http://localhost{}", request_target(request))).unwrap()
}

fn page(nodes: Vec<Value>) -> Value {
    let data: Vec<_> = nodes
        .into_iter()
        .map(|node| json!({"node": node}))
        .collect();
    json!({ "data": data, "paging": {} })
}

fn search_page(other: Value) -> Scenario {
    let data = page(vec![anime(1, "white", "summer", 2026), other]);
    Scenario::start(&[(100, 1), (200, 2)], vec![response(data)])
}

fn assert_search_request(target: &Url) {
    assert_eq!(target.path(), "/v2/anime");
    let query = target.query_pairs().collect::<HashMap<_, _>>();
    assert_eq!(
        query.get("q").map(|value| value.as_ref()),
        Some("Frieren & Fern")
    );
    assert_eq!(
        query.get("fields").map(|value| value.as_ref()),
        Some(MAL_FIELDS)
    );
}

#[tokio::test]
async fn sends_official_search_request_and_maps_only_safe_verified_ids() {
    let search = search_page(anime(2, "black", "summer", 2026));
    let (items, warnings) = search.search("Frieren & Fern").await.unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, 100);
    assert_eq!(items[0].id_mal, Some(1));
    assert!(warnings
        .iter()
        .any(|warning| warning.contains("safe for work")));
    let requests = search.requests();
    assert_eq!(requests.len(), 1);
    assert_search_request(&requests[0]);
}

fn season_page() -> Value {
    let mut outside = anime(2, "white", "spring", 2026);
    outside["start_date"] = Value::String("2026-04-01".into());
    let mut movie = anime(3, "white", "summer", 2026);
    movie["media_type"] = Value::String("movie".into());
    let mut result = page(vec![anime(1, "white", "summer", 2026), outside, movie]);
    result["season"] = json!({"year": 2026, "season": "summer"});
    result
}

#[tokio::test]
async fn validates_official_season_metadata_membership_and_formats() {
    let mappings = [(100, 1), (200, 2), (300, 3)];
    let season = Scenario::start(&mappings, vec![response(season_page())]);
    let (items, warnings) = season.summer().await.unwrap();
    assert_eq!(items.iter().map(|item| item.id).collect::<Vec<_>>(), [100]);
    assert_eq!(items[0].season, Some(CatalogSeason::Summer));
    assert!(warnings.iter().any(|warning| warning.contains("outside")));
    let requests = season.requests();
    let target = &requests[0];
    assert_eq!(target.path(), "/v2/anime/season/2026/summer");
    assert!(target
        .query_pairs()
        .any(|(key, value)| { key == "sort" && value == "anime_num_list_users" }));
}

fn recommendations() -> Scenario {
    let mappings = [(100, 1), (200, 2), (300, 3), (400, 4)];
    let replies = vec![
        response(recommendation_seed(1, &[(3, 2), (4, 20)])),
        response(recommendation_seed(2, &[(3, 3), (1, 100)])),
        response(anime(3, "white", "summer", 2026)),
        response(anime(4, "black", "summer", 2026)),
    ];
    Scenario::start(&mappings, replies)
}

fn assert_request_paths(requests: &[Url], expected: &[&str]) {
    let paths: Vec<_> = requests.iter().map(Url::path).collect();
    assert_eq!(paths, expected);
}

fn assert_recommendation_fields(requests: &[Url]) {
    for (index, target) in requests.iter().enumerate() {
        let fields = target
            .query_pairs()
            .find_map(|(key, value)| (key == "fields").then(|| value.into_owned()))
            .unwrap();
        let expected = if index < 2 {
            "recommendations"
        } else {
            MAL_FIELDS
        };
        assert_eq!(fields, expected);
    }
}

#[tokio::test]
async fn maps_anilist_seeds_and_aggregates_official_recommendations() {
    let scenario = recommendations();
    let (items, warnings) = scenario.recommendations(&[100, 200]).await.unwrap();
    assert_eq!(items.iter().map(|item| item.id).collect::<Vec<_>>(), [300]);
    assert_eq!(items[0].id_mal, Some(3));
    assert!(warnings
        .iter()
        .any(|warning| warning.contains("safe for work")));
    let requests = scenario.requests();
    let paths = ["/v2/anime/1", "/v2/anime/2", "/v2/anime/3", "/v2/anime/4"];
    assert_request_paths(&requests, &paths);
    assert_recommendation_fields(&requests);
}

#[tokio::test]
async fn stops_recommendation_detail_requests_during_cooldown() {
    let mappings = [(100, 1), (300, 3), (400, 4), (500, 5)];
    let replies = vec![
        response(recommendation_seed(1, &[(3, 30), (4, 20), (5, 10)])),
        MockResponse {
            status: 403,
            body: json!({"error": "forbidden"}).to_string(),
        },
    ];
    let scenario = Scenario::start(&mappings, replies);
    let error = scenario.recommendations(&[100]).await.unwrap_err();
    assert!(error.contains("recommendation details were unavailable"));
    assert_request_paths(&scenario.requests(), &["/v2/anime/1", "/v2/anime/3"]);
}

#[tokio::test]
async fn auth_failures_explain_configuration_without_echoing_server_messages() {
    let auth_error = MockResponse {
        status: 403,
        body: json!({"error": "forbidden", "message": "bad client"}).to_string(),
    };
    let scenario = Scenario::start(&[(100, 1)], vec![auth_error]);
    let error = scenario.search("Example").await.unwrap_err();
    assert!(error.contains("configured Client ID"));
    assert!(!error.contains("bad client"));
    assert_eq!(scenario.requests().len(), 1);
}

#[tokio::test]
async fn reports_invalid_json() {
    let invalid = MockResponse {
        status: 200,
        body: "not-json".into(),
    };
    let scenario = Scenario::start(&[(100, 1)], vec![invalid]);
    let error = scenario.search("Example").await.unwrap_err();
    assert!(error.contains("invalid JSON"));
    assert_eq!(scenario.requests().len(), 1);
}

#[tokio::test]
async fn rejects_a_response_for_another_season() {
    let mut spring = page(Vec::new());
    spring["season"] = json!({"year": 2026, "season": "spring"});
    let scenario = Scenario::start(&[(100, 1)], vec![response(spring)]);
    let error = scenario.summer().await.unwrap_err();
    assert!(error.contains("different season"));
    assert_eq!(scenario.requests().len(), 1);
}

#[tokio::test]
async fn reports_a_missing_canonical_mapping() {
    let scenario = Scenario::start(&[(100, 1)], Vec::new());
    let data = page(vec![anime(999, "white", "summer", 2026)]);
    let edges = serde_json::from_value::<MalPage>(data).unwrap().data;
    let directory = scenario.directory.path();
    let error = scenario
        .adapter
        .map_results(edges, None, directory, Vec::new())
        .await
        .unwrap_err();
    assert!(error.contains("canonical AniList mappings"));
    assert!(scenario.requests().is_empty());
}

#[tokio::test]
async fn skips_invalid_items_without_failing_the_page() {
    let mut invalid = anime(2, "white", "summer", 2026);
    invalid["mean"] = json!(11);
    let scenario = search_page(invalid);
    let (items, warnings) = scenario.search("Example").await.unwrap();
    assert_eq!(items.iter().map(|item| item.id).collect::<Vec<_>>(), [100]);
    assert!(warnings.contains(
        &"1 catalog item(s) from MyAnimeList were skipped because they were invalid.".into()
    ));
    assert_eq!(scenario.requests().len(), 1);
}
