use std::{net::SocketAddr, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::{sync::oneshot, time::timeout};

use super::{device_name, protocol::parse_code, Devices, ProfileLink, EXPIRED, FILE_LINKED};
use crate::{
    nearby::{self, Event, Events, Kind, Nearby, Offer, Verified},
    profile_sync::has_file,
    room::{read_frame, write_frame},
};

const DELIVERY: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Credential {
    code: String,
    port: u16,
}

impl Credential {
    async fn publish(self, app: AppHandle, events: Events) -> Result<(), String> {
        let offer = Offer::start(app, Kind::Profile, events).await?;
        loop {
            let peer = offer.accept().await?;
            let _ = timeout(Duration::from_secs(15), self.deliver(peer)).await;
        }
    }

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

impl Devices {
    pub(super) async fn advertise(
        &self,
        app: AppHandle,
        events: Events,
        code: &str,
    ) -> Result<(), String> {
        let (stop, cancelled) = oneshot::channel();
        let (_, ticket) = parse_code(code)?;
        let mut links = self.links.lock().await;
        let Some(credential) = links.credential(code.to_owned(), ticket, stop)? else {
            return events.send(Event::Unavailable).map_err(|_| EXPIRED.into());
        };
        tokio::spawn(announce(credential, app, events, cancelled));
        Ok(())
    }

    async fn pair_nearby(
        self: &Arc<Self>,
        app: &AppHandle,
        target: nearby::Target,
    ) -> Result<ProfileLink, String> {
        let endpoint = nearby::bind(Kind::Profile).await?;
        let mut matched = target.connect(&endpoint).await?;
        let (code, address) = Credential::receive(&mut matched).await?;
        let name = device_name(app).await;
        if has_file(app).await? {
            return Err(FILE_LINKED.into());
        }
        self.join_at(&code, &name, Some(address)).await
    }
}

impl super::Links {
    fn credential(
        &mut self,
        code: String,
        ticket: String,
        stop: oneshot::Sender<()>,
    ) -> Result<Option<Credential>, String> {
        let offer = self.pairing.as_mut().ok_or(EXPIRED)?;
        if offer.ticket != ticket {
            return Err(EXPIRED.into());
        }
        let port = nearby::port(self.endpoint.as_ref().ok_or(EXPIRED)?).ok();
        offer.nearby = port.map(|_| stop);
        Ok(port.map(|port| Credential { code, port }))
    }
}

async fn announce(
    credential: Credential,
    app: AppHandle,
    events: Events,
    stop: oneshot::Receiver<()>,
) {
    tokio::select! {
        _ = stop => (),
        _ = credential.publish(app, events.clone()) => {
            let _ = events.send(Event::Unavailable);
        }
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
    let target = nearby.target(&session, &peer, Kind::Profile)?;
    if has_file(&app).await? {
        return Err(FILE_LINKED.into());
    }
    devices.pair_nearby(&app, target).await
}
