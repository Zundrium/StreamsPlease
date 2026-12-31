use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use librqbit::{dht::PersistentDhtConfig, Api, Session, SessionOptions, SessionPersistenceConfig};
use tauri::Manager;

use super::{server, source::SourceTorrents, TorrentState};
use crate::{
    providers::ProviderState,
    seeding::{prepare_session_directory, purge_orphaned_media, SeedingManager},
};

type Opened = Result<TorrentState, String>;

impl TorrentState {
    pub fn new(app: &tauri::AppHandle) -> Opened {
        let cache_dir = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?;
        let download_dir = cache_dir.join("media");
        std::fs::create_dir_all(&download_dir).map_err(|error| error.to_string())?;
        let providers = app.state::<Arc<ProviderState>>().inner().clone();
        let sources = SourceTorrents::new(providers);
        tauri::async_runtime::block_on(Self::open(&cache_dir, download_dir, sources))
    }

    async fn open(cache_dir: &Path, media: PathBuf, sources: SourceTorrents) -> Opened {
        let api = restore_api(cache_dir, &media).await?;
        let seeding = SeedingManager::new(api.clone(), media.clone(), cache_dir);
        seeding.spawn_reconciler();
        let stream_port = server::start(api.clone()).await?;
        Ok(Self {
            api,
            sources,
            pieces: Default::default(),
            stream_port,
            download_dir: media,
            seeding,
        })
    }
}

pub(super) async fn restore_api(cache_dir: &Path, download_dir: &Path) -> Result<Api, String> {
    let files = SessionFiles {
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
            ..Default::default()
        }
    }

    async fn restore(&self, download_dir: &Path) -> Result<Arc<Session>, String> {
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
