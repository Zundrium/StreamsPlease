use std::{path::Path, sync::Arc};

use serde_json::{json, Value};

use super::{
    super::{
        file::ConfigFile,
        store::{ProviderState, SharedConfig},
    },
    configure, configure_file, configured, document_of_size, FIXTURE, URL,
};
use crate::protected;

const LIMIT: usize = 256 * 1024;

fn load(directory: &Path) -> Arc<ProviderState> {
    Arc::new(ProviderState::load(directory.join("providers.bin")))
}

fn summary(state: &ProviderState) -> Value {
    serde_json::to_value(state.summary().unwrap()).unwrap()
}

async fn choose(state: &Arc<ProviderState>, path: &Path) -> Result<(), String> {
    let file = ConfigFile::read(path)?;
    state.clone().set(SharedConfig::File(file)).await.map(drop)
}

#[tokio::test]
async fn a_chosen_file_is_a_snapshot_with_its_name() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("My sources.json");
    std::fs::write(&path, document_of_size(LIMIT)).unwrap();
    choose(&load(directory.path()), &path).await.unwrap();
    std::fs::remove_file(&path).unwrap();
    let restored = summary(&load(directory.path()));
    assert_eq!(restored["file"], "My sources.json");
    assert_eq!(restored["providers"].as_array().unwrap().len(), 2);
    assert!(restored.get("url").is_none());
    let folder = directory.path().to_string_lossy().into_owned();
    assert!(!restored.to_string().contains(&folder));
}

fn bad_files() -> [(Vec<u8>, &'static str); 4] {
    [
        (b"{}".to_vec(), "is invalid"),
        (b"no json".to_vec(), "not valid JSON"),
        (document_of_size(LIMIT + 1).into(), "too large"),
        (vec![b'{', 0xff, b'}'], "UTF-8"),
    ]
}

#[tokio::test]
async fn a_bad_file_keeps_the_configuration_and_names_no_path() {
    let directory = tempfile::tempdir().unwrap();
    let state = configured(directory.path());
    let path = directory.path().join("bad.json");
    for (contents, expected) in bad_files() {
        std::fs::write(&path, contents).unwrap();
        let error = choose(&state, &path).await.unwrap_err();
        assert!(error.contains(expected), "{error}");
        assert!(!error.contains("bad.json"), "{error}");
    }
    assert_eq!(summary(&state)["url"], URL);
}

#[tokio::test]
async fn a_file_is_never_refreshed() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("providers.bin");
    let stored = json!({ "file": "a.json", "updatedAt": 1, "document": FIXTURE });
    protected::save(&path, stored.to_string().as_bytes(), false).unwrap();
    let state = load(directory.path());
    assert!(!state.is_stale());
    let before = summary(&state);
    state.clone().refresh().await.unwrap();
    assert_eq!(summary(&state), before);
    assert_eq!(before["updatedAt"], 1);
}

#[test]
fn a_file_and_a_url_replace_each_other() {
    let directory = tempfile::tempdir().unwrap();
    let state = configured(directory.path());
    configure_file(&state, FIXTURE);
    let late = state.finish_refresh(1, URL.into(), Ok(FIXTURE.into()));
    assert!(late.is_ok());
    assert_eq!(summary(&load(directory.path()))["file"], "sources.json");
    configure(&state, FIXTURE);
    let restored = summary(&load(directory.path()));
    assert_eq!(restored["url"], URL);
    assert!(restored.get("file").is_none());
}

#[test]
fn data_from_the_first_release_still_loads() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("providers.bin");
    let stored = json!({ "url": URL, "updatedAt": 1, "document": FIXTURE });
    protected::save(&path, stored.to_string().as_bytes(), false).unwrap();
    let state = load(directory.path());
    let summary = summary(&state);
    assert_eq!(
        (&summary["url"], &summary["updatedAt"]),
        (&json!(URL), &json!(1))
    );
    assert!(state.is_stale() && state.active().is_ok());
}

#[test]
fn a_file_name_has_no_folders_or_control_characters() {
    let name = |path: &str| ConfigFile::new(path, String::new()).name;
    assert_eq!(name("C:\\Users\\me\\a.json"), "a.json");
    assert_eq!(name("/home/me/b\n.json"), "b.json");
    assert_eq!(name("folder/"), "providers.json");
    assert_eq!(name(&"a".repeat(300)).len(), 120);
}
