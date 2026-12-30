use std::{
    collections::BTreeMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
};

use iroh::{Endpoint, EndpointAddr, PublicKey};
use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, AppHandle, State};
use tokio::{
    sync::watch,
    time::{sleep_until, Instant},
};

use crate::devices::{Devices, PAIRING_TIME};

#[cfg(target_os = "android")]
#[path = "android.rs"]
mod discovery;
#[cfg(not(target_os = "android"))]
#[path = "desktop.rs"]
mod discovery;
mod matching;
#[cfg(test)]
mod tests;

pub(crate) use matching::{bind, direct_address, Confirmation, Offer, Verified};

const UNAVAILABLE: &str = "Nearby discovery is unavailable. Check your network or use a QR code.";
const CANCELLED: &str = "Nearby pairing was cancelled.";
const MISSING: &str =
    "That device did not answer. If you both chose each other, choose on one device only.";
const TAG_CONTEXT: &str = "StreamsPlease 2026 nearby device tag";
const MAX_RESULTS: usize = 32;

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Platform {
    Tv,
    Phone,
    Pc,
}

#[derive(Clone, Serialize, PartialEq)]
pub struct Device {
    id: String,
    name: String,
    platform: Platform,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Visible {
        name: String,
    },
    Unavailable,
    Devices {
        devices: Vec<Device>,
    },
    Compare {
        request: String,
        digits: String,
        name: String,
    },
    Dismiss {
        request: String,
        matched: bool,
    },
}

pub type Events = Channel<Event>;

#[derive(Default)]
pub struct Nearby {
    search: Mutex<Option<Arc<Search>>>,
    pub(crate) confirmation: Confirmation,
}

#[derive(Deserialize)]
struct Change {
    instance: String,
    #[serde(default)]
    addresses: Vec<IpAddr>,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    tv: bool,
    #[serde(default)]
    tag: String,
}

#[cfg_attr(target_os = "android", derive(Default))]
struct Advert {
    instance: String,
    port: u16,
    tag: String,
}

struct Search {
    session: String,
    events: Events,
    hidden: Vec<PublicKey>,
    devices: Mutex<BTreeMap<String, (Device, EndpointAddr)>>,
    deadline: watch::Sender<Instant>,
    linking: watch::Sender<bool>,
    stopped: watch::Sender<bool>,
}

pub(crate) struct Target {
    search: Arc<Search>,
    address: EndpointAddr,
    name: String,
    confirmation: Confirmation,
}

impl Platform {
    #[cfg(target_os = "android")]
    async fn local(app: &AppHandle) -> Self {
        match crate::runtime::is_television(app.clone()).await {
            Ok(true) => Self::Tv,
            _ => Self::Phone,
        }
    }

    #[cfg(desktop)]
    async fn local(_: &AppHandle) -> Self {
        Self::Pc
    }

    fn label(self) -> &'static str {
        match self {
            Self::Tv => "Android TV",
            Self::Phone => "Android phone",
            Self::Pc => "Windows PC",
        }
    }

    // Version 1.1.0 and older only list phones and computers, so a TV uses the phone prefix.
    fn instance(self, key: PublicKey) -> String {
        let prefix = match self {
            Self::Tv | Self::Phone => "phone",
            Self::Pc => "pc",
        };
        format!("{prefix}-{}", key.to_z32())
    }

    fn device(self, key: PublicKey) -> Device {
        let suffix = key.to_z32()[..4].to_ascii_uppercase();
        Device {
            id: self.instance(key),
            name: format!("{} · {suffix}", self.label()),
            platform: self,
        }
    }
}

impl Device {
    fn advert(&self, port: u16, own: PublicKey) -> Advert {
        let instance = self.id.clone();
        let tag = tag(own, &instance);
        Advert {
            instance,
            port,
            tag,
        }
    }
}

fn parse(instance: &str, tv: bool) -> Option<(Device, PublicKey)> {
    let (platform, key) = instance.split_once('-')?;
    let platform = match platform {
        "phone" if tv => Platform::Tv,
        "phone" => Platform::Phone,
        "pc" => Platform::Pc,
        _ => return None,
    };
    let id = PublicKey::from_z32(key).ok()?;
    (key == id.to_z32()).then(|| (platform.device(id), id))
}

// Only a device that already knows the key can recognize the tag.
fn tag(key: PublicKey, instance: &str) -> String {
    let mut hasher = blake3::Hasher::new_derive_key(TAG_CONTEXT);
    hasher.update(key.as_bytes());
    hasher.update(instance.as_bytes());
    hasher.finalize().to_hex()[..32].to_owned()
}

pub(crate) fn private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_private(),
        IpAddr::V6(_) => false,
    }
}

pub(crate) fn port(endpoint: &Endpoint) -> Result<u16, String> {
    endpoint
        .bound_sockets()
        .iter()
        .find(|addr| addr.is_ipv4())
        .map(SocketAddr::port)
        .ok_or_else(|| UNAVAILABLE.to_owned())
}

impl Change {
    fn comes_from(&self, keys: &[PublicKey]) -> bool {
        !self.tag.is_empty() && keys.iter().any(|key| tag(*key, &self.instance) == self.tag)
    }

    fn resolve(self, id: PublicKey) -> Option<EndpointAddr> {
        if self.port < 1024 {
            return None;
        }
        let ips = self.addresses.into_iter().filter(|ip| private(*ip)).take(8);
        let mut addr = EndpointAddr::new(id);
        for ip in ips {
            addr = addr.with_ip_addr(SocketAddr::new(ip, self.port));
        }
        (!addr.addrs.is_empty()).then_some(addr)
    }
}

impl Search {
    fn new(session: String, events: Events, hidden: Vec<PublicKey>) -> Arc<Self> {
        Arc::new(Self {
            session,
            events,
            hidden,
            devices: Mutex::default(),
            deadline: watch::Sender::new(Instant::now() + PAIRING_TIME),
            linking: watch::Sender::new(false),
            stopped: watch::Sender::new(false),
        })
    }

    fn update(&self, change: Change) -> Result<(), String> {
        if change.comes_from(&self.hidden) {
            return Ok(());
        }
        let Some((device, id)) = parse(&change.instance, change.tv) else {
            return Ok(());
        };
        let Some(devices) = self.record(device, change.resolve(id)) else {
            return Ok(());
        };
        self.events
            .send(Event::Devices { devices })
            .map_err(|_| CANCELLED.into())
    }

    fn record(&self, device: Device, addr: Option<EndpointAddr>) -> Option<Vec<Device>> {
        let mut entries = self.devices.lock().ok()?;
        if let Some(addr) = addr {
            if entries.len() >= MAX_RESULTS && !entries.contains_key(&device.id) {
                return None;
            }
            entries.insert(device.id.clone(), (device, addr));
        } else {
            entries.remove(&device.id)?;
        }
        Some(entries.values().map(|(d, _)| d.clone()).collect())
    }

    async fn cancelled(&self) {
        let mut stopped = self.stopped.subscribe();
        let _ = stopped.wait_for(|value| *value).await;
    }

    async fn expired(&self) {
        let mut deadline = self.deadline.subscribe();
        loop {
            let end = *deadline.borrow_and_update();
            tokio::select! {
                _ = sleep_until(end) => return,
                _ = deadline.changed() => (),
            }
        }
    }

    async fn listen(&self, app: AppHandle) -> Result<(), String> {
        tokio::select! {
            _ = self.cancelled() => Ok(()),
            _ = self.expired() => Err(CANCELLED.into()),
            result = self.search(app) => result,
        }
    }

    async fn search(&self, app: AppHandle) -> Result<(), String> {
        let mut linking = self.linking.subscribe();
        tokio::select! {
            _ = linking.wait_for(|value| *value) => (),
            result = self.run(app) => return result,
        }
        std::future::pending().await
    }

    async fn run(&self, app: AppHandle) -> Result<(), String> {
        let mut browser = discovery::Browser::open(app).await?;
        loop {
            self.update(browser.next().await?)?;
        }
    }
}

impl Nearby {
    fn start(&self, search: Arc<Search>) -> Result<(), String> {
        if search.session.is_empty() || search.session.len() > 64 {
            return Err(CANCELLED.into());
        }
        let mut active = self.search.lock().map_err(|_| UNAVAILABLE)?;
        if let Some(old) = active.replace(search) {
            old.stopped.send_replace(true);
        }
        Ok(())
    }

    fn stop(&self, session: &str) {
        if let Ok(mut active) = self.search.lock() {
            if let Some(old) = active.take_if(|entry| entry.session == session) {
                old.stopped.send_replace(true);
            }
        }
    }

    pub(crate) fn extend(&self) {
        if let Ok(active) = self.search.lock() {
            if let Some(search) = active.as_ref() {
                search.deadline.send_replace(Instant::now() + PAIRING_TIME);
            }
        }
    }

    pub(crate) fn target(&self, session: &str, peer: &str) -> Result<Target, String> {
        let current = self.search.lock().map_err(|_| UNAVAILABLE)?.clone();
        let search = current.filter(|s| s.session == session).ok_or(MISSING)?;
        let devices = search.devices.lock().map_err(|_| UNAVAILABLE)?;
        let (device, address) = devices.get(peer).ok_or(MISSING)?;
        Ok(Target {
            address: address.clone(),
            name: device.name.clone(),
            search: search.clone(),
            confirmation: self.confirmation.clone(),
        })
    }
}

#[tauri::command]
pub async fn nearby_browse(
    app: AppHandle,
    nearby: State<'_, Nearby>,
    devices: State<'_, Arc<Devices>>,
    session: String,
    on_event: Events,
) -> Result<(), String> {
    let search = Search::new(session, on_event, devices.known_keys().await?);
    nearby.start(search.clone())?;
    let result = search.listen(app).await;
    nearby.stop(&search.session);
    result
}

#[tauri::command]
pub fn nearby_stop(nearby: State<'_, Nearby>, session: String) {
    nearby.stop(&session);
}

#[tauri::command]
pub fn nearby_confirm(
    nearby: State<'_, Nearby>,
    request: String,
    accept: bool,
) -> Result<(), String> {
    nearby.confirmation.decide(&request, accept)
}
