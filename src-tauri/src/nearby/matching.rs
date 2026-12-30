use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use iroh::{
    endpoint::{presets, Connection, Incoming, IncomingAddr},
    Endpoint, RelayMode, TransportAddr,
};
use tauri::{AppHandle, Manager};
use tokio::{
    sync::oneshot,
    time::{sleep, timeout},
};

use super::{
    discovery::Discovery, port, private, Event, Events, Kind, Platform, Target, CANCELLED, MISSING,
    UNAVAILABLE,
};
use crate::room::{new_ticket, read_frame, write_frame, Stream};

const HELLO: Duration = Duration::from_secs(5);
const DECISION: Duration = Duration::from_secs(60);
const EXPIRED: &str = "The pairing request expired. Choose the device again.";
const DECLINED: &str = "The devices did not confirm the same request.";
const BUSY: &str = "Finish the other pairing request first.";

#[derive(Default, Clone)]
pub(crate) struct Confirmation(Arc<Mutex<Option<Pending>>>);

struct Pending {
    id: String,
    answer: Option<oneshot::Sender<bool>>,
}

struct Prompt<'a> {
    confirmation: &'a Confirmation,
    events: &'a Events,
    id: String,
    matched: bool,
}

pub(crate) struct Offer {
    pub(crate) endpoint: Endpoint,
    _discovery: Discovery,
    name: String,
    events: Events,
    confirmation: Confirmation,
}

pub(crate) struct Verified {
    pub stream: Stream,
    pub address: SocketAddr,
}

impl Kind {
    pub(super) fn alpn(self) -> &'static [u8] {
        match self {
            Self::Profile => b"streamsplease/nearby/profile/1",
            Self::Tv => b"streamsplease/nearby/tv/1",
        }
    }
}

fn digits(connection: &Connection) -> Result<String, String> {
    let mut bytes = [0; 8];
    let label = b"EXPORTER-StreamsPlease-nearby-v1";
    connection
        .export_keying_material(&mut bytes, label, connection.alpn())
        .map_err(|_| UNAVAILABLE)?;
    Ok(format!("{:06}", u64::from_be_bytes(bytes) % 1_000_000))
}

impl Confirmation {
    fn reserve(&self) -> Result<(String, oneshot::Receiver<bool>), String> {
        let mut current = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if current.is_some() {
            return Err(BUSY.into());
        }
        let id = new_ticket();
        let (sender, receiver) = oneshot::channel();
        *current = Some(Pending {
            id: id.clone(),
            answer: Some(sender),
        });
        Ok((id, receiver))
    }

    pub(super) fn decide(&self, id: &str, accept: bool) -> Result<(), String> {
        let mut current = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let answer = current
            .as_mut()
            .filter(|pending| pending.id == id)
            .and_then(|pending| pending.answer.take())
            .ok_or(EXPIRED)?;
        answer.send(accept).map_err(|_| EXPIRED.into())
    }

    pub(super) async fn compare(
        &self,
        events: &Events,
        name: String,
        stream: &mut Stream,
    ) -> Result<(), String> {
        let digits = digits(&stream.connection)?;
        let (id, decision) = self.reserve()?;
        let mut prompt = Prompt::new(self, events, id);
        prompt.show(name, digits)?;
        wait_for_both(stream, decision).await?;
        prompt.matched = true;
        Ok(())
    }
}

impl<'a> Prompt<'a> {
    fn new(confirmation: &'a Confirmation, events: &'a Events, id: String) -> Self {
        Self {
            confirmation,
            events,
            id,
            matched: false,
        }
    }

    fn show(&self, name: String, digits: String) -> Result<(), String> {
        let request = self.id.clone();
        self.events
            .send(Event::Compare {
                request,
                digits,
                name,
            })
            .map_err(|_| CANCELLED.into())
    }
}

async fn wait_for_both(
    stream: &mut Stream,
    decision: oneshot::Receiver<bool>,
) -> Result<(), String> {
    let connection = stream.connection.clone();
    tokio::select! {
        _ = connection.closed() => Err(DECLINED.into()),
        result = timeout(DECISION, agree(stream, decision)) => result.map_err(|_| EXPIRED)?,
    }
}

impl Drop for Prompt<'_> {
    fn drop(&mut self) {
        if let Ok(mut current) = self.confirmation.0.lock() {
            current.take_if(|pending| pending.id == self.id);
        }
        let _ = self.events.send(Event::Dismiss {
            request: self.id.clone(),
            matched: self.matched,
        });
    }
}

async fn agree(stream: &mut Stream, decision: oneshot::Receiver<bool>) -> Result<(), String> {
    let local = async {
        if !decision.await.unwrap_or(false) {
            return Err(DECLINED.to_owned());
        }
        write_frame(&mut stream.send, &true).await
    };
    let remote = async {
        match read_frame::<_, bool>(&mut stream.recv).await {
            Ok(true) => Ok(()),
            _ => Err(DECLINED.to_owned()),
        }
    };
    tokio::try_join!(local, remote).map(|_| ())
}

pub(crate) async fn bind(kind: Kind) -> Result<Endpoint, String> {
    Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .alpns(vec![kind.alpn().to_vec()])
        .bind()
        .await
        .map_err(|_| UNAVAILABLE.into())
}

impl Offer {
    pub(crate) async fn start(app: AppHandle, kind: Kind, events: Events) -> Result<Self, String> {
        let confirmation = app.state::<super::Nearby>().confirmation.clone();
        let endpoint = bind(kind).await?;
        let device = Platform::local(kind).device(endpoint.id());
        let discovery = Discovery::publish(app, &device.id, port(&endpoint)?).await?;
        Ok(Self {
            endpoint,
            _discovery: discovery,
            name: device.name,
            events,
            confirmation,
        })
    }

    async fn attempt(&self, incoming: Incoming) -> Result<Verified, String> {
        let (mut peer, platform) = timeout(HELLO, receive(incoming))
            .await
            .map_err(|_| MISSING)??;
        let name = platform.label().to_owned();
        self.confirmation
            .compare(&self.events, name, &mut peer.stream)
            .await?;
        Ok(peer)
    }

    pub(crate) async fn accept(&self) -> Result<Verified, String> {
        let name = self.name.clone();
        self.events
            .send(Event::Visible { name })
            .map_err(|_| CANCELLED)?;
        while let Some(incoming) = self.endpoint.accept().await {
            if let Ok(peer) = self.attempt(incoming).await {
                return Ok(peer);
            }
            sleep(Duration::from_millis(500)).await;
        }
        Err(CANCELLED.into())
    }
}

async fn receive(incoming: Incoming) -> Result<(Verified, Platform), String> {
    let IncomingAddr::Ip(address) = incoming.remote_addr() else {
        return Err(MISSING.into());
    };
    if !private(address.ip()) {
        return Err(MISSING.into());
    }
    let connection = incoming.await.map_err(|_| MISSING)?;
    let (send, mut recv) = connection.accept_bi().await.map_err(|_| MISSING)?;
    let platform = read_frame(&mut recv).await?;
    let stream = Stream::new(connection, send, recv);
    Ok((Verified { stream, address }, platform))
}

impl Target {
    pub(crate) async fn connect(&self, endpoint: &Endpoint) -> Result<Verified, String> {
        tokio::select! {
            _ = self.search.cancelled() => Err(CANCELLED.into()),
            result = self.match_device(endpoint) => result,
        }
    }

    async fn match_device(&self, endpoint: &Endpoint) -> Result<Verified, String> {
        let mut peer = timeout(HELLO, self.dial(endpoint))
            .await
            .map_err(|_| MISSING)??;
        self.confirmation
            .compare(&self.search.events, self.name.clone(), &mut peer.stream)
            .await?;
        Ok(peer)
    }

    async fn dial(&self, endpoint: &Endpoint) -> Result<Verified, String> {
        let alpn = self.search.kind.alpn();
        let connection = endpoint
            .connect(self.address.clone(), alpn)
            .await
            .map_err(|_| MISSING)?;
        let address = direct_address(&connection).ok_or(MISSING)?;
        let mut stream = Stream::open(connection).await.ok_or(MISSING)?;
        write_frame(&mut stream.send, &Platform::local(Kind::Profile)).await?;
        Ok(Verified { stream, address })
    }
}

pub(crate) fn direct_address(connection: &Connection) -> Option<SocketAddr> {
    connection
        .paths()
        .iter()
        .find_map(|path| match path.remote_addr() {
            TransportAddr::Ip(address) if private(address.ip()) && path.is_selected() => {
                Some(*address)
            }
            _ => None,
        })
}
