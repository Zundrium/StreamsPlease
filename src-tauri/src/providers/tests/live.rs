use std::{path::PathBuf, sync::Arc};

use serde_json::Value;

use super::{
    super::{archive::ShowQuery, http::Provider, store::ProviderState},
    configure, Active,
};
use crate::{catalog::show_metadata::MetadataRequest, torrent::SourceTorrents};

const TIMEZONE: &str = "Europe/Amsterdam";

fn save(name: &str, value: &Value) {
    let directory = std::env::var("STREAMSPLEASE_PROVIDER_OUTPUT");
    if let Ok(directory) = directory {
        let path = PathBuf::from(directory).join(format!("{name}.json"));
        std::fs::write(path, value.to_string()).unwrap();
    }
}

async fn check_archive(state: &ProviderState, id: &str) {
    let index = state.index(id).await.unwrap();
    save(&format!("{id}-index"), &index);
    let page = index["shows"][0]["page"].as_str().unwrap();
    let query = ShowQuery::new(page, TIMEZONE, MetadataRequest::Skip);
    let show = state.show(None, query).await.unwrap();
    assert_eq!(show["slug"], page);
    save(&format!("{id}-show"), &show);
}

async fn check_torrent_file(state: &Arc<ProviderState>, releases: &Value) {
    let mut releases = releases.as_array().unwrap().iter();
    let release = releases.find(|item| item["torrentId"].is_string()).unwrap();
    let source = state.match_magnet(release["magnet"].as_str().unwrap());
    let hash = release["infoHash"].as_str().unwrap();
    let torrents = SourceTorrents::new(state.clone());
    let torrent = torrents.get(&source.unwrap(), hash).await.unwrap();
    assert!(!torrent.files.is_empty());
    println!("verified a torrent file with {} files", torrent.files.len());
}

async fn check_search(state: &Arc<ProviderState>, provider: &Provider) {
    let releases = provider.search("frieren").await.unwrap();
    save(&format!("{}-search", provider.config.id), &releases);
    if provider.config.torrent_file.is_some() {
        check_torrent_file(state, &releases).await;
    }
}

async fn check_provider(state: &Arc<ProviderState>, active: &Active, id: &str) {
    let provider = active.provider(id).unwrap();
    if provider.config.search.is_some() {
        check_search(state, provider).await;
    }
    let Some(archive) = &provider.config.archive else {
        return;
    };
    check_archive(state, id).await;
    if archive.schedule.is_some() {
        let schedule = state.schedule(id, TIMEZONE).await.unwrap();
        save(&format!("{id}-schedule"), &schedule);
    }
}

#[tokio::test]
#[ignore = "needs STREAMSPLEASE_PROVIDER_CONFIG and contacts its providers"]
async fn runs_a_real_configuration() {
    let path = std::env::var("STREAMSPLEASE_PROVIDER_CONFIG").unwrap();
    let directory = tempfile::tempdir().unwrap();
    let state = Arc::new(ProviderState::load(directory.path().join("providers.bin")));
    configure(&state, std::fs::read(path).unwrap());
    let active = state.active().unwrap();
    for provider in &active.providers {
        check_provider(&state, &active, &provider.config.id).await;
    }
}
