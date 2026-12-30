use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

use super::{
    aggregate_jikan_recommendations, jikan_recommendations_url, jikan_search_url, jikan_season_url,
    matches_requested_season, normalize_jikan_anime, normalize_jikan_recommendation,
    parse_jikan_page, parse_jikan_recommendations, CatalogSeason, JikanAnime, JikanRecommendation,
    JIKAN_MAX_RECOMMENDATIONS_PER_SEED, JIKAN_POLICY,
};
use crate::catalog::http::{Penalty, RequestControl, NETWORK_COOLDOWN};
use crate::catalog::tests::identity_cache;

#[test]
fn restricts_search_to_the_safe_anime_route() {
    let search = jikan_search_url("  Frieren & Fern  ").unwrap();
    assert_eq!(
        search.as_str(),
        "https://api.jikan.moe/v4/anime?q=Frieren+%26+Fern&sfw=true&limit=25&page=1"
    );
}

#[test]
fn builds_season_and_recommendation_urls_from_fixed_routes() {
    let season = jikan_season_url(CatalogSeason::Summer, 2026, 3).unwrap();
    assert_eq!(season.path(), "/v4/seasons/2026/summer");
    assert_eq!(season.query().unwrap(), "sfw=true&limit=25&page=3");

    let recommendations = jikan_recommendations_url(5114).unwrap();
    assert_eq!(
        recommendations.as_str(),
        "https://api.jikan.moe/v4/anime/5114/recommendations"
    );
}

#[test]
fn parses_and_normalizes_a_jikan_recommendation_fixture() {
    let fixture = serde_json::from_str(include_str!("fixtures/recommendation.json")).unwrap();
    let mut parsed = parse_jikan_recommendations(fixture).unwrap();
    let recommendation = parsed.pop().unwrap();
    assert_eq!(recommendation.votes, 42);
    let media = normalize_jikan_recommendation(recommendation.entry, 11061);
    let value = serde_json::to_value(media).unwrap();
    assert_eq!(value["id"], 11061);
    assert_eq!(value["idMal"], 5114);
    assert_eq!(
        value["coverImage"]["large"],
        "https://cdn.myanimelist.net/images/anime/1208/94745l.jpg"
    );
}

fn recommendations(candidate: i64, votes: i64) -> Vec<JikanRecommendation> {
    parse_jikan_recommendations(serde_json::json!({
        "data": [{
            "entry": { "mal_id": candidate, "title": format!("Anime {candidate}") },
            "votes": votes
        }]
    }))
    .unwrap()
}

fn seed_votes() -> Vec<(i64, Vec<JikanRecommendation>)> {
    vec![
        (100, recommendations(10, 2)),
        (200, recommendations(10, 3)),
        (100, recommendations(10, 99)),
        (100, recommendations(20, 100)),
        (100, recommendations(1, 999)),
    ]
}

#[test]
fn aggregates_jikan_votes_without_recommending_liked_seeds() {
    let seed_mal_ids = [1, 2].into_iter().collect::<HashSet<_>>();
    let aggregates = aggregate_jikan_recommendations(seed_votes(), &seed_mal_ids);
    assert_eq!(
        aggregates
            .iter()
            .map(|item| item.entry.mal_id)
            .collect::<Vec<_>>(),
        [10, 20]
    );
    assert_eq!(aggregates[0].seed_ids, [100, 200].into_iter().collect());
    assert_eq!(aggregates[0].votes, 5);
}

#[test]
fn rejects_malformed_and_oversized_jikan_recommendations() {
    for invalid in [
        serde_json::json!({ "data": [{ "entry": { "mal_id": 0, "title": "Bad" }, "votes": 1 }] }),
        serde_json::json!({ "data": [{ "entry": { "mal_id": 1, "title": "Bad", "url": "http://example.com" }, "votes": 1 }] }),
        serde_json::json!({ "data": [{ "entry": { "mal_id": 1, "title": "Bad" }, "votes": -1 }] }),
    ] {
        assert!(parse_jikan_recommendations(invalid).is_err());
    }
    let oversized = serde_json::json!({
        "data": vec![serde_json::json!({
            "entry": { "mal_id": 1, "title": "Example" }, "votes": 1
        }); JIKAN_MAX_RECOMMENDATIONS_PER_SEED + 1]
    });
    assert!(parse_jikan_recommendations(oversized).is_err());
}

fn page(current: u32, last: u32, has_next: bool, data: serde_json::Value) -> serde_json::Value {
    serde_json::json!({
        "pagination": {
            "last_visible_page": last,
            "has_next_page": has_next,
            "current_page": current
        },
        "data": data
    })
}

#[test]
fn validates_pagination_and_page_bounds() {
    let entry = serde_json::json!({ "mal_id": 1, "title": "Valid" });
    let valid = page(1, 2, true, serde_json::json!([entry]));
    assert!(parse_jikan_page(valid, 1, 25).is_ok());

    let wrong_page = page(2, 2, true, serde_json::json!([]));
    assert!(parse_jikan_page(wrong_page, 1, 25).is_err());

    let many_items = vec![serde_json::json!({}); 26];
    let too_many = page(1, 1, false, serde_json::json!(many_items));
    assert!(parse_jikan_page(too_many, 1, 25).is_err());
}

#[test]
fn accepts_a_genuine_empty_page_but_rejects_empty_continuations() {
    for last_page in [0, 1] {
        let empty = page(1, last_page, false, serde_json::json!([]));
        assert!(parse_jikan_page(empty, 1, 25).is_ok());
    }
    let invalid = page(1, 2, true, serde_json::json!([]));
    assert!(parse_jikan_page(invalid, 1, 25).is_err());
}

fn adapter() -> super::JikanAdapter {
    let client = reqwest::Client::new();
    super::JikanAdapter::new(
        client.clone(),
        std::sync::Arc::new(super::IdentityResolver::new(client)),
    )
}

fn anime(id: i64) -> JikanAnime {
    serde_json::from_value::<JikanAnime>(serde_json::json!({
        "mal_id": id, "title": "Example", "type": "TV", "season": "summer", "year": 2026
    }))
    .unwrap()
}

#[tokio::test]
async fn omits_unknown_ids_and_preserves_known_mappings() {
    let directory = identity_cache("mal", &[(700, 1)]);
    let source = vec![anime(1), anime(999)];
    let (items, warnings) = adapter()
        .map_results(source, None, directory.path(), Vec::new())
        .await
        .unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, 700);
    assert_eq!(items[0].id_mal, Some(1));
    assert!(warnings.iter().any(|warning| warning.contains("omitted")));
}

#[tokio::test]
async fn warns_when_a_mapped_item_has_an_invalid_score() {
    let directory = identity_cache("mal", &[(700, 1)]);
    let invalid = serde_json::from_value::<JikanAnime>(serde_json::json!({
        "mal_id": 1, "title": "Example", "score": 12
    }))
    .unwrap();
    let (items, warnings) = adapter()
        .map_results(vec![invalid, anime(1)], None, directory.path(), Vec::new())
        .await
        .unwrap();
    assert_eq!(items.len(), 1);
    assert!(warnings
        .contains(&"1 catalog item(s) from Jikan were skipped because they were invalid.".into()));
}

#[tokio::test]
async fn never_returns_an_unmapped_empty_catalog() {
    let directory = identity_cache("mal", &[(700, 1)]);
    let adapter = adapter();
    for season in [None, Some((CatalogSeason::Summer, 2026))] {
        assert!(adapter
            .map_results(vec![anime(999)], season, directory.path(), Vec::new())
            .await
            .is_err());
    }
}

#[test]
fn matches_only_the_requested_season() {
    let anime = anime(42);
    assert!(matches_requested_season(
        &anime,
        CatalogSeason::Summer,
        2026
    ));
    assert!(!matches_requested_season(
        &anime,
        CatalogSeason::Winter,
        2026
    ));
}

#[test]
fn never_fabricates_a_season_without_a_year() {
    let mut anime = anime(42);
    anime.year = None;
    assert!(!matches_requested_season(
        &anime,
        CatalogSeason::Summer,
        2026
    ));
    assert!(normalize_jikan_anime(anime, 7).unwrap().season.is_none());
}

#[test]
fn rejects_invalid_ids_scores_and_episode_counts() {
    for invalid in [
        serde_json::json!({"mal_id": 0, "title": "Example"}),
        serde_json::json!({"mal_id": 1, "title": "Example", "score": 12}),
        serde_json::json!({"mal_id": 1, "title": "Example", "episodes": -1}),
    ] {
        let anime: JikanAnime = serde_json::from_value(invalid).unwrap();
        assert!(super::validate_jikan_anime(&anime).is_err());
    }
}

#[test]
fn rejects_requests_during_cooldown_and_recovers_after_expiry() {
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    control.penalize(Penalty::Cooldown(NETWORK_COOLDOWN), "", now);
    assert!(control
        .reserve(&JIKAN_POLICY, now)
        .unwrap_err()
        .starts_with("Jikan requests are cooling down"));
    assert!(control
        .reserve(&JIKAN_POLICY, now + Duration::from_secs(31))
        .is_ok());
}

#[test]
fn bounds_rate_limit_cooldowns_and_response_bytes() {
    assert_eq!(JIKAN_POLICY.network_cooldown, Some(Duration::from_secs(30)));
    assert_eq!(JIKAN_POLICY.max_response_bytes, 2 * 1024 * 1024);
    assert_eq!(JIKAN_POLICY.cache_limit, 128);
    assert_eq!(JIKAN_POLICY.cache_ttl, Duration::from_secs(5 * 60));
}

#[test]
fn spaces_serialized_jikan_requests_by_at_least_two_point_one_seconds() {
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    assert_eq!(JIKAN_POLICY.max_concurrent_requests, 1);
    assert_eq!(control.reserve(&JIKAN_POLICY, now).unwrap(), Duration::ZERO);
    assert_eq!(
        control.reserve(&JIKAN_POLICY, now).unwrap(),
        Duration::from_millis(2_100)
    );
}

#[test]
fn normalizes_jikan_to_anilist_shaped_canonical_cards() {
    let anime = serde_json::from_str(include_str!("fixtures/anime.json")).unwrap();
    let media = normalize_jikan_anime(anime, 11061).unwrap();
    let value = serde_json::to_value(media).unwrap();
    assert_eq!(value["id"], 11061);
    assert_eq!(value["idMal"], 5114);
    assert_eq!(value["season"], "SPRING");
    assert_eq!(value["format"], "TV");
    assert_eq!(value["averageScore"], 91);
    assert_eq!(value["popularity"], 4000);
}
