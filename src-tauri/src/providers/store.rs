use std::{
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    config::ProviderConfig,
    file::ConfigFile,
    http::{config_url, fetch_config, Provider},
    validate::{check_text, is_slug, parse_document},
};
use crate::{catalog::CatalogCategory, protected};

const REFRESH_AFTER: Duration = Duration::from_secs(24 * 60 * 60);
const NOT_CONFIGURED: &str = "Add a provider configuration in Settings first.";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Source {
    Url(String),
    File(String),
}

#[derive(Debug, PartialEq)]
pub(crate) enum SharedConfig {
    Url(String),
    File(ConfigFile),
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(flatten)]
    source: Source,
    updated_at: u64,
    document: String,
}

#[derive(Default)]
pub(super) struct Active {
    pub name: String,
    pub providers: Vec<Arc<Provider>>,
}

#[derive(Default)]
struct Slot {
    ticket: u64,
    stored: Option<Stored>,
    active: Arc<Active>,
    error: Option<String>,
}

pub(crate) struct ProviderState {
    path: PathBuf,
    slot: Mutex<Slot>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigSummary {
    name: String,
    #[serde(flatten)]
    source: Source,
    updated_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) error: Option<String>,
    pub(super) providers: Vec<ProviderSummary>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProviderSummary {
    pub id: String,
    label: String,
    description: String,
    pub category: CatalogCategory,
    enabled: bool,
    pub capabilities: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    page_prefix: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ProviderOffer {
    name: String,
    providers: usize,
}

impl ProviderOffer {
    pub(crate) fn is_valid(&self) -> bool {
        check_text(&self.name, "name", 80).is_ok() && (1..=16).contains(&self.providers)
    }
}

fn now() -> u64 {
    let elapsed = SystemTime::now().duration_since(UNIX_EPOCH);
    elapsed.map_or(0, |time| time.as_millis() as u64)
}

fn capabilities(config: &ProviderConfig) -> Vec<&'static str> {
    let archive = config.archive.as_ref();
    let capabilities = [
        ("search", config.search.is_some()),
        ("archive", archive.is_some()),
        (
            "schedule",
            archive.is_some_and(|item| item.schedule.is_some()),
        ),
        ("torrentFile", config.torrent_file.is_some()),
        ("releasePage", config.release_page.is_some()),
    ];
    let supported = capabilities.into_iter().filter(|(_, found)| *found);
    supported.map(|(name, _)| name).collect()
}

impl ProviderSummary {
    pub(super) fn new(provider: &Provider) -> Self {
        let config = &provider.config;
        Self {
            id: config.id.clone(),
            label: config.label.clone(),
            description: config.description.clone(),
            category: config.category,
            enabled: config.enabled,
            capabilities: capabilities(config),
            page_prefix: provider.prefix.clone(),
        }
    }
}

pub(super) fn is_reserved(page: &str) -> bool {
    let anilist = page.strip_prefix("anilist-");
    let imdb = page.strip_prefix("imdb-tt");
    let torrent = page.strip_prefix("torrent-");
    anilist.is_some_and(|id| !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit()))
        || imdb.is_some_and(|id| id.starts_with(|first: char| first.is_ascii_digit()))
        || torrent.is_some_and(|hash| {
            hash.len() == 40 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
}

impl Active {
    pub(super) fn parse(document: &str) -> Result<Self, String> {
        let document = parse_document(document.as_bytes())?;
        let providers = document.providers.into_iter();
        let providers: Result<_, _> = providers
            .map(|config| Provider::new(config).map(Arc::new))
            .collect();
        Ok(Self {
            name: document.name,
            providers: providers?,
        })
    }

    pub(super) fn provider(&self, id: &str) -> Result<&Arc<Provider>, String> {
        let mut providers = self.providers.iter();
        providers
            .find(|provider| provider.config.id == id)
            .ok_or_else(|| "This source is not in your provider configuration.".into())
    }

    pub(super) fn resolve<'a>(&self, page: &'a str) -> Result<(&Arc<Provider>, &'a str), String> {
        if !is_slug(page, 160) || is_reserved(page) {
            return Err("Invalid archive show.".into());
        }
        let slug = |provider: &Arc<Provider>| page.strip_prefix(provider.prefix.as_deref()?);
        self.providers
            .iter()
            .filter_map(|provider| Some((provider, slug(provider)?)))
            .filter(|(_, slug)| !slug.is_empty())
            .min_by_key(|(_, slug)| slug.len())
            .ok_or_else(|| "The source of this show is not in your provider configuration.".into())
    }

    pub(super) fn add_prefix(&self, provider: &Provider, shows: &mut Value) {
        if let Some(shows) = shows.as_array_mut() {
            shows.retain_mut(|show| self.claim_page(provider, &mut show["page"]));
        }
    }

    fn claim_page(&self, provider: &Provider, page: &mut Value) -> bool {
        let slug = page.as_str().unwrap_or_default();
        if slug.is_empty() {
            return true;
        }
        let full = provider.prefix.clone().unwrap_or_default() + slug;
        let owner = self.resolve(&full);
        let owned = owner.is_ok_and(|(owner, _)| owner.config.id == provider.config.id);
        *page = full.into();
        owned
    }
}

fn read_stored(source: Source, body: Vec<u8>) -> Result<(Stored, Active), String> {
    let document = String::from_utf8(body)
        .map_err(|_| "The provider configuration is not valid JSON.".to_string())?;
    let active = Active::parse(&document)?;
    let stored = Stored {
        source,
        updated_at: now(),
        document,
    };
    Ok((stored, active))
}

impl Stored {
    fn url(&self) -> Option<&str> {
        match &self.source {
            Source::Url(url) => Some(url),
            Source::File(_) => None,
        }
    }

    fn shared(&self) -> Option<SharedConfig> {
        match &self.source {
            Source::Url(url) => config_url(url)
                .is_ok()
                .then(|| SharedConfig::Url(url.clone())),
            Source::File(name) => {
                let file = ConfigFile::new(name, self.document.clone());
                Some(SharedConfig::File(file))
            }
        }
    }
}

impl Slot {
    fn new(ticket: u64, stored: Stored, active: Active) -> Self {
        Self {
            ticket,
            stored: Some(stored),
            active: Arc::new(active),
            error: None,
        }
    }

    fn summary(&self) -> Option<ConfigSummary> {
        let stored = self.stored.as_ref()?;
        let providers = self.active.providers.iter();
        Some(ConfigSummary {
            name: self.active.name.clone(),
            source: stored.source.clone(),
            updated_at: stored.updated_at,
            error: self.error.clone(),
            providers: providers.map(|item| ProviderSummary::new(item)).collect(),
        })
    }

    fn load(path: &std::path::Path) -> Option<Self> {
        let bytes = protected::protect(&std::fs::read(path).ok()?, false).ok()?;
        let stored: Stored = serde_json::from_slice(&bytes).ok()?;
        let parsed = Active::parse(&stored.document);
        let error = parsed.as_ref().err().cloned();
        Some(Self {
            error,
            ..Self::new(0, stored, parsed.unwrap_or_default())
        })
    }
}

impl ProviderState {
    pub(crate) fn load(path: PathBuf) -> Self {
        let slot = Mutex::new(Slot::load(&path).unwrap_or_default());
        Self { path, slot }
    }

    fn slot(&self) -> Result<MutexGuard<'_, Slot>, String> {
        let unavailable = |_| "The provider configuration is unavailable.".to_string();
        self.slot.lock().map_err(unavailable)
    }

    pub(super) fn active(&self) -> Result<Arc<Active>, String> {
        let slot = self.slot()?;
        if slot.stored.is_none() {
            return Err(NOT_CONFIGURED.into());
        }
        Ok(slot.active.clone())
    }

    pub(super) fn summary(&self) -> Result<Option<ConfigSummary>, String> {
        Ok(self.slot()?.summary())
    }

    pub(crate) fn shared(&self) -> Result<Option<(ProviderOffer, SharedConfig)>, String> {
        let slot = self.slot()?;
        let offer = ProviderOffer {
            name: slot.active.name.clone(),
            providers: slot.active.providers.len(),
        };
        let stored = slot.stored.as_ref().filter(|_| offer.is_valid());
        let shared = stored.and_then(Stored::shared);
        Ok(shared.map(|shared| (offer, shared)))
    }

    pub(crate) async fn set(
        self: Arc<Self>,
        shared: SharedConfig,
    ) -> Result<Option<ConfigSummary>, String> {
        match shared {
            SharedConfig::Url(url) => self.set_url(&url).await,
            SharedConfig::File(file) => self.set_file(file).await,
        }
    }

    async fn set_file(self: Arc<Self>, file: ConfigFile) -> Result<Option<ConfigSummary>, String> {
        let ticket = self.next_ticket()?;
        let source = Source::File(file.name);
        run_blocking(move || self.commit(ticket, source, file.document.into())).await
    }

    async fn set_url(self: Arc<Self>, url: &str) -> Result<Option<ConfigSummary>, String> {
        let url = config_url(url)?;
        let ticket = self.next_ticket()?;
        let body = fetch_config(url.clone()).await?;
        let commit = move || self.commit(ticket, Source::Url(url.into()), body);
        run_blocking(commit).await
    }

    pub(super) fn next_ticket(&self) -> Result<u64, String> {
        let mut slot = self.slot()?;
        slot.ticket += 1;
        Ok(slot.ticket)
    }

    pub(super) fn commit(
        &self,
        ticket: u64,
        source: Source,
        body: Vec<u8>,
    ) -> Result<Option<ConfigSummary>, String> {
        let (stored, active) = read_stored(source, body)?;
        let mut slot = self.slot()?;
        if slot.ticket != ticket {
            return Err("The provider configuration changed while it was loading.".into());
        }
        self.save(&stored)?;
        *slot = Slot::new(ticket, stored, active);
        Ok(slot.summary())
    }

    fn save(&self, stored: &Stored) -> Result<(), String> {
        let bytes = serde_json::to_vec(stored).map_err(|error| error.to_string())?;
        if let Some(directory) = self.path.parent() {
            std::fs::create_dir_all(directory)
                .map_err(|error| format!("Cannot open app data: {error}"))?;
        }
        protected::save(&self.path, &bytes, false)
    }

    pub(super) async fn refresh(self: Arc<Self>) -> Result<Option<ConfigSummary>, String> {
        let (ticket, url) = {
            let slot = self.slot()?;
            let url = slot.stored.as_ref().and_then(Stored::url);
            let Some(url) = url.map(String::from) else {
                return Ok(slot.summary());
            };
            (slot.ticket, url)
        };
        let body = match config_url(&url) {
            Ok(url) => fetch_config(url).await,
            Err(error) => Err(error),
        };
        run_blocking(move || self.finish_refresh(ticket, url, body)).await
    }

    pub(super) fn finish_refresh(
        &self,
        ticket: u64,
        url: String,
        body: Result<Vec<u8>, String>,
    ) -> Result<Option<ConfigSummary>, String> {
        let result = body.and_then(|body| self.commit(ticket, Source::Url(url), body));
        let mut slot = self.slot()?;
        if slot.ticket == ticket {
            slot.error = result.err();
        }
        Ok(slot.summary())
    }

    pub(super) fn remove(&self) -> Result<(), String> {
        let mut slot = self.slot()?;
        match std::fs::remove_file(&self.path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("Cannot remove the provider configuration: {error}"));
            }
            _ => {}
        }
        let ticket = slot.ticket + 1;
        *slot = Slot {
            ticket,
            ..Slot::default()
        };
        Ok(())
    }

    pub(super) fn is_stale(&self) -> bool {
        let updated = self.slot().ok().and_then(|slot| {
            let stored = slot.stored.as_ref().filter(|item| item.url().is_some())?;
            Some((stored.updated_at, slot.error.is_some()))
        });
        updated.is_some_and(|(at, failed)| failed || is_old(at, now()))
    }
}

pub(super) fn is_old(updated_at: u64, now: u64) -> bool {
    now.checked_sub(updated_at)
        .is_none_or(|age| u128::from(age) >= REFRESH_AFTER.as_millis())
}

async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The provider configuration could not be saved.".to_string())?
}
