use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};

use iroh::{Endpoint, EndpointAddr};
use tokio::{sync::mpsc, task::JoinHandle};

use super::{
    bind_endpoint, bind_online,
    host::listen_social,
    invite::{encode_invite, friend_code, parse_friend, RoomInvite},
    linked::Sponsor,
    protocol::{
        clean_name, read_frame, write_frame, CloseReason, EventSink, GuestMessage, HostMessage,
        LinkStatus, Participant, RoomEvent, RoomOutbound, Timing, TokenBucket, Welcome, ALPN,
        HOST_RATE, OUTBOUND_QUEUE_FRAMES,
    },
    social::{Opening, Social},
    transport::{Reader, Stream},
};

const RETRY_PAUSE: Duration = Duration::from_millis(500);

pub struct GuestSession {
    endpoint: Endpoint,
    host: EndpointAddr,
    link: Arc<GuestLink>,
    task: JoinHandle<()>,
    farewell: Duration,
    patience: Duration,
}

pub struct Joined {
    pub self_id: u32,
    pub host_name: String,
}

struct GuestLink {
    events: EventSink,
    outbound: Mutex<Option<mpsc::Sender<GuestMessage>>>,
    left: AtomicBool,
    pass: Mutex<String>,
}

struct Follower {
    endpoint: Endpoint,
    invite: RoomInvite,
    name: String,
    timing: Timing,
    link: Arc<GuestLink>,
}

struct Opened {
    stream: Stream,
    welcome: Welcome,
}

impl Opened {
    fn joined(&self) -> Joined {
        Joined {
            self_id: self.welcome.self_id,
            host_name: self.welcome.host_name.clone(),
        }
    }
}

enum OpenError {
    Unreachable,
    Refused(CloseReason),
    Invalid,
}

impl OpenError {
    fn message(self) -> String {
        match self {
            Self::Unreachable => {
                "The host did not answer. Check the invite code, that the room is still open and that you both have the latest StreamsPlease."
            }
            Self::Refused(CloseReason::Full) => "The room is full.",
            Self::Refused(CloseReason::Locked) => "The host locked the room.",
            Self::Refused(CloseReason::Removed) => "The host removed you from this room.",
            Self::Refused(_) => "The room has ended.",
            Self::Invalid => {
                "The host sent an unexpected reply. Both sides need the same StreamsPlease version."
            }
        }
        .to_string()
    }
}

async fn finish_join(endpoint: Endpoint, social: Option<Arc<Social>>, joined: bool) {
    if !joined {
        endpoint.close().await;
    } else if let Some(social) = social {
        listen_social(endpoint, social);
    }
}

impl GuestSession {
    pub async fn join(
        invite: RoomInvite,
        name: &str,
        events: EventSink,
        social: Option<Arc<Social>>,
    ) -> Result<(Self, Joined), String> {
        let endpoint = match social.as_deref() {
            Some(social) if invite.addr.ip_addrs().next().is_none() => bind_online(social).await?,
            social => bind_endpoint(social).await?,
        };
        let joined = Self::connect(endpoint.clone(), invite, name, events, Timing::default()).await;
        finish_join(endpoint, social, joined.is_ok()).await;
        joined
    }

    pub async fn connect(
        endpoint: Endpoint,
        invite: RoomInvite,
        name: &str,
        events: EventSink,
        timing: Timing,
    ) -> Result<(Self, Joined), String> {
        let follower = Follower::new(endpoint, invite, name, events, timing);
        let opened = follower.open().await.map_err(OpenError::message)?;
        let joined = opened.joined();
        Ok((Self::start(follower, opened), joined))
    }

    fn start(follower: Follower, opened: Opened) -> Self {
        Self {
            endpoint: follower.endpoint.clone(),
            host: follower.invite.addr.clone(),
            link: follower.link.clone(),
            farewell: follower.timing.farewell,
            patience: follower.timing.online,
            task: tokio::spawn(follower.run(opened)),
        }
    }

    pub fn endpoint(&self) -> &Endpoint {
        &self.endpoint
    }

    pub fn pass(&self) -> String {
        self.link.pass().clone()
    }

    pub fn device_invite(&self) -> Result<String, String> {
        encode_invite(&self.host, &self.pass())
    }

    pub fn sponsor(&self) -> Sponsor {
        Sponsor {
            endpoint: self.endpoint.clone(),
            host: self.host.clone(),
            pass: self.pass(),
            patience: self.patience,
        }
    }

    pub fn send(&self, message: RoomOutbound) -> Result<(), String> {
        message.validate()?;
        let message = match message {
            RoomOutbound::Status { status } => GuestMessage::Status { status },
            RoomOutbound::Ping { ping_id, sent_at } => GuestMessage::Ping { ping_id, sent_at },
            RoomOutbound::Playback { playing } => GuestMessage::Playback { playing },
            RoomOutbound::Enqueue { media } => GuestMessage::Enqueue { media },
            RoomOutbound::Dequeue { item } => GuestMessage::Dequeue { item },
            _ => return Err("Only the host can send this room message.".into()),
        };
        self.link.push(message);
        Ok(())
    }

    pub async fn close(self) {
        self.link.left.store(true, Ordering::SeqCst);
        self.link.push(GuestMessage::Bye {});
        let mut task = self.task;
        if tokio::time::timeout(self.farewell * 2, &mut task)
            .await
            .is_err()
        {
            task.abort();
        }
        self.endpoint.close().await;
    }
}

impl GuestLink {
    fn new(events: EventSink) -> Self {
        Self {
            events,
            outbound: Mutex::new(None),
            left: AtomicBool::new(false),
            pass: Mutex::default(),
        }
    }

    fn connected(&self, welcome: Welcome) {
        self.emit(RoomEvent::Link {
            status: LinkStatus::Connected,
        });
        self.emit(RoomEvent::State {
            state: welcome.state,
        });
        self.emit(RoomEvent::Roster {
            participants: welcome.roster,
        });
    }

    fn has_left(&self) -> bool {
        self.left.load(Ordering::SeqCst)
    }

    fn emit(&self, event: RoomEvent) -> bool {
        if self.has_left() || (self.events)(event) {
            return true;
        }
        self.left.store(true, Ordering::SeqCst);
        false
    }

    fn pass(&self) -> MutexGuard<'_, String> {
        self.pass
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn set_outbound(&self, outbound: Option<mpsc::Sender<GuestMessage>>) {
        *self
            .outbound
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = outbound;
    }

    fn push(&self, message: GuestMessage) {
        let mut outbound = self
            .outbound
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let overflowed = outbound
            .as_ref()
            .is_some_and(|queue| queue.try_send(message).is_err());
        if overflowed {
            *outbound = None;
        }
    }
}

impl Follower {
    fn new(
        endpoint: Endpoint,
        invite: RoomInvite,
        name: &str,
        events: EventSink,
        timing: Timing,
    ) -> Self {
        Self {
            endpoint,
            invite,
            name: clean_name(name),
            timing,
            link: Arc::new(GuestLink::new(events)),
        }
    }

    fn valid_roster(&self, roster: &[Participant], self_id: u32) -> bool {
        roster.iter().all(|person| {
            let Some(code) = &person.friend_code else {
                return true;
            };
            parse_friend(code).is_ok_and(|addr| {
                (person.host == (addr.id == self.invite.addr.id))
                    && (person.id == self_id || addr.id != self.endpoint.id())
            })
        })
    }

    async fn open(&self) -> Result<Opened, OpenError> {
        tokio::time::timeout(self.timing.connect, self.handshake())
            .await
            .unwrap_or(Err(OpenError::Unreachable))
    }

    async fn handshake(&self) -> Result<Opened, OpenError> {
        let connection = self
            .endpoint
            .connect(self.invite.addr.clone(), ALPN)
            .await
            .map_err(|_| OpenError::Unreachable)?;
        let mut stream = Stream::open(connection)
            .await
            .ok_or(OpenError::Unreachable)?;
        let reply = self.hello(&mut stream).await?;
        reply.validate().map_err(|_| OpenError::Invalid)?;
        self.welcome(stream, reply)
    }

    async fn hello(&self, stream: &mut Stream) -> Result<HostMessage, OpenError> {
        let hello = Opening::Hello {
            name: self.name.clone(),
            ticket: self.invite.ticket.clone(),
            friend_code: friend_code(&self.endpoint.addr()).ok(),
        };
        write_frame(&mut stream.send, &hello)
            .await
            .map_err(|_| OpenError::Unreachable)?;
        read_frame(&mut stream.recv)
            .await
            .map_err(|_| OpenError::Unreachable)
    }

    fn welcome(&self, stream: Stream, reply: HostMessage) -> Result<Opened, OpenError> {
        match reply {
            HostMessage::Welcome(welcome)
                if self.valid_roster(&welcome.roster, welcome.self_id) =>
            {
                *self.link.pass() = welcome.pass.clone();
                Ok(Opened { stream, welcome })
            }
            HostMessage::Closed { reason } => {
                stream.connection.close(0u32.into(), b"refused");
                Err(OpenError::Refused(reason))
            }
            _ => Err(OpenError::Invalid),
        }
    }

    async fn run(self, opened: Opened) {
        if let Some(reason) = self.follow_until_closed(opened).await {
            self.link.emit(RoomEvent::Closed { reason });
        }
        self.link.left.store(true, Ordering::SeqCst);
        self.endpoint.close().await;
    }

    async fn follow_until_closed(&self, mut opened: Opened) -> Option<CloseReason> {
        let self_id = opened.welcome.self_id;
        loop {
            match self.follow(opened).await {
                _ if self.link.has_left() => return None,
                Some(reason) => return Some(reason),
                None => {}
            }
            opened = match self.reconnect(self_id).await {
                Ok(reopened) => reopened?,
                Err(reason) => return Some(reason),
            };
        }
    }

    async fn reconnect(&self, self_id: u32) -> Result<Option<Opened>, CloseReason> {
        self.link.emit(RoomEvent::Link {
            status: LinkStatus::Reconnecting,
        });
        let opened = self.reopen().await?;
        if opened.welcome.self_id != self_id {
            return Err(CloseReason::HostLost);
        }
        Ok((!self.link.has_left()).then_some(opened))
    }

    async fn reopen(&self) -> Result<Opened, CloseReason> {
        let deadline = Instant::now() + self.timing.reconnect;
        loop {
            let remaining = remaining_time(deadline)?;
            match tokio::time::timeout(remaining, self.open()).await {
                Ok(Ok(opened)) => return Ok(opened),
                Ok(Err(OpenError::Refused(reason))) => return Err(reason),
                Ok(Err(OpenError::Invalid)) | Err(_) => return Err(CloseReason::HostLost),
                Ok(Err(OpenError::Unreachable)) => {
                    tokio::time::sleep(RETRY_PAUSE.min(remaining)).await
                }
            }
        }
    }

    async fn follow(&self, opened: Opened) -> Option<CloseReason> {
        let self_id = opened.welcome.self_id;
        let (outbound, queue) = mpsc::channel(OUTBOUND_QUEUE_FRAMES);
        let mut reader = opened.stream.start(queue, self.timing.farewell, |message| {
            matches!(message, GuestMessage::Bye {})
        });
        self.link.set_outbound(Some(outbound));
        self.link.connected(opened.welcome);
        let closed = self.read_host(&mut reader, self_id).await;
        self.link.set_outbound(None);
        reader.connection.close(0u32.into(), b"closed");
        closed
    }

    async fn read_host(&self, reader: &mut Reader, self_id: u32) -> Option<CloseReason> {
        let mut bucket = TokenBucket::new(HOST_RATE, Instant::now());
        loop {
            let message: HostMessage = reader.next(self.timing.silence).await?;
            let event = match self.checked_event(message, self_id, &mut bucket) {
                Ok(event) => event,
                Err(reason) => return Some(reason),
            };
            if !self.forward(reader, event) {
                return None;
            }
        }
    }

    fn forward(&self, reader: &mut Reader, event: RoomEvent) -> bool {
        if let Some(route) = reader.route_changed(0) {
            self.link.emit(route);
        }
        self.link.emit(event)
    }

    fn checked_event(
        &self,
        message: HostMessage,
        self_id: u32,
        bucket: &mut TokenBucket,
    ) -> Result<RoomEvent, CloseReason> {
        if !bucket.allow(Instant::now()) || message.validate().is_err() {
            return Err(CloseReason::Failed);
        }
        self.event(message, self_id)
    }

    fn event(&self, message: HostMessage, self_id: u32) -> Result<RoomEvent, CloseReason> {
        match message {
            HostMessage::Welcome(_) => Err(CloseReason::Failed),
            HostMessage::Closed { reason } => Err(reason),
            HostMessage::State { state } => Ok(RoomEvent::State { state }),
            HostMessage::Queue { items } => Ok(RoomEvent::Queue { items }),
            HostMessage::Roster { participants } if self.valid_roster(&participants, self_id) => {
                Ok(RoomEvent::Roster { participants })
            }
            HostMessage::Roster { .. } => Err(CloseReason::Failed),
            HostMessage::Pong(pong) => Ok(RoomEvent::Pong(pong)),
        }
    }
}

fn remaining_time(deadline: Instant) -> Result<Duration, CloseReason> {
    deadline
        .checked_duration_since(Instant::now())
        .ok_or(CloseReason::HostLost)
}
