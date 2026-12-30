use std::collections::HashSet;

use super::{
    build_index, parse_fribb_source, source_covers_providers, IdentityIndex, IdentityPair,
    IdentityResolver, ProviderId, StoredSource, CACHE_VERSION, MAX_SOURCE_RESPONSE_BYTES,
};
use crate::http_body::read_bounded_body;
use std::{path::Path, sync::Arc};
use tempfile::TempDir;

fn pair(anilist_id: i64, mal_id: i64) -> IdentityPair {
    IdentityPair {
        anilist_id,
        provider_id: ProviderId::mal(mal_id),
    }
}

fn kitsu_pair(anilist_id: i64, kitsu_id: i64) -> IdentityPair {
    IdentityPair {
        anilist_id,
        provider_id: ProviderId::kitsu(kitsu_id),
    }
}

fn conflicting_index() -> IdentityIndex {
    build_index(vec![
        pair(1, 10),
        pair(1, 11),
        pair(2, 20),
        pair(3, 20),
        pair(4, 40),
        pair(4, 40),
    ])
    .unwrap()
}

#[test]
fn preserves_repeated_identical_mappings() {
    let index = conflicting_index();
    assert_eq!(index.by_provider_id.get(&ProviderId::mal(40)), Some(&4));
    assert_eq!(
        index
            .provider_id_by_anilist_and_provider
            .get(&(4, "mal".into())),
        Some(&40)
    );
}

#[test]
fn excludes_conflicts_in_both_identity_directions() {
    let index = conflicting_index();
    assert_eq!(index.conflicts, 4);
    assert!(!index
        .provider_id_by_anilist_and_provider
        .contains_key(&(1, "mal".into())));
    assert!(!index.by_provider_id.contains_key(&ProviderId::mal(10)));
    assert!(!index.by_provider_id.contains_key(&ProviderId::mal(11)));
    assert!(!index.by_provider_id.contains_key(&ProviderId::mal(20)));
}

#[test]
fn parses_only_explicit_bounded_fribb_ids() {
    let mappings = parse_fribb_source(
        br#"[{"anilist_id":1,"mal_id":10,"kitsu_id":100,"title":"ignored"},{"anilist_id":2,"mal_id":null,"kitsu_id":200}]"#,
    )
    .unwrap();
    assert_eq!(
        mappings,
        vec![pair(1, 10), kitsu_pair(1, 100), kitsu_pair(2, 200)]
    );
    assert!(parse_fribb_source(br#"[{"anilist_id":0,"mal_id":10}]"#).is_err());
    assert!(parse_fribb_source(br#"[{"anilist_id":1,"kitsu_id":0}]"#).is_err());
    assert!(parse_fribb_source(br#"[]"#).is_err());
}

fn source(fetched_at: u64) -> StoredSource {
    StoredSource {
        version: CACHE_VERSION,
        fetched_at,
        entries: super::entries_from_pairs([pair(1, 10)]).unwrap(),
    }
}

#[test]
fn refreshes_legacy_sources_that_do_not_cover_a_requested_provider() {
    let source = source(super::unix_timestamp());
    assert!(source_covers_providers(
        &source,
        &["mal".to_string()].into_iter().collect()
    ));
    assert!(!source_covers_providers(
        &source,
        &["kitsu".to_string()].into_iter().collect()
    ));
}

fn resolver() -> IdentityResolver {
    IdentityResolver::new(reqwest::Client::new())
}

async fn saved_source(fetched_at: u64) -> TempDir {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(super::SOURCE_CACHE_FILE);
    let bytes = serde_json::to_vec(&source(fetched_at)).unwrap();
    super::write_cache_file(path, bytes).await.unwrap();
    directory
}

async fn learn_second_mapping(resolver: &IdentityResolver, directory: &Path) {
    resolver
        .learn_anilist_mappings(&[(2, 20)], directory)
        .await
        .unwrap();
}

async fn check_provider_lookup(restarted: &IdentityResolver, directory: &Path) {
    let requested = [10, 20, 999].map(ProviderId::mal).into_iter().collect();
    let result = restarted.resolve_ids(&requested, directory).await.unwrap();
    let ids = result.anilist_by_provider_id;
    assert_eq!(ids.get(&ProviderId::mal(10)), Some(&1));
    assert_eq!(ids.get(&ProviderId::mal(20)), Some(&2));
    assert!(!ids.contains_key(&ProviderId::mal(999)));
    assert!(result.warnings.is_empty());
}

async fn check_anilist_lookup(restarted: &IdentityResolver, directory: &Path) {
    let canonical = [1, 2, 999].into_iter().collect();
    let reverse = restarted
        .resolve_anilist_ids(&canonical, "mal", directory)
        .await
        .unwrap();
    assert_eq!(reverse.provider_id_by_anilist_id.get(&1), Some(&10));
    assert_eq!(reverse.provider_id_by_anilist_id.get(&2), Some(&20));
    assert!(!reverse.provider_id_by_anilist_id.contains_key(&999));
    assert!(reverse.warnings.is_empty());
}

#[tokio::test]
async fn resolves_saved_mappings_across_restarts_without_anilist() {
    let directory = saved_source(super::unix_timestamp()).await;
    learn_second_mapping(&resolver(), directory.path()).await;
    let restarted = resolver();
    check_provider_lookup(&restarted, directory.path()).await;
    check_anilist_lookup(&restarted, directory.path()).await;
    assert!(restarted
        .resolve_anilist_ids(&HashSet::new(), "mal", directory.path())
        .await
        .is_err());
}

const OFFLINE_WARNING: &str = "Using saved identity mappings while offline.";

async fn offline_resolver() -> IdentityResolver {
    let resolver = resolver();
    let mut state = resolver.state.lock().await;
    state.source_retry_at = Some(std::time::Instant::now() + std::time::Duration::from_secs(30));
    state.source_warnings = vec![OFFLINE_WARNING.into()];
    drop(state);
    resolver
}

#[tokio::test]
async fn stale_mapping_warnings_survive_a_refresh_cooldown() {
    let expired = super::unix_timestamp() - super::SOURCE_CACHE_TTL.as_secs() - 1;
    let directory = saved_source(expired).await;
    let resolver = offline_resolver().await;
    let id = ProviderId::mal(10);
    let requested = HashSet::from([id.clone()]);
    for _ in 0..2 {
        let result = resolver
            .resolve_ids(&requested, directory.path())
            .await
            .unwrap();
        assert_eq!(result.anilist_by_provider_id.get(&id), Some(&1));
        assert_eq!(result.warnings, [OFFLINE_WARNING]);
    }
}

#[test]
fn rejects_invalid_persistent_mapping_versions_timestamps_and_ids() {
    for value in [
        serde_json::json!({"version": 2, "fetchedAt": 1, "entries": [{"anilistId": 1, "providerIds": {"mal": 10}}]}),
        serde_json::json!({"version": 1, "fetchedAt": super::unix_timestamp() + 10000, "entries": [{"anilistId": 1, "providerIds": {"mal": 10}}]}),
        serde_json::json!({"version": 1, "fetchedAt": 1, "entries": [{"anilistId": 1, "providerIds": {"mal": 0}}]}),
    ] {
        assert!(super::parse_stored_source(&serde_json::to_vec(&value).unwrap()).is_err());
    }
}

#[test]
fn independent_provider_namespaces_do_not_conflict() {
    let index = build_index(vec![pair(1, 10), kitsu_pair(2, 10)]).unwrap();
    assert_eq!(index.conflicts, 0);
    assert_eq!(index.by_provider_id.len(), 2);
}

#[test]
fn excludes_conflicting_kitsu_mappings_without_affecting_mal() {
    let index = build_index(vec![
        kitsu_pair(1, 10),
        kitsu_pair(1, 11),
        kitsu_pair(2, 20),
        kitsu_pair(3, 20),
        pair(4, 40),
    ])
    .unwrap();
    assert_eq!(index.conflicts, 4);
    assert_eq!(index.by_provider_id.get(&ProviderId::mal(40)), Some(&4));
    assert!(!index.by_provider_id.contains_key(&ProviderId::kitsu(10)));
    assert!(!index.by_provider_id.contains_key(&ProviderId::kitsu(11)));
    assert!(!index.by_provider_id.contains_key(&ProviderId::kitsu(20)));
}

#[tokio::test]
async fn bounds_identity_response_assembly() {
    let response = tauri::http::Response::new(vec![0; 7]).into();
    let result = read_bounded_body(response, 6, "identity database").await;
    assert_eq!(
        result.unwrap_err(),
        "The identity database response is too large."
    );
    assert_eq!(MAX_SOURCE_RESPONSE_BYTES, 20 * 1024 * 1024);
}

async fn mal_index(resolver: &IdentityResolver, directory: &Path) -> Arc<IdentityIndex> {
    let providers = HashSet::from(["mal".to_string()]);
    let (index, _) = resolver.resolve_index(directory, &providers).await.unwrap();
    index
}

async fn assert_no_rewrite(
    resolver: &IdentityResolver,
    directory: &Path,
    learned: &Arc<IdentityIndex>,
) {
    let learned_path = directory.join(super::LEARNED_CACHE_FILE);
    std::fs::remove_file(&learned_path).unwrap();
    learn_second_mapping(resolver, directory).await;
    assert!(!learned_path.exists());
    let unchanged = mal_index(resolver, directory).await;
    assert!(Arc::ptr_eq(learned, &unchanged));
}

#[tokio::test]
async fn reuses_the_built_index_and_skips_redundant_learned_writes() {
    let directory = saved_source(super::unix_timestamp()).await;
    let resolver = resolver();
    let first = mal_index(&resolver, directory.path()).await;
    let again = mal_index(&resolver, directory.path()).await;
    assert!(Arc::ptr_eq(&first, &again));

    learn_second_mapping(&resolver, directory.path()).await;
    let learned = mal_index(&resolver, directory.path()).await;
    assert!(!Arc::ptr_eq(&first, &learned));
    assert_eq!(learned.by_provider_id.get(&ProviderId::mal(20)), Some(&2));
    assert_no_rewrite(&resolver, directory.path(), &learned).await;
}

#[test]
fn overlapping_conflicts_exclude_all_pairs_even_when_one_side_is_unique() {
    let index = build_index(vec![
        pair(1, 10),
        pair(1, 20),
        pair(2, 20),
        pair(2, 20),
        kitsu_pair(1, 10),
    ])
    .unwrap();
    assert_eq!(index.conflicts, 3);
    assert_eq!(index.by_provider_id.len(), 1);
    assert_eq!(index.by_provider_id.get(&ProviderId::kitsu(10)), Some(&1));
    assert!(index.provider_ids(&HashSet::from([1, 2]), "mal").is_empty());
}

async fn fail_learned_write(resolver: &IdentityResolver, directory: &Path) {
    let path = directory.join(super::LEARNED_CACHE_FILE);
    std::fs::create_dir(&path).unwrap();
    let failed = resolver.learn_anilist_mappings(&[(7, 9)], directory).await;
    assert!(failed.is_err());
    assert!(resolver.state.lock().await.learned_unsaved);
    std::fs::remove_dir(&path).unwrap();
}

#[tokio::test]
async fn retries_failed_learned_writes_without_adding_a_second_mapping() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(super::LEARNED_CACHE_FILE);
    let resolver = resolver();
    fail_learned_write(&resolver, directory.path()).await;
    resolver
        .learn_anilist_mappings(&[(7, 9)], directory.path())
        .await
        .unwrap();
    let bytes = std::fs::read(path).unwrap();
    let stored: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let expected = serde_json::json!([{"anilistId":7,"providerIds":{"mal":9}}]);
    assert_eq!(stored["entries"], expected);
    assert!(!resolver.state.lock().await.learned_unsaved);
}

#[tokio::test]
async fn rejects_switching_cache_directories_before_writing() {
    let first = tempfile::tempdir().unwrap();
    let second = tempfile::tempdir().unwrap();
    let resolver = resolver();
    resolver
        .learn_anilist_mappings(&[(1, 10)], first.path())
        .await
        .unwrap();
    assert!(resolver
        .learn_anilist_mappings(&[(2, 20)], second.path())
        .await
        .is_err());
    assert!(!second.path().join(super::LEARNED_CACHE_FILE).exists());
}
