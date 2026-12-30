use std::sync::Arc;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

mod archive;
mod config;
mod extract;
mod file;
mod http;
mod patterns;
mod search;
mod store;
mod template;
mod torrents;
mod validate;

use archive::{validate_timezone, ShowQuery, ShowRequest};
pub(crate) use file::ConfigFile;
pub(crate) use http::config_url;
pub(crate) use store::{ConfigSummary, ProviderOffer, ProviderState, SharedConfig};
pub(crate) use torrents::TorrentSource;
pub(crate) use validate::is_slug;

use crate::catalog::{show_metadata::MetadataRequest, CatalogState};

const CHANGED: &str = "provider-config-changed";

type Providers<'a> = State<'a, Arc<ProviderState>>;

fn announce<T>(app: &AppHandle, result: Result<T, String>) -> Result<T, String> {
    if result.is_ok() {
        if let Err(error) = app.emit(CHANGED, ()) {
            eprintln!("could not announce the provider configuration: {error}");
        }
    }
    result
}

pub(crate) fn start(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let path = app.path().app_local_data_dir()?.join("providers-v1.bin");
    let load = std::thread::spawn(move || ProviderState::load(path));
    let state = load
        .join()
        .map_err(|_| "loading the provider configuration")?;
    let state = Arc::new(state);
    app.manage(state.clone());
    if state.is_stale() {
        let app = app.handle().clone();
        tauri::async_runtime::spawn(async move { announce(&app, state.refresh().await) });
    }
    Ok(())
}

pub(crate) async fn set_config(
    app: &AppHandle,
    state: Arc<ProviderState>,
    shared: SharedConfig,
) -> Result<Option<ConfigSummary>, String> {
    announce(app, state.set(shared).await)
}

#[tauri::command]
pub fn provider_config(state: Providers<'_>) -> Result<Option<ConfigSummary>, String> {
    state.summary()
}

#[tauri::command]
pub async fn provider_config_set(
    app: AppHandle,
    state: Providers<'_>,
    url: String,
) -> Result<Option<ConfigSummary>, String> {
    set_config(&app, state.inner().clone(), SharedConfig::Url(url)).await
}

#[tauri::command]
pub async fn provider_config_choose(
    app: AppHandle,
    state: Providers<'_>,
) -> Result<Option<ConfigSummary>, String> {
    match file::choose(app.clone()).await? {
        Some(file) => set_config(&app, state.inner().clone(), SharedConfig::File(file)).await,
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn provider_config_can_choose(app: AppHandle) -> Result<bool, String> {
    file::can_choose(app).await
}

#[tauri::command]
pub async fn provider_config_refresh(
    app: AppHandle,
    state: Providers<'_>,
) -> Result<Option<ConfigSummary>, String> {
    announce(&app, state.inner().clone().refresh().await)
}

#[tauri::command]
pub async fn provider_config_remove(app: AppHandle, state: Providers<'_>) -> Result<(), String> {
    announce(&app, state.remove())
}

#[tauri::command]
pub async fn provider_search(
    state: Providers<'_>,
    provider: String,
    query: String,
) -> Result<Value, String> {
    let provider = state.active()?.provider(&provider)?.clone();
    provider.search(&query).await
}

#[tauri::command]
pub async fn provider_index(state: Providers<'_>, provider: String) -> Result<Value, String> {
    state.index(&provider).await
}

#[tauri::command]
pub async fn provider_schedule(
    state: Providers<'_>,
    provider: String,
    timezone: String,
) -> Result<Value, String> {
    state.schedule(&provider, &timezone).await
}

#[tauri::command]
pub async fn provider_show(
    state: Providers<'_>,
    catalog: State<'_, CatalogState>,
    page: String,
    timezone: String,
    anilist_id: Option<i64>,
    include_metadata: Option<bool>,
) -> Result<Value, String> {
    let metadata = MetadataRequest::new(include_metadata.unwrap_or(true), anilist_id)?;
    let query = ShowQuery::new(&page, &timezone, metadata);
    state.show(Some(&catalog), query).await
}

#[tauri::command]
pub fn provider_release_page(state: Providers<'_>, magnet: String) -> Option<String> {
    state.release_page(&magnet).map(String::from)
}

#[tauri::command]
pub async fn provider_open_release(
    app: AppHandle,
    state: Providers<'_>,
    magnet: String,
) -> Result<(), String> {
    let page = state.release_page(&magnet);
    let page = page.ok_or("No configured source has a page for this release.")?;
    app.opener()
        .open_url(page, None::<&str>)
        .map_err(|error| format!("The release page could not be opened: {error}"))
}

impl ProviderState {
    async fn index(&self, provider: &str) -> Result<Value, String> {
        let active = self.active()?;
        let provider = active.provider(provider)?;
        let mut shows = provider.index().await?;
        active.add_prefix(provider, &mut shows);
        Ok(json!({ "shows": shows }))
    }

    async fn schedule(&self, provider: &str, timezone: &str) -> Result<Value, String> {
        let active = self.active()?;
        let provider = active.provider(provider)?;
        let mut week = provider.schedule(timezone).await?;
        for shows in week
            .as_object_mut()
            .into_iter()
            .flat_map(|week| week.values_mut())
        {
            active.add_prefix(provider, shows);
        }
        Ok(json!({ "tz": timezone, "schedule": week }))
    }

    async fn show(
        &self,
        catalog: Option<&CatalogState>,
        query: ShowQuery<'_>,
    ) -> Result<Value, String> {
        validate_timezone(query.timezone)?;
        let active = self.active()?;
        let (provider, slug) = active.resolve(query.page)?;
        provider.show(catalog, &ShowRequest { slug, query }).await
    }
}

#[cfg(test)]
pub(crate) mod tests;
