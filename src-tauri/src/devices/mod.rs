use std::{
    path::PathBuf,
    sync::{Arc, Mutex as SyncMutex},
    time::{Duration, Instant},
};

use iroh::{endpoint::Connection, Endpoint, PublicKey, SecretKey};
use qrcode::{EcLevel, QrCode};
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, State};
use tokio::{
    sync::{Mutex, Notify, Semaphore},
    time::timeout,
};

use crate::{
    profile_sync::{has_file, profile_id, ProfileLink, ProfileRead, WRONG_FILE},
    room::{clean_name, new_ticket},
};

mod protocol;
mod store;
#[cfg(test)]
mod tests;

use protocol::{
    answer, encode_code, parse_code, receive, Network, Playback, Reply, Request, HELLO_TIMEOUT,
};
pub use store::Device;
use store::{Store, FULL, MAX_DEVICES};

const PAIRING_TIME: Duration = Duration::from_secs(300);
const MAX_CONNECTIONS: usize = 16;
const MAX_STRANGERS: usize = 4;
const NOT_LINKED: &str = "This device is not linked.";
const FILE_LINKED: &str = "Disconnect the profile file before linking devices.";
const EXPIRED: &str = "This code has expired. Show a new QR code and try again.";
const UNLINKED: &str = "This device was removed there. Remove it here and link again.";
const UNEXPECTED: &str = "That device sent an unexpected answer.";

type EventSink = Box<dyn Fn(DeviceEvent) + Send + Sync>;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DeviceEvent {
    Linked,
    Changed,
    Playing {
        device: String,
        playback: Option<Playback>,
    },
    Pause,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePairing {
    code: String,
    modules: String,
    expires_in: u64,
}

struct Pairing {
    ticket: String,
    name: String,
    initial: String,
    expires: Instant,
}

#[derive(Default)]
struct Links {
    loaded: bool,
    store: Option<Arc<Store>>,
    endpoint: Option<Endpoint>,
    pairing: Option<Pairing>,
}

impl Links {
    async fn close(&mut self) {
        self.pairing = None;
        if let Some(endpoint) = self.endpoint.take() {
            endpoint.close().await;
        }
    }
}

pub struct Devices {
    directory: PathBuf,
    network: Network,
    links: Mutex<Links>,
    events: SyncMutex<Option<EventSink>>,
    strangers: Semaphore,
    closing: Notify,
    playing: SyncMutex<Option<(Playback, Instant)>>,
}

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|_| "The device operation was interrupted.")?
}

fn link(store: &Store) -> ProfileLink {
    ProfileLink {
        id: store.profile.clone(),
        name: String::new(),
        devices: Some(store.devices()),
    }
}

impl Devices {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            network: Network::default(),
            links: Mutex::default(),
            events: SyncMutex::default(),
            strangers: Semaphore::new(MAX_STRANGERS),
            closing: Notify::new(),
            playing: SyncMutex::default(),
        }
    }

    fn emit(&self, event: DeviceEvent) {
        if let Ok(events) = self.events.lock() {
            if let Some(send) = events.as_ref() {
                send(event);
            }
        }
    }

    async fn load(&self, links: &mut Links) -> Result<Option<Arc<Store>>, String> {
        if !links.loaded {
            let directory = self.directory.clone();
            links.store = blocking(move || Store::load(&directory))
                .await?
                .map(Arc::new);
            links.loaded = true;
        }
        Ok(links.store.clone())
    }

    async fn open(
        self: &Arc<Self>,
        links: &mut Links,
        store: Option<&Store>,
    ) -> Result<Endpoint, String> {
        if let Some(endpoint) = links.endpoint.as_ref().filter(|open| !open.is_closed()) {
            return Ok(endpoint.clone());
        }
        let key = store.map_or_else(SecretKey::generate, |store| store.key.clone());
        let endpoint = self.network.bind(key).await?;
        tokio::spawn(self.clone().listen(endpoint.clone()));
        links.endpoint = Some(endpoint.clone());
        Ok(endpoint)
    }

    async fn subscribe(self: &Arc<Self>, events: EventSink) -> Result<(), String> {
        if let Ok(mut current) = self.events.lock() {
            *current = Some(events);
        }
        let mut links = self.links.lock().await;
        if let Some(store) = self.load(&mut links).await? {
            self.open(&mut links, Some(&store)).await?;
        }
        Ok(())
    }

    pub async fn link(&self) -> Result<Option<ProfileLink>, String> {
        let store = self.load(&mut *self.links.lock().await).await?;
        Ok(store.map(|store| link(&store)))
    }

    async fn store(&self, id: &str) -> Result<Arc<Store>, String> {
        self.load(&mut *self.links.lock().await)
            .await?
            .filter(|store| store.profile == id)
            .ok_or_else(|| WRONG_FILE.into())
    }

    async fn pair(self: &Arc<Self>, name: &str, initial: String) -> Result<String, String> {
        profile_id(&initial)?;
        let ticket = new_ticket();
        let endpoint = {
            let mut links = self.links.lock().await;
            let store = self.load(&mut links).await?;
            if store
                .as_ref()
                .is_some_and(|store| store.devices().len() >= MAX_DEVICES)
            {
                return Err(FULL.into());
            }
            let endpoint = self.open(&mut links, store.as_deref()).await?;
            links.pairing = Some(Pairing {
                ticket: ticket.clone(),
                name: clean_name(name),
                initial,
                expires: Instant::now() + PAIRING_TIME,
            });
            endpoint
        };
        if let Err(error) = self.network.ready(&endpoint).await {
            self.stop_pairing().await;
            return Err(error);
        }
        let code = encode_code(endpoint.id(), &ticket);
        let devices = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(PAIRING_TIME).await;
            devices.expire(&ticket).await;
        });
        Ok(code)
    }

    pub async fn stop_pairing(&self) {
        self.end_pairing(&mut *self.links.lock().await).await;
    }

    async fn expire(&self, ticket: &str) {
        let mut links = self.links.lock().await;
        if links
            .pairing
            .as_ref()
            .is_some_and(|pairing| pairing.ticket == ticket)
        {
            self.end_pairing(&mut links).await;
        }
    }

    async fn end_pairing(&self, links: &mut Links) {
        links.pairing = None;
        if links.store.is_none() {
            links.close().await;
        }
    }

    async fn join(self: &Arc<Self>, code: &str, name: &str) -> Result<ProfileLink, String> {
        let (id, ticket) = parse_code(code)?;
        let mut links = self.links.lock().await;
        if self.load(&mut links).await?.is_some() {
            return Err(
                "This device is already linked. Show its QR code on the new device instead.".into(),
            );
        }
        if links.endpoint.as_ref().is_some_and(|own| own.id() == id) {
            return Err("This is the code of this device. Use it on your other device.".into());
        }
        links.close().await;
        let endpoint = self.open(&mut links, None).await?;
        let request = Request::Pair {
            ticket,
            name: clean_name(name),
        };
        let joining = async {
            self.network.ready(&endpoint).await?;
            let (name, contents) = match self.network.ask(&endpoint, id, &request).await? {
                Reply::Paired { name, contents } => (clean_name(&name), contents),
                Reply::Expired {} => return Err(EXPIRED.into()),
                _ => return Err(UNEXPECTED.into()),
            };
            let (directory, key) = (self.directory.clone(), endpoint.secret_key().clone());
            let device = Device {
                id: id.to_z32(),
                name,
            };
            blocking(move || Store::create(&directory, key, &contents, device)).await
        };
        let result = tokio::select! {
            result = joining => result,
            _ = self.closing.notified() => Err("Linking was cancelled.".into()),
        };
        match result {
            Ok(store) => {
                let linked = link(&store);
                links.store = Some(Arc::new(store));
                Ok(linked)
            }
            Err(error) => {
                links.close().await;
                Err(error)
            }
        }
    }

    async fn remove(&self, id: String) -> Result<Option<ProfileLink>, String> {
        let store = self
            .load(&mut *self.links.lock().await)
            .await?
            .ok_or(NOT_LINKED)?;
        if store.devices().iter().all(|device| device.id == id) {
            self.disconnect().await?;
            return Ok(None);
        }
        blocking(move || {
            store.remove(&id)?;
            Ok(Some(link(&store)))
        })
        .await
    }

    pub async fn disconnect(&self) -> Result<(), String> {
        let mut links = self.links.lock().await;
        links.close().await;
        let directory = self.directory.clone();
        blocking(move || Store::delete(&directory)).await?;
        links.store = None;
        links.loaded = true;
        Ok(())
    }

    pub async fn shutdown(&self) {
        self.closing.notify_one();
        self.links.lock().await.close().await;
    }

    async fn ask(
        self: &Arc<Self>,
        store: &Store,
        device: &str,
        request: &Request,
    ) -> Result<Reply, String> {
        let id = PublicKey::from_z32(device)
            .ok()
            .filter(|id| store.knows(*id))
            .ok_or(NOT_LINKED)?;
        let endpoint = self
            .open(&mut *self.links.lock().await, Some(store))
            .await?;
        self.network.ask(&endpoint, id, request).await
    }

    pub async fn read(
        self: &Arc<Self>,
        id: &str,
        device: Option<&str>,
    ) -> Result<ProfileRead, String> {
        let store = self.store(id).await?;
        let copy = store.clone();
        let own = blocking(move || copy.read()).await?;
        let Some(device) = device else {
            return Ok(own);
        };
        let request = Request::Read {
            known: own.revision.clone(),
        };
        match self.ask(&store, device, &request).await? {
            Reply::Unchanged {} => Ok(own),
            Reply::Profile { contents } if profile_id(&contents)? == id => {
                Ok(ProfileRead::new(contents))
            }
            Reply::Profile { .. } => Err(WRONG_FILE.into()),
            Reply::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    pub async fn write(
        self: &Arc<Self>,
        id: &str,
        device: Option<&str>,
        expected: String,
        contents: String,
    ) -> Result<bool, String> {
        let store = self.store(id).await?;
        let Some(device) = device else {
            return blocking(move || store.write(&expected, &contents)).await;
        };
        match self
            .ask(&store, device, &Request::Write { expected, contents })
            .await?
        {
            Reply::Written { saved } => Ok(saved),
            Reply::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    fn playing(&self) -> Option<Playback> {
        let playing = self.playing.lock().ok()?.clone();
        playing.map(|(playback, reported)| playback.after(reported.elapsed()))
    }

    async fn linked(&self) -> Result<Arc<Store>, String> {
        let store = self.load(&mut *self.links.lock().await).await?;
        store.ok_or_else(|| NOT_LINKED.into())
    }

    async fn tell(
        self: &Arc<Self>,
        device: &str,
        playback: Option<Playback>,
    ) -> Result<Option<Playback>, String> {
        if let Some(playback) = &playback {
            playback.validate()?;
        }
        let store = self.linked().await?;
        if let Ok(mut playing) = self.playing.lock() {
            *playing = playback.clone().map(|playback| (playback, Instant::now()));
        }
        match self
            .ask(&store, device, &Request::Playing { playback })
            .await?
        {
            Reply::Playing { playback } => {
                if let Some(playback) = &playback {
                    playback.validate()?;
                }
                Ok(playback)
            }
            Reply::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    async fn pause(self: &Arc<Self>, device: &str) -> Result<(), String> {
        let store = self.linked().await?;
        match self.ask(&store, device, &Request::Pause {}).await? {
            Reply::Paused {} => Ok(()),
            Reply::Unlinked {} => Err(UNLINKED.into()),
            _ => Err(UNEXPECTED.into()),
        }
    }

    async fn listen(self: Arc<Self>, endpoint: Endpoint) {
        let connections = Arc::new(Semaphore::new(MAX_CONNECTIONS));
        while let Some(incoming) = endpoint.accept().await {
            let Ok(permit) = connections.clone().try_acquire_owned() else {
                incoming.refuse();
                continue;
            };
            let devices = self.clone();
            let key = endpoint.secret_key().clone();
            tokio::spawn(async move {
                let _permit = permit;
                if let Ok(Ok(connection)) = timeout(HELLO_TIMEOUT, incoming).await {
                    let _ = devices.serve(&connection, key).await;
                    connection.close(0u32.into(), b"done");
                }
            });
        }
    }

    async fn serve(&self, connection: &Connection, key: SecretKey) -> Result<(), String> {
        let peer = connection.remote_id();
        let store = self.links.lock().await.store.clone();
        let store = store.filter(|store| store.knows(peer));
        let _permit = match store {
            Some(_) => None,
            None => Some(self.strangers.try_acquire().map_err(|_| NOT_LINKED)?),
        };
        let (send, request) = receive(connection, store.is_some()).await?;
        let store = store.filter(|store| store.knows(peer));
        let (reply, event) = match (request, store) {
            (Request::Pair { ticket, name }, _) => self.admit(peer, key, &ticket, &name).await?,
            (Request::Read { known }, Some(store)) => {
                let own = blocking(move || store.read()).await?;
                let reply = if own.revision == known {
                    Reply::Unchanged {}
                } else {
                    Reply::Profile {
                        contents: own.contents,
                    }
                };
                (reply, None)
            }
            (Request::Write { expected, contents }, Some(store)) => {
                let saved = blocking(move || store.write(&expected, &contents)).await?;
                (
                    Reply::Written { saved },
                    saved.then_some(DeviceEvent::Changed),
                )
            }
            (Request::Playing { playback }, Some(_)) => {
                if let Some(playback) = &playback {
                    playback.validate()?;
                }
                let device = peer.to_z32();
                (
                    Reply::Playing {
                        playback: self.playing(),
                    },
                    Some(DeviceEvent::Playing { device, playback }),
                )
            }
            (Request::Pause {}, Some(_)) => (Reply::Paused {}, Some(DeviceEvent::Pause)),
            (_, None) => (Reply::Unlinked {}, None),
        };
        if let Some(event) = event {
            self.emit(event);
        }
        answer(connection, send, &reply).await;
        Ok(())
    }

    async fn admit(
        &self,
        peer: PublicKey,
        key: SecretKey,
        ticket: &str,
        name: &str,
    ) -> Result<(Reply, Option<DeviceEvent>), String> {
        let mut links = self.links.lock().await;
        let Some(pairing) = links
            .pairing
            .take_if(|pairing| pairing.ticket == ticket)
            .filter(|pairing| pairing.expires > Instant::now())
        else {
            return Ok((Reply::Expired {}, None));
        };
        let device = Device {
            id: peer.to_z32(),
            name: clean_name(name),
        };
        let known = links.store.clone();
        let directory = self.directory.clone();
        let (store, contents) = blocking(move || {
            let store = match known {
                Some(store) => {
                    store.add(device)?;
                    store
                }
                None => Arc::new(Store::create(&directory, key, &pairing.initial, device)?),
            };
            let contents = store.read()?.contents;
            Ok((store, contents))
        })
        .await?;
        links.store = Some(store);
        let reply = Reply::Paired {
            name: pairing.name,
            contents,
        };
        Ok((reply, Some(DeviceEvent::Linked)))
    }
}

fn draw(code: String) -> Result<DevicePairing, String> {
    let qr = QrCode::with_error_correction_level(&code, EcLevel::M)
        .map_err(|_| "The QR code could not be created.")?;
    let modules = qr
        .to_colors()
        .into_iter()
        .map(|color| color.select('1', '0'))
        .collect();
    Ok(DevicePairing {
        code,
        modules,
        expires_in: PAIRING_TIME.as_secs(),
    })
}

#[cfg(target_os = "android")]
async fn device_name(app: &AppHandle) -> String {
    tauri_plugin_streamsplease_mobile::send(app, "deviceName", serde_json::json!({}))
        .await
        .unwrap_or_else(|_| "Android".into())
}

#[cfg(desktop)]
async fn device_name(_: &AppHandle) -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Computer".into())
}

#[tauri::command]
pub async fn device_listen(
    devices: State<'_, Arc<Devices>>,
    on_event: Channel<DeviceEvent>,
) -> Result<(), String> {
    let events = Box::new(move |event| {
        let _ = on_event.send(event);
    });
    devices.subscribe(events).await
}

#[tauri::command]
pub async fn device_pair(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    initial: String,
) -> Result<DevicePairing, String> {
    if has_file(&app).await? {
        return Err(FILE_LINKED.into());
    }
    draw(devices.pair(&device_name(&app).await, initial).await?)
}

#[tauri::command]
pub async fn device_pair_stop(devices: State<'_, Arc<Devices>>) -> Result<(), String> {
    devices.stop_pairing().await;
    Ok(())
}

#[tauri::command]
pub async fn device_link(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    code: String,
) -> Result<ProfileLink, String> {
    if has_file(&app).await? {
        return Err(FILE_LINKED.into());
    }
    devices.join(&code, &device_name(&app).await).await
}

#[tauri::command]
pub async fn device_remove(
    devices: State<'_, Arc<Devices>>,
    device: String,
) -> Result<Option<ProfileLink>, String> {
    devices.remove(device).await
}

#[tauri::command]
pub async fn device_playing(
    devices: State<'_, Arc<Devices>>,
    device: String,
    playback: Option<Playback>,
) -> Result<Option<Playback>, String> {
    devices.tell(&device, playback).await
}

#[tauri::command]
pub async fn device_pause(devices: State<'_, Arc<Devices>>, device: String) -> Result<(), String> {
    devices.pause(&device).await
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn device_scan(app: AppHandle) -> Result<Option<String>, String> {
    tauri_plugin_streamsplease_mobile::send(&app, "scanCode", serde_json::json!({})).await
}
