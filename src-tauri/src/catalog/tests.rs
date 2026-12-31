use super::{
    validate_catalog_query, CatalogCapability, CatalogMedia, CatalogRequest, CatalogResponse,
    CatalogSeason, CatalogState,
};

pub(super) fn identity_cache(provider: &str, mappings: &[(i64, i64)]) -> tempfile::TempDir {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("identity-fribb-v1.json");
    let fetched_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let entries: Vec<_> = mappings
        .iter()
        .map(|(id, key)| serde_json::json!({ "anilistId": id, "providerIds": { (provider): key } }))
        .collect();
    let data = serde_json::json!({"version": 1, "fetchedAt": fetched_at, "entries": entries});
    std::fs::write(path, serde_json::to_vec(&data).unwrap()).unwrap();
    directory
}

#[test]
fn validates_provider_independent_query_text() {
    assert!(validate_catalog_query("Frieren").is_ok());
    assert!(validate_catalog_query("x").is_err());
    assert!(validate_catalog_query("Frieren\nseason two").is_err());
}

#[test]
fn deserializes_only_uppercase_seasons() {
    let request: CatalogRequest = serde_json::from_value(serde_json::json!({
        "kind": "season",
        "season": "SPRING",
        "year": 2026
    }))
    .unwrap();
    assert!(request.validate().is_ok());
    assert!(serde_json::from_value::<CatalogRequest>(serde_json::json!({
        "kind": "season",
        "season": "spring",
        "year": 2026
    }))
    .is_err());
}

#[test]
fn validates_season_bounds_and_serializes_the_fall_label() {
    assert!(CatalogRequest::Season {
        season: CatalogSeason::Spring,
        year: 1200,
    }
    .validate()
    .is_err());
    assert_eq!(CatalogSeason::Fall.as_str(), "FALL");
}

#[test]
fn deserializes_and_validates_the_recommendations_contract() {
    let request: CatalogRequest = serde_json::from_value(serde_json::json!({
        "kind": "recommendations",
        "ids": [154587, 11061]
    }))
    .unwrap();
    assert!(request.validate().is_ok());
    assert_eq!(request.capability(), CatalogCapability::Recommendations);
    assert_eq!(request.season_context(), (None, None));
    assert!(serde_json::from_value::<CatalogRequest>(serde_json::json!({
        "kind": "recommendation",
        "ids": [1]
    }))
    .is_err());
}

#[test]
fn permits_ten_distinct_recommendation_seeds() {
    assert!(CatalogRequest::Recommendations {
        ids: (1..=10).collect(),
    }
    .validate()
    .is_ok());
}

#[test]
fn rejects_invalid_or_duplicate_recommendation_seeds() {
    for ids in [
        Vec::new(),
        vec![1, 1],
        vec![0],
        vec![i64::from(i32::MAX) + 1],
        (1..=11).collect(),
    ] {
        assert!(CatalogRequest::Recommendations { ids }.validate().is_err());
    }
}

fn anilist_card() -> CatalogMedia {
    CatalogMedia::from_anilist(serde_json::json!({
        "id": 42,
        "idMal": 84,
        "title": { "romaji": "Example", "userPreferred": "Example" },
        "season": "SUMMER",
        "seasonYear": 2026,
        "format": "TV"
    }))
    .unwrap()
}

#[test]
fn normalizes_anilist_cards_without_provider_fields() {
    let value = serde_json::to_value(anilist_card()).unwrap();
    assert_eq!(value["id"], 42);
    assert_eq!(value["idMal"], 84);
    assert_eq!(value["season"], "SUMMER");
    assert!(value.get("provider").is_none());
}

fn winter_request() -> CatalogRequest {
    CatalogRequest::Season {
        season: CatalogSeason::Winter,
        year: 2026,
    }
}

#[test]
fn serializes_provider_warnings_and_season_context() {
    let value = serde_json::to_value(CatalogResponse::new(
        "jikan",
        &winter_request(),
        Vec::new(),
        vec!["coverage warning".into()],
    ))
    .unwrap();
    assert_eq!(value["provider"], "jikan");
    assert_eq!(value["items"], serde_json::json!([]));
    assert_eq!(value["warnings"], serde_json::json!(["coverage warning"]));
    assert_eq!(value["season"], "WINTER");
    assert_eq!(value["year"], 2026);
}

#[test]
fn omits_season_context_from_recommendations() {
    let recommendations = serde_json::to_value(CatalogResponse::new(
        "anilist",
        &CatalogRequest::Recommendations { ids: vec![42] },
        Vec::new(),
        Vec::new(),
    ))
    .unwrap();
    assert!(recommendations.get("season").is_none());
    assert!(recommendations.get("year").is_none());
}

#[test]
fn registry_is_provider_driven_and_stably_ordered() {
    let state = CatalogState::new().unwrap();
    let providers = state
        .providers
        .iter()
        .map(|provider| provider.id)
        .collect::<Vec<_>>();
    assert_eq!(
        providers,
        ["anilist", "myanimelist", "jikan", "kitsu", "cinemeta"]
    );
}

#[test]
fn only_supported_providers_advertise_recommendations() {
    let state = CatalogState::new().unwrap();
    let supported: Vec<_> = state
        .providers
        .iter()
        .filter(|provider| {
            provider
                .capabilities
                .contains(&CatalogCapability::Recommendations)
        })
        .map(|provider| provider.id)
        .collect();
    assert_eq!(supported, ["anilist", "myanimelist", "jikan"]);
}

#[test]
fn reuses_the_myanimelist_client_until_its_id_changes() {
    let state = CatalogState::new().unwrap();
    let first = state.myanimelist_adapter("client-a").unwrap();
    let again = state.myanimelist_adapter("client-a").unwrap();
    assert!(std::sync::Arc::ptr_eq(&first, &again));
    let replaced = state.myanimelist_adapter("client-b").unwrap();
    assert!(!std::sync::Arc::ptr_eq(&first, &replaced));
    assert!(std::sync::Arc::ptr_eq(
        &replaced,
        &state.myanimelist_adapter("client-b").unwrap()
    ));
}

#[test]
fn reports_skipped_invalid_items_once() {
    let mut warnings = Vec::new();
    super::push_skipped_items_warning(&mut warnings, "Jikan", 0);
    assert!(warnings.is_empty());
    super::push_skipped_items_warning(&mut warnings, "Jikan", 2);
    assert_eq!(
        warnings,
        ["2 catalog item(s) from Jikan were skipped because they were invalid."]
    );
}
