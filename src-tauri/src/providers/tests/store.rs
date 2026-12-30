use std::{path::Path, time::Duration};

use super::{
    super::store::{is_old, ProviderState, Source},
    configured, many_providers, FIXTURE, LARGE_PATTERN, URL,
};
use crate::protected;

fn state(directory: &Path) -> ProviderState {
    ProviderState::load(directory.join("providers.bin"))
}

#[test]
fn saves_restores_and_removes_the_last_valid_document() {
    let directory = tempfile::tempdir().unwrap();
    assert!(state(directory.path()).summary().unwrap().is_none());
    configured(directory.path());
    let state = state(directory.path());
    let summary = serde_json::to_value(state.summary().unwrap()).unwrap();
    assert_eq!(summary["url"], URL);
    assert_eq!(summary["providers"][0]["pagePrefix"], "");
    let capabilities = serde_json::json!(["search", "torrentFile", "releasePage"]);
    assert_eq!(summary["providers"][1]["capabilities"], capabilities);
    assert!(!state.is_stale());
    state.remove().unwrap();
    assert!(state.summary().unwrap().is_none() && state.active().is_err());
}

#[test]
fn a_failed_refresh_keeps_the_last_valid_document() {
    let directory = tempfile::tempdir().unwrap();
    let state = configured(directory.path());
    for body in [Err("Offline.".to_owned()), Ok(b"{}".to_vec())] {
        let summary = state.finish_refresh(1, URL.into(), body).unwrap().unwrap();
        assert_eq!(summary.providers.len(), 2);
        assert!(!summary.error.unwrap().contains("secret"));
        assert!(state.is_stale() && state.active().is_ok());
    }
    let summary = state.finish_refresh(1, URL.into(), Ok(FIXTURE.into()));
    assert!(summary.unwrap().unwrap().error.is_none());
}

#[test]
fn an_older_download_cannot_replace_a_newer_choice() {
    let directory = tempfile::tempdir().unwrap();
    let state = configured(directory.path());
    state.remove().unwrap();
    let source = Source::Url(URL.into());
    assert!(state.commit(1, source, FIXTURE.into()).is_err());
    let late = state.finish_refresh(1, URL.into(), Ok(FIXTURE.into()));
    assert!(late.unwrap().is_none() && state.summary().unwrap().is_none());
}

#[test]
fn refreshes_after_a_day_or_a_clock_change() {
    let day = Duration::from_secs(86_400).as_millis() as u64;
    assert!(!is_old(day, day + 1));
    assert!(is_old(day, day * 2));
    assert!(is_old(day, 0));
}

#[test]
fn a_stored_document_over_the_limits_loads_without_providers() {
    let directory = tempfile::tempdir().unwrap();
    let document = many_providers(&[LARGE_PATTERN]);
    let stored = serde_json::json!({ "url": URL, "updatedAt": 1, "document": document });
    let path = directory.path().join("providers.bin");
    protected::save(&path, stored.to_string().as_bytes(), false).unwrap();
    let state = state(directory.path());
    let summary = state.summary().unwrap().unwrap();
    assert!(summary.error.unwrap().contains("together larger"));
    assert!(summary.providers.is_empty() && state.is_stale());
    let refreshed = state.finish_refresh(0, URL.into(), Ok(FIXTURE.into()));
    assert_eq!(refreshed.unwrap().unwrap().providers.len(), 2);
}
