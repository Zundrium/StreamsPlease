use std::sync::{PoisonError, RwLock};

use librqbit::Api;

#[derive(Clone)]
pub(crate) struct TorrentEngine {
    pub(crate) api: Api,
    pub(super) tunnelled: bool,
}

impl TorrentEngine {
    pub(super) async fn stopped(&self) {
        self.api.session().cancellation_token().cancelled().await;
    }
}

pub(crate) struct EngineSlot(RwLock<TorrentEngine>);

impl EngineSlot {
    pub(super) fn new(engine: TorrentEngine) -> Self {
        Self(RwLock::new(engine))
    }

    pub(super) fn get(&self) -> TorrentEngine {
        self.0
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    pub(super) fn replace(&self, engine: TorrentEngine) {
        *self.0.write().unwrap_or_else(PoisonError::into_inner) = engine;
    }

    pub(crate) fn api(&self) -> Api {
        self.get().api
    }
}
