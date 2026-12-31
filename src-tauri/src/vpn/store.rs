use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use serde::{Deserialize, Serialize};

use super::{
    config::{TunnelConfig, VpnFile},
    proxy::Gateway,
};
use crate::{library_file::clean_file_name, protected};

const DAMAGED: &str =
    "The saved VPN configuration cannot be read. Torrents stay blocked until you add it again or remove it.";
const MISSING: &str = "Add a VPN configuration first.";

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    file: VpnFile,
    enabled: bool,
}

#[derive(Clone, Default)]
enum Saved {
    #[default]
    Missing,
    Damaged,
    Ready(Stored),
}

#[derive(Clone, PartialEq)]
enum Plan {
    Undecided,
    Direct,
    Blocked,
    Tunnel(VpnFile),
}

struct Running {
    plan: Plan,
    gateway: Option<Arc<Gateway>>,
    failure: Option<String>,
}

pub(crate) struct VpnState {
    path: PathBuf,
    saved: Mutex<Saved>,
    running: Mutex<Running>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Connection {
    Off,
    Connecting,
    Connected,
    Blocked,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnStatus {
    name: Option<String>,
    server: Option<String>,
    enabled: bool,
    connection: Connection,
    error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct VpnOffer {
    name: String,
    server: String,
}

impl VpnOffer {
    fn new(file: &VpnFile) -> Option<Self> {
        let server = file.tunnel().ok()?.server.host;
        let name = file.name.clone();
        Some(Self { name, server })
    }

    pub(crate) fn is_valid(&self) -> bool {
        let clean = |text: &str| !text.is_empty() && clean_file_name(text, "") == text;
        clean(&self.name) && self.server.len() <= 253 && !self.server.contains(char::is_control)
    }
}

impl Saved {
    fn load(path: &Path) -> Self {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::NotFound => return Self::Missing,
            Err(_) => return Self::Damaged,
        };
        let plain = protected::protect(&bytes, false).unwrap_or_default();
        match serde_json::from_slice::<Stored>(&plain) {
            Ok(stored) if stored.file.is_valid() => Self::Ready(stored),
            _ => Self::Damaged,
        }
    }

    fn plan(&self) -> Plan {
        match self {
            Self::Damaged => Plan::Blocked,
            Self::Ready(stored) if stored.enabled => Plan::Tunnel(stored.file.clone()),
            _ => Plan::Direct,
        }
    }

    fn stored(&self) -> Option<&Stored> {
        match self {
            Self::Ready(stored) => Some(stored),
            _ => None,
        }
    }
}

impl Plan {
    fn tunnel(&self) -> Result<Option<TunnelConfig>, String> {
        match self {
            Self::Tunnel(file) => file.tunnel().map(Some),
            _ => Ok(None),
        }
    }
}

impl Running {
    fn new(plan: Plan, gateway: Option<Arc<Gateway>>) -> Self {
        Self {
            plan,
            gateway,
            failure: None,
        }
    }

    fn connection(&self) -> Connection {
        let tunnel = self.gateway.as_ref().map(|gateway| gateway.tunnel());
        match tunnel {
            _ if self.failure.is_some() => Connection::Blocked,
            None if self.plan == Plan::Undecided => Connection::Connecting,
            None => Connection::Off,
            Some(None) => Connection::Blocked,
            Some(Some(tunnel)) if tunnel.is_connected() => Connection::Connected,
            Some(Some(_)) => Connection::Connecting,
        }
    }

    fn problem(&self) -> Option<String> {
        let tunnel = self.gateway.as_ref().and_then(|gateway| gateway.tunnel());
        let failure = self.failure.clone();
        failure.or_else(|| tunnel.and_then(|tunnel| tunnel.problem()))
    }
}

impl VpnState {
    pub(crate) fn load(path: PathBuf) -> Self {
        let saved = Mutex::new(Saved::load(&path));
        Self {
            path,
            saved,
            running: Mutex::new(Running::new(Plan::Undecided, None)),
        }
    }

    fn saved(&self) -> MutexGuard<'_, Saved> {
        self.saved.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn running(&self) -> MutexGuard<'_, Running> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn is_outdated(&self) -> bool {
        let wanted = self.saved().plan();
        let running = self.running();
        running.plan != wanted || running.failure.is_some()
    }

    pub(crate) fn halt(&self) {
        let previous = std::mem::replace(&mut *self.running(), Running::new(Plan::Undecided, None));
        if let Some(gateway) = previous.gateway {
            gateway.stop();
        }
    }

    pub(crate) fn fail(&self, error: String) {
        self.halt();
        self.running().failure = Some(error);
    }

    pub(crate) async fn start(&self) -> Result<Option<String>, String> {
        let plan = self.saved().plan();
        let gateway = match plan {
            Plan::Direct => None,
            _ => Some(Gateway::start(plan.tunnel()?).await?),
        };
        let proxy = gateway.as_ref().map(|gateway| gateway.url("socks5"));
        *self.running() = Running::new(plan, gateway);
        Ok(proxy)
    }

    pub(super) fn status(&self) -> VpnStatus {
        let saved = self.saved().clone();
        let stored = saved.stored();
        let offer = stored.and_then(|stored| VpnOffer::new(&stored.file));
        let running = self.running();
        let damaged = matches!(saved, Saved::Damaged).then(|| DAMAGED.to_string());
        VpnStatus {
            name: offer.as_ref().map(|offer| offer.name.clone()),
            server: offer.map(|offer| offer.server),
            enabled: stored.is_some_and(|stored| stored.enabled),
            connection: running.connection(),
            error: damaged.or_else(|| running.problem()),
        }
    }

    pub(crate) fn shared(&self) -> Option<(VpnOffer, VpnFile)> {
        let saved = self.saved();
        let file = &saved.stored()?.file;
        Some((VpnOffer::new(file)?, file.clone()))
    }

    pub(crate) fn set(&self, file: VpnFile) -> Result<VpnStatus, String> {
        file.tunnel()?;
        let enabled = true;
        self.save(Stored { file, enabled })
    }

    pub(super) fn enable(&self, enabled: bool) -> Result<VpnStatus, String> {
        let stored = self.saved().stored().cloned();
        let file = stored.ok_or(MISSING)?.file;
        self.save(Stored { file, enabled })
    }

    fn save(&self, stored: Stored) -> Result<VpnStatus, String> {
        let bytes = serde_json::to_vec(&stored).map_err(|error| error.to_string())?;
        if let Some(directory) = self.path.parent() {
            std::fs::create_dir_all(directory)
                .map_err(|error| format!("Cannot open app data: {error}"))?;
        }
        protected::save(&self.path, &bytes, false)?;
        *self.saved() = Saved::Ready(stored);
        Ok(self.status())
    }

    pub(crate) fn remove(&self) -> Result<VpnStatus, String> {
        match std::fs::remove_file(&self.path) {
            Err(error) if error.kind() != ErrorKind::NotFound => {
                return Err(format!("Cannot remove the VPN configuration: {error}"));
            }
            _ => *self.saved() = Saved::Missing,
        }
        Ok(self.status())
    }
}
