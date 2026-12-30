use super::matching::{anilist_search_queries, anilist_title_similarity, normalize_anilist_title};
use super::{
    anilist_rate_limit_message, best_metadata_match, has_series_prequel, media_from_response,
    metadata_by_id_request, metadata_by_title_request, parse_anilist_response,
    recommendations_request, search_request, season_request, season_shows, validate_anilist_id,
    validate_anilist_search,
};
use crate::catalog::http::{Penalty, ProviderResponse};
use reqwest::StatusCode;
use serde_json::{json, Value};

mod recommendations;

#[test]
fn validates_anilist_search_input() {
    assert!(validate_anilist_search("Young Ladies").is_ok());
    assert!(validate_anilist_search("x").is_err());
    assert!(validate_anilist_search("title\nquery").is_err());
}

#[test]
fn validates_anilist_ids() {
    assert!(validate_anilist_id(1).is_ok());
    assert!(validate_anilist_id(0).is_err());
    assert!(validate_anilist_id(-1).is_err());
    assert!(validate_anilist_id(i64::from(i32::MAX) + 1).is_err());
}

#[test]
fn trims_and_bounds_search_queries() {
    let (query, variables) = search_request("  Frieren  ");
    assert!(query.contains("query CatalogSearch"));
    assert!(query.contains("perPage: 10"));
    assert_eq!(variables, json!({ "search": "Frieren" }));
}

#[test]
fn requests_three_pages_of_season_cards_with_poster_metadata() {
    let (query, variables) = season_request("SUMMER", 2026);
    assert!(query.contains("query CatalogSeason"));
    assert!(query.contains("page3: Page(page: 3, perPage: 50)"));
    let (_, card) = query.split_once("fragment SeasonCard on Media").unwrap();
    assert!(card.contains("genres"));
    assert!(card.contains("description(asHtml: false)"));
    assert_eq!(variables, json!({ "season": "SUMMER", "year": 2026 }));
}

#[test]
fn queries_exact_and_normalized_titles() {
    let (query, variables) = metadata_by_title_request("Example Show S2");
    assert!(query.contains("query CatalogMetadataByTitle"));
    assert!(query.contains("exact: Page(page: 1, perPage: 6)"));
    assert_eq!(variables["exact"], "Example Show S2");
    assert_eq!(variables["normalized"], "example show 2");
}

#[test]
fn requests_anime_metadata_by_id() {
    let (query, variables) = metadata_by_id_request(154_587);
    assert!(query.contains("query CatalogMetadataById"));
    assert!(query.contains("Media(id: $id, type: ANIME)"));
    assert_eq!(variables, json!({ "id": 154_587 }));
}

#[test]
fn requests_ten_recommendations_per_seed() {
    let (query, variables) = recommendations_request(&[154_587, 11061]);
    assert!(query.contains("query CatalogRecommendations"));
    assert!(query.contains("media(id_in: $ids, type: ANIME)"));
    assert!(query.contains("perPage: 10"));
    assert!(query.contains("...RecommendationCard"));
    assert_eq!(variables, json!({ "ids": [154_587, 11061] }));
}

#[test]
fn explains_anilist_rate_limits_and_bounds_cooldown() {
    assert_eq!(
        anilist_rate_limit_message(Some("42")),
        "AniList is rate limiting requests. Try again in 42 seconds."
    );
    assert_eq!(
        anilist_rate_limit_message(None),
        "AniList is rate limiting requests. Try again shortly."
    );
    assert_eq!(
        anilist_rate_limit_message(Some("9999")),
        "AniList is rate limiting requests. Try again in 300 seconds."
    );
}

#[test]
fn reports_anilist_403_as_blocked_access() {
    let error = parse_anilist_response(
        StatusCode::FORBIDDEN,
        None,
        r#"{"errors":[{"message":"API temporarily disabled"}],"data":null}"#,
    )
    .unwrap_err();
    assert!(error.contains("rejected this request (HTTP 403)"));
    assert!(error.contains("distinct from HTTP 429 rate limiting"));
    assert!(error.contains("cached results"));
    assert!(error.contains("will not retry automatically"));
    assert!(error.contains("API temporarily disabled"));
}

#[test]
fn reports_anilist_429_retry_after() {
    assert_eq!(
        parse_anilist_response(StatusCode::TOO_MANY_REQUESTS, Some("17"), "").unwrap_err(),
        "AniList is rate limiting requests. Try again in 17 seconds."
    );
}

#[test]
fn reports_graphql_errors_from_successful_http_responses() {
    assert_eq!(
        parse_anilist_response(
            StatusCode::OK,
            None,
            r#"{"errors":[{"message":"Invalid variable"}],"data":null}"#,
        )
        .unwrap_err(),
        "AniList returned a GraphQL error: Invalid variable"
    );
    assert_eq!(
        parse_anilist_response(StatusCode::OK, None, r#"{"errors":[{}],"data":{}}"#).unwrap_err(),
        "AniList returned a GraphQL error without details."
    );
}

#[test]
fn rejects_missing_anilist_data_and_media_arrays() {
    assert_eq!(
        parse_anilist_response(StatusCode::OK, None, r#"{"data":null}"#).unwrap_err(),
        "AniList did not return valid GraphQL data."
    );
    assert!(season_shows(&json!({ "data": {} })).is_err());
}

#[test]
fn treats_null_media_as_no_metadata_but_rejects_invalid_media() {
    assert_eq!(
        media_from_response(&json!({ "data": { "Media": null } })).unwrap(),
        None
    );
    assert!(media_from_response(&json!({ "data": {} })).is_err());
}

fn response(status: StatusCode, body: &str) -> ProviderResponse {
    ProviderResponse {
        status,
        retry_after: None,
        body: body.as_bytes().to_vec(),
    }
}

#[test]
fn rate_limits_use_the_anilist_default_cooldown() {
    let limited = response(StatusCode::TOO_MANY_REQUESTS, "");
    let rate_limited =
        super::interpret_anilist_response(&super::ANILIST_POLICY, &limited).unwrap_err();
    assert_eq!(
        rate_limited.penalty,
        Some(Penalty::Cooldown(std::time::Duration::from_secs(30)))
    );
    assert_eq!(
        rate_limited.message,
        "AniList is rate limiting requests. Try again shortly."
    );
}

#[test]
fn disabled_api_messages_set_the_anilist_block_penalty() {
    let disabled = response(
        StatusCode::FORBIDDEN,
        r#"{"errors":[{"message":"API temporarily disabled"}]}"#,
    );
    let blocked = super::interpret_anilist_response(&super::ANILIST_POLICY, &disabled).unwrap_err();
    assert_eq!(
        blocked.penalty,
        Some(Penalty::Block(super::ANILIST_BLOCKED_COOLDOWN))
    );
    assert!(blocked.message.contains("API temporarily disabled"));
}

#[test]
fn anilist_server_errors_do_not_block_other_queries() {
    let policy = &super::ANILIST_POLICY;
    let server = super::interpret_anilist_response(policy, &response(StatusCode::BAD_GATEWAY, ""))
        .unwrap_err();
    assert_eq!(server.penalty, None);
}

#[test]
fn anilist_null_media_is_successful() {
    let policy = &super::ANILIST_POLICY;
    assert_eq!(
        super::interpret_anilist_response(
            policy,
            &response(StatusCode::OK, r#"{"data":{"Media":null}}"#),
        )
        .unwrap()["data"]["Media"],
        Value::Null
    );
}

#[test]
fn bounds_season_results_to_queried_pages() {
    let response = json!({
        "data": {
            "page1": { "media": [{ "id": 1 }] },
            "page2": { "media": [{ "id": 2 }] },
            "page3": { "media": [{ "id": 3 }] },
            "page4": { "media": [{ "id": 4 }] }
        }
    });
    let shows = season_shows(&response).unwrap();
    assert_eq!(shows.len(), 3);
    assert_eq!(shows[2]["id"], 3);
}

#[test]
fn normalizes_anilist_title_punctuation_and_spacing() {
    assert_eq!(
        normalize_anilist_title("Tai-Ari deshita.: Ojou-sama wa Kakutou Game nante Shinai"),
        "tai ari deshita ojou sama wa kakutou game nante shinai"
    );
}

#[test]
fn normalizes_anilist_season_abbreviations() {
    assert_eq!(
        normalize_anilist_title("Quanzhi Fashi S7"),
        "quanzhi fashi 7"
    );
    assert_eq!(
        anilist_title_similarity("Quanzhi Fashi S7", "Quanzhi Fashi 7"),
        1.0
    );
}

fn related_anime(relation: &str, format: &str) -> Value {
    json!({
        "relations": { "edges": [{
            "relationType": relation,
            "node": { "type": "ANIME", "format": format }
        }] }
    })
}

#[test]
fn identifies_series_prequels_but_ignores_movie_prequels() {
    assert!(has_series_prequel(&related_anime("PREQUEL", "TV")));
    assert!(has_series_prequel(&related_anime("PARENT", "ONA")));
    assert!(!has_series_prequel(&related_anime("PREQUEL", "MOVIE")));
}

#[test]
fn creates_a_short_anilist_fallback_query() {
    let queries = anilist_search_queries("Tai-Ari deshita. Ojousama wa Kakutou Game nante Shinai");
    assert_eq!(queries[2], "tai ari deshita");
}

#[test]
fn matches_romanization_spacing_variants() {
    let score = anilist_title_similarity(
        "Tai-Ari deshita. Ojousama wa Kakutou Game nante Shinai",
        "Tai-Ari deshita.: Ojou-sama wa Kakutou Game nante Shinai",
    );
    assert_eq!(score, 1.0);
}

fn exact_matches(media: Value) -> Value {
    json!({
        "data": {
            "exact": { "media": media },
            "normalized": { "media": [] },
            "short": { "media": [] }
        }
    })
}

#[test]
fn matches_the_requested_season_and_ignores_unknown_titles() {
    let seasons = exact_matches(json!([
        { "id": 1, "title": { "romaji": "Example Show 1" } },
        { "id": 2, "title": { "romaji": "Example Show 2" } }
    ]));
    for (title, id) in [("Example Show S1", 1), ("Example Show S2", 2)] {
        let matched = best_metadata_match(title, &seasons).unwrap().unwrap();
        assert_eq!(matched["id"], id);
    }
    assert_eq!(
        best_metadata_match("Unknown Title", &seasons).unwrap(),
        None
    );
}

#[test]
fn does_not_assign_ambiguous_titles() {
    let ambiguous = exact_matches(json!([
        { "id": 3, "title": { "romaji": "Same Name" } },
        { "id": 4, "title": { "romaji": "Same Name" } }
    ]));
    assert_eq!(best_metadata_match("Same Name", &ambiguous).unwrap(), None);
}
