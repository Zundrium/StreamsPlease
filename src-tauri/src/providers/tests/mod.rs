use std::{path::Path, sync::Arc};

use serde_json::{json, Value};

use super::{
    config::{Attempt, Operation},
    http::{Page, Reader},
    store::{Active, ProviderState, Source},
};

mod archive;
mod config;
mod extract;
mod file;
mod live;
mod requests;
mod search;
mod store;
mod torrents;

pub(crate) const FIXTURE: &str = include_str!("fixture.json");
const LARGE_PATTERN: &str = "\\w{20}";
const URL: &str = "https://example.com/sources.json?key=secret";
const HASH: &str = "abababababababababababababababababababab";

pub(crate) fn configure(state: &ProviderState, document: impl Into<Vec<u8>>) {
    let ticket = state.next_ticket().unwrap();
    let source = Source::Url(URL.into());
    state.commit(ticket, source, document.into()).unwrap();
}

pub(crate) fn configure_file(state: &ProviderState, document: impl Into<Vec<u8>>) {
    let ticket = state.next_ticket().unwrap();
    let source = Source::File("sources.json".into());
    state.commit(ticket, source, document.into()).unwrap();
}

pub(crate) fn document_of_size(size: usize) -> String {
    FIXTURE.to_owned() + &"\n".repeat(size - FIXTURE.len())
}

pub(crate) fn configured(directory: &Path) -> Arc<ProviderState> {
    let state = ProviderState::load(directory.join("providers.bin"));
    configure(&state, FIXTURE);
    Arc::new(state)
}

fn fixture() -> Value {
    serde_json::from_str(FIXTURE).unwrap()
}

fn changed(pointer: &str, value: Value) -> String {
    let mut document = fixture();
    let (parent, name) = pointer.rsplit_once('/').unwrap();
    let parent = document.pointer_mut(parent).unwrap();
    match name.parse::<usize>() {
        Ok(index) if parent.is_array() => parent[index] = value,
        _ => parent[name] = value,
    }
    document.to_string()
}

fn with_patterns(patterns: &[&str]) -> Value {
    let rule = |text| json!({ "field": "title", "matches": text });
    let mut provider = fixture()["providers"][1].clone();
    for attempt in provider["search"]["attempts"].as_array_mut().unwrap() {
        let rules = attempt["parse"]["where"].as_array_mut().unwrap();
        rules.extend(patterns.iter().map(rule));
    }
    provider
}

fn many_providers(patterns: &[&str]) -> String {
    let named = |index| {
        let mut provider = with_patterns(patterns);
        provider["id"] = format!("index-{index}").into();
        provider
    };
    changed("/providers", (0..16).map(named).collect())
}

fn active() -> Active {
    Active::parse(FIXTURE).unwrap()
}

fn read(attempt: &Attempt, read: Reader, body: &str) -> Result<Value, String> {
    let url = attempt.url.parse().unwrap();
    let page = Page {
        parse: &attempt.parse,
        url: &url,
        limit: 75,
    };
    read(&page, body.as_bytes())
}

fn search_attempts(active: &Active) -> &Operation {
    active.providers[1].config.search.as_ref().unwrap()
}

fn magnet() -> String {
    format!("magnet:?xt=urn:btih:{HASH}&dn=x")
}

fn empty_week() -> Value {
    json!({
        "Monday": [], "Tuesday": [], "Wednesday": [], "Thursday": [],
        "Friday": [], "Saturday": [], "Sunday": []
    })
}
