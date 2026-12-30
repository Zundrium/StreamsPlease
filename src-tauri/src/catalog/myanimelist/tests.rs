use std::time::{Duration, Instant};

use reqwest::Url;
use serde_json::{json, Value};

use super::{
    aggregate_mal_recommendations, mal_details_url, mal_recommendations_url, mal_search_url,
    mal_season_url, parse_mal_anime, parse_mal_page, parse_mal_recommendations, validate_client_id,
    MalAnime, MalRecommendation, MAL_POLICY,
};
use crate::catalog::{
    http::{Penalty, RequestControl},
    CatalogSeason,
};

mod requests;
mod server;

fn anime(id: i64, nsfw: &str, season: &str, year: i32) -> Value {
    let mut anime = anime_metadata(id);
    anime["nsfw"] = json!(nsfw);
    anime["main_picture"] = json!({
        "medium": format!("https://cdn.myanimelist.net/{id}.jpg"),
        "large": format!("https://cdn.myanimelist.net/{id}l.jpg")
    });
    anime["alternative_titles"] = alternate_titles(id);
    anime["start_date"] = json!(format!("{year}-07-01"));
    anime["end_date"] = json!(format!("{year}-09-30"));
    anime["start_season"] = json!({"year": year, "season": season});
    anime
}

fn alternate_titles(id: i64) -> Value {
    json!({
        "synonyms": [format!("Alternative {id}")],
        "en": format!("English {id}"),
        "ja": format!("Native {id}")
    })
}

fn anime_metadata(id: i64) -> Value {
    json!({
        "id": id,
        "title": format!("Anime {id}"),
        "synopsis": "A valid synopsis.",
        "mean": 8.45,
        "num_list_users": 1234,
        "media_type": "tv",
        "status": "finished_airing",
        "genres": [{"id": 1, "name": "Action"}],
        "num_episodes": 12,
        "average_episode_duration": 1440
    })
}

fn recommendation_seed(id: i64, recommendations: &[(i64, i64)]) -> Value {
    json!({
        "id": id,
        "title": format!("Seed {id}"),
        "recommendations": recommendations.iter().map(|(candidate, count)| json!({
            "node": {
                "id": candidate,
                "title": format!("Candidate {candidate}"),
                "main_picture": {"medium": format!("https://cdn.myanimelist.net/{candidate}.jpg")}
            },
            "num_recommendations": count
        })).collect::<Vec<_>>()
    })
}

#[test]
fn builds_fixed_search_and_season_urls() {
    let base = Url::parse(super::MAL_API_BASE).unwrap();
    let search = mal_search_url(&base, "  Frieren & Fern  ").unwrap();
    assert_eq!(search.path(), "/v2/anime");
    assert!(search.query().unwrap().contains("Frieren+%26+Fern"));
    let season = mal_season_url(&base, CatalogSeason::Winter, 2026).unwrap();
    assert_eq!(season.path(), "/v2/anime/season/2026/winter");
}

#[test]
fn requests_recommendations_and_details_by_id() {
    let base = Url::parse(super::MAL_API_BASE).unwrap();
    assert_eq!(
        mal_recommendations_url(&base, 5114).unwrap().path(),
        "/v2/anime/5114"
    );
    assert_eq!(
        mal_details_url(&base, 5114).unwrap().path(),
        "/v2/anime/5114"
    );
}

#[test]
fn rejects_untrusted_pagination_and_oversized_pages() {
    let next = "https://api.myanimelist.net/v2/anime?offset=50";
    let data = json!({"data": [], "paging": {"next": next}});
    let page = parse_mal_page(data, 50).unwrap();
    assert!(page.paging.next.is_some());
    assert!(parse_mal_page(
        json!({"data": [], "paging": {"next": "https://example.com/v2/anime"}}),
        50
    )
    .is_err());
    assert!(parse_mal_page(json!({"data": vec![json!({}); 51]}), 50).is_err());
}

fn recommendations(candidate: i64, count: i64) -> Vec<MalRecommendation> {
    let value = recommendation_seed(1, &[(candidate, count)]);
    parse_mal_recommendations(value, 1).unwrap()
}

fn seed_votes() -> Vec<(i64, Vec<MalRecommendation>)> {
    vec![
        (100, recommendations(3, 2)),
        (200, recommendations(3, 3)),
        (100, recommendations(3, 100)),
        (100, recommendations(4, 20)),
        (100, recommendations(1, 1000)),
    ]
}

#[test]
fn parses_and_sorts_recommendations_without_seeds_or_duplicate_weight() {
    let excluded = [1, 2].into_iter().collect();
    let aggregates = aggregate_mal_recommendations(seed_votes(), &excluded);
    assert_eq!(
        aggregates
            .iter()
            .map(|item| item.mal_id)
            .collect::<Vec<_>>(),
        [3, 4]
    );
    assert_eq!(aggregates[0].votes, 5);
    assert_eq!(aggregates[0].seed_ids.len(), 2);
}

#[test]
fn rejects_invalid_candidate_ids_counts_and_mismatched_seeds() {
    for invalid in [
        json!({"id": 1, "title": "Seed", "recommendations": [{"node": {"id": 0, "title": "Bad"}, "num_recommendations": 1}]}),
        json!({"id": 1, "title": "Seed", "recommendations": [{"node": {"id": 2, "title": "Bad"}, "num_recommendations": -1}]}),
        json!({"id": 2, "title": "Wrong seed", "recommendations": []}),
    ] {
        assert!(parse_mal_recommendations(invalid, 1).is_err());
    }
}

#[test]
fn rejects_oversized_recommendation_lists() {
    let oversized = json!({
        "id": 1,
        "title": "Seed",
        "recommendations": vec![json!({
            "node": {"id": 2, "title": "Candidate"}, "num_recommendations": 1
        }); super::MAL_MAX_RECOMMENDATIONS_PER_SEED + 1]
    });
    assert!(parse_mal_recommendations(oversized, 1).is_err());
}

#[test]
fn rejects_unrequested_ids_and_invalid_media_scores() {
    assert!(parse_mal_anime(anime(2, "white", "summer", 2026), 1).is_err());
    let mut invalid_score = anime(1, "white", "summer", 2026);
    invalid_score["mean"] = json!(11);
    assert!(parse_mal_anime(invalid_score, 1).is_err());
}

#[test]
fn accepts_partial_dates_and_checks_leap_years() {
    assert_eq!(super::parse_mal_date("2024").unwrap()["year"], 2024);
    assert!(super::parse_mal_date("1917-01").is_some());
    assert!(super::parse_mal_date("2024-02-29").is_some());
    assert!(super::parse_mal_date("2025-02-29").is_none());
}

#[test]
fn validates_official_client_ids() {
    assert!(validate_client_id(Some(" valid-id_123 ")).is_ok());
    assert!(validate_client_id(None)
        .unwrap_err()
        .contains("requires a Client ID"));
    assert!(validate_client_id(Some(" ")).is_err());
    assert!(validate_client_id(Some("has spaces")).is_err());
    assert!(validate_client_id(Some("é")).is_err());
    assert!(validate_client_id(Some(&"x".repeat(129))).is_err());
}

#[test]
fn bounds_official_response_bytes_and_cache_size() {
    assert_eq!(MAL_POLICY.max_response_bytes, 2 * 1024 * 1024);

    let now = Instant::now();
    let mut control = RequestControl::new(now);
    for index in 0..=MAL_POLICY.cache_limit {
        control.store(index.to_string(), json!(index), &MAL_POLICY, now);
    }
    assert_eq!(MAL_POLICY.cache_limit, 32);
    assert_eq!(control.cache_len(), MAL_POLICY.cache_limit);
}

#[test]
fn paces_serial_requests_and_enforces_cooldowns() {
    assert_eq!(MAL_POLICY.max_concurrent_requests, 1);
    assert_eq!(MAL_POLICY.network_cooldown, Some(Duration::from_secs(30)));
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    assert_eq!(control.reserve(&MAL_POLICY, now).unwrap(), Duration::ZERO);
    assert_eq!(
        control.reserve(&MAL_POLICY, now).unwrap(),
        Duration::from_millis(1_100)
    );
    control.penalize(Penalty::Cooldown(Duration::from_secs(30)), "", now);
    let error = control.reserve(&MAL_POLICY, now).unwrap_err();
    assert!(error.starts_with("MyAnimeList requests are cooling down"));
}

fn auth_failure(status: reqwest::StatusCode) -> crate::catalog::http::ProviderFailure {
    let response = crate::catalog::http::ProviderResponse {
        status,
        retry_after: None,
        body: Vec::new(),
    };
    super::interpret_mal_response(&MAL_POLICY, &response).unwrap_err()
}

#[test]
fn client_id_errors_trigger_a_five_minute_cooldown() {
    for status in [
        reqwest::StatusCode::UNAUTHORIZED,
        reqwest::StatusCode::FORBIDDEN,
    ] {
        let failure = auth_failure(status);
        assert_eq!(
            failure.penalty,
            Some(Penalty::Cooldown(Duration::from_secs(5 * 60)))
        );
        assert!(failure.message.contains("configured Client ID"));
    }
}

#[test]
fn normalizes_official_media_without_changing_canonical_identity() {
    let anime: MalAnime = serde_json::from_value(anime(5114, "white", "spring", 2009)).unwrap();
    let media = super::normalize_mal_anime(anime, 11061).unwrap();
    let value = serde_json::to_value(media).unwrap();
    assert_eq!(value["id"], 11061);
    assert_eq!(value["idMal"], 5114);
    assert_eq!(value["title"]["english"], "English 5114");
    assert_eq!(value["season"], "SPRING");
    assert_eq!(value["format"], "TV");
    assert_eq!(value["averageScore"], 85);
    assert_eq!(value["duration"], 24);
    assert_eq!(value["siteUrl"], "https://myanimelist.net/anime/5114");
}

#[test]
fn keeps_very_short_episode_durations_valid() {
    let mut value = anime(5114, "white", "spring", 2009);
    value["average_episode_duration"] = json!(20);
    value["mean"] = json!(10.0);
    let anime: MalAnime = serde_json::from_value(value).unwrap();
    let media = super::normalize_mal_anime(anime, 11061).unwrap();
    assert_eq!(media.duration, Some(1));
    assert_eq!(media.average_score, Some(100));
    assert!(media.validate("MyAnimeList").is_ok());
}
