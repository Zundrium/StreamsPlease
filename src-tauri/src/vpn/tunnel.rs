use std::{
    collections::VecDeque,
    future::poll_fn,
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    pin::Pin,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, OnceLock,
    },
    task::{Context, Poll},
    time::{Duration, Instant},
};

use boringtun::{
    noise::{errors::WireGuardError, Tunn, TunnResult},
    x25519::{PublicKey, StaticSecret},
};
use smoltcp::{
    iface::{Config, Interface, SocketHandle, SocketSet},
    phy::{self, Device, DeviceCapabilities, Medium},
    socket::{dns, tcp, udp, Socket},
    time::Instant as StackInstant,
    wire::{HardwareAddress, IpAddress, IpCidr},
};
use socket2::SockRef;
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    net::UdpSocket,
    sync::Notify,
    task::AbortHandle,
    time::{sleep, timeout},
};

use super::config::{Server, TunnelConfig};

const TICK: Duration = Duration::from_millis(250);
const RETRY: Duration = Duration::from_secs(2);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(15);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(10);
const LINGER: Duration = Duration::from_secs(10);
// One round trip carries at most one buffer, so these sizes cap the speed of each peer. Unused parts take no memory.
#[cfg(desktop)]
const RECEIVE_BUFFER: usize = 3840 * 1024;
#[cfg(not(desktop))]
const RECEIVE_BUFFER: usize = 1920 * 1024;
#[cfg(desktop)]
const SEND_BUFFER: usize = 256 * 1024;
#[cfg(not(desktop))]
const SEND_BUFFER: usize = 64 * 1024;
const LINK_BUFFER: usize = 4 * 1024 * 1024;
const DATAGRAM_BUFFER: usize = 8 * 1024;
const MAX_DATAGRAM: usize = 65_535;
const MAX_BATCH: usize = 64;
const FIRST_PORT: u16 = 49_152;

struct Packets {
    inbound: VecDeque<Vec<u8>>,
    outbound: VecDeque<Vec<u8>>,
    mtu: usize,
}

impl Packets {
    fn new(mtu: usize) -> Self {
        Self {
            inbound: VecDeque::new(),
            outbound: VecDeque::new(),
            mtu,
        }
    }
}

struct Inbound(Vec<u8>);

struct Outbound<'a>(&'a mut VecDeque<Vec<u8>>);

impl phy::RxToken for Inbound {
    fn consume<R, F: FnOnce(&[u8]) -> R>(self, read: F) -> R {
        read(&self.0)
    }
}

impl phy::TxToken for Outbound<'_> {
    fn consume<R, F: FnOnce(&mut [u8]) -> R>(self, len: usize, write: F) -> R {
        let mut packet = vec![0; len];
        let result = write(&mut packet);
        self.0.push_back(packet);
        result
    }
}

impl Device for Packets {
    type RxToken<'a> = Inbound;
    type TxToken<'a> = Outbound<'a>;

    fn receive(&mut self, _: StackInstant) -> Option<(Inbound, Outbound<'_>)> {
        let packet = self.inbound.pop_front()?;
        Some((Inbound(packet), Outbound(&mut self.outbound)))
    }

    fn transmit(&mut self, _: StackInstant) -> Option<Outbound<'_>> {
        Some(Outbound(&mut self.outbound))
    }

    fn capabilities(&self) -> DeviceCapabilities {
        let mut capabilities = DeviceCapabilities::default();
        capabilities.medium = Medium::Ip;
        capabilities.max_transmission_unit = self.mtu;
        capabilities
    }
}

pub(super) struct Stack {
    pub(super) interface: Interface,
    pub(super) sockets: SocketSet<'static>,
    pub(super) dns: SocketHandle,
    pub(super) receive_buffer: usize,
    packets: Packets,
    closing: Vec<(SocketHandle, Instant)>,
    next_port: u16,
    ipv6: bool,
}

fn random_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher, RandomState};
    RandomState::new().build_hasher().finish()
}

fn open_interface(config: &TunnelConfig, packets: &mut Packets) -> Interface {
    let mut options = Config::new(HardwareAddress::Ip);
    options.random_seed = random_seed();
    let mut interface = Interface::new(options, packets, StackInstant::now());
    interface.update_ip_addrs(|list| {
        for (ip, prefix) in &config.addresses {
            let _ = list.push(IpCidr::new((*ip).into(), *prefix));
        }
    });
    for (ip, _) in &config.addresses {
        add_route(&mut interface, *ip);
    }
    interface
}

fn add_route(interface: &mut Interface, gateway: IpAddr) {
    let _ = match gateway {
        IpAddr::V4(ip) => interface.routes_mut().add_default_ipv4_route(ip),
        IpAddr::V6(ip) => interface.routes_mut().add_default_ipv6_route(ip),
    };
}

impl Stack {
    fn new(config: &TunnelConfig) -> Self {
        let mut packets = Packets::new(config.mtu);
        let mut sockets = SocketSet::new(Vec::new());
        let dns = sockets.add(dns_socket(config));
        Self {
            interface: open_interface(config, &mut packets),
            sockets,
            dns,
            receive_buffer: RECEIVE_BUFFER,
            packets,
            closing: Vec::new(),
            next_port: FIRST_PORT + (random_seed() % 16_000) as u16,
            ipv6: config.addresses.iter().any(|(ip, _)| ip.is_ipv6()),
        }
    }

    fn poll(&mut self) -> Duration {
        let now = StackInstant::now();
        self.interface
            .poll(now, &mut self.packets, &mut self.sockets);
        self.reap();
        let next = self.interface.poll_delay(now, &self.sockets);
        next.map_or(TICK, Duration::from).min(TICK)
    }

    fn reap(&mut self) {
        let sockets = &mut self.sockets;
        self.closing.retain(|(handle, since)| {
            let socket = sockets.get_mut::<tcp::Socket>(*handle);
            let closed = !socket.is_open() && socket.remote_endpoint().is_none();
            if closed || since.elapsed() > 2 * LINGER {
                sockets.remove(*handle);
                return false;
            }
            if since.elapsed() > LINGER {
                socket.abort();
            }
            true
        });
    }

    fn port(&mut self) -> u16 {
        self.next_port = self.next_port.checked_add(1).unwrap_or(FIRST_PORT);
        self.next_port
    }

    fn connect(&mut self, address: SocketAddr) -> io::Result<SocketHandle> {
        if address.is_ipv6() && !self.ipv6 {
            return Err(io::ErrorKind::NetworkUnreachable.into());
        }
        let mut socket = tcp_socket(self.receive_buffer);
        let port = self.port();
        socket
            .connect(self.interface.context(), address, port)
            .map_err(|_| io::ErrorKind::AddrNotAvailable)?;
        Ok(self.sockets.add(socket))
    }

    fn bind_udp(&mut self) -> io::Result<SocketHandle> {
        let buffer = || {
            udp::PacketBuffer::new(
                vec![udp::PacketMetadata::EMPTY; 8],
                vec![0; DATAGRAM_BUFFER],
            )
        };
        let mut socket = udp::Socket::new(buffer(), buffer());
        let port = self.port();
        socket
            .bind(port)
            .map_err(|_| io::ErrorKind::AddrNotAvailable)?;
        Ok(self.sockets.add(socket))
    }

    fn tcp(&mut self, handle: SocketHandle) -> &mut tcp::Socket<'static> {
        self.sockets.get_mut(handle)
    }

    fn udp(&mut self, handle: SocketHandle) -> &mut udp::Socket<'static> {
        self.sockets.get_mut(handle)
    }
}

fn dns_socket(config: &TunnelConfig) -> dns::Socket<'static> {
    let servers: Vec<IpAddress> = config.dns.iter().map(|ip| (*ip).into()).collect();
    dns::Socket::new(&servers, Vec::new())
}

fn tcp_socket(receive_buffer: usize) -> tcp::Socket<'static> {
    let mut socket = tcp::Socket::new(
        tcp::SocketBuffer::new(vec![0; receive_buffer]),
        tcp::SocketBuffer::new(vec![0; SEND_BUFFER]),
    );
    socket.set_congestion_control(tcp::CongestionControl::Cubic);
    socket.set_nagle_enabled(false);
    socket.set_keep_alive(Some(smoltcp::time::Duration::from_secs(30)));
    socket.set_timeout(Some(smoltcp::time::Duration::from_secs(60)));
    socket
}

pub(super) struct Tunnel {
    stack: Mutex<Stack>,
    wake: Notify,
    connected: AtomicBool,
    problem: Mutex<Option<String>>,
    task: OnceLock<AbortHandle>,
}

impl Tunnel {
    pub(super) fn start(config: TunnelConfig) -> Arc<Self> {
        let tunnel = Arc::new(Self {
            stack: Mutex::new(Stack::new(&config)),
            wake: Notify::new(),
            connected: AtomicBool::new(false),
            problem: Mutex::default(),
            task: OnceLock::new(),
        });
        let task = tokio::spawn(tunnel.clone().run(config));
        let _ = tunnel.task.set(task.abort_handle());
        tunnel
    }

    pub(super) fn stop(&self) {
        if let Some(task) = self.task.get() {
            task.abort();
        }
        self.report(false, None);
        for (_, socket) in self.lock().sockets.iter_mut() {
            if let Socket::Tcp(socket) = socket {
                socket.abort();
            }
        }
    }

    pub(super) fn is_connected(&self) -> bool {
        self.connected.load(Ordering::Relaxed)
    }

    pub(super) fn problem(&self) -> Option<String> {
        self.problem.lock().ok().and_then(|problem| problem.clone())
    }

    pub(super) fn lock(&self) -> MutexGuard<'_, Stack> {
        self.stack
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(super) fn wake(&self) {
        self.wake.notify_one();
    }

    fn report(&self, connected: bool, problem: Option<String>) {
        if self.connected.swap(connected, Ordering::Relaxed) && connected {
            return;
        }
        if let Ok(mut current) = self.problem.lock() {
            *current = problem;
        }
    }

    async fn run(self: Arc<Self>, config: TunnelConfig) {
        loop {
            if let Err(problem) = self.session(&config).await {
                self.report(false, Some(problem));
            }
            sleep(RETRY).await;
        }
    }

    async fn session(&self, config: &TunnelConfig) -> Result<(), String> {
        let link = Link::open(&config.server).await?;
        let mut noise = Noise::new(config);
        let opened = Instant::now();
        while noise.tick() {
            if noise.is_connected() {
                self.report(true, None);
            } else if opened.elapsed() > HANDSHAKE_TIMEOUT {
                break;
            }
            self.exchange(&mut noise, &link).await;
        }
        Err("The VPN server does not answer. Check the configuration and your connection.".into())
    }

    async fn exchange(&self, noise: &mut Noise, link: &Link) {
        let wait = self.poll(noise);
        for datagram in noise.outgoing.drain(..) {
            let _ = link.socket.send_to(&datagram, link.remote).await;
        }
        tokio::select! {
            () = link.receive(noise) => {}
            () = self.wake.notified() => {}
            () = sleep(wait) => {}
        }
    }

    fn poll(&self, noise: &mut Noise) -> Duration {
        let mut stack = self.lock();
        stack.packets.inbound.extend(noise.incoming.drain(..));
        let wait = stack.poll();
        for packet in stack.packets.outbound.drain(..) {
            noise.seal(&packet);
        }
        wait
    }

    pub(super) async fn connect(self: &Arc<Self>, address: SocketAddr) -> io::Result<TunnelStream> {
        let handle = self.lock().connect(address)?;
        let stream = TunnelStream {
            tunnel: self.clone(),
            handle,
        };
        self.wake();
        timeout(CONNECT_TIMEOUT, poll_fn(|cx| stream.poll_open(cx)))
            .await
            .map_err(|_| io::ErrorKind::TimedOut)??;
        Ok(stream)
    }

    pub(super) fn datagrams(self: &Arc<Self>, remote: SocketAddr) -> io::Result<TunnelDatagrams> {
        let handle = self.lock().bind_udp()?;
        Ok(TunnelDatagrams {
            tunnel: self.clone(),
            handle,
            remote,
        })
    }
}

struct Link {
    socket: UdpSocket,
    remote: SocketAddr,
}

impl Link {
    async fn open(server: &Server) -> Result<Self, String> {
        let remote = resolve(server)
            .await
            .ok_or("The VPN server could not be found. Check your internet connection.")?;
        let local: IpAddr = match remote {
            SocketAddr::V4(_) => Ipv4Addr::UNSPECIFIED.into(),
            SocketAddr::V6(_) => Ipv6Addr::UNSPECIFIED.into(),
        };
        let socket = UdpSocket::bind((local, 0))
            .await
            .map_err(|error| format!("The VPN connection could not be opened: {error}"))?;
        // The small default on Windows drops packets as soon as several peers send at once.
        let _ = SockRef::from(&socket).set_recv_buffer_size(LINK_BUFFER);
        Ok(Self { socket, remote })
    }

    async fn receive(&self, noise: &mut Noise) {
        // Windows reports an unreachable server as a receive error, so the loop must not spin on it.
        if self.socket.readable().await.is_err() {
            return sleep(TICK).await;
        }
        for _ in 0..MAX_BATCH {
            match self.socket.try_recv_from(&mut noise.datagram) {
                Ok((size, from)) if from == self.remote => noise.open(size),
                Ok(_) => {}
                Err(_) => return,
            }
        }
    }
}

async fn resolve(server: &Server) -> Option<SocketAddr> {
    let lookup = tokio::net::lookup_host((server.host.as_str(), server.port));
    let found: Vec<_> = timeout(RESOLVE_TIMEOUT, lookup).await.ok()?.ok()?.collect();
    let ipv4 = found.iter().find(|address| address.is_ipv4());
    ipv4.or(found.first()).copied()
}

struct Noise {
    tunn: Tunn,
    datagram: Vec<u8>,
    scratch: Vec<u8>,
    incoming: Vec<Vec<u8>>,
    outgoing: Vec<Vec<u8>>,
}

fn open_tunn(config: &TunnelConfig) -> Tunn {
    Tunn::new(
        StaticSecret::from(config.private_key),
        PublicKey::from(config.public_key),
        config.preshared_key,
        Some(config.keepalive),
        random_seed() as u32 >> 8,
        None,
    )
}

impl Noise {
    fn new(config: &TunnelConfig) -> Self {
        let mut noise = Self {
            tunn: open_tunn(config),
            datagram: vec![0; MAX_DATAGRAM],
            scratch: vec![0; MAX_DATAGRAM],
            incoming: Vec::new(),
            outgoing: Vec::new(),
        };
        noise.greet();
        noise
    }

    fn greet(&mut self) {
        let greeting = self
            .tunn
            .format_handshake_initiation(&mut self.scratch, true);
        if let TunnResult::WriteToNetwork(bytes) = greeting {
            self.outgoing.push(bytes.to_vec());
        }
    }

    fn is_connected(&self) -> bool {
        self.tunn.time_since_last_handshake().is_some()
    }

    fn tick(&mut self) -> bool {
        match self.tunn.update_timers(&mut self.scratch) {
            TunnResult::WriteToNetwork(bytes) => self.outgoing.push(bytes.to_vec()),
            TunnResult::Err(WireGuardError::ConnectionExpired) => return false,
            _ => {}
        }
        true
    }

    fn seal(&mut self, packet: &[u8]) {
        if let TunnResult::WriteToNetwork(bytes) = self.tunn.encapsulate(packet, &mut self.scratch)
        {
            self.outgoing.push(bytes.to_vec());
        }
    }

    fn open(&mut self, size: usize) {
        let mut input = &self.datagram[..size];
        loop {
            match self.tunn.decapsulate(None, input, &mut self.scratch) {
                TunnResult::WriteToNetwork(bytes) => self.outgoing.push(bytes.to_vec()),
                TunnResult::WriteToTunnelV4(bytes, _) | TunnResult::WriteToTunnelV6(bytes, _) => {
                    return self.incoming.push(bytes.to_vec());
                }
                _ => return,
            }
            input = &[];
        }
    }
}

pub(super) struct TunnelStream {
    tunnel: Arc<Tunnel>,
    handle: SocketHandle,
}

impl TunnelStream {
    fn poll_open(&self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let mut stack = self.tunnel.lock();
        let socket = stack.tcp(self.handle);
        match socket.state() {
            tcp::State::SynSent | tcp::State::SynReceived => {
                socket.register_send_waker(cx.waker());
                Poll::Pending
            }
            tcp::State::Closed => Poll::Ready(Err(io::ErrorKind::ConnectionRefused.into())),
            _ => Poll::Ready(Ok(())),
        }
    }
}

type Done = Poll<io::Result<()>>;

impl AsyncRead for TunnelStream {
    fn poll_read(self: Pin<&mut Self>, cx: &mut Context<'_>, buffer: &mut ReadBuf<'_>) -> Done {
        let mut stack = self.tunnel.lock();
        let socket = stack.tcp(self.handle);
        if socket.can_recv() {
            let read = socket.recv_slice(buffer.initialize_unfilled());
            buffer.advance(read.unwrap_or_default());
            self.tunnel.wake();
        } else if socket.may_recv() {
            socket.register_recv_waker(cx.waker());
            return Poll::Pending;
        }
        Poll::Ready(Ok(()))
    }
}

impl AsyncWrite for TunnelStream {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<io::Result<usize>> {
        let mut stack = self.tunnel.lock();
        let socket = stack.tcp(self.handle);
        if socket.may_send() && !socket.can_send() {
            socket.register_send_waker(cx.waker());
            return Poll::Pending;
        }
        let sent = socket.send_slice(bytes);
        self.tunnel.wake();
        Poll::Ready(sent.map_err(|_| io::ErrorKind::BrokenPipe.into()))
    }

    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.tunnel.lock().tcp(self.handle).close();
        self.tunnel.wake();
        Poll::Ready(Ok(()))
    }
}

impl Drop for TunnelStream {
    fn drop(&mut self) {
        let mut stack = self.tunnel.lock();
        stack.tcp(self.handle).close();
        stack.closing.push((self.handle, Instant::now()));
        self.tunnel.wake();
    }
}

pub(super) struct TunnelDatagrams {
    tunnel: Arc<Tunnel>,
    handle: SocketHandle,
    remote: SocketAddr,
}

impl TunnelDatagrams {
    pub(super) fn send(&self, bytes: &[u8]) -> io::Result<()> {
        let sent = self
            .tunnel
            .lock()
            .udp(self.handle)
            .send_slice(bytes, self.remote);
        self.tunnel.wake();
        sent.map_err(|_| io::ErrorKind::NetworkUnreachable.into())
    }

    pub(super) async fn receive(&self) -> Vec<u8> {
        poll_fn(|cx| self.poll_receive(cx)).await
    }

    fn poll_receive(&self, cx: &mut Context<'_>) -> Poll<Vec<u8>> {
        let mut stack = self.tunnel.lock();
        let socket = stack.udp(self.handle);
        while let Ok((bytes, meta)) = socket.recv() {
            if meta.endpoint == self.remote.into() {
                return Poll::Ready(bytes.to_vec());
            }
        }
        socket.register_recv_waker(cx.waker());
        Poll::Pending
    }
}

impl Drop for TunnelDatagrams {
    fn drop(&mut self) {
        self.tunnel.lock().sockets.remove(self.handle);
    }
}
