use std::{net::SocketAddr, sync::Arc, time::Duration};

use iroh::PublicKey;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::{sync::oneshot, time::timeout};

use super::{
    device_name,
    protocol::{encode_code, parse_code},
    Devices, ProfileLink, EXPIRED, FILE_LINKED,
};
use crate::{
    nearby::{self, Event, Events, Nearby, Offer, Verified},
    profile_sync::has_file,
    room::{read_frame, write_frame},
};

const DELIVERY: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Credential {
    pub(super) code: String,
    port: u16,
}

impl Credential {
    async fn deliver(&self, mut peer: Verified) -> Result<(), String> {
        write_frame(&mut peer.stream.send, self).await?;
        let _ = peer.stream.send.finish();
        peer.stream.connection.closed().await;
        Ok(())
    }

    async fn receive(peer: &mut Verified) -> Result<(String, SocketAddr), String> {
        let credential: Self = timeout(DELIVERY, read_frame(&mut peer.stream.recv))
            .await
            .map_err(|_| EXPIRED)??;
        if credential.port < 1024 {
            return Err(EXPIRED.into());
        }
        let address = SocketAddr::new(peer.address.ip(), credential.port);
        Ok((credential.code, address))
    }
}

struct Announcement {
    devices: Arc<Devices>,
    key: PublicKey,
    events: Events,
}

impl Announcement {
    fn new(devices: Arc<Devices>, key: PublicKey, events: Events) -> Self {
        Self {
            devices,
            key,
            events,
        }
    }

    async fn publish(&self, app: AppHandle) -> Result<(), String> {
        let offer = Offer::start(app, self.key, self.events.clone()).await?;
        loop {
            let peer = offer.accept().await?;
            let _ = timeout(Duration::from_secs(15), self.deliver(peer)).await;
        }
    }

    async fn deliver(&self, peer: Verified) -> Result<(), String> {
        let credential = self.devices.links.lock().await.credential()?;
        credential.deliver(peer).await
    }

    async fn run(self, app: AppHandle, stop: oneshot::Receiver<()>) {
        tokio::select! {
            _ = stop => (),
            _ = self.publish(app) => {
                let _ = self.events.send(Event::Unavailable);
            }
        }
    }
}

impl Devices {
    pub(super) async fn advertise(
        self: &Arc<Self>,
        app: AppHandle,
        events: Events,
        code: &str,
    ) -> Result<(), String> {
        let (stop, cancelled) = oneshot::channel();
        let ticket = parse_code(code)?.1;
        let Some(key) = self.links.lock().await.announce(&ticket, stop)? else {
            return events.send(Event::Unavailable).map_err(|_| EXPIRED.into());
        };
        let announcement = Announcement::new(self.clone(), key, events);
        tokio::spawn(announcement.run(app, cancelled));
        Ok(())
    }

    async fn pair_nearby(
        self: &Arc<Self>,
        app: &AppHandle,
        target: nearby::Target,
    ) -> Result<ProfileLink, String> {
        let endpoint = nearby::bind().await?;
        let mut matched = target.connect(app, &endpoint).await?;
        let (code, address) = Credential::receive(&mut matched).await?;
        let name = device_name(app).await;
        if has_file(app).await? {
            return Err(FILE_LINKED.into());
        }
        self.join_at(&code, &name, Some(address)).await
    }
}

impl super::Links {
    fn announce(
        &mut self,
        ticket: &str,
        stop: oneshot::Sender<()>,
    ) -> Result<Option<PublicKey>, String> {
        let endpoint = self.endpoint.as_ref().ok_or(EXPIRED)?;
        let offer = self.pairing.as_mut().filter(|offer| offer.ticket == ticket);
        let offer = offer.ok_or(EXPIRED)?;
        if nearby::port(endpoint).is_err() {
            return Ok(None);
        }
        offer.nearby = Some(stop);
        Ok(Some(endpoint.id()))
    }

    pub(super) fn credential(&self) -> Result<Credential, String> {
        let endpoint = self.endpoint.as_ref().ok_or(EXPIRED)?;
        let offer = self.pairing.as_ref().ok_or(EXPIRED)?;
        Ok(Credential {
            code: encode_code(endpoint.id(), &offer.ticket),
            port: nearby::port(endpoint)?,
        })
    }
}

#[tauri::command]
pub async fn device_nearby(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    nearby: State<'_, Nearby>,
    session: String,
    peer: String,
) -> Result<ProfileLink, String> {
    let target = nearby.target(&session, &peer)?;
    if has_file(&app).await? {
        return Err(FILE_LINKED.into());
    }
    devices.pair_nearby(&app, target).await
}
