use std::{
    path::PathBuf,
    sync::{Arc, Mutex as SyncMutex},
    time::{Duration, Instant},
};

use iroh::{Endpoint, PublicKey, SecretKey};
use qrcode::{EcLevel, QrCode};
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, State};
use tokio::sync::{Mutex, Notify, Semaphore};

use crate::{
    profile_sync::{has_file, ProfileLink, WRONG_FILE},
    providers::{set_config, ConfigSummary, ProviderOffer, ProviderState},
    room::parse_invite,
    vpn::{set_file, VpnOffer, VpnState, VpnStatus},
};

mod client;
mod group;
pub mod local;
mod pairing;
mod profile;
mod protocol;
mod server;
mod store;
#[cfg(test)]
mod tests;

use pairing::Pairing;
pub(crate) use profile::is_profile_id;
use profile::ActiveProfile;
use protocol::{Asker, Network, Playback, Reply, Report, Request};
pub use store::Device;
use store::Store;

type Response = (Reply, Option<DeviceEvent>);

pub(crate) const PAIRING_TIME: Duration = Duration::from_secs(300);
const MAX_CONNECTIONS: usize = 16;
const MAX_STRANGERS: usize = 4;
const NOT_LINKED: &str = "This device is not linked.";
const FILE_LINKED: &str = "Disconnect the profile file before linking devices.";
const EXPIRED: &str = "This code has expired. Show a new QR code and try again.";
const UNLINKED: &str = "This device was removed there. Remove it here and link again.";
const UNKNOWN: &str =
    "That device does not know this one yet. Open StreamsPlease on your other devices, or link the two directly.";
const REMOVED: &str = "This device was removed from your linked devices. Link it again to sync.";
const UNEXPECTED: &str = "That device sent an unexpected answer.";

type EventSink = Box<dyn Fn(DeviceEvent) + Send + Sync>;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DeviceEvent {
    Linked,
    PairingFailed {
        error: String,
    },
    Changed,
    Grouped,
    Removed,
    Playing {
        device: String,
        #[serde(flatten)]
        report: Report,
    },
    Pause(Asker),
    JoinAsked {
        device: String,
        #[serde(flatten)]
        asker: Asker,
    },
    JoinAnswered {
        device: String,
        invite: Option<String>,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePairing {
    code: String,
    modules: String,
    expires_in: u64,
}

#[derive(Default)]
struct Links {
    loaded: bool,
    key: Option<SecretKey>,
    store: Option<Arc<Store>>,
    endpoint: Option<Endpoint>,
    pairing: Option<Pairing>,
}

impl Links {
    fn key(&mut self, store: Option<&Store>) -> SecretKey {
        match store {
            Some(store) => store.key.clone(),
            None => self.key.get_or_insert_with(SecretKey::generate).clone(),
        }
    }

    async fn close(&mut self) {
        self.pairing = None;
        if let Some(endpoint) = self.endpoint.take() {
            endpoint.close().await;
        }
    }
}

pub struct Devices {
    directory: PathBuf,
    providers: Arc<ProviderState>,
    vpn: Arc<VpnState>,
    network: Network,
    links: Mutex<Links>,
    events: SyncMutex<Option<EventSink>>,
    strangers: Semaphore,
    closing: Notify,
    reported: SyncMutex<Option<(Report, Instant)>>,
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
    pub fn new(directory: PathBuf, providers: Arc<ProviderState>, vpn: Arc<VpnState>) -> Self {
        Self {
            directory,
            providers,
            vpn,
            network: Network::default(),
            links: Mutex::default(),
            events: SyncMutex::default(),
            strangers: Semaphore::new(MAX_STRANGERS),
            closing: Notify::new(),
            reported: SyncMutex::default(),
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
        let key = links.key(store);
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

    pub(crate) async fn known_keys(&self) -> Result<Vec<PublicKey>, String> {
        let mut links = self.links.lock().await;
        let store = self.load(&mut links).await?;
        let own = links.key(store.as_deref()).public();
        let linked = store.iter().flat_map(|store| store.devices());
        let linked = linked.filter_map(|device| PublicKey::from_z32(&device.id).ok());
        Ok(std::iter::once(own).chain(linked).collect())
    }

    async fn store(&self, id: &str) -> Result<Arc<Store>, String> {
        self.load(&mut *self.links.lock().await)
            .await?
            .filter(|store| store.profile == id)
            .ok_or_else(|| WRONG_FILE.into())
    }

    async fn remove(&self, id: String) -> Result<Option<ProfileLink>, String> {
        let mut links = self.links.lock().await;
        let store = self.load(&mut links).await?.ok_or(NOT_LINKED)?;
        if store.devices().iter().all(|device| device.id == id) {
            self.clear(&mut links).await?;
            return Ok(None);
        }
        self.network.forget(&id);
        blocking(move || {
            store.remove(&id)?;
            Ok(Some(link(&store)))
        })
        .await
    }

    pub async fn disconnect(&self) -> Result<(), String> {
        self.clear(&mut *self.links.lock().await).await
    }

    async fn clear(&self, links: &mut Links) -> Result<(), String> {
        links.close().await;
        self.network.clear_routes();
        let directory = self.directory.clone();
        blocking(move || Store::delete(&directory)).await?;
        links.store = None;
        links.key = None;
        links.loaded = true;
        Ok(())
    }

    pub async fn shutdown(&self) {
        self.closing.notify_one();
        self.links.lock().await.close().await;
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
    on_nearby: crate::nearby::Events,
) -> Result<DevicePairing, String> {
    if has_file(&app).await? {
        return Err(FILE_LINKED.into());
    }
    let code = devices.pair(&device_name(&app).await, initial).await?;
    devices.advertise(app, on_nearby, &code).await?;
    draw(code)
}

#[tauri::command]
pub async fn device_pair_renew(
    devices: State<'_, Arc<Devices>>,
    nearby: State<'_, crate::nearby::Nearby>,
    initial: String,
) -> Result<DevicePairing, String> {
    let pairing = draw(devices.renew(initial).await?)?;
    nearby.extend();
    Ok(pairing)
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
pub async fn device_group(
    devices: State<'_, Arc<Devices>>,
    device: String,
) -> Result<Option<ProfileLink>, String> {
    devices.group(&device).await
}

#[tauri::command]
pub async fn device_playing(
    devices: State<'_, Arc<Devices>>,
    device: String,
    playback: Option<Playback>,
    profile: Option<ActiveProfile>,
) -> Result<Report, String> {
    devices.tell(&device, Report { playback, profile }).await
}

#[tauri::command]
pub async fn device_pause(
    devices: State<'_, Arc<Devices>>,
    device: String,
    profile: Option<ActiveProfile>,
) -> Result<(), String> {
    let asker = Asker { profile }.checked()?;
    devices.request(&device, Request::Pause(asker)).await
}

#[tauri::command]
pub async fn device_join(
    devices: State<'_, Arc<Devices>>,
    device: String,
    profile: Option<ActiveProfile>,
) -> Result<(), String> {
    let asker = Asker { profile }.checked()?;
    devices.request(&device, Request::Join(asker)).await
}

#[tauri::command]
pub async fn device_answer(
    devices: State<'_, Arc<Devices>>,
    device: String,
    invite: Option<String>,
) -> Result<(), String> {
    if let Some(invite) = &invite {
        parse_invite(invite)?;
    }
    devices.request(&device, Request::Answer { invite }).await
}

#[tauri::command]
pub async fn device_provider_offer(
    devices: State<'_, Arc<Devices>>,
    device: String,
) -> Result<Option<ProviderOffer>, String> {
    devices.provider_offer(&device).await
}

#[tauri::command]
pub async fn device_provider_copy(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    device: String,
) -> Result<Option<ConfigSummary>, String> {
    let shared = devices.provider_copy(&device).await?;
    set_config(&app, devices.providers.clone(), shared).await
}

#[tauri::command]
pub async fn device_vpn_offer(
    devices: State<'_, Arc<Devices>>,
    device: String,
) -> Result<Option<VpnOffer>, String> {
    devices.vpn_offer(&device).await
}

#[tauri::command]
pub async fn device_vpn_copy(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    device: String,
) -> Result<VpnStatus, String> {
    let file = devices.vpn_copy(&device).await?;
    set_file(&app, file).await
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn device_scan(app: AppHandle) -> Result<Option<String>, String> {
    tauri_plugin_streamsplease_mobile::send(&app, "scanCode", serde_json::json!({})).await
}
