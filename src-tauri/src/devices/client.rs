use std::{sync::Arc, time::Instant};

use iroh::PublicKey;

use super::{
    blocking,
    group::{check, Member},
    link,
    protocol::{Playback, Reply, Request, OUTDATED},
    store::Store,
    DeviceEvent, Devices, ProfileLink, NOT_LINKED, REMOVED, UNEXPECTED, UNKNOWN, UNLINKED,
};
use crate::{
    profile_sync::{profile_id, ProfileRead, WRONG_FILE},
    providers::{config_url, ProviderOffer, SharedConfig},
    vpn::{VpnFile, VpnOffer},
};

impl Devices {
    async fn ask(
        self: &Arc<Self>,
        store: &Arc<Store>,
        device: &str,
        request: &Request,
    ) -> Result<Reply, String> {
        let id = store.peer(device).ok_or(NOT_LINKED)?;
        let endpoint = self
            .open(&mut *self.links.lock().await, Some(store))
            .await?;
        let reply = self.network.ask(&endpoint, id, request).await?;
        self.accept_reply(store, reply).await
    }

    async fn accept_reply(&self, store: &Arc<Store>, reply: Reply) -> Result<Reply, String> {
        match reply {
            Reply::Unknown {} => Err(UNKNOWN.into()),
            Reply::Removed { version } => Err(self.leave(store, version).await?.into()),
            reply => Ok(reply),
        }
    }

    async fn leave(&self, store: &Arc<Store>, version: u64) -> Result<&'static str, String> {
        let mut links = self.links.lock().await;
        if store.linked_after(version) {
            return Ok(UNKNOWN);
        }
        if links.holds(Some(store)) {
            self.clear(&mut links).await?;
            self.emit(DeviceEvent::Removed);
        }
        Ok(REMOVED)
    }

    pub async fn read(
        self: &Arc<Self>,
        id: &str,
        device: Option<&str>,
    ) -> Result<ProfileRead, String> {
        let store = self.store(id).await?;
        let copy = store.clone();
        let own = blocking(move || copy.read()).await?;
        let Some(device) = device else {
            return Ok(own);
        };
        let known = own.revision.clone();
        let request = Request::Read { known };
        self.ask(&store, device, &request).await?.profile(id, own)
    }

    pub async fn write(
        self: &Arc<Self>,
        id: &str,
        device: Option<&str>,
        expected: String,
        contents: String,
    ) -> Result<bool, String> {
        let store = self.store(id).await?;
        let Some(device) = device else {
            return blocking(move || store.write(&expected, &contents)).await;
        };
        let request = Request::Write { expected, contents };
        self.ask(&store, device, &request).await?.written()
    }

    pub(super) async fn linked(&self) -> Result<Arc<Store>, String> {
        let store = self.load(&mut *self.links.lock().await).await?;
        store.ok_or_else(|| NOT_LINKED.into())
    }

    pub(super) async fn group(
        self: &Arc<Self>,
        device: &str,
    ) -> Result<Option<ProfileLink>, String> {
        let store = self.linked().await?;
        let devices = store.members();
        let request = Request::Devices { devices };
        let members = match self.ask(&store, device, &request).await {
            Err(error) if error == OUTDATED => return Ok(None),
            reply => reply?.members()?,
        };
        let changed = self.merge_group(&store, device, members).await?;
        Ok(changed.then(|| link(&store)))
    }

    pub(super) async fn tell(
        self: &Arc<Self>,
        device: &str,
        playback: Option<Playback>,
    ) -> Result<Option<Playback>, String> {
        Playback::validate_optional(&playback)?;
        let store = self.linked().await?;
        if let Ok(mut playing) = self.playing.lock() {
            *playing = playback.clone().map(|playback| (playback, Instant::now()));
        }
        let request = Request::Playing { playback };
        self.ask(&store, device, &request).await?.playback()
    }

    pub(super) async fn request(
        self: &Arc<Self>,
        device: &str,
        request: Request,
    ) -> Result<(), String> {
        let store = self.linked().await?;
        match self.ask(&store, device, &request).await? {
            Reply::Received {} => Ok(()),
            Reply::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    async fn ask_setup(
        self: &Arc<Self>,
        store: &Arc<Store>,
        device: &str,
        request: Request,
    ) -> Result<Reply, String> {
        let reply = self.ask(store, device, &request).await;
        reply.map_err(|error| {
            if error == OUTDATED {
                format!("Update StreamsPlease on {} first.", store.name(device))
            } else {
                error
            }
        })
    }

    pub(super) async fn provider_offer(
        self: &Arc<Self>,
        device: &str,
    ) -> Result<Option<ProviderOffer>, String> {
        let store = self.linked().await?;
        let request = Request::ProviderOffer {};
        let reply = self.ask_setup(&store, device, request).await?;
        reply.provider_offer()
    }

    pub(super) async fn provider_copy(
        self: &Arc<Self>,
        device: &str,
    ) -> Result<SharedConfig, String> {
        let store = self.linked().await?;
        let request = Request::ProviderCopy {};
        let reply = self.ask_setup(&store, device, request).await?;
        let missing = || format!("{} has no provider configuration.", store.name(device));
        reply.provider_config()?.ok_or_else(missing)
    }

    pub(super) async fn vpn_offer(
        self: &Arc<Self>,
        device: &str,
    ) -> Result<Option<VpnOffer>, String> {
        let store = self.linked().await?;
        let reply = self.ask_setup(&store, device, Request::VpnOffer {}).await?;
        reply.vpn_offer()
    }

    pub(super) async fn vpn_copy(self: &Arc<Self>, device: &str) -> Result<VpnFile, String> {
        let store = self.linked().await?;
        let reply = self.ask_setup(&store, device, Request::VpnCopy {}).await?;
        let missing = || format!("{} has no VPN configuration.", store.name(device));
        reply.vpn_file()?.ok_or_else(missing)
    }
}

impl Store {
    fn peer(&self, device: &str) -> Option<PublicKey> {
        let id = PublicKey::from_z32(device).ok();
        id.filter(|id| self.knows(*id))
    }
}

impl Reply {
    fn members(self) -> Result<Vec<Member>, String> {
        match self {
            Self::Devices { devices } => check(devices),
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn provider_offer(self) -> Result<Option<ProviderOffer>, String> {
        match self {
            Self::ProviderOffer { offer, .. } if offer.iter().all(ProviderOffer::is_valid) => {
                Ok(offer)
            }
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn provider_config(self) -> Result<Option<SharedConfig>, String> {
        match self {
            Self::ProviderUrl { url } if url.iter().all(|url| config_url(url).is_ok()) => {
                Ok(url.map(SharedConfig::Url))
            }
            Self::ProviderFile { file } if file.is_valid() => Ok(Some(SharedConfig::File(file))),
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn vpn_offer(self) -> Result<Option<VpnOffer>, String> {
        match self {
            Self::VpnOffer { offer } if offer.iter().all(VpnOffer::is_valid) => Ok(offer),
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn vpn_file(self) -> Result<Option<VpnFile>, String> {
        match self {
            Self::VpnFile { file } if file.iter().all(VpnFile::is_valid) => Ok(file),
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn profile(self, id: &str, own: ProfileRead) -> Result<ProfileRead, String> {
        match self {
            Self::Unchanged {} => Ok(own),
            Self::Profile { contents } if profile_id(&contents)? == id => {
                Ok(ProfileRead::new(contents))
            }
            Self::Profile { .. } => Err(WRONG_FILE.into()),
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn written(self) -> Result<bool, String> {
        match self {
            Self::Written { saved } => Ok(saved),
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn playback(self) -> Result<Option<Playback>, String> {
        match self {
            Self::Playing { playback } => {
                Playback::validate_optional(&playback)?;
                Ok(playback)
            }
            Self::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }
}
