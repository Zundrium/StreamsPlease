use std::{future::pending, net::SocketAddr, time::Duration};

use iroh::{Endpoint, EndpointAddr, PublicKey};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::time::timeout;

use super::{
    is_clean_name, Accepted, RoomInvite, RoomService, NOT_IN_A_ROOM, REFUSED, SUPERSEDED,
    UNREACHABLE,
};
use crate::{
    nearby::{Event, Events, Kind, Nearby, Offer, Target, Verified},
    room::{clean_name, parse_invite, read_frame, write_frame, Session},
};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Pass {
    name: String,
    invite: String,
}

struct Sender {
    endpoint: Endpoint,
    pass: Pass,
    generation: u64,
    hosting: bool,
}

impl Sender {
    async fn new(service: &RoomService, name: &str) -> Result<Self, String> {
        let session = service.session.lock().await;
        let active = session.as_ref().ok_or(NOT_IN_A_ROOM)?;
        let pass = Pass::new(name, active)?;
        Ok(Self {
            endpoint: active.endpoint().clone(),
            pass,
            generation: *service.generation.borrow(),
            hosting: matches!(active, Session::Host(_)),
        })
    }

    async fn send(self, target: Target) -> Result<Option<String>, String> {
        let peer = target.connect(&self.endpoint).await?;
        let response = timeout(Duration::from_secs(40), self.pass.exchange(peer)).await;
        match response {
            Ok(Ok(true)) => Ok((!self.hosting).then_some(self.pass.invite)),
            Ok(Ok(false)) => Err(REFUSED.into()),
            _ => Err(UNREACHABLE.into()),
        }
    }
}

impl Pass {
    fn new(name: &str, active: &Session) -> Result<Self, String> {
        let invite = match active {
            Session::Host(host) => host.device_invite().unwrap_or_else(|_| host.pass()),
            _ => active.device_invite()?,
        };
        Ok(Self {
            name: clean_name(name),
            invite,
        })
    }

    async fn exchange(&self, mut peer: Verified) -> Result<bool, String> {
        write_frame(&mut peer.stream.send, self).await?;
        let answer = read_frame(&mut peer.stream.recv).await?;
        peer.stream.connection.close(0u32.into(), b"done");
        Ok(answer)
    }

    fn invite(&self, sender: PublicKey, address: SocketAddr) -> Option<RoomInvite> {
        if self.invite.len() > 256 || !is_clean_name(&self.name) {
            return None;
        }
        let mut invite = self.parse(sender)?;
        if invite.addr.id == sender {
            invite.addr = invite.addr.with_ip_addr(address);
        }
        Some(invite)
    }

    fn parse(&self, id: PublicKey) -> Option<RoomInvite> {
        if PublicKey::from_z32(&self.invite).is_ok_and(|key| key.to_z32() == self.invite) {
            return Some(RoomInvite {
                addr: EndpointAddr::new(id),
                ticket: self.invite.clone(),
            });
        }
        parse_invite(&self.invite).ok()
    }

    async fn read(mut peer: Verified, endpoint: Endpoint) -> Option<Accepted> {
        let frame = read_frame(&mut peer.stream.recv);
        let pass: Self = timeout(Duration::from_secs(5), frame).await.ok()?.ok()?;
        let invite = pass.invite(peer.stream.connection.remote_id(), peer.address)?;
        Some(Accepted {
            _endpoint: Some(endpoint),
            stream: peer.stream,
            name: pass.name,
            invite,
        })
    }
}

async fn wait_for_qr(endpoint: &Endpoint, events: Events) -> Result<Accepted, String> {
    events.send(Event::Unavailable).map_err(|_| SUPERSEDED)?;
    timeout(super::Timing::default().online, endpoint.online())
        .await
        .map_err(|_| "Connect this TV to your network and try again.")?;
    pending().await
}

pub(super) async fn receive(
    app: AppHandle,
    events: Events,
    qr: &Endpoint,
) -> Result<Accepted, String> {
    match Offer::start(app, Kind::Tv, events.clone()).await {
        Ok(offer) => listen(offer).await,
        Err(_) => wait_for_qr(qr, events).await,
    }
}

async fn listen(offer: Offer) -> Result<Accepted, String> {
    loop {
        let peer = offer.accept().await?;
        if let Some(accepted) = Pass::read(peer, offer.endpoint.clone()).await {
            return Ok(accepted);
        }
    }
}

#[tauri::command]
pub async fn room_tv_nearby(
    service: State<'_, RoomService>,
    nearby: State<'_, Nearby>,
    session: String,
    peer: String,
    name: String,
) -> Result<Option<String>, String> {
    let target = nearby.target(&session, &peer, Kind::Tv)?;
    let sender = Sender::new(&service, &name).await?;
    let generation = sender.generation;
    tokio::select! {
        result = sender.send(target) => result,
        _ = service.superseded(generation) => Err(SUPERSEDED.into()),
    }
}

#[cfg(test)]
mod tests;
