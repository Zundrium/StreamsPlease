use std::{
    collections::VecDeque,
    future::poll_fn,
    net::SocketAddr,
    path::Path,
    sync::Arc,
    task::Poll,
    time::{Duration, Instant},
};

use boringtun::{
    noise::{Tunn, TunnResult},
    x25519::{PublicKey, StaticSecret},
};
use serde_json::{json, Value};
use smoltcp::{
    iface::SocketHandle,
    socket::tcp,
    wire::{IpProtocol, Ipv4Packet, Ipv4Repr, TcpControl, TcpPacket, TcpRepr, UdpPacket},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpStream, UdpSocket},
    time::timeout,
};

use super::{
    config::{TunnelConfig, VpnFile},
    proxy::Gateway,
    store::VpnState,
    trackers::{announce_answer, announce_request},
    tunnel::{Tunnel, TunnelStream},
    *,
};

const CLIENT_KEY: [u8; 32] = [7; 32];
const SERVER_KEY: [u8; 32] = [9; 32];
const SITE: [u8; 4] = [203, 0, 113, 5];
const PATIENCE: Duration = Duration::from_secs(20);

fn base64(bytes: &[u8; 32]) -> String {
    const DIGITS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let encode = |chunk: &[u8]| {
        let word = chunk.iter().chain(&[0, 0]).take(3);
        let word = word.fold(0_u32, |word, byte| word << 8 | u32::from(*byte));
        let digit = |shift: usize| DIGITS[(word >> shift) as usize & 63] as char;
        [18, 12, 6, 0].map(digit).iter().collect::<String>()
    };
    let text: String = bytes.chunks(3).map(encode).collect();
    text[..43].to_owned() + "="
}

pub(crate) fn document(endpoint: &str) -> String {
    let private = base64(&CLIENT_KEY);
    let public = base64(PublicKey::from(&StaticSecret::from(SERVER_KEY)).as_bytes());
    format!(
        "# Example\n[Interface]\nPrivateKey = {private}\nAddress = 10.14.0.2/16\nDNS = 10.14.0.1\n\n\
         [Peer]\nPublicKey={public}\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = {endpoint}\n"
    )
}

pub(crate) fn example() -> VpnFile {
    VpnFile::new("nl.conf", document("nl.example.com:51820"))
}

#[test]
fn reads_the_keys_addresses_and_server_of_a_wireguard_file() {
    let config = TunnelConfig::parse(&document("nl.example.com:51820")).unwrap();
    assert_eq!(config.private_key, CLIENT_KEY);
    assert_eq!(config.addresses, [("10.14.0.2".parse().unwrap(), 16)]);
    assert_eq!(config.dns[0].to_string(), "10.14.0.1");
    assert_eq!(config.server.host, "nl.example.com");
    assert_eq!(config.server.port, 51820);
    assert_eq!((config.mtu, config.keepalive), (1420, 25));
    let ipv6 = TunnelConfig::parse(&document("[2001:db8::1]:51820")).unwrap();
    assert_eq!(ipv6.server.host, "2001:db8::1");
}

fn broken_documents() -> Vec<String> {
    let valid = document("nl.example.com:51820");
    let without = |line: &str| -> String {
        let kept = valid.lines().filter(|text| !text.starts_with(line));
        kept.map(|text| format!("{text}\n")).collect()
    };
    let missing = "PrivateKey PublicKey Address Endpoint AllowedIPs [Peer]";
    let mut broken: Vec<String> = missing.split(' ').map(without).collect();
    broken.push(valid.replace("0.0.0.0/0", "10.0.0.0/8"));
    broken.push(valid.replace(":51820", ":0"));
    broken.push(valid.clone() + "[Peer]\n");
    broken.push("secret".into());
    broken.push("#".repeat(17_000));
    broken
}

#[test]
fn rejects_incomplete_files_without_repeating_their_contents() {
    for document in broken_documents() {
        let error = TunnelConfig::parse(&document).err().expect(&document);
        assert!(!error.contains("secret") && !error.contains(&base64(&CLIENT_KEY)));
    }
}

#[test]
fn a_file_fills_the_form_and_may_leave_the_private_key_out() {
    let text = document("nl.example.com:51820").replace("PrivateKey", "# PrivateKey");
    let draft = VpnDraft::read(&VpnFile::new("nl.conf", text)).unwrap();
    let mut form = serde_json::to_value(&draft).unwrap();
    assert_eq!(form["privateKey"], "");
    assert_eq!(form["endpoint"], "nl.example.com:51820");
    assert!(draft.file().unwrap().tunnel().is_err());
    form["privateKey"] = base64(&CLIENT_KEY).into();
    let draft: VpnDraft = serde_json::from_value(form).unwrap();
    let config = draft.file().unwrap().tunnel().unwrap();
    assert_eq!(config.private_key, CLIENT_KEY);
    assert_eq!(config.dns[0].to_string(), "10.14.0.1");
}

#[test]
fn a_form_field_cannot_add_lines_to_the_configuration() {
    let mut form = serde_json::to_value(VpnDraft::read(&example()).unwrap()).unwrap();
    form["dns"] = "1.1.1.1\n[Peer]".into();
    let draft: VpnDraft = serde_json::from_value(form).unwrap();
    assert!(draft.file().is_err());
}

#[test]
fn the_public_key_of_the_own_pair_is_recognized() {
    let own = base64(PublicKey::from(&StaticSecret::from(CLIENT_KEY)).as_bytes());
    let server = base64(PublicKey::from(&StaticSecret::from(SERVER_KEY)).as_bytes());
    let mixed = document("nl.example.com:51820").replace(&server, &own);
    let error = TunnelConfig::parse(&mixed).err().unwrap();
    assert!(error.contains("your own key pair"));
}

fn load(directory: &Path) -> VpnState {
    VpnState::load(directory.join("vpn.bin"))
}

fn status(state: &VpnState) -> Value {
    serde_json::to_value(state.status()).unwrap()
}

#[tokio::test]
async fn a_saved_vpn_waits_until_it_is_applied_and_never_shows_its_key() {
    let directory = tempfile::tempdir().unwrap();
    let state = load(directory.path());
    assert_eq!(state.start().await.unwrap(), None);
    state.set(example()).unwrap();
    let expected = json!({
        "name": "nl.conf", "server": "nl.example.com", "enabled": true,
        "connection": "off", "error": null
    });
    assert_eq!(status(&state), expected);
    assert_eq!(status(&load(directory.path()))["name"], "nl.conf");
    assert!(state.is_outdated());
    state.enable(false).unwrap();
    assert!(!state.is_outdated());
}

#[test]
fn debug_output_hides_the_configuration() {
    assert!(!format!("{:?}", example()).contains("PrivateKey"));
}

#[tokio::test]
async fn a_bad_replacement_keeps_the_saved_vpn() {
    let directory = tempfile::tempdir().unwrap();
    let state = load(directory.path());
    state.set(example()).unwrap();
    let bad = VpnFile::new("", "[Interface]".into());
    assert!(state.set(bad).is_err());
    assert_eq!(status(&state)["name"], "nl.conf");
    state.remove().unwrap();
    assert_eq!(status(&load(directory.path()))["name"], Value::Null);
}

async fn ask_proxy(proxy: &str, target: SocketAddr) -> Result<TcpStream, u8> {
    let url = reqwest::Url::parse(proxy).unwrap();
    let connecting = TcpStream::connect(("127.0.0.1", url.port().unwrap()));
    let mut stream = connecting.await.unwrap();
    let (user, password) = (url.username(), url.password().unwrap());
    let lengths = (user.len() as u8 as char, password.len() as u8 as char);
    let greeting = format!("\x05\x01\x02\x01{}{user}{}{password}", lengths.0, lengths.1);
    stream.write_all(greeting.as_bytes()).await.unwrap();
    let mut accepted = [0; 4];
    stream.read_exact(&mut accepted).await.map_err(|_| 255)?;
    if accepted != [5, 2, 1, 0] {
        return Err(255);
    }
    request_target(stream, target).await
}

async fn request_target(mut stream: TcpStream, target: SocketAddr) -> Result<TcpStream, u8> {
    let SocketAddr::V4(target) = target else {
        unreachable!()
    };
    let mut request = vec![5, 1, 0, 1];
    request.extend(target.ip().octets());
    request.extend(target.port().to_be_bytes());
    stream.write_all(&request).await.unwrap();
    let mut reply = [0; 10];
    stream.read_exact(&mut reply).await.unwrap();
    (reply[1] == 0).then_some(stream).ok_or(reply[1])
}

#[tokio::test]
async fn a_damaged_vpn_blocks_every_connection() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("vpn.bin"), b"damaged").unwrap();
    let state = load(directory.path());
    let proxy = state.start().await.unwrap().unwrap();
    assert_eq!(status(&state)["connection"], "blocked");
    let reachable = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let target = reachable.local_addr().unwrap();
    assert_eq!(ask_proxy(&proxy, target).await.unwrap_err(), 4);
}

#[tokio::test]
async fn the_proxy_refuses_a_wrong_password() {
    let gateway = Gateway::start(None).await.unwrap();
    let url = gateway.url("socks5");
    let (start, end) = (url.find("vpn:").unwrap() + 4, url.find('@').unwrap());
    let wrong = url.replace(&url[start..end], "guess");
    let target = SocketAddr::from((SITE, 80));
    assert_eq!(ask_proxy(&wrong, target).await.unwrap_err(), 255);
}

fn packet(request: &Ipv4Packet<&[u8]>, protocol: IpProtocol, payload: &[u8]) -> Vec<u8> {
    let repr = Ipv4Repr {
        src_addr: request.dst_addr(),
        dst_addr: request.src_addr(),
        next_header: protocol,
        payload_len: payload.len(),
        hop_limit: 64,
    };
    let mut bytes = vec![0; 20 + payload.len()];
    let mut packet = Ipv4Packet::new_unchecked(&mut bytes);
    repr.emit(&mut packet, &Default::default());
    packet.payload_mut().copy_from_slice(payload);
    bytes
}

fn answer_udp(request: &Ipv4Packet<&[u8]>) -> Option<Vec<u8>> {
    let udp = UdpPacket::new_checked(request.payload()).ok()?;
    let answer = match udp.dst_port() {
        53 => answer_name(udp.payload()),
        _ => answer_tracker(udp.payload()),
    };
    // A zero checksum marks a UDP packet over IPv4 without one.
    let mut bytes = vec![0; 8];
    let mut header = UdpPacket::new_unchecked(&mut bytes);
    header.set_src_port(udp.dst_port());
    header.set_dst_port(udp.src_port());
    header.set_len(8 + answer.len() as u16);
    bytes.extend(answer);
    Some(packet(request, IpProtocol::Udp, &bytes))
}

fn answer_name(query: &[u8]) -> Vec<u8> {
    let mut answer = query.to_vec();
    answer[2..8].copy_from_slice(&[0x81, 0x80, 0, 1, 0, 1]);
    answer.extend([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]);
    answer.extend(SITE);
    answer
}

fn answer_tracker(request: &[u8]) -> Vec<u8> {
    let transaction = &request[12..16];
    if request.len() == 16 {
        return [&[0, 0, 0, 0], transaction, &[1; 8]].concat();
    }
    let numbers = [1800_u32, 2, 3].map(u32::to_be_bytes).concat();
    let peer = [198, 51, 100, 7, 0x1a, 0xe1];
    [&[0, 0, 0, 1], transaction, &numbers, &peer].concat()
}

fn answer_tcp(request: &Ipv4Packet<&[u8]>) -> Option<Vec<u8>> {
    let (from, to) = (request.dst_addr().into(), request.src_addr().into());
    let tcp = TcpPacket::new_checked(request.payload()).ok()?;
    let mut repr = TcpRepr::parse(&tcp, &to, &from, &Default::default()).ok()?;
    if repr.segment_len() == 0 {
        return None;
    }
    echo(&mut repr);
    let mut bytes = vec![0; repr.buffer_len()];
    let mut reply = TcpPacket::new_unchecked(&mut bytes);
    repr.emit(&mut reply, &from, &to, &Default::default());
    Some(packet(request, IpProtocol::Tcp, &bytes))
}

fn echo(repr: &mut TcpRepr<'_>) {
    let received = repr.seq_number + repr.segment_len();
    (repr.src_port, repr.dst_port) = (repr.dst_port, repr.src_port);
    repr.seq_number = repr.ack_number.unwrap_or_default();
    repr.ack_number = Some(received);
    if repr.control != TcpControl::Syn {
        repr.control = TcpControl::Psh;
    }
}

fn answer_packet(bytes: &[u8]) -> Option<Vec<u8>> {
    let request = Ipv4Packet::new_checked(bytes).ok()?;
    match request.next_header() {
        IpProtocol::Udp => answer_udp(&request),
        IpProtocol::Tcp => answer_tcp(&request),
        _ => None,
    }
}

struct Server {
    socket: UdpSocket,
    tunn: Tunn,
}

impl Server {
    async fn start() -> String {
        let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let endpoint = socket.local_addr().unwrap().to_string();
        let client = PublicKey::from(&StaticSecret::from(CLIENT_KEY));
        let tunn = Tunn::new(StaticSecret::from(SERVER_KEY), client, None, None, 1, None);
        tokio::spawn(Self { socket, tunn }.run());
        endpoint
    }

    async fn run(mut self) {
        let mut datagram = vec![0; 65_535];
        while let Ok((size, client)) = self.socket.recv_from(&mut datagram).await {
            for reply in self.replies(&datagram[..size]) {
                self.socket.send_to(&reply, client).await.unwrap();
            }
        }
    }

    fn replies(&mut self, datagram: &[u8]) -> Vec<Vec<u8>> {
        let mut scratch = vec![0; 65_535];
        let answer = match self.tunn.decapsulate(None, datagram, &mut scratch) {
            TunnResult::WriteToNetwork(bytes) => return vec![bytes.to_vec()],
            TunnResult::WriteToTunnelV4(bytes, _) => answer_packet(bytes),
            _ => None,
        };
        let Some(answer) = answer else {
            return Vec::new();
        };
        match self.tunn.encapsulate(&answer, &mut scratch) {
            TunnResult::WriteToNetwork(bytes) => vec![bytes.to_vec()],
            _ => Vec::new(),
        }
    }
}

async fn tunnelled() -> (VpnState, String, tempfile::TempDir) {
    let directory = tempfile::tempdir().unwrap();
    let state = load(directory.path());
    let file = VpnFile::new("local.conf", document(&Server::start().await));
    state.set(file).unwrap();
    let proxy = state.start().await.unwrap().unwrap();
    (state, proxy, directory)
}

async fn echoed(stream: &mut TcpStream, text: &[u8]) -> Vec<u8> {
    stream.write_all(text).await.unwrap();
    let mut answer = vec![0; text.len()];
    let reading = timeout(PATIENCE, stream.read_exact(&mut answer));
    reading.await.unwrap().unwrap();
    answer
}

#[tokio::test]
async fn a_peer_connection_travels_through_the_tunnel_until_it_stops() {
    let (state, proxy, _directory) = tunnelled().await;
    let connecting = ask_proxy(&proxy, SocketAddr::from((SITE, 6881)));
    let mut stream = timeout(PATIENCE, connecting).await.unwrap().unwrap();
    assert_eq!(echoed(&mut stream, b"tunnel").await, b"tunnel");
    assert_eq!(status(&state)["connection"], "connected");
    state.halt();
    let closed = timeout(PATIENCE, stream.read_u8()).await.unwrap();
    assert!(closed.is_err());
    let (_, address) = proxy.rsplit_once('@').unwrap();
    assert!(TcpStream::connect(address).await.is_err());
}

#[tokio::test]
async fn a_failed_switch_blocks_torrents_and_can_be_repeated() {
    let directory = tempfile::tempdir().unwrap();
    let state = load(directory.path());
    state.start().await.unwrap();
    assert!(!state.is_outdated());
    state.fail("No session".into());
    assert_eq!(status(&state)["connection"], "blocked");
    assert_eq!(status(&state)["error"], "No session");
    assert!(state.is_outdated());
}

#[tokio::test]
async fn a_udp_tracker_is_found_and_asked_through_the_tunnel() {
    let (_state, proxy, _directory) = tunnelled().await;
    let http = reqwest::Client::builder().proxy(reqwest::Proxy::all(proxy).unwrap());
    let tracker = trackers::to_bridge("udp://tracker.example.com:1337/announce").unwrap();
    let request = http.build().unwrap().get(tracker + "?" + QUERY).send();
    let response = timeout(PATIENCE, request).await.unwrap().unwrap();
    let body = response.error_for_status().unwrap().bytes().await.unwrap();
    let expected =
        b"d8:completei3e10:incompletei2e8:intervali1800e5:peers6:\xc6\x33\x64\x07\x1a\xe1e";
    assert_eq!(body.as_ref(), expected);
}

const QUERY: &str = "info_hash=%01aaaaaaaaaaaaaaaaaaa&peer_id=bbbbbbbbbbbbbbbbbbbb\
    &event=started&port=0&uploaded=1&downloaded=2&left=3&compact=1&no_peer_id=0";

#[test]
fn announces_follow_the_udp_tracker_layout() {
    let request = announce_request(QUERY).unwrap();
    assert_eq!(request.len(), 82);
    assert_eq!(request[..2], [1, b'a']);
    assert_eq!(
        request[40..64],
        [2_u64, 3, 1].map(u64::to_be_bytes).concat()
    );
    assert_eq!(request[64..68], [0, 0, 0, 2]);
    assert_eq!(announce_request("info_hash=short&peer_id=b"), None);
    assert_eq!(announce_answer(&[0; 11]), None);
}

#[test]
fn magnets_only_keep_trackers_that_use_the_tunnel() {
    let hash = "a".repeat(40);
    let magnet = format!("magnet:?xt=urn:btih:{hash}&dn=Show&tr=udp%3A%2F%2Ft.example.com%3A1&tr=wss%3A%2F%2Fw.example.com");
    let routed = route_magnet(&magnet).unwrap();
    let parsed = librqbit::Magnet::parse(&routed).unwrap();
    assert_eq!(parsed.as_id20().unwrap().as_string(), hash);
    let bridge = trackers::to_bridge("udp://t.example.com:1").unwrap();
    assert_eq!(parsed.trackers, [bridge]);
    assert_eq!(route_magnet(&routed).unwrap(), routed);
    let bare = format!("magnet:?xt=urn:btih:{hash}");
    assert!(route_magnet(&bare).unwrap_err().contains("no tracker"));
}

fn torrent(tracker: &str) -> Vec<u8> {
    let pieces = "a".repeat(20);
    let list = format!("d8:announce{}:{tracker}", tracker.len());
    let info = format!("d6:lengthi1e4:name5:a.mkv12:piece lengthi16384e6:pieces20:{pieces}e");
    format!("{list}4:info{info}e").into_bytes()
}

fn saved_tracker(path: &Path) -> (String, String) {
    let bytes = std::fs::read(path).unwrap();
    let parsed = librqbit::torrent_from_bytes::<librqbit::ByteBuf>(&bytes).unwrap();
    let tracker = String::from_utf8_lossy(parsed.iter_announce().next().unwrap().as_ref());
    (tracker.into_owned(), parsed.info_hash.as_string())
}

#[test]
fn saved_torrents_switch_their_trackers_with_the_vpn() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("a.torrent");
    let tracker = "udp://t.example.com:1/announce";
    std::fs::write(&path, torrent(tracker)).unwrap();
    let (_, hash) = saved_tracker(&path);
    route_saved(directory.path(), false).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), torrent(tracker));
    route_saved(directory.path(), true).unwrap();
    let bridge = trackers::to_bridge(tracker).unwrap();
    assert_eq!(saved_tracker(&path), (bridge, hash.clone()));
    route_saved(directory.path(), false).unwrap();
    assert_eq!(saved_tracker(&path), (tracker.into(), hash));
}

#[test]
fn an_unreadable_saved_torrent_is_only_dropped_for_the_vpn() {
    let directory = tempfile::tempdir().unwrap();
    let damaged = directory.path().join("b.torrent");
    std::fs::write(&damaged, b"damaged").unwrap();
    route_saved(directory.path(), false).unwrap();
    assert!(damaged.exists());
    route_saved(directory.path(), true).unwrap();
    assert!(!damaged.exists());
}

struct DelayedLink {
    ends: [std::net::UdpSocket; 2],
    clients: [Option<SocketAddr>; 2],
    queues: [VecDeque<(Instant, Vec<u8>)>; 2],
    delay: Duration,
}

impl DelayedLink {
    fn start(round_trip: Duration) -> [String; 2] {
        let ends = [Self::end(), Self::end()];
        let addresses = [&ends[0], &ends[1]].map(|end| end.local_addr().unwrap().to_string());
        let link = Self {
            ends,
            clients: [None; 2],
            queues: Default::default(),
            delay: round_trip / 2,
        };
        std::thread::spawn(move || link.run());
        addresses
    }

    fn end() -> std::net::UdpSocket {
        let end = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        end.set_nonblocking(true).unwrap();
        let buffer = socket2::SockRef::from(&end).set_recv_buffer_size(16 << 20);
        buffer.unwrap();
        end
    }

    fn run(mut self) {
        let mut datagram = vec![0; 65_535];
        loop {
            for side in 0..2 {
                self.receive(side, &mut datagram);
                self.deliver(side);
            }
            std::thread::sleep(Duration::from_micros(100));
        }
    }

    fn receive(&mut self, side: usize, datagram: &mut [u8]) {
        while let Ok((size, client)) = self.ends[side].recv_from(datagram) {
            self.clients[side] = Some(client);
            let due = Instant::now() + self.delay;
            self.queues[1 - side].push_back((due, datagram[..size].to_vec()));
        }
    }

    fn deliver(&mut self, side: usize) {
        let queue = &mut self.queues[side];
        let now = Instant::now();
        let due = queue.iter().take_while(|(due, _)| *due <= now).count();
        for (_, datagram) in queue.drain(..due) {
            if let Some(client) = self.clients[side] {
                let _ = self.ends[side].send_to(&datagram, client);
            }
        }
    }
}

struct Swarm {
    seeder: Arc<Tunnel>,
    leecher: Arc<Tunnel>,
}

impl Swarm {
    fn start(round_trip: Duration) -> Self {
        let [near, far] = DelayedLink::start(round_trip);
        let mut seeder = TunnelConfig::parse(&document(&far)).unwrap();
        seeder.private_key = SERVER_KEY;
        seeder.public_key = *PublicKey::from(&StaticSecret::from(CLIENT_KEY)).as_bytes();
        seeder.addresses = vec![(SITE.into(), 24)];
        Self {
            seeder: Tunnel::start(seeder),
            leecher: Tunnel::start(TunnelConfig::parse(&document(&near)).unwrap()),
        }
    }

    async fn connect(&self, port: u16) -> (TunnelStream, SocketHandle) {
        let buffer = |size| tcp::SocketBuffer::new(vec![0; size]);
        let mut socket = tcp::Socket::new(buffer(4096), buffer(8 << 20));
        socket.listen(port).unwrap();
        let handle = self.seeder.lock().sockets.add(socket);
        let connecting = self.leecher.connect((SITE, port).into());
        (connecting.await.unwrap(), handle)
    }

    async fn speed(&self) -> f64 {
        let (mut stream, handle) = self.connect(6881).await;
        let seeding = tokio::spawn(Self::seed(self.seeder.clone(), handle));
        received(&mut stream, Duration::from_secs(2)).await;
        let speed = received(&mut stream, Duration::from_secs(6)).await;
        seeding.abort();
        speed
    }

    async fn seed(seeder: Arc<Tunnel>, handle: SocketHandle) {
        poll_fn(|cx| {
            let mut stack = seeder.lock();
            let socket = stack.sockets.get_mut::<tcp::Socket>(handle);
            while socket.can_send() {
                socket.send_slice(&[1; 65_536]).unwrap();
            }
            socket.register_send_waker(cx.waker());
            seeder.wake();
            Poll::<()>::Pending
        })
        .await
    }
}

async fn received(stream: &mut TunnelStream, period: Duration) -> f64 {
    let (started, mut bytes) = (Instant::now(), 0);
    let mut chunk = [0; 8192];
    while started.elapsed() < period {
        bytes += stream.read(&mut chunk).await.unwrap();
    }
    bytes as f64 / started.elapsed().as_secs_f64() / f64::from(1 << 20)
}

async fn measure(round_trip: u64, buffer: usize, idle: u16) {
    let swarm = Swarm::start(Duration::from_millis(round_trip));
    swarm.leecher.lock().receive_buffer = buffer;
    let mut quiet = Vec::new();
    for port in 0..idle {
        quiet.push(swarm.connect(7000 + port).await);
    }
    let speed = swarm.speed().await;
    let kilobytes = buffer / 1024;
    println!("{round_trip} ms, {kilobytes} KiB, {idle} idle: {speed:.1} MiB/s");
    swarm.seeder.stop();
    swarm.leecher.stop();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "takes minutes and needs an optimized build"]
async fn measures_the_speed_of_one_peer() {
    for round_trip in [50, 100, 200] {
        for kilobytes in [128, 1024, 1920, 3840] {
            measure(round_trip, kilobytes * 1024, 0).await;
        }
    }
    for round_trip in [0, 50] {
        measure(round_trip, 1 << 20, 0).await;
        measure(round_trip, 1 << 20, 100).await;
    }
}
