use std::{sync::Arc, time::Duration};

use reqwest::{header::ACCEPT, StatusCode, Url};

use super::{
    http::Provider,
    store::{Active, ProviderState},
    template::build,
};
use crate::{
    http_body::read_bounded_body,
    torrent::{
        link::{add_trackers, named_magnet},
        validate_magnet,
    },
};

const MAX_TORRENT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone)]
pub(crate) struct TorrentSource {
    provider: Arc<Provider>,
    id: String,
}

impl Provider {
    pub(super) fn is_torrent_id(&self, id: &str) -> bool {
        let plain = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_');
        let pattern = self
            .config
            .torrent_file
            .as_ref()
            .map(|file| &file.id_pattern);
        (1..=64).contains(&id.len())
            && id.bytes().all(plain)
            && pattern.is_some_and(|pattern| pattern.is_match(id))
    }

    fn torrent_id<'a>(&self, link: &'a str) -> Option<&'a str> {
        let template = &self.config.torrent_file.as_ref()?.url;
        let (start, end) = template.split_once("{id}")?;
        let id = link.strip_prefix(start)?.strip_suffix(end)?;
        self.is_torrent_id(id).then_some(id)
    }

    fn id_url(&self, template: &str, id: &str) -> Option<Url> {
        build(template, &[], &[("id", id)], &self.config.hosts).ok()
    }

    fn file_url(&self, id: &str) -> Option<Url> {
        self.id_url(&self.config.torrent_file.as_ref()?.url, id)
    }

    pub(super) fn magnet(&self, hash: &str, id: Option<&str>) -> Result<String, String> {
        let mut magnet = named_magnet(hash, "")?;
        if let Some(url) = id.and_then(|id| self.file_url(id)) {
            magnet.query_pairs_mut().append_pair("xs", url.as_str());
        }
        add_trackers(&mut magnet, self.config.trackers.iter().cloned());
        Ok(magnet.into())
    }
}

impl TorrentSource {
    pub(crate) fn same_provider(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.provider, &other.provider)
    }

    pub(crate) fn label(&self) -> &str {
        &self.provider.config.label
    }

    pub(crate) fn trackers(&self) -> &[String] {
        &self.provider.config.trackers
    }

    pub(super) fn file_url(&self) -> Option<Url> {
        self.provider.file_url(&self.id)
    }

    pub(super) fn page_url(&self) -> Option<Url> {
        let page = self.provider.config.release_page.as_ref()?;
        self.provider.id_url(page, &self.id)
    }

    async fn request(&self) -> Result<reqwest::Response, String> {
        let url = self.file_url().ok_or("Invalid torrent file link.")?;
        let accept = "application/x-bittorrent, application/octet-stream";
        let request = self.provider.client.get(url).header(ACCEPT, accept);
        let response = request.timeout(Duration::from_secs(6)).send().await;
        response.map_err(|_| format!("Could not reach {} for the torrent file.", self.label()))
    }

    pub(crate) async fn download(&self) -> Result<Vec<u8>, String> {
        let label = self.label();
        let response = self.request().await?;
        let status = response.status();
        if status != StatusCode::OK {
            return Err(format!(
                "{label} could not provide the torrent file ({status})."
            ));
        }
        read_bounded_body(response, MAX_TORRENT_BYTES, &format!("{label} torrent")).await
    }
}

fn exact_source(magnet: &str) -> Option<String> {
    let url = Url::parse(magnet).ok()?;
    let mut sources = url.query_pairs().filter(|(key, _)| key == "xs");
    let link = sources.next()?.1.into_owned();
    sources.next().is_none().then_some(link)
}

impl Active {
    pub(super) fn match_torrent(&self, link: &str) -> Option<TorrentSource> {
        self.providers.iter().find_map(|provider| {
            Some(TorrentSource {
                id: provider.torrent_id(link)?.to_owned(),
                provider: provider.clone(),
            })
        })
    }
}

impl ProviderState {
    pub(crate) fn match_magnet(&self, magnet: &str) -> Option<TorrentSource> {
        self.active().ok()?.match_torrent(&exact_source(magnet)?)
    }

    pub(super) fn release_page(&self, magnet: &str) -> Option<Url> {
        validate_magnet(magnet).ok()?;
        self.match_magnet(magnet.trim())?.page_url()
    }

    pub(crate) fn torrent(&self, provider: &str, id: &str) -> Result<TorrentSource, String> {
        let provider = self.active()?.provider(provider)?.clone();
        if !provider.is_torrent_id(id) {
            return Err(format!("Invalid {} release ID.", provider.config.label));
        }
        let id = id.to_owned();
        Ok(TorrentSource { provider, id })
    }
}
