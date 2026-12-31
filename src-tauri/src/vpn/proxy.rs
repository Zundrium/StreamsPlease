use std::{
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, OnceLock},
    time::Duration,
};

use tokio::{
    io::{copy, split, AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Semaphore,
    task::AbortHandle,
    time::{sleep, timeout},
};

use super::{
    config::TunnelConfig,
    trackers::{TrackerBridge, BRIDGE},
    tunnel::{Tunnel, TunnelStream},
};

const MAX_CONNECTIONS: usize = 256;
const GREETING_TIMEOUT: Duration = Duration::from_secs(10);
const USER: &str = "vpn";
const GRANTED: u8 = 0;
const UNREACHABLE: u8 = 4;
const UNSUPPORTED: u8 = 7;

enum Target {
    Address(SocketAddr),
    Name(String, u16),
}

pub(super) struct Gateway {
    secret: String,
    port: u16,
    tunnel: Option<Arc<Tunnel>>,
    task: OnceLock<AbortHandle>,
}

fn refused(reason: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}

impl Gateway {
    // Without a tunnel every connection is refused, so a damaged configuration never leaks traffic.
    pub(super) async fn start(config: Option<TunnelConfig>) -> Result<Arc<Self>, String> {
        let failed = |error| format!("The VPN could not be started: {error}");
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await;
        let listener = listener.map_err(failed)?;
        let gateway = Arc::new(Self {
            secret: crate::room::new_ticket(),
            port: listener.local_addr().map_err(failed)?.port(),
            tunnel: config.map(Tunnel::start),
            task: OnceLock::new(),
        });
        let bridge = Arc::new(TrackerBridge::new(&gateway.url("socks5h"))?);
        let task = tokio::spawn(gateway.clone().listen(listener, bridge));
        let _ = gateway.task.set(task.abort_handle());
        Ok(gateway)
    }

    pub(super) fn stop(&self) {
        if let Some(task) = self.task.get() {
            task.abort();
        }
        if let Some(tunnel) = &self.tunnel {
            tunnel.stop();
        }
    }

    pub(super) fn url(&self, scheme: &str) -> String {
        format!("{scheme}://{USER}:{}@127.0.0.1:{}", self.secret, self.port)
    }

    pub(super) fn tunnel(&self) -> Option<&Arc<Tunnel>> {
        self.tunnel.as_ref()
    }

    async fn listen(self: Arc<Self>, listener: TcpListener, bridge: Arc<TrackerBridge>) {
        let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
        while let Ok(slot) = slots.clone().acquire_owned().await {
            let Ok((client, _)) = listener.accept().await else {
                sleep(Duration::from_millis(100)).await;
                continue;
            };
            let (gateway, bridge) = (self.clone(), bridge.clone());
            tokio::spawn(async move {
                let _slot = slot;
                let _ = gateway.serve(client, &bridge).await;
            });
        }
    }

    async fn serve(&self, mut client: TcpStream, bridge: &TrackerBridge) -> io::Result<()> {
        let target = timeout(GREETING_TIMEOUT, self.greet(&mut client)).await??;
        let Some(tunnel) = &self.tunnel else {
            return reply(&mut client, UNREACHABLE).await;
        };
        if matches!(target, Target::Address(address) if address == BRIDGE) {
            reply(&mut client, GRANTED).await?;
            return bridge.serve(client, tunnel).await;
        }
        let Ok(remote) = open(tunnel, target).await else {
            return reply(&mut client, UNREACHABLE).await;
        };
        reply(&mut client, GRANTED).await?;
        relay(client, remote).await
    }

    async fn greet(&self, client: &mut TcpStream) -> io::Result<Target> {
        client.set_nodelay(true)?;
        let [version, methods] = read(client).await?;
        let mut offered = vec![0; methods.into()];
        client.read_exact(&mut offered).await?;
        if version != 5 || !offered.contains(&2) {
            client.write_all(&[5, 0xff]).await?;
            return Err(refused("no password offered"));
        }
        client.write_all(&[5, 2]).await?;
        self.authenticate(client).await?;
        read_target(client).await
    }

    async fn authenticate(&self, client: &mut TcpStream) -> io::Result<()> {
        let [_version] = read(client).await?;
        let user = read_text(client).await?;
        let password = read_text(client).await?;
        if user != USER.as_bytes() || password != self.secret.as_bytes() {
            client.write_all(&[1, 1]).await?;
            return Err(refused("wrong password"));
        }
        client.write_all(&[1, 0]).await
    }
}

async fn read<const SIZE: usize>(client: &mut TcpStream) -> io::Result<[u8; SIZE]> {
    let mut bytes = [0; SIZE];
    client.read_exact(&mut bytes).await?;
    Ok(bytes)
}

async fn read_text(client: &mut TcpStream) -> io::Result<Vec<u8>> {
    let mut text = vec![0; client.read_u8().await?.into()];
    client.read_exact(&mut text).await?;
    Ok(text)
}

async fn read_target(client: &mut TcpStream) -> io::Result<Target> {
    let [version, command, _, kind] = read(client).await?;
    if version != 5 || command != 1 {
        reply(client, UNSUPPORTED).await?;
        return Err(refused("unsupported request"));
    }
    let ip: IpAddr = match kind {
        1 => Ipv4Addr::from(read::<4>(client).await?).into(),
        4 => Ipv6Addr::from(read::<16>(client).await?).into(),
        3 => return read_name(client).await,
        _ => return Err(refused("unsupported address")),
    };
    Ok(Target::Address((ip, client.read_u16().await?).into()))
}

async fn read_name(client: &mut TcpStream) -> io::Result<Target> {
    let name = String::from_utf8(read_text(client).await?);
    let name = name.map_err(|_| refused("invalid name"))?;
    Ok(Target::Name(name, client.read_u16().await?))
}

async fn reply(client: &mut TcpStream, code: u8) -> io::Result<()> {
    client.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await
}

async fn open(tunnel: &Arc<Tunnel>, target: Target) -> io::Result<TunnelStream> {
    let address = match target {
        Target::Address(address) => address,
        Target::Name(name, port) => tunnel.resolve(&name, port).await?,
    };
    tunnel.connect(address).await
}

async fn relay(client: TcpStream, remote: TunnelStream) -> io::Result<()> {
    let (mut client_reader, mut client_writer) = client.into_split();
    let (mut remote_reader, mut remote_writer) = split(remote);
    tokio::select! {
        sent = copy(&mut client_reader, &mut remote_writer) => sent?,
        received = copy(&mut remote_reader, &mut client_writer) => received?,
    };
    Ok(())
}
