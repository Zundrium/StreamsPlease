use std::sync::Arc;

use serde::Deserialize;
use tauri::{ipc::Channel, AppHandle, Manager, State};

use super::{
    bind_endpoint,
    host::listen_social,
    identity::{Identity, Profile},
    invite::{friend_code, parse_friend},
    protocol::Timing,
    social::{Answer, FriendStatus, Request, Series, Social, SocialEvent, Watching},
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
    let events = Arc::new(move |event| on_event.send(event).is_ok());
    let social = service
        .social
        .get_or_try_init(|| async {
            let identity = tokio::task::spawn_blocking(move || Identity::load(&directory))
                .await
                .map_err(|_| "Could not open your friends profile.")??;
            Ok::<_, String>(Arc::new(Social::new(identity, &name, events.clone())))
        })
        .await?;
    social.subscribe(events).await;
    social.update(&name, None).await?;
    Ok(social.identity.profile().await)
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
    let bind = async {
        let endpoint = bind_endpoint(Some(&social)).await?;
        if tokio::time::timeout(Timing::default().online, endpoint.online())
            .await
            .is_err()
        {
            endpoint.close().await;
            return Err("No relay answered. Check your internet connection and try again.".into());
        }
        let code = friend_code(&endpoint.addr())?;
        Ok::<_, String>((endpoint, code))
    };
    let (endpoint, code) = tokio::select! {
        result = bind => result?,
        _ = service.superseded(generation) => return Err(SUPERSEDED.into()),
    };
    listen_social(endpoint.clone(), social);
    service
        .install(generation, Session::Lobby(endpoint))
        .await?;
    Ok(code)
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
    if let Action::Invite { watching } = &action {
        if let Some(watching) = watching {
            watching.validate()?;
        }
        if !social.identity.knows(address.id).await {
            return Err("Add this person as a friend first.".into());
        }
    }
    let (endpoint, request, host) = {
        let session = service.session.lock().await;
        let active = session.as_ref().ok_or(OFFLINE)?;
        let (request, host) = match action {
            Action::Add {} => (Request::Add {}, None),
            Action::Status {} => (Request::Status {}, None),
            Action::Sync { series } => (Request::Sync { series }, None),
            Action::Invite { watching } => {
                let Session::Host(host) = active else {
                    return Err(HOST_ONLY.into());
                };
                host.can_invite(address.id)?;
                (Request::Invite { watching }, Some(host.clone()))
            }
        };
        (active.endpoint().clone(), request, host)
    };
    social.contact(&endpoint, address, request, host).await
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
