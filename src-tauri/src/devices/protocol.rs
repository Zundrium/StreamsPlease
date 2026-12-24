use std::time::Duration;

use iroh::{
    defaults::prod::default_relay_map,
    endpoint::{presets, Connection, RecvStream, SendStream},
    Endpoint, EndpointAddr, PublicKey, RelayMode, RelayUrl, SecretKey,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::time::timeout;

use crate::room::{is_playhead, validate_media, RoomMedia};

pub const ALPN: &[u8] = b"streamsplease/devices/2";
pub const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
pub const TRANSFER_TIMEOUT: Duration = Duration::from_secs(60);
pub const MAX_HELLO_BYTES: usize = 1024;
pub const MAX_MESSAGE_BYTES: usize = 20_000_000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const CODE_PREFIX: &str = "spdevice1:";
const MAX_CODE_LENGTH: usize = 160;
const UNREACHABLE: &str =
    "Not reachable. Open StreamsPlease on that device, or remove it here if you unlinked it there.";
const INTERRUPTED: &str = "The connection to that device was interrupted.";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Playback {
    pub media: RoomMedia,
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    pub speed: f64,
}

impl Playback {
    pub fn validate(&self) -> Result<(), String> {
        validate_media(&self.media)?;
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

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Pair { ticket: String, name: String },
    Read { known: String },
    Write { expected: String, contents: String },
    Playing { playback: Option<Playback> },
    Pause {},
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Reply {
    Paired { name: String, contents: String },
    Profile { contents: String },
    Unchanged {},
    Written { saved: bool },
    Playing { playback: Option<Playback> },
    Paused {},
    Expired {},
    Unlinked {},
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

#[derive(Default)]
pub struct Network {
    #[cfg(test)]
    pub loopback: Option<Peers>,
}

impl Network {
    pub async fn bind(&self, key: SecretKey) -> Result<Endpoint, String> {
        let builder = Endpoint::builder(presets::Minimal)
            .alpns(vec![ALPN.to_vec()])
            .secret_key(key);
        #[cfg(test)]
        if let Some(peers) = &self.loopback {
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
            return Ok(endpoint);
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
        default_relay_map()
            .urls::<Vec<RelayUrl>>()
            .into_iter()
            .fold(EndpointAddr::new(id), EndpointAddr::with_relay_url)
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

    pub async fn ask(
        &self,
        endpoint: &Endpoint,
        id: PublicKey,
        request: &Request,
    ) -> Result<Reply, String> {
        #[cfg(target_os = "android")]
        endpoint.network_change().await;
        let connection = timeout(CONNECT_TIMEOUT, endpoint.connect(self.address(id), ALPN))
            .await
            .map_err(|_| UNREACHABLE)?
            .map_err(|_| UNREACHABLE)?;
        let exchange = async {
            let (mut send, mut recv) = connection.open_bi().await.map_err(|_| INTERRUPTED)?;
            write(&mut send, request).await?;
            read(&mut recv, MAX_MESSAGE_BYTES).await
        };
        let reply = timeout(TRANSFER_TIMEOUT, exchange)
            .await
            .unwrap_or_else(|_| Err(INTERRUPTED.into()));
        connection.close(0u32.into(), b"done");
        reply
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
    timeout(patience, async {
        let (send, mut recv) = connection.accept_bi().await.map_err(|_| INTERRUPTED)?;
        Ok((send, read(&mut recv, limit).await?))
    })
    .await
    .map_err(|_| INTERRUPTED)?
}

pub async fn answer(connection: &Connection, mut send: SendStream, reply: &Reply) {
    let patience = match reply {
        Reply::Expired {} | Reply::Unlinked {} => HELLO_TIMEOUT,
        _ => TRANSFER_TIMEOUT,
    };
    let _ = timeout(patience, async {
        write(&mut send, reply).await?;
        connection.closed().await;
        Ok::<_, String>(())
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_complete_device_codes_are_accepted() {
        let id = SecretKey::generate().public();
        let ticket = SecretKey::generate().public().to_z32();
        let code = encode_code(id, &ticket);
        assert_eq!(
            parse_code(&format!(" {code}\n")).unwrap(),
            (id, ticket.clone())
        );
        for bad in [
            format!("spfriend1:{}#{ticket}", id.to_z32()),
            format!("{CODE_PREFIX}{}", id.to_z32()),
            format!("{CODE_PREFIX}bad#{ticket}"),
            format!("{CODE_PREFIX}{}#bad", id.to_z32()),
            format!("{code}{}", "a".repeat(MAX_CODE_LENGTH)),
        ] {
            assert!(parse_code(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_device_is_dialed_through_every_default_relay() {
        let address = Network::default().address(SecretKey::generate().public());
        let relays = default_relay_map().urls::<Vec<RelayUrl>>();
        assert!(!relays.is_empty());
        assert_eq!(address.relay_urls().count(), relays.len());
    }
}
