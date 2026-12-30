use std::time::{Duration, Instant};

use iroh::{endpoint::Connection, PublicKey};
use tokio::sync::mpsc;

use super::{HostRoom, Peer, PeerTable};
use crate::room::{
    invite::{new_ticket, parse_friend},
    protocol::{
        clean_name, write_frame, CloseReason, GuestMessage, HostMessage, PeerLeftReason, RoomEvent,
        TokenBucket, Welcome, GUEST_RATE, OUTBOUND_QUEUE_FRAMES,
    },
    transport::{say_farewell, Reader, Stream},
};

pub(super) struct Joining {
    name: String,
    ticket: String,
    friend_code: Option<String>,
}

impl Joining {
    pub(super) fn new(name: String, ticket: String, friend_code: Option<String>) -> Self {
        Self {
            name,
            ticket,
            friend_code,
        }
    }

    pub(super) fn valid(&self, peer: PublicKey) -> bool {
        self.ticket.len() <= 64
            && self.name.len() <= 128
            && self
                .friend_code
                .as_ref()
                .is_none_or(|code| parse_friend(code).is_ok_and(|addr| addr.id == peer))
    }

    fn joined(self, id: u32, person: u32) -> RoomEvent {
        RoomEvent::PeerJoined {
            id,
            person,
            name: clean_name(&self.name),
            friend_code: self.friend_code,
        }
    }
}

#[derive(Clone, Copy)]
struct PeerLink {
    id: u32,
    link: u64,
}

struct Admission {
    peer: PeerLink,
    outbound: mpsc::Receiver<HostMessage>,
}

impl HostRoom {
    pub(super) async fn serve_guest(&self, stream: Stream, guest: Joining) {
        match self.admit(&stream.connection, guest) {
            Ok(admission) => {
                let reader = stream.start(admission.outbound, self.timing.farewell, |message| {
                    matches!(message, HostMessage::Closed { .. })
                });
                self.read_guest(reader, admission.peer).await;
            }
            Err(reason) => self.refuse(stream, reason).await,
        }
    }

    async fn refuse(&self, mut stream: Stream, reason: CloseReason) {
        let closed = HostMessage::Closed { reason };
        if write_frame(&mut stream.send, &closed).await.is_ok() {
            say_farewell(&stream.connection, &mut stream.send, self.timing.farewell).await;
        }
        stream.connection.close(0u32.into(), b"refused");
    }

    fn admit(&self, connection: &Connection, guest: Joining) -> Result<Admission, CloseReason> {
        let mut table = self.table();
        let endpoint = connection.remote_id();
        table.forget_lost(self.timing.reconnect * 2);
        let (id, person) = table.seat(endpoint, &guest.ticket)?;
        if let Some(moved) = table.other_seat(endpoint, id) {
            self.drop_peer(&mut table, moved, PeerLeftReason::Left);
        }
        table.remember_seat(endpoint, person);
        let admission = table.connect(connection, id, person, &self.host_name);
        self.emit(&mut table, guest.joined(id, person));
        Ok(admission)
    }

    async fn read_guest(&self, mut reader: Reader, peer: PeerLink) {
        let mut bucket = TokenBucket::new(GUEST_RATE, Instant::now());
        let reason = loop {
            let message = reader.next(self.timing.silence).await;
            let event = match peer.event(message, &mut bucket) {
                Ok(event) => event,
                Err(reason) => break reason,
            };
            if !self.forward(peer, event, &mut reader) {
                return;
            }
        };
        self.disconnected(peer, reason);
    }

    fn disconnected(&self, peer: PeerLink, reason: PeerLeftReason) {
        let mut table = self.table();
        if table.is_current(peer.id, peer.link) {
            self.drop_peer(&mut table, peer.id, reason);
        }
    }

    fn forward(&self, peer: PeerLink, event: RoomEvent, reader: &mut Reader) -> bool {
        let mut table = self.table();
        if !table.is_current(peer.id, peer.link) {
            return false;
        }
        if let Some(route) = reader.route_changed(peer.id) {
            self.emit(&mut table, route);
        }
        self.emit(&mut table, event);
        true
    }
}

impl PeerLink {
    fn event(
        self,
        message: Option<GuestMessage>,
        bucket: &mut TokenBucket,
    ) -> Result<RoomEvent, PeerLeftReason> {
        let message = message.ok_or(PeerLeftReason::Lost)?;
        if !bucket.allow(Instant::now()) || message.validate().is_err() {
            return Err(PeerLeftReason::Lost);
        }
        message.event(self.id).ok_or(PeerLeftReason::Left)
    }
}

impl GuestMessage {
    fn event(self, id: u32) -> Option<RoomEvent> {
        Some(match self {
            Self::Bye {} => return None,
            Self::Status { status } => RoomEvent::PeerStatus { id, status },
            Self::Ping { ping_id, sent_at } => RoomEvent::PeerPing {
                id,
                ping_id,
                sent_at,
            },
            Self::Playback { playing } => RoomEvent::PeerPlayback { id, playing },
            Self::Enqueue { media } => RoomEvent::PeerEnqueue { id, media },
            Self::Dequeue { item } => RoomEvent::PeerDequeue { id, item },
        })
    }
}

impl PeerTable {
    fn forget_lost(&mut self, memory: Duration) {
        let now = Instant::now();
        self.lost
            .retain(|_, lost| now.saturating_duration_since(lost.at) < memory);
    }

    fn other_seat(&self, endpoint: PublicKey, id: u32) -> Option<u32> {
        self.peers
            .iter()
            .find(|(other, peer)| **other != id && peer.endpoint_id == endpoint)
            .map(|(other, _)| *other)
    }

    fn connect(&mut self, connection: &Connection, id: u32, person: u32, host: &str) -> Admission {
        let pass = self.passes.entry(person).or_insert_with(new_ticket).clone();
        self.last_link += 1;
        let link = self.last_link;
        let (outbound, queue) = mpsc::channel(OUTBOUND_QUEUE_FRAMES);
        self.welcome(&outbound, host, person, pass);
        let peer = Peer::new(connection, person, link, outbound);
        if let Some(previous) = self.peers.insert(id, peer) {
            previous.connection.close(0u32.into(), b"replaced");
        }
        Admission {
            peer: PeerLink { id, link },
            outbound: queue,
        }
    }

    fn welcome(&self, outbound: &mpsc::Sender<HostMessage>, host: &str, person: u32, pass: String) {
        let welcome = Welcome {
            self_id: person,
            host_name: host.into(),
            pass,
            state: self.state.clone(),
            roster: self.roster.clone(),
        };
        let _ = outbound.try_send(HostMessage::Welcome(welcome));
        let _ = outbound.try_send(HostMessage::Queue {
            items: self.queue.clone(),
        });
    }
}

impl Peer {
    fn new(
        connection: &Connection,
        person: u32,
        link: u64,
        outbound: mpsc::Sender<HostMessage>,
    ) -> Self {
        Self {
            link,
            person,
            endpoint_id: connection.remote_id(),
            connection: connection.clone(),
            outbound,
        }
    }
}
