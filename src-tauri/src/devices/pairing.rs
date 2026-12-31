use std::{net::SocketAddr, path::Path, sync::Arc, time::Instant};

use iroh::{
    endpoint::{Connection, SendStream},
    Endpoint, PublicKey, SecretKey,
};

use super::{
    blocking, link,
    protocol::{
        answer, encode_code, parse_code, receive_profile, Hello, Network, Reply, Request,
        INTERRUPTED,
    },
    store::{Store, FULL, MAX_DEVICES},
    Device, DeviceEvent, Devices, Links, ProfileLink, Response, EXPIRED, PAIRING_TIME, UNEXPECTED,
};
use crate::{
    profile_sync::profile_id,
    room::{clean_name, new_ticket},
};

const OTHER_GROUP: &str =
    "Both devices already belong to another group. Disconnect one of them first.";
const THEIRS_FULL: &str =
    "The other device is already linked to 8 devices. Remove one there first.";
const CHANGED: &str = "The device links changed while linking. Try again.";

pub(super) struct Pairing {
    pub(super) ticket: String,
    name: String,
    initial: String,
    pub(super) expires: Instant,
    pub(super) nearby: Option<tokio::sync::oneshot::Sender<()>>,
}

impl Device {
    fn new(id: PublicKey, name: &str) -> Self {
        Self {
            id: id.to_z32(),
            name: clean_name(name),
        }
    }
}

impl Pairing {
    fn new(ticket: &str, name: &str, initial: String) -> Self {
        Self {
            ticket: ticket.into(),
            name: clean_name(name),
            initial,
            expires: Instant::now() + PAIRING_TIME,
            nearby: None,
        }
    }
}

pub(super) struct Registration {
    peer: PublicKey,
    key: SecretKey,
    ticket: String,
    name: String,
}

impl Registration {
    pub(super) fn new(peer: PublicKey, key: SecretKey, ticket: String, name: String) -> Self {
        Self {
            peer,
            key,
            ticket,
            name,
        }
    }

    fn persist(
        self,
        directory: &Path,
        known: Option<Arc<Store>>,
        pairing: Pairing,
    ) -> Result<(Arc<Store>, Reply), String> {
        let device = Device::new(self.peer, &self.name);
        let store = Store::register(directory, known, self.key, &pairing.initial, device)?;
        let name = pairing.name;
        let contents = store.read()?.contents;
        Ok((store, Reply::Paired { name, contents }))
    }
}

impl Store {
    fn register(
        directory: &Path,
        known: Option<Arc<Self>>,
        key: SecretKey,
        initial: &str,
        device: Device,
    ) -> Result<Arc<Self>, String> {
        if let Some(store) = known {
            store.add(device)?;
            return Ok(store);
        }
        Ok(Arc::new(Self::create(directory, key, initial, device)?))
    }

    fn full(&self) -> bool {
        self.devices().len() >= MAX_DEVICES
    }
}

impl Request {
    fn pair(ticket: String, name: &str, store: Option<&Store>) -> Self {
        let name = clean_name(name);
        match store.map(|store| store.profile.clone()) {
            Some(profile) => Self::Connect(Hello {
                ticket,
                name,
                profile,
            }),
            None => Self::Pair { ticket, name },
        }
    }
}

impl Links {
    fn redeem(&mut self, ticket: &str) -> Option<Pairing> {
        self.pairing
            .take_if(|pairing| pairing.ticket == ticket)
            .filter(|pairing| pairing.expires > Instant::now())
    }

    fn renew(&mut self, ticket: &str, initial: String) -> Result<String, String> {
        let endpoint = self.endpoint.as_ref().ok_or(EXPIRED)?;
        let pairing = self.pairing.as_mut().ok_or(EXPIRED)?;
        pairing.ticket = ticket.into();
        pairing.initial = initial;
        pairing.expires = Instant::now() + PAIRING_TIME;
        Ok(encode_code(endpoint.id(), ticket))
    }

    fn check_target(&self, id: PublicKey) -> Result<(), String> {
        if self.endpoint.as_ref().is_some_and(|own| own.id() == id) {
            return Err("This is the code of this device. Use it on your other device.".into());
        }
        if self.store.as_ref().is_some_and(|store| !store.has_room(id)) {
            return Err(FULL.into());
        }
        Ok(())
    }

    pub(super) fn holds(&self, known: Option<&Arc<Store>>) -> bool {
        match (&self.store, known) {
            (Some(current), Some(known)) => Arc::ptr_eq(current, known),
            (current, known) => current.is_none() && known.is_none(),
        }
    }

    async fn close_unused(&mut self) {
        if self.store.is_none() && self.pairing.is_none() {
            self.close().await;
        }
    }

    async fn end_pairing(&mut self) {
        self.pairing = None;
        self.close_unused().await;
    }
}

impl Devices {
    pub(super) async fn pair(
        self: &Arc<Self>,
        name: &str,
        initial: String,
    ) -> Result<String, String> {
        profile_id(&initial)?;
        let ticket = new_ticket();
        let endpoint = self.offer(&ticket, name, initial).await?;
        let code = encode_code(endpoint.id(), &ticket);
        self.schedule_expiry(ticket);
        Ok(code)
    }

    pub(super) async fn renew(self: &Arc<Self>, initial: String) -> Result<String, String> {
        profile_id(&initial)?;
        let ticket = new_ticket();
        let code = self.links.lock().await.renew(&ticket, initial)?;
        self.schedule_expiry(ticket);
        Ok(code)
    }

    async fn offer(
        self: &Arc<Self>,
        ticket: &str,
        name: &str,
        initial: String,
    ) -> Result<Endpoint, String> {
        let mut links = self.links.lock().await;
        let store = self.load(&mut links).await?;
        if store.as_deref().is_some_and(Store::full) {
            return Err(FULL.into());
        }
        let endpoint = self.open(&mut links, store.as_deref()).await?;
        links.pairing = Some(Pairing::new(ticket, name, initial));
        Ok(endpoint)
    }

    fn schedule_expiry(self: &Arc<Self>, ticket: String) {
        let devices = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(PAIRING_TIME).await;
            devices.expire(&ticket).await;
        });
    }

    pub async fn stop_pairing(&self) {
        self.links.lock().await.end_pairing().await;
    }

    pub(super) async fn expire(&self, ticket: &str) {
        let mut links = self.links.lock().await;
        if links
            .pairing
            .as_ref()
            .is_some_and(|pairing| pairing.ticket == ticket)
        {
            links.end_pairing().await;
        }
    }

    pub(super) async fn join(
        self: &Arc<Self>,
        code: &str,
        name: &str,
    ) -> Result<ProfileLink, String> {
        self.join_at(code, name, None).await
    }

    pub(super) async fn join_at(
        self: &Arc<Self>,
        code: &str,
        name: &str,
        direct: Option<SocketAddr>,
    ) -> Result<ProfileLink, String> {
        let (id, ticket) = parse_code(code)?;
        let joining = self.prepare_join(id).await?;
        let request = Request::pair(ticket, name, joining.store.as_deref());
        let result = tokio::select! {
            result = joining.redeem(&self.network, request, direct) => result,
            _ = self.closing.notified() => Err("Linking was cancelled.".into()),
        };
        self.finish_join(joining, result).await
    }

    async fn prepare_join(self: &Arc<Self>, id: PublicKey) -> Result<Joining, String> {
        let mut links = self.links.lock().await;
        let store = self.load(&mut links).await?;
        links.check_target(id)?;
        links.pairing = None;
        let endpoint = self.open(&mut links, store.as_deref()).await?;
        Ok(Joining {
            endpoint,
            id,
            store,
        })
    }

    async fn finish_join(
        &self,
        joining: Joining,
        result: Result<Reply, String>,
    ) -> Result<ProfileLink, String> {
        let mut links = self.links.lock().await;
        let saved = async { joining.save(&self.directory, &links, result?).await }.await;
        if let Ok(store) = &saved {
            links.store = Some(store.clone());
        }
        links.close_unused().await;
        saved.map(|store| link(&store))
    }

    pub(super) async fn admit(&self, request: Registration) -> Result<Response, String> {
        let mut links = self.links.lock().await;
        let Some(pairing) = links.redeem(&request.ticket) else {
            return Ok((Reply::Expired {}, None));
        };
        let known = links.store.clone();
        let directory = self.directory.clone();
        let registration = move || request.persist(&directory, known, pairing);
        let (store, reply) = blocking(registration).await?;
        links.store = Some(store);
        Ok((reply, Some(DeviceEvent::Linked)))
    }

    pub(super) async fn welcome(
        &self,
        connection: &Connection,
        send: SendStream,
        key: SecretKey,
        hello: Hello,
    ) -> Result<(), String> {
        let Some(pairing) = self.links.lock().await.redeem(&hello.ticket) else {
            answer(connection, send, Reply::Expired {}).await;
            return Ok(());
        };
        let guest = Guest::new(connection, key, hello, pairing.name);
        let connected = self.connect_group(send, &guest).await;
        self.finish_offer(connected).await
    }

    async fn connect_group(&self, send: SendStream, guest: &Guest) -> Result<(), String> {
        let connection = &guest.connection;
        let (mut send, mut reply) = (send, self.enroll(guest, None).await?);
        if matches!(reply, Reply::SendProfile {}) {
            let (next, contents) = receive_profile(connection, send, &guest.profile).await?;
            (send, reply) = (next, self.enroll(guest, Some(contents)).await?);
        }
        let refused = reply.refusal();
        if refused.is_none() {
            self.report_event(connection, true, Some(DeviceEvent::Linked));
        }
        answer(connection, send, reply).await;
        refused.map_or(Ok(()), |reason| Err(reason.into()))
    }

    async fn enroll(&self, guest: &Guest, contents: Option<String>) -> Result<Reply, String> {
        let mut links = self.links.lock().await;
        if guest.connection.close_reason().is_some() {
            return Err(INTERRUPTED.into());
        }
        if let Some(reply) = guest.refused(links.store.as_deref(), contents.is_none()) {
            return Ok(reply);
        }
        let store = guest.save(&self.directory, links.store.clone(), contents);
        links.store = Some(store.await?);
        let name = guest.host.clone();
        Ok(Reply::Connected { name })
    }

    async fn finish_offer(&self, connected: Result<(), String>) -> Result<(), String> {
        let Err(error) = connected else {
            return Ok(());
        };
        let mut links = self.links.lock().await;
        if links.pairing.is_none() {
            links.close_unused().await;
            let error = error.clone();
            self.emit(DeviceEvent::PairingFailed { error });
        }
        Err(error)
    }
}

struct Joining {
    endpoint: Endpoint,
    id: PublicKey,
    store: Option<Arc<Store>>,
}

impl Joining {
    async fn redeem(
        &self,
        network: &Network,
        request: Request,
        direct: Option<SocketAddr>,
    ) -> Result<Reply, String> {
        let contents = match self.store.clone() {
            Some(store) => Some(blocking(move || store.read()).await?.contents),
            None => None,
        };
        let connection = network.dial(&self.endpoint, self.id, direct).await?;
        network.pair(connection, &request, contents).await
    }

    async fn save(
        self,
        directory: &Path,
        links: &Links,
        reply: Reply,
    ) -> Result<Arc<Store>, String> {
        let (name, contents) = reply.accepted(self.store.is_some())?;
        if self.endpoint.is_closed() || !links.holds(self.store.as_ref()) {
            return Err(CHANGED.into());
        }
        let device = Device::new(self.id, &name);
        let (directory, key) = (directory.to_owned(), self.endpoint.secret_key().clone());
        blocking(move || Store::register(&directory, self.store, key, &contents, device)).await
    }
}

struct Guest {
    connection: Connection,
    key: SecretKey,
    name: String,
    profile: String,
    host: String,
}

impl Guest {
    fn new(connection: &Connection, key: SecretKey, hello: Hello, host: String) -> Self {
        Self {
            connection: connection.clone(),
            key,
            name: hello.name,
            profile: hello.profile,
            host,
        }
    }

    fn refused(&self, store: Option<&Store>, first: bool) -> Option<Reply> {
        let peer = self.connection.remote_id();
        match store {
            None => first.then_some(Reply::SendProfile {}),
            Some(store) if store.profile != self.profile => Some(Reply::OtherGroup {}),
            Some(store) if !store.has_room(peer) => Some(Reply::Full {}),
            Some(_) => None,
        }
    }

    async fn save(
        &self,
        directory: &Path,
        known: Option<Arc<Store>>,
        contents: Option<String>,
    ) -> Result<Arc<Store>, String> {
        let device = Device::new(self.connection.remote_id(), &self.name);
        let (directory, key) = (directory.to_owned(), self.key.clone());
        let contents = contents.unwrap_or_default();
        blocking(move || Store::register(&directory, known, key, &contents, device)).await
    }
}

impl Reply {
    fn refusal(&self) -> Option<&'static str> {
        match self {
            Self::OtherGroup {} => Some(OTHER_GROUP),
            Self::Full {} => Some(FULL),
            _ => None,
        }
    }

    fn accepted(self, linked: bool) -> Result<(String, String), String> {
        match self {
            Self::Paired { name, contents } if !linked => Ok((name, contents)),
            Self::Connected { name } if linked => Ok((name, String::new())),
            Self::Expired {} => Err(EXPIRED.into()),
            Self::OtherGroup {} => Err(OTHER_GROUP.into()),
            Self::Full {} => Err(THEIRS_FULL.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }
}
