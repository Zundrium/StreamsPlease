use std::net::IpAddr;

use boringtun::x25519::{PublicKey, StaticSecret};
use serde::{Deserialize, Serialize};

use crate::library_file::clean_file_name;

pub(super) const MAX_DOCUMENT_BYTES: usize = 16 * 1024;
const DEFAULT_NAME: &str = "WireGuard";
const DEFAULT_DNS: [u8; 4] = [1, 1, 1, 1];
const DEFAULT_KEEPALIVE: u16 = 25;
const DEFAULT_MTU: usize = 1420;
const MAX_DNS_SERVERS: usize = 3;

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct VpnFile {
    pub(super) name: String,
    pub(super) document: String,
}

impl std::fmt::Debug for VpnFile {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.debug_struct("VpnFile").finish_non_exhaustive()
    }
}

impl VpnFile {
    pub(crate) const MAX_ENCODED_BYTES: usize = 2 * MAX_DOCUMENT_BYTES;

    pub(crate) fn new(name: &str, document: String) -> Self {
        let name = clean_file_name(name, DEFAULT_NAME);
        Self { name, document }
    }

    pub(crate) fn is_valid(&self) -> bool {
        clean_file_name(&self.name, DEFAULT_NAME) == self.name && self.tunnel().is_ok()
    }

    pub(super) fn tunnel(&self) -> Result<TunnelConfig, String> {
        TunnelConfig::parse(&self.document)
    }
}

#[derive(Clone)]
pub(super) struct Server {
    pub host: String,
    pub port: u16,
}

pub(super) struct TunnelConfig {
    pub private_key: [u8; 32],
    pub public_key: [u8; 32],
    pub preshared_key: Option<[u8; 32]>,
    pub addresses: Vec<(IpAddr, u8)>,
    pub dns: Vec<IpAddr>,
    pub mtu: usize,
    pub server: Server,
    pub keepalive: u16,
}

pub(super) type Entries<'a> = Vec<(String, &'a str)>;

#[derive(Default)]
pub(super) struct Sections<'a> {
    pub interface: Entries<'a>,
    peers: Vec<Entries<'a>>,
}

pub(super) fn invalid(field: &str) -> String {
    format!("The WireGuard configuration has a missing or invalid {field}.")
}

impl<'a> Sections<'a> {
    pub(super) fn read(document: &'a str) -> Result<Self, String> {
        let mut sections = Self::default();
        let mut in_peer = false;
        for line in document.trim_start_matches('\u{feff}').lines() {
            let line = line.split(['#', ';']).next().unwrap_or_default().trim();
            match line.to_ascii_lowercase().as_str() {
                "" => {}
                "[interface]" => in_peer = false,
                "[peer]" => in_peer = sections.open_peer(),
                _ => sections.entry(line, in_peer)?,
            }
        }
        Ok(sections)
    }

    fn open_peer(&mut self) -> bool {
        self.peers.push(Entries::new());
        true
    }

    fn entry(&mut self, line: &'a str, in_peer: bool) -> Result<(), String> {
        let (key, value) = line
            .split_once('=')
            .ok_or("This is not a WireGuard configuration. Choose the .conf file of your VPN.")?;
        let entries = match self.peers.last_mut() {
            Some(peer) if in_peer => peer,
            _ => &mut self.interface,
        };
        entries.push((key.trim().to_ascii_lowercase(), value.trim()));
        Ok(())
    }

    pub(super) fn peer(&self) -> Result<&Entries<'a>, String> {
        match self.peers.as_slice() {
            [peer] => Ok(peer),
            [] => Err(invalid("[Peer] section")),
            _ => Err("Use a WireGuard configuration with one [Peer] section.".into()),
        }
    }
}

pub(super) fn values<'a>(entries: &'a Entries<'_>, key: &'a str) -> impl Iterator<Item = &'a str> {
    let found = entries.iter().filter(move |(name, _)| name == key);
    found
        .flat_map(|(_, value)| value.split(','))
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn key(entries: &Entries<'_>, name: &str) -> Result<Option<[u8; 32]>, String> {
    let value = values(entries, &name.to_ascii_lowercase())
        .next()
        .map(str::to_owned);
    value
        .map(|value| decode_key(&value).ok_or_else(|| invalid(name)))
        .transpose()
}

fn decode_key(value: &str) -> Option<[u8; 32]> {
    let digits = value.strip_suffix('=').filter(|text| text.len() == 43)?;
    let (mut bits, mut count, mut bytes) = (0_u32, 0, Vec::with_capacity(32));
    for digit in digits.bytes() {
        bits = (bits << 6) | base64_digit(digit)?;
        count += 6;
        if count >= 8 {
            count -= 8;
            bytes.push((bits >> count) as u8);
        }
    }
    bytes.try_into().ok()
}

fn base64_digit(digit: u8) -> Option<u32> {
    let value = match digit {
        b'A'..=b'Z' => digit - b'A',
        b'a'..=b'z' => digit - b'a' + 26,
        b'0'..=b'9' => digit - b'0' + 52,
        b'+' => 62,
        b'/' => 63,
        _ => return None,
    };
    Some(value.into())
}

fn address(value: &str) -> Option<(IpAddr, u8)> {
    let (ip, prefix) = value.split_once('/').unwrap_or((value, ""));
    let ip: IpAddr = ip.parse().ok()?;
    let widest = if ip.is_ipv4() { 32 } else { 128 };
    let prefix = if prefix.is_empty() {
        widest
    } else {
        prefix.parse().ok()?
    };
    (prefix <= widest).then_some((ip, prefix))
}

fn addresses(interface: &Entries<'_>) -> Result<Vec<(IpAddr, u8)>, String> {
    let all: Option<Vec<_>> = values(interface, "address").map(address).collect();
    let all = all.ok_or_else(|| invalid("Address"))?;
    let first = |v4: bool| all.iter().find(|(ip, _)| ip.is_ipv4() == v4).copied();
    let ipv4 = first(true).ok_or_else(|| invalid("IPv4 Address"))?;
    Ok(std::iter::once(ipv4).chain(first(false)).collect())
}

fn dns(interface: &Entries<'_>) -> Vec<IpAddr> {
    let servers = values(interface, "dns").filter_map(|value| value.parse().ok());
    let mut servers: Vec<IpAddr> = servers.filter(IpAddr::is_ipv4).collect();
    servers.truncate(MAX_DNS_SERVERS);
    if servers.is_empty() {
        servers.push(DEFAULT_DNS.into());
    }
    servers
}

fn number<T: std::str::FromStr>(
    entries: &Entries<'_>,
    name: &str,
    fallback: T,
) -> Result<T, String> {
    match values(entries, &name.to_ascii_lowercase()).next() {
        Some(value) => value.parse().map_err(|_| invalid(name)),
        None => Ok(fallback),
    }
}

fn mtu(interface: &Entries<'_>) -> Result<usize, String> {
    let mtu = number(interface, "MTU", DEFAULT_MTU)?;
    (1280..=1500)
        .contains(&mtu)
        .then_some(mtu)
        .ok_or_else(|| invalid("MTU"))
}

fn keepalive(peer: &Entries<'_>) -> Result<u16, String> {
    let off = values(peer, "persistentkeepalive").any(|value| value.eq_ignore_ascii_case("off"));
    let seconds = if off {
        0
    } else {
        number(peer, "PersistentKeepalive", 0)?
    };
    Ok(if seconds == 0 {
        DEFAULT_KEEPALIVE
    } else {
        seconds
    })
}

fn server(peer: &Entries<'_>) -> Option<Server> {
    let (host, port) = values(peer, "endpoint").next()?.rsplit_once(':')?;
    let ipv6 = host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'));
    let valid = match ipv6 {
        Some(ip) => ip.parse::<std::net::Ipv6Addr>().is_ok(),
        None => is_host_name(host),
    };
    let port = port.parse().ok().filter(|port| *port != 0)?;
    let host = ipv6.unwrap_or(host).to_owned();
    valid.then_some(Server { host, port })
}

fn is_host_name(host: &str) -> bool {
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-');
    (1..=253).contains(&host.len()) && host.bytes().all(allowed)
}

pub(super) fn check_routes(peer: &Entries<'_>) -> Result<(), String> {
    if values(peer, "allowedips").any(|range| range == "0.0.0.0/0") {
        return Ok(());
    }
    Err("AllowedIPs must contain 0.0.0.0/0, so all torrent traffic can use the VPN.".into())
}

impl TunnelConfig {
    pub(super) fn parse(document: &str) -> Result<Self, String> {
        if document.len() > MAX_DOCUMENT_BYTES {
            return Err("The WireGuard configuration is too large.".into());
        }
        let sections = Sections::read(document)?;
        let peer = sections.peer()?;
        check_routes(peer)?;
        Self::assemble(&sections.interface, peer)?.checked()
    }

    fn checked(self) -> Result<Self, String> {
        let own = PublicKey::from(&StaticSecret::from(self.private_key));
        if own.as_bytes() == &self.public_key {
            return Err("This is the public key of your own key pair. Enter the public key of the server, under [Peer] in the file.".into());
        }
        Ok(self)
    }

    fn assemble(interface: &Entries<'_>, peer: &Entries<'_>) -> Result<Self, String> {
        Ok(Self {
            private_key: key(interface, "PrivateKey")?.ok_or_else(|| invalid("PrivateKey"))?,
            public_key: key(peer, "PublicKey")?.ok_or_else(|| invalid("PublicKey"))?,
            preshared_key: key(peer, "PresharedKey")?,
            addresses: addresses(interface)?,
            dns: dns(interface),
            mtu: mtu(interface)?,
            server: server(peer).ok_or_else(|| invalid("Endpoint"))?,
            keepalive: keepalive(peer)?,
        })
    }
}
