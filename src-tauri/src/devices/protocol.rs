use std::{collections::HashMap, net::SocketAddr, sync::Mutex, time::Duration};

use iroh::{
    defaults::prod::default_relay_map,
    endpoint::{presets, ConnectOptions, Connection, RecvStream, SendStream},
    Endpoint, EndpointAddr, PublicKey, RelayMode, RelayUrl, SecretKey,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::time::timeout;

use super::{group::Member, profile::ActiveProfile, DeviceEvent};
use crate::{
    profile_sync::profile_id,
    providers::{ConfigFile, ProviderOffer},
    room::{clean_name, is_playhead, validate_media, RoomMedia},
    vpn::{VpnFile, VpnOffer},
};

pub const ALPN: &[u8] = b"streamsplease/devices/10";
const LIST_ALPN: &[u8] = b"streamsplease/devices/9";
const VPN_ALPN: &[u8] = b"streamsplease/devices/8";
const GROUP_ALPN: &[u8] = b"streamsplease/devices/7";
const FILE_ALPN: &[u8] = b"streamsplease/devices/6";
const URL_ALPN: &[u8] = b"streamsplease/devices/5";
const PROFILE_ALPN: &[u8] = b"streamsplease/devices/4";
const LEGACY_ALPN: &[u8] = b"streamsplease/devices/3";
pub const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
pub const TRANSFER_TIMEOUT: Duration = Duration::from_secs(60);
pub const MAX_HELLO_BYTES: usize = MAX_GROUP_BYTES;
pub const MAX_MESSAGE_BYTES: usize = 20_000_000;
const MAX_PROVIDER_BYTES: usize = 8 * 1024;
const MAX_GROUP_BYTES: usize = 16 * 1024;
const MAX_VPN_BYTES: usize = VpnFile::MAX_ENCODED_BYTES + MAX_PROVIDER_BYTES;
const MAX_COPY_BYTES: usize = ConfigFile::MAX_ENCODED_BYTES + MAX_PROVIDER_BYTES;
pub const OUTDATED: &str = "That device needs a newer StreamsPlease version.";
pub const OUTDATED_PAIRING: &str = "Update StreamsPlease on the other device first.";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const CODE_PREFIX: &str = "spdevice1:";
const MAX_CODE_LENGTH: usize = 160;
const UNREACHABLE: &str =
    "Not reachable. Open StreamsPlease on that device, or remove it here if you unlinked it there.";
pub(super) const INTERRUPTED: &str = "The connection to that device was interrupted.";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Playback {
    pub media: RoomMedia,
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    pub speed: f64,
    pub room: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_name: Option<String>,
}

impl Playback {
    pub(super) fn validate_optional(value: &Option<Self>) -> Result<(), String> {
        if let Some(playback) = value {
            playback.validate()?;
        }
        Ok(())
    }

    pub fn validate(&self) -> Result<(), String> {
        validate_media(&self.media)?;
        if self
            .room_name
            .as_ref()
            .is_some_and(|name| clean_name(name) != *name)
        {
            return Err("The room name is invalid.".into());
        }
        if is_playhead(self.position, self.speed) && is_playhead(self.duration, self.speed) {
            Ok(())
        } else {
            Err("The playback position is invalid.".into())
        }
    }

    pub fn after(mut self, elapsed: Duration) -> Self {
        if self.playing {
            let position = self.position + elapsed.as_secs_f64() * self.speed;
            self.position = position.min(self.duration.max(self.position));
        }
        self
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    pub playback: Option<Playback>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<ActiveProfile>,
}

impl Report {
    pub(super) fn validate(&self) -> Result<(), String> {
        Playback::validate_optional(&self.playback)?;
        ActiveProfile::validate_optional(&self.profile)
    }

    pub(super) fn after(self, elapsed: Duration) -> Self {
        Self {
            playback: self.playback.map(|playback| playback.after(elapsed)),
            ..self
        }
    }

    fn for_older(&self, alpn: &[u8]) -> Self {
        let main = ActiveProfile::is_main(&self.profile);
        let named = |data: &Playback| data.room_name.is_some() && alpn != LEGACY_ALPN;
        let mut playback = self.playback.clone().filter(|data| main || named(data));
        if let Some(data) = &mut playback {
            data.room &= main;
            data.room_name = data.room_name.take().filter(|_| alpn != LEGACY_ALPN);
        }
        Self {
            playback,
            profile: None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Asker {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<ActiveProfile>,
}

impl Asker {
    pub(super) fn checked(self) -> Result<Self, String> {
        ActiveProfile::validate_optional(&self.profile)?;
        Ok(self)
    }

    pub(super) fn asked(self, device: String) -> Result<DeviceEvent, String> {
        let asker = self.checked()?;
        Ok(DeviceEvent::JoinAsked { device, asker })
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hello {
    pub ticket: String,
    pub name: String,
    pub profile: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Pair { ticket: String, name: String },
    Connect(Hello),
    Adopt { contents: String },
    Devices { devices: Vec<Member> },
    Read { known: String },
    Write { expected: String, contents: String },
    Playing(Report),
    Pause(Asker),
    Join(Asker),
    Answer { invite: Option<String> },
    ProviderOffer {},
    ProviderUrl {},
    ProviderCopy {},
    VpnOffer {},
    VpnCopy {},
}

impl Request {
    pub(super) fn is_vpn(&self) -> bool {
        matches!(self, Self::VpnOffer {} | Self::VpnCopy {})
    }

    pub(super) fn is_provider(&self) -> bool {
        matches!(
            self,
            Self::ProviderOffer {} | Self::ProviderUrl {} | Self::ProviderCopy {}
        )
    }

    fn needs_profile(&self) -> bool {
        matches!(self, Self::Pause(asker) | Self::Join(asker) if !ActiveProfile::is_main(&asker.profile))
    }

    fn reply_bounds(&self) -> (Duration, usize) {
        match self {
            Self::ProviderOffer {} | Self::VpnOffer {} => (HELLO_TIMEOUT, MAX_PROVIDER_BYTES),
            Self::Devices { .. } => (HELLO_TIMEOUT, MAX_GROUP_BYTES),
            Self::VpnCopy {} => (TRANSFER_TIMEOUT, MAX_VPN_BYTES),
            Self::Connect(_) | Self::Adopt { .. } => (TRANSFER_TIMEOUT, MAX_PROVIDER_BYTES),
            Self::ProviderCopy {} => (TRANSFER_TIMEOUT, MAX_COPY_BYTES),
            _ => (TRANSFER_TIMEOUT, MAX_MESSAGE_BYTES),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Reply {
    Paired {
        name: String,
        contents: String,
    },
    Connected {
        name: String,
    },
    SendProfile {},
    OtherGroup {},
    Full {},
    Devices {
        devices: Vec<Member>,
    },
    Profile {
        contents: String,
    },
    Unchanged {},
    Written {
        saved: bool,
    },
    Playing(Report),
    Received {},
    ProviderOffer {
        offer: Option<ProviderOffer>,
        #[serde(skip)]
        file: bool,
    },
    ProviderUrl {
        url: Option<String>,
    },
    ProviderFile {
        file: ConfigFile,
    },
    VpnOffer {
        offer: Option<VpnOffer>,
    },
    VpnFile {
        file: Option<VpnFile>,
    },
    Expired {},
    Unlinked {},
    Unknown {},
    Removed {
        version: u64,
    },
}

pub fn encode_code(id: PublicKey, ticket: &str) -> String {
    format!("{CODE_PREFIX}{}#{ticket}", id.to_z32())
}

pub fn parse_code(code: &str) -> Result<(PublicKey, String), String> {
    let invalid = "This is not a StreamsPlease device code. Show the QR code on your other device.";
    let code = code.trim();
    let (id, ticket) = code
        .strip_prefix(CODE_PREFIX)
        .filter(|_| code.len() <= MAX_CODE_LENGTH)
        .and_then(|value| value.split_once('#'))
        .ok_or(invalid)?;
    let id = PublicKey::from_z32(id).map_err(|_| invalid)?;
    PublicKey::from_z32(ticket).map_err(|_| invalid)?;
    Ok((id, ticket.into()))
}

#[cfg(test)]
pub type Peers =
    std::sync::Arc<std::sync::Mutex<std::collections::HashMap<PublicKey, std::net::SocketAddr>>>;

fn older_alpns() -> Vec<Vec<u8>> {
    [
        LIST_ALPN,
        VPN_ALPN,
        GROUP_ALPN,
        FILE_ALPN,
        URL_ALPN,
        PROFILE_ALPN,
        LEGACY_ALPN,
    ]
    .map(Vec::from)
    .into()
}

fn shares_list(alpn: &[u8]) -> bool {
    [ALPN, LIST_ALPN].contains(&alpn)
}

fn shares_vpn(alpn: &[u8]) -> bool {
    shares_list(alpn) || alpn == VPN_ALPN
}

fn links_groups(alpn: &[u8]) -> bool {
    shares_vpn(alpn) || alpn == GROUP_ALPN
}

fn shares_files(alpn: &[u8]) -> bool {
    links_groups(alpn) || alpn == FILE_ALPN
}

#[derive(Default)]
pub struct Network {
    pub(super) routes: Mutex<HashMap<PublicKey, SocketAddr>>,
    #[cfg(test)]
    pub loopback: Option<Peers>,
}

impl Network {
    pub async fn bind(&self, key: SecretKey) -> Result<Endpoint, String> {
        let builder = Endpoint::builder(presets::Minimal)
            .alpns([vec![ALPN.to_vec()], older_alpns()].concat())
            .secret_key(key);
        #[cfg(test)]
        if let Some(peers) = &self.loopback {
            return Ok(bind_loopback(builder, peers).await);
        }
        builder
            .relay_mode(RelayMode::Default)
            .bind()
            .await
            .map_err(|error| format!("The device connection could not be opened: {error}"))
    }

    // iroh sends the first packets over every address, so a device is found on whichever relay it uses.
    fn address(&self, id: PublicKey) -> EndpointAddr {
        #[cfg(test)]
        if let Some(peers) = &self.loopback {
            let peers = peers.lock().unwrap();
            return peers.get(&id).map_or(EndpointAddr::new(id), |address| {
                EndpointAddr::new(id).with_ip_addr(*address)
            });
        }
        let address = self
            .routes
            .lock()
            .ok()
            .and_then(|routes| routes.get(&id).copied());
        self.relays(id, address)
    }

    fn relays(&self, id: PublicKey, direct: Option<SocketAddr>) -> EndpointAddr {
        let mut addr = EndpointAddr::new(id);
        if let Some(ip) = direct {
            addr = addr.with_ip_addr(ip);
        }
        default_relay_map()
            .urls::<Vec<RelayUrl>>()
            .into_iter()
            .fold(addr, EndpointAddr::with_relay_url)
    }

    pub(super) fn observe(&self, peer: &Connection) {
        if let Some(address) = crate::nearby::direct_address(peer) {
            if let Ok(mut routes) = self.routes.lock() {
                if routes.len() < super::store::MAX_DEVICES
                    || routes.contains_key(&peer.remote_id())
                {
                    routes.insert(peer.remote_id(), address);
                }
            }
        }
    }

    pub(super) fn forget(&self, id: &str) {
        if let (Ok(key), Ok(mut routes)) = (PublicKey::from_z32(id), self.routes.lock()) {
            routes.remove(&key);
        }
    }

    pub(super) fn clear_routes(&self) {
        if let Ok(mut routes) = self.routes.lock() {
            routes.clear();
        }
    }

    pub async fn ready(&self, endpoint: &Endpoint) -> Result<(), String> {
        #[cfg(test)]
        if self.loopback.is_some() {
            return Ok(());
        }
        timeout(HELLO_TIMEOUT, endpoint.online())
            .await
            .map_err(|_| "No relay answered. Check your internet connection and try again.".into())
    }

    pub(super) async fn pair(
        &self,
        connection: Connection,
        request: &Request,
        contents: Option<String>,
    ) -> Result<Reply, String> {
        let reply = propose(&connection, request, contents).await;
        if matches!(reply, Ok(Reply::Paired { .. } | Reply::Connected { .. })) {
            self.observe(&connection);
        }
        connection.close(0u32.into(), b"done");
        reply
    }

    pub(super) async fn dial(
        &self,
        endpoint: &Endpoint,
        id: PublicKey,
        direct: Option<SocketAddr>,
    ) -> Result<Connection, String> {
        if direct.is_some() {
            return self.connect(endpoint, self.relays(id, direct)).await;
        }
        self.ready(endpoint).await?;
        self.connect(endpoint, self.address(id)).await
    }

    pub async fn ask(
        &self,
        endpoint: &Endpoint,
        id: PublicKey,
        request: &Request,
    ) -> Result<Reply, String> {
        let connection = self.connect(endpoint, self.address(id)).await?;
        let reply = transfer(&connection, request).await;
        connection.close(0u32.into(), b"done");
        reply
    }

    async fn connect(&self, endpoint: &Endpoint, addr: EndpointAddr) -> Result<Connection, String> {
        #[cfg(target_os = "android")]
        endpoint.network_change().await;
        let options = ConnectOptions::new().with_additional_alpns(older_alpns());
        let pending = endpoint.connect_with_opts(addr, ALPN, options);
        let connecting = async {
            let connection = pending.await.map_err(|_| UNREACHABLE)?;
            connection.await.map_err(|_| UNREACHABLE.to_owned())
        };
        timeout(CONNECT_TIMEOUT, connecting)
            .await
            .map_err(|_| UNREACHABLE)?
    }
}

#[cfg(test)]
pub(super) async fn bind_loopback(builder: iroh::endpoint::Builder, peers: &Peers) -> Endpoint {
    let endpoint = builder
        .relay_mode(RelayMode::Disabled)
        .clear_ip_transports()
        .bind_addr("127.0.0.1:0")
        .unwrap()
        .bind()
        .await
        .unwrap();
    let address = endpoint.bound_sockets()[0];
    peers.lock().unwrap().insert(endpoint.id(), address);
    endpoint
}

async fn propose(
    connection: &Connection,
    request: &Request,
    contents: Option<String>,
) -> Result<Reply, String> {
    match (transfer(connection, request).await?, contents) {
        (Reply::SendProfile {}, Some(contents)) => {
            transfer(connection, &Request::Adopt { contents }).await
        }
        (reply, _) => Ok(reply),
    }
}

async fn transfer(connection: &Connection, request: &Request) -> Result<Reply, String> {
    timeout(request.reply_bounds().0, exchange(connection, request))
        .await
        .unwrap_or_else(|_| Err(INTERRUPTED.into()))
}

async fn exchange(connection: &Connection, request: &Request) -> Result<Reply, String> {
    check_version(connection.alpn(), request)?;
    let (mut send, mut recv) = connection.open_bi().await.map_err(|_| INTERRUPTED)?;
    let legacy = legacy_request(connection.alpn(), request);
    write(&mut send, legacy.as_ref().unwrap_or(request)).await?;
    let reply = read(&mut recv, request.reply_bounds().1).await?;
    check_copy(connection.alpn(), request, reply)
}

fn check_version(alpn: &[u8], request: &Request) -> Result<(), String> {
    if matches!(request, Request::Connect(_)) && !links_groups(alpn) {
        return Err(OUTDATED_PAIRING.into());
    }
    let outdated = (matches!(request, Request::Devices { .. }) && !shares_list(alpn))
        || (request.needs_profile() && alpn != ALPN)
        || (request.is_vpn() && !shares_vpn(alpn))
        || (request.is_provider() && !shares_files(alpn) && alpn != URL_ALPN);
    if outdated {
        return Err(OUTDATED.into());
    }
    Ok(())
}

fn check_copy(alpn: &[u8], request: &Request, reply: Reply) -> Result<Reply, String> {
    match (request, &reply) {
        (Request::ProviderCopy {}, Reply::ProviderUrl { url: None }) if !shares_files(alpn) => {
            Err(OUTDATED.into())
        }
        (_, Reply::Unlinked {}) if !shares_list(alpn) => Ok(Reply::Unknown {}),
        _ => Ok(reply),
    }
}

fn legacy_request(alpn: &[u8], request: &Request) -> Option<Request> {
    match request {
        Request::ProviderCopy {} if !shares_files(alpn) => Some(Request::ProviderUrl {}),
        Request::Playing(report) if alpn != ALPN => Some(Request::Playing(report.for_older(alpn))),
        Request::Pause(_) if alpn != ALPN => Some(Request::Pause(Asker::default())),
        Request::Join(_) if alpn != ALPN => Some(Request::Join(Asker::default())),
        _ => None,
    }
}

async fn write(send: &mut SendStream, message: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(message).map_err(|_| INTERRUPTED)?;
    send.write_all(&bytes).await.map_err(|_| INTERRUPTED)?;
    send.finish().map_err(|_| INTERRUPTED.into())
}

async fn read<T: DeserializeOwned>(recv: &mut RecvStream, limit: usize) -> Result<T, String> {
    let bytes = recv.read_to_end(limit).await.map_err(|_| INTERRUPTED)?;
    serde_json::from_slice(&bytes)
        .map_err(|_| "That device uses a different StreamsPlease version. Update both.".into())
}

pub async fn receive(
    connection: &Connection,
    linked: bool,
) -> Result<(SendStream, Request), String> {
    let (patience, limit) = if linked {
        (TRANSFER_TIMEOUT, MAX_MESSAGE_BYTES)
    } else {
        (HELLO_TIMEOUT, MAX_HELLO_BYTES)
    };
    timeout(patience, accept(connection, limit))
        .await
        .map_err(|_| INTERRUPTED)?
}

pub(super) async fn receive_profile(
    connection: &Connection,
    mut send: SendStream,
    profile: &str,
) -> Result<(SendStream, String), String> {
    write(&mut send, &Reply::SendProfile {}).await?;
    match receive(connection, true).await? {
        (send, Request::Adopt { contents }) if profile_id(&contents)? == profile => {
            Ok((send, contents))
        }
        _ => Err(INTERRUPTED.into()),
    }
}

async fn accept(connection: &Connection, limit: usize) -> Result<(SendStream, Request), String> {
    let (send, mut recv) = connection.accept_bi().await.map_err(|_| INTERRUPTED)?;
    Ok((send, read(&mut recv, limit).await?))
}

fn adapt_reply(alpn: &[u8], reply: &mut Reply) {
    match reply {
        Reply::Unknown {} | Reply::Removed { .. } if !shares_list(alpn) => {
            *reply = Reply::Unlinked {}
        }
        Reply::ProviderOffer { offer, file: true } if !shares_files(alpn) => *offer = None,
        Reply::Playing(report) if alpn != ALPN => *report = report.for_older(alpn),
        _ => {}
    }
}

pub async fn answer(connection: &Connection, mut send: SendStream, mut reply: Reply) {
    adapt_reply(connection.alpn(), &mut reply);
    let patience = match reply {
        Reply::Expired {} | Reply::Unlinked {} | Reply::Unknown {} | Reply::Removed { .. } => {
            HELLO_TIMEOUT
        }
        _ => TRANSFER_TIMEOUT,
    };
    let _ = timeout(patience, async {
        write(&mut send, &reply).await?;
        connection.closed().await;
        Ok::<_, String>(())
    })
    .await;
}

#[cfg(test)]
mod tests;
