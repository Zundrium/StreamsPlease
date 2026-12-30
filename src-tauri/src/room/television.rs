use std::time::Duration;

use iroh::{endpoint::Incoming, Endpoint, EndpointAddr, PublicKey};
use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, AppHandle, State};
use tokio::time::timeout;

use super::{
    bind_protocol, event_sink,
    invite::{decode_address, encode_address, new_ticket, parse_invite, RoomInvite},
    protocol::{clean_name, is_clean_name, read_frame, write_frame, EventSink, RoomEvent, Timing},
    transport::{say_farewell, Stream},
    RoomJoinResult, RoomService, NOT_IN_A_ROOM, SUPERSEDED,
};
use crate::devices::{draw, DevicePairing, PAIRING_TIME};
use crate::nearby::Events;

pub mod local;

const ALPN: &[u8] = b"streamsplease/television/1";
const PREFIX: &str = "sptv1:";
const INVALID: &str = "Scan the QR code StreamsPlease shows on your TV.";
const UNREACHABLE: &str = "The TV did not answer. Check the code on the TV and try again.";
const REFUSED: &str =
    "The TV could not join. Check the TV and update the host if the room is full.";
const EXPIRED: &str = "This code expired. Show a new code to try again.";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    ticket: String,
    invite: String,
    name: String,
}

struct Accepted {
    _endpoint: Option<Endpoint>,
    stream: Stream,
    name: String,
    invite: RoomInvite,
}

fn encode(addr: &EndpointAddr, ticket: &str) -> Result<String, String> {
    Ok(format!("{PREFIX}{}#{ticket}", encode_address(addr)?))
}

fn decode(code: &str) -> Result<(EndpointAddr, String), String> {
    let (address, ticket) = code
        .strip_prefix(PREFIX)
        .filter(|_| code.len() <= 256)
        .and_then(|code| code.split_once('#'))
        .ok_or(INVALID)?;
    let ticket_id = PublicKey::from_z32(ticket).map_err(|_| INVALID)?;
    if ticket_id.to_z32() != ticket {
        return Err(INVALID.into());
    }
    Ok((decode_address(address)?, ticket.into()))
}

impl Request {
    fn validate(&self, ticket: &str) -> Option<RoomInvite> {
        if self.ticket != ticket || !is_clean_name(&self.name) {
            return None;
        }
        parse_invite(&self.invite).ok()
    }

    async fn exchange(&self, endpoint: &Endpoint, tv: EndpointAddr) -> Option<bool> {
        let connection = endpoint.connect(tv, ALPN).await.ok()?;
        let mut stream = Stream::open(connection).await?;
        write_frame(&mut stream.send, self).await.ok()?;
        let answer = read_frame(&mut stream.recv).await.ok();
        stream.connection.close(0u32.into(), b"done");
        answer
    }

    async fn send(&self, endpoint: &Endpoint, tv: EndpointAddr) -> Result<(), String> {
        let result = timeout(Duration::from_secs(40), self.exchange(endpoint, tv)).await;
        match result {
            Ok(Some(true)) => Ok(()),
            Ok(Some(false)) => Err(REFUSED.into()),
            _ => Err(UNREACHABLE.into()),
        }
    }
}

impl Accepted {
    async fn read(incoming: Incoming, ticket: &str) -> Option<Self> {
        let connection = incoming.await.ok()?;
        let (send, mut recv) = connection.accept_bi().await.ok()?;
        let request: Request = read_frame(&mut recv).await.ok()?;
        let invite = request.validate(ticket)?;
        Some(Self {
            _endpoint: None,
            stream: Stream::new(connection, send, recv),
            name: request.name,
            invite,
        })
    }

    async fn wait(endpoint: &Endpoint, ticket: &str) -> Result<Self, String> {
        while let Some(incoming) = endpoint.accept().await {
            let read = Self::read(incoming, ticket);
            if let Ok(Some(value)) = timeout(Timing::default().hello, read).await {
                return Ok(value);
            }
        }
        Err(SUPERSEDED.into())
    }

    async fn join(
        self,
        service: &RoomService,
        generation: u64,
        events: EventSink,
    ) -> Result<RoomJoinResult, String> {
        let result = service
            .join_at(generation, self.invite, &self.name, events)
            .await;
        let _ = timeout(Duration::from_secs(2), reply(self.stream, result.is_ok())).await;
        result
    }
}

async fn reply(mut stream: Stream, joined: bool) -> Result<(), String> {
    write_frame(&mut stream.send, &joined).await?;
    say_farewell(
        &stream.connection,
        &mut stream.send,
        Timing::default().farewell,
    )
    .await;
    Ok(())
}

async fn qr(
    endpoint: &Endpoint,
    codes: Channel<Option<DevicePairing>>,
) -> Result<Accepted, String> {
    endpoint.online().await;
    let ticket = new_ticket();
    let code = draw(encode(&endpoint.addr(), &ticket)?)?;
    codes.send(Some(code)).map_err(|_| SUPERSEDED)?;
    Accepted::wait(endpoint, &ticket).await
}

#[tauri::command]
pub async fn room_tv_receive(
    app: AppHandle,
    service: State<'_, RoomService>,
    on_code: Channel<Option<DevicePairing>>,
    on_event: Channel<RoomEvent>,
    on_nearby: Events,
) -> Result<RoomJoinResult, String> {
    let generation = service.replace().await;
    let events = event_sink(on_event);
    tokio::select! {
        result = receive(app, &service, generation, on_code, on_nearby, events) => result,
        _ = service.superseded(generation) => Err(SUPERSEDED.into()),
    }
}

async fn receive(
    app: AppHandle,
    service: &RoomService,
    generation: u64,
    codes: Channel<Option<DevicePairing>>,
    nearby: Events,
    events: EventSink,
) -> Result<RoomJoinResult, String> {
    let endpoint = bind_protocol(None, ALPN).await?;
    let accepted = offer(app, &endpoint, codes, nearby).await?;
    let joined = accepted.join(service, generation, events).await;
    endpoint.close().await;
    joined
}

async fn offer(
    app: AppHandle,
    endpoint: &Endpoint,
    codes: Channel<Option<DevicePairing>>,
    nearby: Events,
) -> Result<Accepted, String> {
    let accepted = tokio::select! {
        result = qr(endpoint, codes.clone()) => result?,
        result = local::receive(app, nearby, endpoint) => result?,
        _ = tokio::time::sleep(PAIRING_TIME) => return Err(EXPIRED.into()),
    };
    codes.send(None).map_err(|_| SUPERSEDED)?;
    Ok(accepted)
}

async fn tv_pass(service: &RoomService) -> Result<(Endpoint, String, u64), String> {
    let session = service.session.lock().await;
    let active = session.as_ref().ok_or(NOT_IN_A_ROOM)?;
    let generation = *service.generation.borrow();
    Ok((
        active.endpoint().clone(),
        active.device_invite()?,
        generation,
    ))
}

async fn send_to_tv(service: &RoomService, code: &str, name: &str) -> Result<String, String> {
    let (tv, ticket) = decode(code)?;
    let (endpoint, invite, generation) = tv_pass(service).await?;
    let request = Request {
        ticket,
        invite,
        name: clean_name(name),
    };
    tokio::select! {
        result = request.send(&endpoint, tv) => result?,
        _ = service.superseded(generation) => return Err(SUPERSEDED.into()),
    };
    Ok(request.invite)
}

#[tauri::command]
pub async fn room_tv_send(
    service: State<'_, RoomService>,
    code: String,
    name: String,
) -> Result<String, String> {
    send_to_tv(&service, &code, &name).await
}

#[cfg(test)]
mod tests;
