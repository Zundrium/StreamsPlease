use std::{path::PathBuf, sync::Arc};

use iroh::{Endpoint, PublicKey};

use serde::Deserialize;
use tauri::{ipc::Channel, AppHandle, Manager, State};

use super::{
    bind_online,
    host::{listen_social, HostSession},
    identity::{Identity, Profile},
    invite::{friend_code, parse_friend},
    social::{Answer, EventSink, FriendStatus, Request, Series, Social, SocialEvent, Watching},
    RoomService, Session, HOST_ONLY, SUPERSEDED,
};

const OFFLINE: &str = "Go online in Friends or open a room first.";

impl RoomService {
    fn social(&self) -> Result<&Arc<Social>, String> {
        self.social
            .get()
            .ok_or_else(|| "Your local friends profile is unavailable.".into())
    }
}

#[tauri::command]
pub async fn social_profile(
    app: AppHandle,
    service: State<'_, RoomService>,
    name: String,
    on_event: Channel<SocialEvent>,
) -> Result<Profile, String> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    let events: EventSink = Arc::new(move |event| on_event.send(event).is_ok());
    service.subscribe(directory, &name, events).await
}

impl RoomService {
    async fn subscribe(
        &self,
        directory: PathBuf,
        name: &str,
        events: EventSink,
    ) -> Result<Profile, String> {
        let load = || load_social(directory, name, events.clone());
        let social = self.social.get_or_try_init(load).await?;
        social.subscribe(events).await;
        social.update(name, None).await?;
        Ok(social.identity.profile().await)
    }
}

async fn load_social(
    directory: PathBuf,
    name: &str,
    events: EventSink,
) -> Result<Arc<Social>, String> {
    let identity = tokio::task::spawn_blocking(move || Identity::load(&directory))
        .await
        .map_err(|_| "Could not open your friends profile.")??;
    Ok(Arc::new(Social::new(identity, name, events)))
}

#[tauri::command]
pub async fn social_update(
    service: State<'_, RoomService>,
    name: String,
    watching: Option<Watching>,
) -> Result<(), String> {
    service.social()?.update(&name, watching).await
}

#[tauri::command]
pub async fn social_online(service: State<'_, RoomService>) -> Result<String, String> {
    let social = service.social()?.clone();
    let generation = {
        let session = service.session.lock().await;
        if let Some(session) = session.as_ref() {
            return friend_code(&session.endpoint().addr());
        }
        service.next_generation()
    };
    service.open_lobby(generation, social).await
}

impl RoomService {
    async fn open_lobby(&self, generation: u64, social: Arc<Social>) -> Result<String, String> {
        let endpoint = tokio::select! {
            result = bind_online(&social) => result?,
            _ = self.superseded(generation) => return Err(SUPERSEDED.into()),
        };
        let code = friend_code(&endpoint.addr())?;
        listen_social(endpoint.clone(), social);
        self.install(generation, Session::Lobby(endpoint)).await?;
        Ok(code)
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Add {},
    Status {},
    Invite { watching: Option<Watching> },
    Sync { series: Series },
}

#[tauri::command]
pub async fn social_contact(
    service: State<'_, RoomService>,
    code: String,
    action: Action,
) -> Result<Option<FriendStatus>, String> {
    let social = service.social()?;
    let address = parse_friend(code.trim())?;
    action.check_invitation(social, address.id).await?;
    let (endpoint, request, host) = service.prepare_contact(action, address.id).await?;
    social.contact(&endpoint, address, request, host).await
}

impl RoomService {
    async fn prepare_contact(
        &self,
        action: Action,
        peer: PublicKey,
    ) -> Result<(Endpoint, Request, Option<HostSession>), String> {
        let session = self.session.lock().await;
        let active = session.as_ref().ok_or(OFFLINE)?;
        let (request, host) = action.request(active, peer)?;
        Ok((active.endpoint().clone(), request, host))
    }
}

impl Action {
    async fn check_invitation(&self, social: &Social, peer: PublicKey) -> Result<(), String> {
        if let Self::Invite { watching } = self {
            if let Some(watching) = watching {
                watching.validate()?;
            }
            if !social.identity.knows(peer).await {
                return Err("Add this person as a friend first.".into());
            }
        }
        Ok(())
    }

    fn request(
        self,
        session: &Session,
        peer: PublicKey,
    ) -> Result<(Request, Option<HostSession>), String> {
        Ok(match self {
            Self::Add {} => (Request::Add {}, None),
            Self::Status {} => (Request::Status {}, None),
            Self::Sync { series } => (Request::Sync { series }, None),
            Self::Invite { watching } => {
                let host = session.inviting_host(peer)?;
                (Request::Invite { watching }, Some(host))
            }
        })
    }
}

impl Session {
    fn inviting_host(&self, peer: PublicKey) -> Result<HostSession, String> {
        let Self::Host(host) = self else {
            return Err(HOST_ONLY.into());
        };
        host.can_invite(peer)?;
        Ok(host.clone())
    }
}

#[tauri::command]
pub async fn social_answer(
    service: State<'_, RoomService>,
    id: String,
    accepted: bool,
) -> Result<Answer, String> {
    service.social()?.answer(&id, accepted).await
}

#[tauri::command]
pub async fn social_remove(service: State<'_, RoomService>, code: String) -> Result<(), String> {
    let id = parse_friend(&code)?.id;
    service.social()?.remove(id).await?;
    if let Some(Session::Host(host)) = service.session.lock().await.as_ref() {
        host.revoke(id);
    }
    Ok(())
}
