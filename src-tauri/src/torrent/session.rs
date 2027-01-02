use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use librqbit::{
    dht::PersistentDhtConfig, Api, PeerConnectionOptions, Session, SessionOptions,
    SessionPersistenceConfig,
};
use tauri::Manager;

use super::{
    engine::{EngineSlot, TorrentEngine},
    server::StreamServer,
    source::SourceTorrents,
    TorrentState,
};
use crate::{
    providers::ProviderState,
    seeding::{prepare_session_directory, purge_orphaned_media, SeedingManager},
    vpn::{route_saved, VpnState},
};

const PROXIED_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
// Peers send a sign of life every two minutes, so a shorter wait drops seeders that are only quiet.
const QUIET_PEER_TIMEOUT: Duration = Duration::from_secs(130);

type Opened = Result<TorrentState, String>;
type Parts = (TorrentEngine, StreamServer);

impl TorrentEngine {
    async fn open(cache_dir: &Path, media: &Path, vpn: &VpnState) -> Result<Self, String> {
        let proxy = vpn.start().await?;
        let tunnelled = proxy.is_some();
        let api = restore_api(cache_dir, media, proxy).await?;
        Ok(Self { api, tunnelled })
    }
}

impl TorrentState {
    pub fn new(app: &tauri::AppHandle) -> Opened {
        let cache_dir = app.path().app_cache_dir();
        let cache_dir = cache_dir.map_err(|error| error.to_string())?;
        let providers = app.state::<Arc<ProviderState>>().inner().clone();
        let sources = SourceTorrents::new(providers);
        let vpn = app.state::<Arc<VpnState>>();
        tauri::async_runtime::block_on(Self::open(cache_dir, sources, &vpn))
    }

    pub(super) async fn open(
        cache_dir: PathBuf,
        sources: SourceTorrents,
        vpn: &VpnState,
    ) -> Opened {
        let media = cache_dir.join("media");
        std::fs::create_dir_all(&media).map_err(|error| error.to_string())?;
        let engine = TorrentEngine::open(&cache_dir, &media, vpn).await?;
        let server = StreamServer::start(engine.api.clone()).await?;
        Ok(Self::assemble(cache_dir, sources, (engine, server)))
    }

    fn assemble(dir: PathBuf, sources: SourceTorrents, parts: Parts) -> Self {
        let (engine, server) = parts;
        let engine = Arc::new(EngineSlot::new(engine));
        Self {
            seeding: start_seeding(&dir, engine.clone()),
            engine,
            sources,
            cancelled: tokio::sync::watch::channel(None).0,
            pieces: Default::default(),
            server: Mutex::new(server),
            switching: Default::default(),
            download_dir: dir.join("media"),
            cache_dir: dir,
        }
    }

    pub(crate) async fn apply_vpn(&self, vpn: &VpnState) -> Result<(), String> {
        let _turn = self.switching.lock().await;
        if !vpn.is_outdated() {
            return Ok(());
        }
        let result = self.seeding.pause_during(self.switch(vpn)).await;
        if let Err(error) = &result {
            vpn.fail(error.clone());
        }
        self.seeding.wait_for_active().await;
        result
    }

    // The old session ends first, so no torrent uses two routes at once.
    async fn switch(&self, vpn: &VpnState) -> Result<(), String> {
        vpn.halt();
        self.engine.api().session().stop().await;
        let engine = TorrentEngine::open(&self.cache_dir, &self.download_dir, vpn).await?;
        let server = StreamServer::start(engine.api.clone()).await?;
        self.engine.replace(engine);
        *self.server() = server;
        Ok(())
    }
}

fn start_seeding(cache_dir: &Path, engine: Arc<EngineSlot>) -> Arc<SeedingManager> {
    let seeding = SeedingManager::new(engine, cache_dir.join("media"), cache_dir);
    seeding.spawn_reconciler();
    seeding
}

pub(super) async fn restore_api(
    cache_dir: &Path,
    download_dir: &Path,
    proxy: Option<String>,
) -> Result<Api, String> {
    let files = SessionFiles {
        proxy,
        session: cache_dir.join("session"),
        dht: cache_dir.join("dht").join("dht.json"),
    };
    let session = files.restore(download_dir).await?;
    purge_unrestored(&session, download_dir);
    Ok(Api::new(session, None, None))
}

fn purge_unrestored(session: &Session, download_dir: &Path) {
    let restored = session.with_torrents(|torrents| {
        torrents
            .map(|(_, handle)| handle.info_hash().as_string())
            .collect()
    });
    purge_orphaned_media(download_dir, &restored);
}

struct SessionFiles {
    proxy: Option<String>,
    session: PathBuf,
    dht: PathBuf,
}

impl SessionFiles {
    fn options(&self) -> SessionOptions {
        SessionOptions {
            fastresume: true,
            persistence: Some(SessionPersistenceConfig::Json {
                folder: Some(self.session.clone()),
            }),
            dht_config: Some(PersistentDhtConfig {
                config_filename: Some(self.dht.clone()),
                ..Default::default()
            }),
            ..self.route()
        }
    }

    // librqbit sends DHT packets outside the proxy, so DHT stays off while the VPN is on.
    fn route(&self) -> SessionOptions {
        let tunnelled = self.proxy.is_some();
        SessionOptions {
            disable_dht: tunnelled,
            socks_proxy_url: self.proxy.clone(),
            peer_opts: Some(PeerConnectionOptions {
                connect_timeout: tunnelled.then_some(PROXIED_CONNECT_TIMEOUT),
                read_write_timeout: Some(QUIET_PEER_TIMEOUT),
                ..Default::default()
            }),
            ..Default::default()
        }
    }

    async fn restore(&self, download_dir: &Path) -> Result<Arc<Session>, String> {
        route_saved(&self.session, self.proxy.is_some())?;
        prepare_session_directory(&self.session, download_dir);
        let open = || Session::new_with_opts(download_dir.to_path_buf(), self.options());
        let mut result = open().await;
        for (saved_state, path) in [("DHT state", &self.dht), ("torrent session", &self.session)] {
            let Err(error) = &result else { break };
            eprintln!("resetting the saved {saved_state} after a startup failure: {error:#}");
            remove_saved_state(path);
            result = open().await;
        }
        result.map_err(|error| format!("{error:#}"))
    }
}

fn remove_saved_state(path: &Path) {
    let removed = if path.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    };
    if let Err(error) = removed {
        if error.kind() != std::io::ErrorKind::NotFound {
            eprintln!("could not reset {}: {error}", path.display());
        }
    }
}
