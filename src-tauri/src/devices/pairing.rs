use std::{net::SocketAddr, path::Path, sync::Arc, time::Instant};

use iroh::{Endpoint, PublicKey, SecretKey};

use super::{
    blocking, link,
    protocol::{encode_code, parse_code, Reply, Request},
    store::{Store, FULL, MAX_DEVICES},
    Device, DeviceEvent, Devices, Links, ProfileLink, Response, EXPIRED, PAIRING_TIME, UNEXPECTED,
};
use crate::{
    profile_sync::profile_id,
    room::{clean_name, new_ticket},
};

const ALREADY_LINKED: &str =
    "This device is already linked. Show its QR code on the new device instead.";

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
    fn pair(ticket: String, name: &str) -> Self {
        Self::Pair {
            ticket,
            name: clean_name(name),
        }
    }
}

impl Links {
    fn redeem(&mut self, ticket: &str) -> Option<Pairing> {
        self.pairing
            .take_if(|pairing| pairing.ticket == ticket)
            .filter(|pairing| pairing.expires > Instant::now())
    }

    async fn finish_join(&mut self, result: Result<Store, String>) -> Result<ProfileLink, String> {
        match result {
            Ok(store) => {
                let linked = link(&store);
                self.store = Some(Arc::new(store));
                Ok(linked)
            }
            Err(error) => {
                self.close().await;
                Err(error)
            }
        }
    }

    async fn end_pairing(&mut self) {
        self.pairing = None;
        if self.store.is_none() {
            self.close().await;
        }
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
        let mut links = self.links.lock().await;
        let endpoint = self.prepare_join(&mut links, id).await?;
        let result = tokio::select! {
            result = self.redeem(&endpoint, id, Request::pair(ticket, name), direct) => result,
            _ = self.closing.notified() => Err("Linking was cancelled.".into()),
        };
        links.finish_join(result).await
    }

    async fn prepare_join(
        self: &Arc<Self>,
        links: &mut Links,
        id: PublicKey,
    ) -> Result<Endpoint, String> {
        if self.load(links).await?.is_some() {
            return Err(ALREADY_LINKED.into());
        }
        if links.endpoint.as_ref().is_some_and(|own| own.id() == id) {
            return Err("This is the code of this device. Use it on your other device.".into());
        }
        links.close().await;
        self.open(links, None).await
    }

    async fn redeem(
        &self,
        endpoint: &Endpoint,
        id: PublicKey,
        request: Request,
        direct: Option<SocketAddr>,
    ) -> Result<Store, String> {
        let reply = self.network.pair(endpoint, id, &request, direct).await?;
        self.save_link(endpoint, id, reply).await
    }

    async fn save_link(
        &self,
        endpoint: &Endpoint,
        id: PublicKey,
        reply: Reply,
    ) -> Result<Store, String> {
        let (device, contents) = match reply {
            Reply::Paired { name, contents } => (Device::new(id, &name), contents),
            Reply::Expired {} => return Err(EXPIRED.into()),
            _ => return Err(UNEXPECTED.into()),
        };
        let (directory, key) = (self.directory.clone(), endpoint.secret_key().clone());
        blocking(move || Store::create(&directory, key, &contents, device)).await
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
}
