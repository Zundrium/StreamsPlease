use std::{
    collections::BTreeMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
};

use iroh::{Endpoint, EndpointAddr, PublicKey};
use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, AppHandle, State};
use tokio::{sync::watch, time::timeout};

use crate::devices::PAIRING_TIME;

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
const MISSING: &str = "That device is no longer available. Open its pairing screen and try again.";
const MAX_RESULTS: usize = 32;

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Profile,
    Tv,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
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
}

struct Search {
    session: String,
    kind: Kind,
    events: Events,
    devices: Mutex<BTreeMap<String, (Device, EndpointAddr)>>,
    stopped: watch::Sender<bool>,
}

pub(crate) struct Target {
    search: Arc<Search>,
    address: EndpointAddr,
    name: String,
    confirmation: Confirmation,
}

impl Platform {
    fn local(kind: Kind) -> Self {
        match kind {
            Kind::Tv => Self::Tv,
            Kind::Profile if cfg!(target_os = "android") => Self::Phone,
            Kind::Profile => Self::Pc,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Tv => "Android TV",
            Self::Phone => "Android phone",
            Self::Pc => "Windows PC",
        }
    }

    fn instance(self, key: PublicKey) -> String {
        let prefix = match self {
            Self::Tv => "tv",
            Self::Phone => "phone",
            Self::Pc => "pc",
        };
        format!("{prefix}-{}", key.to_z32())
    }

    fn device(self, key: PublicKey) -> Device {
        let suffix = key.to_z32()[..4].to_ascii_uppercase();
        Device {
            id: self.instance(key),
            name: format!("{} · {suffix}", self.label()),
        }
    }
}

fn parse(instance: &str, kind: Kind) -> Option<(Device, PublicKey)> {
    let (platform, key) = instance.split_once('-')?;
    let platform = match (kind, platform) {
        (Kind::Profile, "phone") => Platform::Phone,
        (Kind::Profile, "pc") => Platform::Pc,
        (Kind::Tv, "tv") => Platform::Tv,
        _ => return None,
    };
    let id = PublicKey::from_z32(key).ok()?;
    (key == id.to_z32()).then(|| (platform.device(id), id))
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
    fn new(session: String, kind: Kind, events: Events) -> Arc<Self> {
        Arc::new(Self {
            session,
            kind,
            events,
            devices: Mutex::default(),
            stopped: watch::Sender::new(false),
        })
    }

    fn update(&self, change: Change) -> Result<(), String> {
        let Some((device, id)) = parse(&change.instance, self.kind) else {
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

    async fn listen(&self, app: AppHandle) -> Result<(), String> {
        tokio::select! {
            _ = self.cancelled() => Ok(()),
            result = timeout(PAIRING_TIME, self.run(app)) => result.unwrap_or(Err(MISSING.into())),
        }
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

    pub(crate) fn target(&self, session: &str, peer: &str, kind: Kind) -> Result<Target, String> {
        let current = self.search.lock().map_err(|_| UNAVAILABLE)?.clone();
        let search = current
            .filter(|s| s.session == session && s.kind == kind)
            .ok_or(MISSING)?;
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
    kind: Kind,
    session: String,
    on_event: Events,
) -> Result<(), String> {
    let search = Search::new(session, kind, on_event);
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
