use std::{
    io,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::Path,
    sync::Arc,
    time::Duration,
};

use reqwest::{Client, Proxy, Url};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

use super::tunnel::{Tunnel, TunnelDatagrams};
use crate::{http_body::read_bounded_body, torrent::map_trackers};

// An address reserved for documentation, so a request that misses the proxy reaches nobody.
pub(super) const BRIDGE: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1)), 80);
const PREFIX: &str = "http://192.0.2.1/";
const MAX_HEAD_BYTES: usize = 16 * 1024;
const MAX_ANSWER_BYTES: usize = 256 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const ATTEMPT_TIMEOUT: Duration = Duration::from_secs(5);
const ATTEMPTS: usize = 3;
const UDP_PROTOCOL: u64 = 0x0417_2710_1980;
const CONNECT: u32 = 0;
const ANNOUNCE: u32 = 1;

pub(crate) fn to_bridge(tracker: &str) -> Option<String> {
    if tracker.starts_with(PREFIX) {
        return Some(tracker.into());
    }
    let url = Url::parse(tracker).ok()?;
    let supported = matches!(url.scheme(), "http" | "https" | "udp") && url.host_str().is_some();
    let digits = |text: &str| -> String { text.bytes().map(|b| format!("{b:02x}")).collect() };
    supported.then(|| PREFIX.to_owned() + &digits(tracker))
}

fn from_bridge(tracker: &str) -> Option<String> {
    match tracker.strip_prefix(PREFIX) {
        Some(digits) => decode_hex(digits),
        None => Some(tracker.into()),
    }
}

fn decode_hex(digits: &str) -> Option<String> {
    let pair = |pair: &[u8]| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok();
    let bytes: Option<Vec<u8>> = digits.as_bytes().chunks(2).map(pair).collect();
    String::from_utf8(bytes?).ok()
}

fn magnet_parts(magnet: &Url) -> (Vec<(String, String)>, Vec<String>) {
    let is_tracker = |key: &str| key == "tr" || key.starts_with("tr.");
    let pairs = magnet.query_pairs().into_owned();
    let (trackers, other): (Vec<_>, Vec<_>) = pairs.partition(|(key, _)| is_tracker(key));
    let trackers = trackers.iter().filter_map(|(_, url)| to_bridge(url));
    (other, trackers.collect())
}

pub(crate) fn route_magnet(magnet: &str) -> Result<String, String> {
    let mut routed = Url::parse(magnet).map_err(|_| "Enter a valid magnet link.")?;
    let (other, trackers) = magnet_parts(&routed);
    if trackers.is_empty() {
        return Err("This release has no tracker, so it cannot be found while the VPN is on. Choose another release.".into());
    }
    let trackers = trackers.iter().map(|url| ("tr", url));
    routed
        .query_pairs_mut()
        .clear()
        .extend_pairs(other)
        .extend_pairs(trackers);
    Ok(routed.into())
}

pub(crate) fn route_torrent(bytes: &[u8]) -> Result<Vec<u8>, String> {
    map_trackers(bytes, to_bridge)
}

pub(crate) fn route_saved(session: &Path, tunnelled: bool) -> Result<(), String> {
    let Ok(entries) = std::fs::read_dir(session) else {
        return Ok(());
    };
    for path in entries.flatten().map(|entry| entry.path()) {
        if path.extension().is_some_and(|kind| kind == "torrent") {
            let route = if tunnelled { to_bridge } else { from_bridge };
            if route_file(&path, route).is_err() && tunnelled {
                discard(&path)?;
            }
        }
    }
    Ok(())
}

fn route_file(path: &Path, route: fn(&str) -> Option<String>) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|error| error.to_string())?;
    let routed = map_trackers(&bytes, route)?;
    if routed == bytes {
        return Ok(());
    }
    std::fs::write(path, routed).map_err(|error| error.to_string())
}

fn discard(path: &Path) -> Result<(), String> {
    std::fs::remove_file(path)
        .map_err(|error| format!("A saved torrent could not be prepared for the VPN: {error}"))
}

pub(super) struct TrackerBridge {
    http: Client,
}

impl TrackerBridge {
    pub(super) fn new(proxy: &str) -> Result<Self, String> {
        let proxy = Proxy::all(proxy).map_err(|error| error.to_string())?;
        let http = Client::builder()
            .proxy(proxy)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|error| error.to_string())?;
        Ok(Self { http })
    }

    pub(super) async fn serve(
        &self,
        mut client: TcpStream,
        tunnel: &Arc<Tunnel>,
    ) -> io::Result<()> {
        let head = timeout(ATTEMPT_TIMEOUT, read_head(&mut client)).await??;
        let answer = timeout(REQUEST_TIMEOUT, self.answer(&head, tunnel)).await;
        client.write_all(&response(answer.ok().flatten())).await?;
        client.shutdown().await
    }

    async fn answer(&self, head: &str, tunnel: &Arc<Tunnel>) -> Option<Vec<u8>> {
        let target = head.strip_prefix("GET /")?.split(' ').next()?;
        let (tracker, query) = target.split_once('?')?;
        let tracker = Url::parse(&decode_hex(tracker)?).ok()?;
        match tracker.scheme() {
            "udp" => announce(tunnel, &tracker, query).await,
            _ => self.fetch(tracker, query).await,
        }
    }

    async fn fetch(&self, mut tracker: Url, query: &str) -> Option<Vec<u8>> {
        let query = match tracker.query() {
            Some(own) if !own.is_empty() => format!("{own}&{query}"),
            _ => query.to_owned(),
        };
        tracker.set_query(Some(&query));
        let response = self.http.get(tracker).send().await.ok()?;
        let response = response.error_for_status().ok()?;
        read_bounded_body(response, MAX_ANSWER_BYTES, "tracker")
            .await
            .ok()
    }
}

fn response(body: Option<Vec<u8>>) -> Vec<u8> {
    let status = body.as_ref().map_or("502 Bad Gateway", |_| "200 OK");
    let body = body.unwrap_or_default();
    let length = body.len();
    let head =
        format!("HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n");
    [head.into_bytes(), body].concat()
}

async fn read_head(client: &mut TcpStream) -> io::Result<String> {
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        if head.len() >= MAX_HEAD_BYTES || client.read_buf(&mut head).await? == 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    String::from_utf8(head).map_err(|_| io::ErrorKind::InvalidData.into())
}

fn decode_percent(text: &str) -> Option<Vec<u8>> {
    let (mut bytes, mut rest) = (Vec::new(), text.as_bytes());
    while let Some((first, tail)) = rest.split_first() {
        if *first == b'%' {
            let digits = std::str::from_utf8(tail.get(..2)?).ok()?;
            bytes.push(u8::from_str_radix(digits, 16).ok()?);
            rest = &tail[2..];
        } else {
            bytes.push(*first);
            rest = tail;
        }
    }
    Some(bytes)
}

fn parameter<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    let mut pairs = query.split('&').filter_map(|pair| pair.split_once('='));
    pairs.find(|(key, _)| *key == name).map(|(_, value)| value)
}

fn event_code(event: Option<&str>) -> u32 {
    match event {
        Some("completed") => 1,
        Some("started") => 2,
        Some("stopped") => 3,
        _ => 0,
    }
}

pub(super) fn announce_request(query: &str) -> Option<Vec<u8>> {
    let hash = |name| decode_percent(parameter(query, name)?).filter(|id| id.len() == 20);
    let number = |name| parameter(query, name)?.parse::<u64>().ok();
    let event = event_code(parameter(query, "event"));
    let mut request = [hash("info_hash")?, hash("peer_id")?].concat();
    for name in ["downloaded", "left", "uploaded"] {
        request.extend(number(name)?.to_be_bytes());
    }
    request.extend([event, 0, 0, u32::MAX].map(u32::to_be_bytes).concat());
    request.extend((number("port")? as u16).to_be_bytes());
    Some(request)
}

pub(super) fn announce_answer(body: &[u8]) -> Option<Vec<u8>> {
    let number = |at: usize| Some(u32::from_be_bytes(body.get(at..at + 4)?.try_into().ok()?));
    let (interval, leechers, seeders) = (number(0)?.max(60), number(4)?, number(8)?);
    let (peers, _) = body[12..].as_chunks::<6>();
    let peers = peers.concat();
    let mut answer = format!(
        "d8:completei{seeders}e10:incompletei{leechers}e8:intervali{interval}e5:peers{}:",
        peers.len()
    )
    .into_bytes();
    answer.extend(peers);
    answer.push(b'e');
    Some(answer)
}

fn transaction() -> u32 {
    use std::hash::{BuildHasher, Hasher, RandomState};
    RandomState::new().build_hasher().finish() as u32
}

type Answer = Option<Vec<u8>>;

async fn ask(socket: &TunnelDatagrams, connection: u64, action: u32, body: &[u8]) -> Answer {
    let id = transaction();
    let expected = [action, id].map(u32::to_be_bytes).concat();
    let request = [&connection.to_be_bytes(), expected.as_slice(), body].concat();
    for _ in 0..ATTEMPTS {
        socket.send(&request).ok()?;
        if let Ok(answer) = timeout(ATTEMPT_TIMEOUT, matching(socket, &expected)).await {
            return Some(answer);
        }
    }
    None
}

async fn matching(socket: &TunnelDatagrams, expected: &[u8]) -> Vec<u8> {
    loop {
        if let Some(body) = socket.receive().await.strip_prefix(expected) {
            return body.to_vec();
        }
    }
}

async fn announce(tunnel: &Arc<Tunnel>, tracker: &Url, query: &str) -> Option<Vec<u8>> {
    let request = announce_request(query)?;
    let address = tunnel.resolve(tracker.host_str()?, tracker.port()?).await;
    let socket = tunnel.datagrams(address.ok()?).ok()?;
    let connection = ask(&socket, UDP_PROTOCOL, CONNECT, &[]).await?;
    let connection = u64::from_be_bytes(connection.get(..8)?.try_into().ok()?);
    announce_answer(&ask(&socket, connection, ANNOUNCE, &request).await?)
}
