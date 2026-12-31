use std::sync::Arc;

use iroh::{
    endpoint::{Connection, Incoming, SendStream},
    Endpoint, PublicKey, SecretKey,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::timeout,
};

use super::{
    blocking,
    group::{check, Member},
    pairing::Registration,
    protocol::{answer, receive, Playback, Reply, Request, HELLO_TIMEOUT},
    store::Store,
    DeviceEvent, Devices, Response, MAX_CONNECTIONS, NOT_LINKED,
};
use crate::{providers::SharedConfig, room::parse_invite};

impl Devices {
    pub(super) async fn listen(self: Arc<Self>, endpoint: Endpoint) {
        let connections = Arc::new(Semaphore::new(MAX_CONNECTIONS));
        while let Some(incoming) = endpoint.accept().await {
            let Ok(permit) = connections.clone().try_acquire_owned() else {
                incoming.refuse();
                continue;
            };
            let key = endpoint.secret_key().clone();
            tokio::spawn(self.clone().accept(incoming, key, permit));
        }
    }

    async fn accept(
        self: Arc<Self>,
        incoming: Incoming,
        key: SecretKey,
        _permit: OwnedSemaphorePermit,
    ) {
        if let Ok(Ok(connection)) = timeout(HELLO_TIMEOUT, incoming).await {
            let _ = self.serve(&connection, key).await;
            connection.close(0u32.into(), b"done");
        }
    }

    async fn member(&self, peer: PublicKey) -> Option<Arc<Store>> {
        let store = self.links.lock().await.store.clone();
        store.filter(|store| store.knows(peer))
    }

    async fn serve(&self, connection: &Connection, key: SecretKey) -> Result<(), String> {
        let linked = self.member(connection.remote_id()).await.is_some();
        let _permit = self.limit_strangers(linked)?;
        let (send, request) = receive(connection, linked).await?;
        if let Request::Connect(hello) = request {
            return self.welcome(connection, send, key, hello).await;
        }
        self.respond(connection, send, key, request).await
    }

    async fn respond(
        &self,
        connection: &Connection,
        send: SendStream,
        key: SecretKey,
        request: Request,
    ) -> Result<(), String> {
        let peer = connection.remote_id();
        let store = self.member(peer).await;
        let linked = store.is_some();
        let (reply, event) = self.dispatch(peer, key, store, request).await?;
        self.report_event(connection, linked, event);
        answer(connection, send, reply).await;
        Ok(())
    }

    pub(super) fn report_event(
        &self,
        connection: &Connection,
        linked: bool,
        event: Option<DeviceEvent>,
    ) {
        if linked || matches!(event, Some(DeviceEvent::Linked)) {
            self.network.observe(connection);
        }
        if let Some(event) = event {
            self.emit(event);
        }
    }

    fn limit_strangers(
        &self,
        linked: bool,
    ) -> Result<Option<tokio::sync::SemaphorePermit<'_>>, String> {
        if linked {
            return Ok(None);
        }
        let permit = self.strangers.try_acquire().map_err(|_| NOT_LINKED)?;
        Ok(Some(permit))
    }

    async fn dispatch(
        &self,
        peer: PublicKey,
        key: SecretKey,
        store: Option<Arc<Store>>,
        request: Request,
    ) -> Result<Response, String> {
        match (request, store) {
            (Request::Pair { ticket, name }, _) => {
                self.admit(Registration::new(peer, key, ticket, name)).await
            }
            (request, Some(store)) => self.handle_linked(peer, store, request).await,
            (_, None) => Ok((self.refusal(peer).await, None)),
        }
    }

    async fn refusal(&self, peer: PublicKey) -> Reply {
        let store = self.links.lock().await.store.clone();
        let Some(store) = store else {
            return Reply::Unlinked {};
        };
        let removed = store.removal(peer);
        removed.map_or(Reply::Unknown {}, |version| Reply::Removed { version })
    }

    async fn handle_linked(
        &self,
        peer: PublicKey,
        store: Arc<Store>,
        request: Request,
    ) -> Result<Response, String> {
        match request {
            Request::Devices { devices } => self.share_group(peer, store, devices).await,
            Request::Read { known } => read_profile(store, known).await,
            Request::Write { expected, contents } => write_profile(store, expected, contents).await,
            Request::Playing { playback } => self.report(peer.to_z32(), playback),
            request if request.is_provider() || request.is_vpn() => self.share_setup(&request),
            _ => acknowledge(peer, request),
        }
    }

    async fn share_group(
        &self,
        peer: PublicKey,
        store: Arc<Store>,
        incoming: Vec<Member>,
    ) -> Result<Response, String> {
        let incoming = check(incoming)?;
        let changed = self.merge_group(&store, &peer.to_z32(), incoming).await?;
        let devices = store.members();
        Ok((
            Reply::Devices { devices },
            changed.then_some(DeviceEvent::Grouped),
        ))
    }

    fn share_setup(&self, request: &Request) -> Result<Response, String> {
        if request.is_vpn() {
            return Ok((self.share_vpn(request), None));
        }
        self.share_providers(request)
    }

    fn share_providers(&self, request: &Request) -> Result<Response, String> {
        let (offer, shared) = self.providers.shared()?.unzip();
        let reply = match (request, shared) {
            (Request::ProviderOffer {}, shared) => Reply::ProviderOffer {
                offer,
                file: matches!(shared, Some(SharedConfig::File(_))),
            },
            (Request::ProviderCopy {}, Some(SharedConfig::File(file))) => {
                Reply::ProviderFile { file }
            }
            (_, Some(SharedConfig::Url(url))) => Reply::ProviderUrl { url: Some(url) },
            _ => Reply::ProviderUrl { url: None },
        };
        Ok((reply, None))
    }

    fn share_vpn(&self, request: &Request) -> Reply {
        let (offer, file) = self.vpn.shared().unzip();
        match request {
            Request::VpnCopy {} => Reply::VpnFile { file },
            _ => Reply::VpnOffer { offer },
        }
    }

    fn report(&self, device: String, playback: Option<Playback>) -> Result<Response, String> {
        Playback::validate_optional(&playback)?;
        let playing = self.playing.lock().ok().and_then(|current| current.clone());
        let reply = Reply::Playing {
            playback: playing.map(|(playback, reported)| playback.after(reported.elapsed())),
        };
        Ok((reply, Some(DeviceEvent::Playing { device, playback })))
    }
}

fn acknowledge(peer: PublicKey, request: Request) -> Result<Response, String> {
    let device = peer.to_z32();
    let event = match request {
        Request::Pause {} => DeviceEvent::Pause,
        Request::Join {} => DeviceEvent::JoinAsked { device },
        Request::Answer { invite } => {
            if let Some(invite) = &invite {
                parse_invite(invite)?;
            }
            DeviceEvent::JoinAnswered { device, invite }
        }
        _ => return Err(NOT_LINKED.into()),
    };
    Ok((Reply::Received {}, Some(event)))
}

async fn read_profile(store: Arc<Store>, known: String) -> Result<Response, String> {
    let own = blocking(move || store.read()).await?;
    let reply = if own.revision == known {
        Reply::Unchanged {}
    } else {
        Reply::Profile {
            contents: own.contents,
        }
    };
    Ok((reply, None))
}

async fn write_profile(
    store: Arc<Store>,
    expected: String,
    contents: String,
) -> Result<Response, String> {
    let saved = blocking(move || store.write(&expected, &contents)).await?;
    Ok((
        Reply::Written { saved },
        saved.then_some(DeviceEvent::Changed),
    ))
}
