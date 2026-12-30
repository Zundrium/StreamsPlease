use std::time::{Duration, Instant};

use serde_json::Value;

use super::{
    kitsu_search_url, kitsu_season, kitsu_season_page_failure, kitsu_season_url, kitsu_url,
    matches_requested_season, normalize_kitsu_anime, parse_kitsu_date, parse_kitsu_page,
    CatalogSeason, KitsuAnime, KITSU_POLICY,
};
use crate::catalog::http::{Penalty, RequestControl};
use crate::catalog::tests::identity_cache;

fn anime(id: i64) -> KitsuAnime {
    let mut attributes = series_attributes();
    attributes["titles"] = serde_json::json!({"en": "Example", "en_jp": "Example", "ja_jp": "例"});
    serde_json::from_value(serde_json::json!({
        "id": id.to_string(),
        "type": "anime",
        "attributes": attributes
    }))
    .unwrap()
}

fn series_attributes() -> Value {
    serde_json::json!({
        "slug": "example",
        "canonicalTitle": "Example",
        "userCount": 10,
        "startDate": "2024-12-15",
        "endDate": null,
        "subtype": "TV",
        "status": "current",
        "episodeCount": 12,
        "episodeLength": 24,
        "nsfw": false
    })
}

#[test]
fn builds_every_kitsu_query_with_encoded_inputs() {
    let search = kitsu_search_url("  Frieren & Fern  ").unwrap();
    assert_eq!(search.origin().ascii_serialization(), "https://kitsu.io");
    assert_eq!(search.path(), "/api/edge/anime");
    assert_eq!(
        search.query().unwrap(),
        "filter%5Btext%5D=Frieren+%26+Fern&page%5Blimit%5D=20&page%5Boffset%5D=0"
    );

    let season = kitsu_season_url(CatalogSeason::Winter, 2026, 40).unwrap();
    assert_eq!(
        season.query().unwrap(),
        "filter%5Bseason%5D=winter&filter%5BseasonYear%5D=2026&filter%5Bsubtype%5D=TV%2CONA&page%5Blimit%5D=20&page%5Boffset%5D=40&sort=-userCount"
    );
}

fn frieren_url(offset: usize) -> reqwest::Url {
    kitsu_url(&[
        ("filter[text]", "Frieren".into()),
        ("page[limit]", "1".into()),
        ("page[offset]", offset.to_string()),
    ])
    .unwrap()
}

fn frieren_page() -> Value {
    let anime: Value = serde_json::from_str(include_str!("fixtures/frieren.json")).unwrap();
    serde_json::json!({
        "data": [anime],
        "meta": { "count": 6 },
        "links": {
            "first": frieren_url(0).as_str(),
            "next": frieren_url(1).as_str(),
            "last": frieren_url(5).as_str()
        }
    })
}

#[test]
fn parses_the_kitsu_json_api_shape() {
    let request = frieren_url(0);
    let next = frieren_url(1);
    let page = parse_kitsu_page(frieren_page(), &request, 0, 1).unwrap();
    assert_eq!(page.data[0].id, "46474");
    assert_eq!(page.data[0].attributes.user_count, 21024);
    assert_eq!(page.links.next.as_deref(), Some(next.as_str()));
}

fn single_page(request: &reqwest::Url) -> Value {
    serde_json::json!({
        "data": [{
            "id": "1", "type": "anime",
            "attributes": {
                "slug": "example", "titles": {}, "canonicalTitle": "Example",
                "userCount": 0, "subtype": "TV", "status": "finished", "nsfw": false
            }
        }],
        "links": {"first": request.as_str(), "last": request.as_str()}
    })
}

#[test]
fn validates_bounded_pagination_without_following_provider_links() {
    let request = kitsu_search_url("Example").unwrap();
    let page = single_page(&request);
    assert!(parse_kitsu_page(page.clone(), &request, 0, 20).is_ok());

    let mut malicious = page;
    malicious["links"]["last"] = Value::String(
        "https://example.com/api/edge/anime?page%5Blimit%5D=20&page%5Boffset%5D=0".into(),
    );
    assert!(parse_kitsu_page(malicious, &request, 0, 20).is_err());
}

#[test]
fn keeps_validated_kitsu_pages_when_a_later_page_is_unavailable() {
    let warning = kitsu_season_page_failure(
        20,
        "Kitsu returned an HTTP 500 Internal Server Error server error.".into(),
    )
    .unwrap();
    assert!(warning.contains("results are partial"));
    assert!(warning.contains("HTTP 500"));
    assert_eq!(
        kitsu_season_page_failure(0, "first page failed".into()).unwrap_err(),
        "first page failed"
    );
}

#[test]
fn derives_kitsu_seasons_using_the_documented_season_year() {
    assert_eq!(
        kitsu_season(parse_kitsu_date("2024-12-01").unwrap()),
        Some((CatalogSeason::Winter, 2025))
    );
    assert_eq!(
        kitsu_season(parse_kitsu_date("2025-03-31").unwrap()),
        Some((CatalogSeason::Spring, 2025))
    );
    assert_eq!(
        kitsu_season(parse_kitsu_date("2025-09-19").unwrap()),
        Some((CatalogSeason::Fall, 2025))
    );
    assert!(parse_kitsu_date("2025-02-29").is_none());
}

#[test]
fn validates_season_membership_and_rejects_unsupported_formats() {
    let mut item = anime(42);
    assert!(matches_requested_season(&item, CatalogSeason::Winter, 2025));
    assert!(!matches_requested_season(
        &item,
        CatalogSeason::Winter,
        2024
    ));
    item.attributes.subtype = "movie".into();
    assert!(!matches_requested_season(
        &item,
        CatalogSeason::Winter,
        2025
    ));
}

fn rated_series() -> KitsuAnime {
    let mut item = anime(42);
    item.attributes.average_rating = Some("88.8".into());
    item.attributes.youtube_video_id = Some("qgQunxD0qCk".into());
    item.attributes.poster_image = Some(
        serde_json::from_value(serde_json::json!({
            "large": "https://media.kitsu.app/anime/42/poster_image/large.jpeg"
        }))
        .unwrap(),
    );
    item
}

#[test]
fn normalizes_kitsu_to_anilist_shaped_canonical_cards() {
    let media = normalize_kitsu_anime(rated_series(), 154_587).unwrap();
    let value = serde_json::to_value(media).unwrap();
    assert_eq!(value["id"], 154_587);
    assert!(value.get("idMal").is_none());
    assert_eq!(value["season"], "WINTER");
    assert_eq!(value["seasonYear"], 2025);
    assert_eq!(value["format"], "TV");
    assert_eq!(value["averageScore"], 89);
    assert_eq!(value["trailer"]["site"], "youtube");
}

#[test]
fn rejects_invalid_media_ids_and_resource_types() {
    for invalid in [
        serde_json::json!({"id": "0", "type": "anime"}),
        serde_json::json!({"id": "1", "type": "manga"}),
    ] {
        let mut value = serde_json::to_value(anime(1)).unwrap();
        value["id"] = invalid["id"].clone();
        value["type"] = invalid["type"].clone();
        let item: KitsuAnime = serde_json::from_value(value).unwrap();
        assert!(super::validate_kitsu_anime(&item).is_err());
    }
}

#[test]
fn validates_scores_and_dates_but_permits_an_empty_video_id() {
    let mut item = anime(1);
    item.attributes.average_rating = Some("101".into());
    assert!(super::validate_kitsu_anime(&item).is_err());
    item.attributes.average_rating = None;
    item.attributes.start_date = Some("2025-13-01".into());
    assert!(super::validate_kitsu_anime(&item).is_err());
    item.attributes.start_date = Some("2025-01-01".into());
    item.attributes.youtube_video_id = Some(String::new());
    assert!(super::validate_kitsu_anime(&item).is_ok());
}

fn adapter() -> super::KitsuAdapter {
    let client = reqwest::Client::new();
    super::KitsuAdapter::new(
        client.clone(),
        std::sync::Arc::new(super::IdentityResolver::new(client)),
    )
}

#[tokio::test]
async fn uses_only_independent_verified_kitsu_identity_mappings() {
    let directory = identity_cache("kitsu", &[(700, 1)]);
    let source = vec![anime(1), anime(999)];
    let (items, warnings) = adapter()
        .map_results(source, None, directory.path(), Vec::new())
        .await
        .unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, 700);
    assert_eq!(items[0].id_mal, None);
    assert!(warnings.iter().any(|warning| warning.contains("omitted")));
}

#[tokio::test]
async fn warns_when_skipping_an_invalid_resource() {
    let directory = identity_cache("kitsu", &[(700, 1)]);
    let mut invalid = anime(2);
    invalid.attributes.average_rating = Some("101".into());
    let (items, warnings) = adapter()
        .map_results(vec![invalid, anime(1)], None, directory.path(), Vec::new())
        .await
        .unwrap();
    assert_eq!(items.iter().map(|item| item.id).collect::<Vec<_>>(), [700]);
    assert!(warnings
        .contains(&"1 catalog item(s) from Kitsu were skipped because they were invalid.".into()));
}

#[test]
fn rejects_requests_during_cooldown_and_spaces_requests() {
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    assert_eq!(KITSU_POLICY.max_concurrent_requests, 1);
    assert_eq!(control.reserve(&KITSU_POLICY, now).unwrap(), Duration::ZERO);
    assert_eq!(
        control.reserve(&KITSU_POLICY, now).unwrap(),
        Duration::from_millis(1_100)
    );
    control.penalize(Penalty::Cooldown(Duration::from_secs(30)), "", now);
    assert!(control
        .reserve(&KITSU_POLICY, now)
        .unwrap_err()
        .starts_with("Kitsu requests are cooling down"));
}

#[test]
fn bounds_rate_limit_cooldowns_and_response_bytes() {
    assert_eq!(KITSU_POLICY.accept, "application/vnd.api+json");
    assert_eq!(KITSU_POLICY.network_cooldown, Some(Duration::from_secs(30)));
    assert_eq!(KITSU_POLICY.max_response_bytes, 2 * 1024 * 1024);
    assert_eq!(KITSU_POLICY.cache_limit, 128);
}
