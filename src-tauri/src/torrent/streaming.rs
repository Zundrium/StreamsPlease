use std::{collections::HashSet, net::SocketAddr, time::Duration};

use librqbit::{
    api::{Api, ApiAddTorrentResponse, TorrentDetailsResponse, TorrentIdOrHash},
    dht::Id20,
    AddTorrent, AddTorrentOptions, AddTorrentResponse, ListOnlyResponse, ManagedTorrent,
};

use super::{
    bencode::parse_torrent,
    episode,
    lookup::{Lookup, OpenError},
    source::{fallback_magnet, SourceTorrents, VerifiedTorrent},
    Opened,
};
use crate::{
    providers::TorrentSource,
    seeding::SeedingManager,
    vpn::{route_magnet, route_torrent},
};

const MAGNET_TIMEOUT: Duration = Duration::from_secs(45);
const FALLBACK_TIMEOUT: Duration = Duration::from_secs(20);
const MISSING_LIST: &str =
    "No peers provided the file list in time. Try again or choose another release.";

type Metadata = Result<ListOnlyResponse, OpenError>;

pub(super) struct Engine<'a> {
    pub api: &'a Api,
    pub seeding: &'a SeedingManager,
    pub sources: &'a SourceTorrents,
    pub tunnelled: bool,
    pub lookup: Lookup,
}

struct Selection<'a> {
    api: &'a Api,
    seeding: &'a SeedingManager,
    tunnelled: bool,
    info_hash: &'a str,
    episode: Option<&'a str>,
    lookup: &'a Lookup,
}

impl Engine<'_> {
    pub(super) async fn start(&self, magnet: &str, hash: &str, episode: Option<&str>) -> Opened {
        let selection = Selection {
            api: self.api,
            seeding: self.seeding,
            tunnelled: self.tunnelled,
            info_hash: hash,
            episode,
            lookup: &self.lookup,
        };
        let response = selection.open(self.sources, magnet).await?;
        resume_cached(self.api, response).await
    }
}

async fn resume_cached(api: &Api, response: ApiAddTorrentResponse) -> Opened {
    let id = response
        .id
        .ok_or_else(|| "The torrent engine did not return a session ID.".to_string())?;
    let id = TorrentIdOrHash::Id(id);
    if api.mgr_handle(id).is_ok_and(|handle| handle.is_paused()) {
        api.api_torrent_action_start(id)
            .await
            .map_err(|error| format!("The cached episode could not be resumed: {error}"))?;
    }
    Ok(response)
}

impl Selection<'_> {
    async fn open(&self, sources: &SourceTorrents, magnet: &str) -> Opened {
        let hash = self
            .info_hash
            .parse()
            .map_err(|_| "Invalid torrent hash.".to_string())?;
        if let Some(handle) = self.api.session().get(TorrentIdOrHash::Hash(hash)) {
            return self.open_cached(&handle).await;
        }
        self.open_new(sources, magnet, hash).await
    }

    async fn open_new(&self, sources: &SourceTorrents, magnet: &str, hash: Id20) -> Opened {
        let Some(source) = sources.providers.match_magnet(magnet) else {
            return self.open_magnet(magnet, hash, MAGNET_TIMEOUT).await;
        };
        let fetch = sources.get(&source, self.info_hash);
        let Ok(torrent) = self.lookup.wait(fetch).await? else {
            return self.open_fallback(magnet, &source, hash).await;
        };
        self.open_verified(&torrent).await
    }

    async fn check_cache(&self, handle: &ManagedTorrent) -> Result<(), OpenError> {
        let check = tokio::time::timeout(Duration::from_secs(60), handle.wait_until_initialized());
        self.lookup
            .wait(check)
            .await?
            .map_err(|_| OpenError::Timeout("Checking the cached torrent took too long."))?
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    async fn open_cached(&self, handle: &ManagedTorrent) -> Opened {
        self.check_cache(handle).await?;
        let id = TorrentIdOrHash::Id(handle.id());
        let details = self.details(id)?;
        let (selected, length) = cached_selection(&details, self.episode)?;
        let progress = handle.stats().file_progress;
        let cached = progress.get(selected).copied().unwrap_or(0);
        let remaining = length.saturating_sub(cached);
        self.seeding.make_space(remaining).await?;
        if handle.only_files().as_deref() == Some(&[selected]) {
            return Ok(cached_response(details));
        }
        self.update_selection(id, selected).await?;
        Ok(cached_response(self.details(id)?))
    }

    fn details(&self, id: TorrentIdOrHash) -> Result<TorrentDetailsResponse, String> {
        self.api
            .api_torrent_details(id)
            .map_err(|error| error.to_string())
    }

    async fn update_selection(&self, id: TorrentIdOrHash, selected: usize) -> Result<(), String> {
        self.api
            .api_torrent_action_update_only_files(id, &HashSet::from([selected]))
            .await
            .map_err(|error| format!("The video could not be selected: {error}"))?;
        Ok(())
    }

    async fn open_fallback(&self, magnet: &str, source: &TorrentSource, hash: Id20) -> Opened {
        let fallback = fallback_magnet(magnet, self.info_hash, source)?;
        self.open_magnet(&fallback, hash, FALLBACK_TIMEOUT).await
    }

    async fn open_verified(&self, torrent: &VerifiedTorrent) -> Opened {
        let selected = self.choose(&torrent.files).await?;
        self.start(&torrent.bytes, selected, None).await
    }

    async fn open_magnet(&self, magnet: &str, hash: Id20, timeout: Duration) -> Opened {
        let metadata = self.metadata(magnet, timeout).await?;
        verify_metadata(&metadata, hash)?;
        let files = super::files::checked_files(&metadata.info)?;
        let selected = self.choose(&files).await?;
        let peers = Some(metadata.seen_peers);
        self.start(&metadata.torrent_bytes, selected, peers).await
    }

    fn routed_torrent(&self, torrent: &[u8]) -> Result<Vec<u8>, String> {
        if self.tunnelled {
            return route_torrent(torrent);
        }
        Ok(torrent.to_vec())
    }

    fn routed(&self, magnet: &str) -> Result<String, String> {
        if self.tunnelled {
            return route_magnet(magnet);
        }
        Ok(magnet.into())
    }

    async fn metadata(&self, magnet: &str, timeout: Duration) -> Metadata {
        let options = listing_options(self.info_hash);
        let magnet = self.routed(magnet)?;
        let session = self.api.session();
        let request = session.add_torrent(AddTorrent::from_url(magnet), Some(options));
        let timed = self
            .lookup
            .wait(tokio::time::timeout(timeout, request))
            .await?;
        let result = timed.map_err(|_| OpenError::Timeout(MISSING_LIST))?;
        let response =
            result.map_err(|error| format!("Could not retrieve torrent metadata: {error}"))?;
        Ok(listing(response)?)
    }

    async fn choose(&self, files: &[(String, u64)]) -> Result<usize, String> {
        let selected = episode::choose_file(
            files.iter().map(|(name, len)| (name.as_str(), *len)),
            self.episode,
        )?;
        self.seeding.make_space(files[selected].1).await?;
        Ok(selected)
    }

    async fn start(
        &self,
        torrent: &[u8],
        selected: usize,
        initial_peers: Option<Vec<SocketAddr>>,
    ) -> Opened {
        let torrent = self.routed_torrent(torrent)?;
        let options = selected_options(self.info_hash, selected, initial_peers);
        let response = self
            .api
            .api_add_torrent(AddTorrent::from_bytes(torrent), Some(options))
            .await
            .map_err(|error| format!("The video could not be started: {error}"))?;
        Ok(response)
    }
}

fn cached_selection(
    details: &TorrentDetailsResponse,
    episode: Option<&str>,
) -> Result<(usize, u64), String> {
    let files = details.files.as_deref().unwrap_or_default();
    let candidates = files.iter().map(|file| {
        let excluded = file.attributes.padding || file.attributes.symlink;
        (file.name.as_str(), if excluded { 0 } else { file.length })
    });
    let selected = episode::choose_file(candidates, episode)?;
    Ok((selected, files[selected].length))
}

fn cached_response(details: TorrentDetailsResponse) -> ApiAddTorrentResponse {
    ApiAddTorrentResponse {
        id: details.id,
        output_folder: details.output_folder.clone(),
        details,
        seen_peers: None,
    }
}

fn listing(result: AddTorrentResponse) -> Result<ListOnlyResponse, String> {
    match result {
        AddTorrentResponse::ListOnly(metadata) => Ok(metadata),
        _ => Err("The torrent engine did not return a file list.".into()),
    }
}

fn verify_metadata(metadata: &ListOnlyResponse, hash: Id20) -> Result<(), String> {
    let parsed = parse_torrent(&metadata.torrent_bytes)?;
    if metadata.info_hash != hash || parsed.meta.info_hash != hash {
        return Err("The received metadata does not match the selected torrent.".into());
    }
    Ok(())
}

fn listing_options(hash: &str) -> AddTorrentOptions {
    AddTorrentOptions {
        list_only: true,
        sub_folder: Some(hash.into()),
        ..Default::default()
    }
}

fn selected_options(
    hash: &str,
    selected: usize,
    initial_peers: Option<Vec<SocketAddr>>,
) -> AddTorrentOptions {
    AddTorrentOptions {
        only_files: Some(vec![selected]),
        initial_peers,
        overwrite: true,
        sub_folder: Some(hash.into()),
        ..Default::default()
    }
}
