use std::sync::Arc;

use iroh::{endpoint::presets, Endpoint, RelayMode};
use serde::Serialize;
use tauri::{ipc::Channel, State};
use tokio::sync::{watch, Mutex, OnceCell};

pub mod friends;
mod guest;
mod host;
mod identity;
mod invite;
mod linked;
mod protocol;
mod social;
mod transport;

pub use invite::{new_ticket, parse_invite};
pub use protocol::{clean_name, is_playhead, validate_media, RoomMedia};
pub(crate) use protocol::{is_text, read_frame, write_frame};
pub(crate) use transport::Stream;

use crate::devices::{is_profile_id, Devices};
use guest::GuestSession;
use host::HostSession;
use linked::{party, LINKED_ALPN};
use protocol::{EventSink, RoomEvent, RoomOutbound, Timing};
use social::Social;

const NOT_IN_A_ROOM: &str = "You are not in a room.";
const NOT_LINKED: &str = "This device is not linked.";
const HOST_ONLY: &str = "Only the host can do this.";
const SUPERSEDED: &str = "The room was left before it was ready.";

enum Session {
    Host(HostSession),
    Guest(GuestSession),
    Lobby(Endpoint),
}

impl Session {
    fn device_invite(&self) -> Result<String, String> {
        match self {
            Self::Host(host) => host.device_invite(),
            Self::Guest(guest) => guest.device_invite(),
            Self::Lobby(_) => Err(NOT_IN_A_ROOM.into()),
        }
    }

    fn endpoint(&self) -> &Endpoint {
        match self {
            Self::Host(host) => host.endpoint(),
            Self::Guest(guest) => guest.endpoint(),
            Self::Lobby(endpoint) => endpoint,
        }
    }

    async fn close(self) {
        match self {
            Self::Host(host) => host.close().await,
            Self::Guest(guest) => guest.close().await,
            Self::Lobby(endpoint) => endpoint.close().await,
        }
    }
}

pub struct RoomService {
    generation: watch::Sender<u64>,
    session: Mutex<Option<Session>>,
    social: OnceCell<Arc<Social>>,
}

impl RoomService {
    pub fn new() -> Self {
        Self {
            generation: watch::Sender::new(0),
            session: Mutex::new(None),
            social: OnceCell::new(),
        }
    }

    pub async fn shutdown(&self) {
        self.replace().await;
    }

    fn next_generation(&self) -> u64 {
        let mut generation = 0;
        self.generation.send_modify(|current| {
            *current += 1;
            generation = *current;
        });
        generation
    }

    async fn replace(&self) -> u64 {
        let (generation, previous) = {
            let mut session = self.session.lock().await;
            (self.next_generation(), session.take())
        };
        if let Some(previous) = previous {
            previous.close().await;
        }
        generation
    }

    async fn superseded(&self, generation: u64) {
        let mut current = self.generation.subscribe();
        let _ = current.wait_for(|current| *current != generation).await;
    }

    async fn install(&self, generation: u64, session: Session) -> Result<(), String> {
        let mut slot = self.session.lock().await;
        if *self.generation.borrow() == generation {
            *slot = Some(session);
            return Ok(());
        }
        drop(slot);
        session.close().await;
        Err(SUPERSEDED.into())
    }

    async fn linked_invite(&self, party: String) -> Result<String, String> {
        let sponsor = match &*self.session.lock().await {
            Some(Session::Host(host)) => return host.linked_invite(party),
            Some(Session::Guest(guest)) => guest.sponsor(),
            Some(Session::Lobby(_)) | None => return Err(NOT_IN_A_ROOM.into()),
        };
        sponsor.invite(party).await
    }

    async fn is_hosting(&self, endpoint_id: iroh::PublicKey) -> bool {
        matches!(
            &*self.session.lock().await,
            Some(Session::Host(host)) if host.endpoint().id() == endpoint_id
        )
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomHostResult {
    invite: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomJoinResult {
    self_id: u32,
    host_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    friend_code: Option<String>,
}

fn event_sink(channel: Channel<RoomEvent>) -> EventSink {
    Arc::new(move |event| channel.send(event).is_ok())
}

async fn bind_endpoint(social: Option<&Social>) -> Result<Endpoint, String> {
    let mut builder = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Default)
        .alpns(vec![protocol::ALPN.to_vec(), LINKED_ALPN.to_vec()]);
    if let Some(social) = social {
        builder = builder.secret_key(social.identity.key.clone());
    }
    builder
        .bind()
        .await
        .map_err(|error| format!("The room connection could not be opened: {error}"))
}

async fn bind_online(social: &Social) -> Result<Endpoint, String> {
    let endpoint = bind_endpoint(Some(social)).await?;
    if tokio::time::timeout(Timing::default().online, endpoint.online())
        .await
        .is_err()
    {
        endpoint.close().await;
        return Err("No relay answered. Check your internet connection and try again.".into());
    }
    Ok(endpoint)
}

#[tauri::command]
pub async fn room_host(
    service: State<'_, RoomService>,
    name: String,
    on_event: Channel<RoomEvent>,
) -> Result<RoomHostResult, String> {
    let generation = service.replace().await;
    let session = tokio::select! {
        session = HostSession::start(&name, event_sink(on_event), service.social.get().cloned()) => session?,
        _ = service.superseded(generation) => return Err(SUPERSEDED.into()),
    };
    let invite = session.invite();
    service.install(generation, Session::Host(session)).await?;
    Ok(RoomHostResult { invite })
}

#[tauri::command]
pub async fn room_join(
    service: State<'_, RoomService>,
    invite: String,
    name: String,
    on_event: Channel<RoomEvent>,
) -> Result<RoomJoinResult, String> {
    let parsed = service.check_invite(&invite).await?;
    service.join(parsed, &name, event_sink(on_event)).await
}

impl RoomService {
    async fn check_invite(&self, code: &str) -> Result<invite::RoomInvite, String> {
        let parsed = invite::parse_invite(code)?;
        let host = parsed.addr.id;
        if self.is_hosting(host).await
            || self
                .social
                .get()
                .is_some_and(|social| social.identity.key.public() == host)
        {
            return Err("This is the invite code of your own room.".into());
        }
        Ok(parsed)
    }

    async fn join(
        &self,
        invite: invite::RoomInvite,
        name: &str,
        events: EventSink,
    ) -> Result<RoomJoinResult, String> {
        let generation = self.replace().await;
        let (session, joined) = tokio::select! {
            result = GuestSession::join(invite, name, events, self.social.get().cloned()) => result?,
            _ = self.superseded(generation) => return Err(SUPERSEDED.into()),
        };
        let result = RoomJoinResult::new(&session, joined);
        self.install(generation, Session::Guest(session)).await?;
        Ok(result)
    }
}

impl RoomJoinResult {
    fn new(session: &GuestSession, joined: guest::Joined) -> Self {
        Self {
            friend_code: invite::friend_code(&session.endpoint().addr()).ok(),
            self_id: joined.self_id,
            host_name: joined.host_name,
        }
    }
}

#[tauri::command]
pub async fn room_send(
    service: State<'_, RoomService>,
    message: RoomOutbound,
) -> Result<(), String> {
    match &*service.session.lock().await {
        Some(Session::Host(host)) => host.send(message),
        Some(Session::Guest(guest)) => guest.send(message),
        Some(Session::Lobby(_)) | None => Err(NOT_IN_A_ROOM.into()),
    }
}

#[tauri::command]
pub async fn room_remove(service: State<'_, RoomService>, id: u32) -> Result<(), String> {
    match &*service.session.lock().await {
        Some(Session::Host(host)) => host.remove(id),
        Some(Session::Guest(_)) => Err(HOST_ONLY.into()),
        Some(Session::Lobby(_)) | None => Err(NOT_IN_A_ROOM.into()),
    }
}

#[tauri::command]
pub async fn room_lock(service: State<'_, RoomService>, locked: bool) -> Result<(), String> {
    match &*service.session.lock().await {
        Some(Session::Host(host)) => {
            host.set_locked(locked);
            Ok(())
        }
        Some(Session::Guest(_)) => Err(HOST_ONLY.into()),
        Some(Session::Lobby(_)) | None => Err(NOT_IN_A_ROOM.into()),
    }
}

#[tauri::command]
pub async fn room_pass(
    service: State<'_, RoomService>,
    devices: State<'_, Arc<Devices>>,
    guest: Option<String>,
) -> Result<String, String> {
    let Some(profile) = guest else {
        let session = service.session.lock().await;
        return session.as_ref().ok_or(NOT_IN_A_ROOM)?.device_invite();
    };
    if !is_profile_id(&profile) {
        return Err("The library profile is invalid.".into());
    }
    let group = devices.link().await?.ok_or(NOT_LINKED)?;
    service.linked_invite(party(&group.id, &profile)).await
}

#[tauri::command]
pub async fn room_leave(service: State<'_, RoomService>) -> Result<(), String> {
    service.replace().await;
    Ok(())
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) use tests::loopback_endpoint;
