use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};

use iroh::{
    endpoint::{Connection, RecvStream, SendStream},
    Endpoint, EndpointAddr, PublicKey, Watcher,
};
use tokio::sync::{mpsc, Semaphore};

use super::{
    bind_endpoint,
    invite::{encode_invite, friend_code, new_ticket, parse_friend},
    protocol::{
        clean_name, read_frame, write_frame, CloseReason, EventSink, GuestMessage, HostMessage,
        Participant, ParticipantPhase, PeerLeftReason, QueueItem, RoomEvent, RoomOutbound,
        RoomState, Route, Timing, TokenBucket, GUEST_RATE, MAX_PARTICIPANTS, OUTBOUND_QUEUE_FRAMES,
    },
    say_farewell, selected_route,
    social::{Opening, Social, Watching},
    write_outbound,
};

const MAX_PENDING_HANDSHAKES: usize = 16;

#[derive(Clone)]
pub struct HostSession {
    room: Arc<HostRoom>,
}

struct HostRoom {
    endpoint: Endpoint,
    host_name: String,
    events: EventSink,
    timing: Timing,
    table: Mutex<PeerTable>,
}

struct PeerTable {
    invite: String,
    ended: bool,
    locked: bool,
    tickets: HashMap<PublicKey, String>,
    removed: HashSet<PublicKey>,
    state: RoomState,
    roster: Vec<Participant>,
    queue: Vec<QueueItem>,
    peers: HashMap<u32, Peer>,
    lost: HashMap<PublicKey, (u32, Instant)>,
    last_id: u32,
    last_link: u64,
}

struct Peer {
    link: u64,
    endpoint_id: PublicKey,
    connection: Connection,
    outbound: mpsc::Sender<HostMessage>,
}

struct Admission {
    id: u32,
    link: u64,
    outbound: mpsc::Receiver<HostMessage>,
}

impl HostSession {
    pub async fn start(
        name: &str,
        events: EventSink,
        social: Option<Arc<Social>>,
    ) -> Result<Self, String> {
        let timing = Timing::default();
        let endpoint = bind_endpoint(social.as_deref()).await?;
        let online = tokio::time::timeout(timing.online, endpoint.online()).await;
        let invite = match online {
            Ok(()) => encode_invite(&endpoint.addr(), &new_ticket()),
            Err(_) => Err(
                "No relay answered within 10 seconds. Check the internet connection and try again."
                    .to_string(),
            ),
        };
        match invite {
            Ok(invite) => {
                let addrs = endpoint.watch_addr();
                let session = Self::serve(endpoint, invite, name, events, timing, social);
                tokio::spawn(session.room.clone().follow_invite(addrs));
                Ok(session)
            }
            Err(error) => {
                endpoint.close().await;
                Err(error)
            }
        }
    }

    pub fn serve(
        endpoint: Endpoint,
        invite: String,
        name: &str,
        events: EventSink,
        timing: Timing,
        social: Option<Arc<Social>>,
    ) -> Self {
        let host_name = clean_name(name);
        let host = Participant {
            id: 0,
            name: host_name.clone(),
            friend_code: friend_code(&endpoint.addr()).ok(),
            host: true,
            phase: ParticipantPhase::Idle,
            progress: None,
            blocking: false,
        };
        let room = Arc::new(HostRoom {
            endpoint,
            host_name,
            events,
            timing,
            table: Mutex::new(PeerTable::new(invite, host)),
        });
        listen(room.endpoint.clone(), Some(room.clone()), social, timing);
        Self { room }
    }

    pub fn invite(&self) -> String {
        self.room.table().invite.clone()
    }

    pub fn endpoint(&self) -> &Endpoint {
        &self.room.endpoint
    }

    pub fn can_invite(&self, id: PublicKey) -> Result<(), String> {
        self.room.table().can_invite(id)
    }

    pub fn invite_friend(
        &self,
        id: PublicKey,
        expected: Option<&Watching>,
    ) -> Result<String, String> {
        self.room
            .table()
            .issue_ticket(&self.room.endpoint.addr(), id, expected)
    }

    pub fn revoke(&self, id: PublicKey) {
        self.room.table().tickets.remove(&id);
    }

    pub fn send(&self, message: RoomOutbound) -> Result<(), String> {
        message.validate()?;
        let mut table = self.room.table();
        match message {
            RoomOutbound::State { state } => {
                table.state = state.clone();
                self.room
                    .broadcast(&mut table, HostMessage::State { state });
            }
            RoomOutbound::Roster { mut participants } => {
                for participant in &mut participants {
                    if participant.host {
                        participant.friend_code = friend_code(&self.room.endpoint.addr()).ok();
                    } else if let Some(code) = &participant.friend_code {
                        let device = parse_friend(code)?.id;
                        if table
                            .peers
                            .get(&participant.id)
                            .is_none_or(|peer| peer.endpoint_id != device)
                        {
                            participant.friend_code = None;
                        }
                    }
                }
                super::protocol::validate_participants(&participants)?;
                table.roster = participants.clone();
                self.room
                    .broadcast(&mut table, HostMessage::Roster { participants });
            }
            RoomOutbound::Queue { items } => {
                table.queue = items.clone();
                self.room
                    .broadcast(&mut table, HostMessage::Queue { items });
            }
            RoomOutbound::Pong {
                id,
                ping_id,
                sent_at,
                host_time,
            } => {
                let pong = HostMessage::Pong {
                    ping_id,
                    sent_at,
                    host_time,
                };
                self.room.deliver(&mut table, id, pong);
            }
            RoomOutbound::Status { .. }
            | RoomOutbound::Ping { .. }
            | RoomOutbound::Playback { .. }
            | RoomOutbound::Enqueue { .. }
            | RoomOutbound::Dequeue { .. } => {
                return Err("Only a guest can send this room message.".into());
            }
        }
        Ok(())
    }

    pub fn remove(&self, id: u32) -> Result<(), String> {
        let mut table = self.room.table();
        let peer = table
            .peers
            .remove(&id)
            .ok_or("That guest is no longer in the room.")?;
        table.remove_guest(peer.endpoint_id);
        peer.dismiss(CloseReason::Removed);
        self.room.emit(
            &mut table,
            RoomEvent::PeerLeft {
                id,
                reason: PeerLeftReason::Removed,
            },
        );
        Ok(())
    }

    pub fn set_locked(&self, locked: bool) {
        self.room.table().locked = locked;
    }

    pub async fn close(self) {
        let connections = self.room.table().end();
        finish_room(
            self.room.endpoint.clone(),
            connections,
            self.room.timing.farewell,
        )
        .await;
    }

    #[cfg(test)]
    pub fn drop_connection(&self, id: u32) {
        if let Some(peer) = self.room.table().peers.get(&id) {
            peer.connection.close(0u32.into(), b"test");
        }
    }

    #[cfg(test)]
    pub async fn vanish(self) {
        self.room.endpoint.close().await;
    }
}

impl Peer {
    fn dismiss(self, reason: CloseReason) {
        if self
            .outbound
            .try_send(HostMessage::Closed { reason })
            .is_err()
        {
            self.connection.close(0u32.into(), b"closed");
        }
    }
}

impl PeerTable {
    fn issue_ticket(
        &mut self,
        address: &EndpointAddr,
        peer: PublicKey,
        expected: Option<&Watching>,
    ) -> Result<String, String> {
        self.can_invite(peer)?;
        if let (Some(expected), Some(media)) = (expected, &self.state.media) {
            if expected.title != media.title || expected.episode != media.episode {
                return Err("The episode changed. Send a new invitation.".into());
            }
        }
        let invite = self.ticket(address, peer)?;
        self.removed.remove(&peer);
        Ok(invite)
    }

    fn friend_join(&mut self, address: &EndpointAddr, peer: PublicKey) -> Option<String> {
        if self.removed.contains(&peer) {
            return None;
        }
        self.can_invite(peer).ok()?;
        self.ticket(address, peer).ok()
    }

    fn ticket(&mut self, address: &EndpointAddr, peer: PublicKey) -> Result<String, String> {
        let ticket = self.tickets.entry(peer).or_insert_with(new_ticket);
        encode_invite(address, ticket)
    }

    fn remove_guest(&mut self, peer: PublicKey) {
        self.tickets.remove(&peer);
        self.removed.insert(peer);
    }

    fn recognizes(&self, peer: PublicKey, ticket: &str) -> bool {
        !self.ended
            && !ticket.is_empty()
            && (self.invite.rsplit('#').next() == Some(ticket)
                || self.tickets.get(&peer).map(String::as_str) == Some(ticket))
    }

    fn can_invite(&self, id: PublicKey) -> Result<(), String> {
        if self.ended {
            return Err("The room has ended.".into());
        }
        if self.locked {
            return Err("Unlock the room before inviting friends.".into());
        }
        if self.peers.values().any(|peer| peer.endpoint_id == id) {
            return Err("This friend is already in the room.".into());
        }
        if self.peers.len() + 1 >= MAX_PARTICIPANTS {
            return Err("The room is full.".into());
        }
        Ok(())
    }

    fn new(invite: String, host: Participant) -> Self {
        Self {
            invite,
            ended: false,
            locked: false,
            tickets: HashMap::new(),
            removed: HashSet::new(),
            state: RoomState::default(),
            roster: vec![host],
            queue: Vec::new(),
            peers: HashMap::new(),
            lost: HashMap::new(),
            last_id: 0,
            last_link: 0,
        }
    }

    fn changed_invite(&mut self, addr: &EndpointAddr) -> Option<String> {
        let (_, ticket) = self.invite.split_once('#')?;
        let invite = encode_invite(addr, ticket).ok()?;
        if invite == self.invite {
            return None;
        }
        self.invite = invite.clone();
        Some(invite)
    }

    fn end(&mut self) -> Vec<Connection> {
        self.ended = true;
        self.lost.clear();
        self.peers
            .drain()
            .map(|(_, peer)| {
                let connection = peer.connection.clone();
                peer.dismiss(CloseReason::Ended);
                connection
            })
            .collect()
    }

    fn is_current(&self, id: u32, link: u64) -> bool {
        self.peers.get(&id).is_some_and(|peer| peer.link == link)
    }
}

async fn finish_room(endpoint: Endpoint, connections: Vec<Connection>, farewell: Duration) {
    let _ = tokio::time::timeout(farewell, async {
        for connection in &connections {
            connection.closed().await;
        }
    })
    .await;
    endpoint.close().await;
}

pub fn listen_social(endpoint: Endpoint, social: Arc<Social>) {
    listen(endpoint, None, Some(social), Timing::default());
}

fn listen(
    endpoint: Endpoint,
    host: Option<Arc<HostRoom>>,
    social: Option<Arc<Social>>,
    timing: Timing,
) {
    tokio::spawn(async move {
        let handshakes = Arc::new(Semaphore::new(MAX_PENDING_HANDSHAKES));
        while let Some(incoming) = endpoint.accept().await {
            let Ok(permit) = handshakes.clone().try_acquire_owned() else {
                incoming.refuse();
                continue;
            };
            let room = host.clone();
            let social = social.clone();
            let addr = endpoint.addr();
            tokio::spawn(async move {
                let Ok(Ok(connection)) = tokio::time::timeout(timing.hello, incoming).await else {
                    return;
                };
                let opening = tokio::time::timeout(timing.hello, async {
                    let (send, mut recv) = connection.accept_bi().await.ok()?;
                    let opening = read_frame::<_, Opening>(&mut recv).await.ok()?;
                    Some((send, recv, opening))
                })
                .await;
                match opening {
                    Ok(Some((
                        send,
                        recv,
                        Opening::Hello {
                            name,
                            ticket,
                            friend_code,
                        },
                    ))) if room.is_some()
                        && ticket.len() <= 64
                        && name.len() <= 128
                        && friend_code.as_ref().is_none_or(|code| {
                            parse_friend(code).is_ok_and(|addr| addr.id == connection.remote_id())
                        }) =>
                    {
                        drop(permit);
                        if let Some(room) = room {
                            room.serve_guest(
                                connection,
                                send,
                                recv,
                                clean_name(&name),
                                ticket,
                                friend_code,
                            )
                            .await;
                        }
                    }
                    Ok(Some((send, recv, Opening::Social { from, request })))
                        if social.is_some() =>
                    {
                        if let Some(social) = social {
                            social
                                .receive(addr, connection, (send, recv), from, request, |peer| {
                                    let host = room.as_ref()?;
                                    host.table().friend_join(&host.endpoint.addr(), peer)
                                })
                                .await;
                        }
                    }
                    _ => connection.close(0u32.into(), b"hello"),
                }
            });
        }
    });
}

impl HostRoom {
    fn table(&self) -> MutexGuard<'_, PeerTable> {
        self.table
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn emit(&self, table: &mut PeerTable, event: RoomEvent) {
        if table.ended || (self.events)(event) {
            return;
        }
        let connections = table.end();
        tokio::spawn(finish_room(
            self.endpoint.clone(),
            connections,
            self.timing.farewell,
        ));
    }

    fn drop_peer(&self, table: &mut PeerTable, id: u32, reason: PeerLeftReason) {
        let Some(peer) = table.peers.remove(&id) else {
            return;
        };
        peer.connection.close(0u32.into(), b"dropped");
        if reason == PeerLeftReason::Lost {
            table.lost.insert(peer.endpoint_id, (id, Instant::now()));
        }
        self.emit(table, RoomEvent::PeerLeft { id, reason });
    }

    fn deliver(&self, table: &mut PeerTable, id: u32, message: HostMessage) {
        let overflowed = table
            .peers
            .get(&id)
            .is_some_and(|peer| peer.outbound.try_send(message).is_err());
        if overflowed {
            self.drop_peer(table, id, PeerLeftReason::Lost);
        }
    }

    fn broadcast(&self, table: &mut PeerTable, message: HostMessage) {
        let ids: Vec<u32> = table.peers.keys().copied().collect();
        for id in ids {
            self.deliver(table, id, message.clone());
        }
    }

    fn announce_invite(&self, addr: &EndpointAddr) -> bool {
        let mut table = self.table();
        if table.ended {
            return false;
        }
        if let Some(invite) = table.changed_invite(addr) {
            self.emit(&mut table, RoomEvent::InviteChanged { invite });
        }
        true
    }

    async fn follow_invite(self: Arc<Self>, mut addrs: impl Watcher<Value = EndpointAddr>) {
        let mut addr = addrs.get();
        while self.announce_invite(&addr) {
            addr = tokio::select! {
                _ = self.endpoint.closed() => return,
                updated = addrs.updated() => match updated {
                    Ok(addr) => addr,
                    Err(_) => return,
                },
            };
        }
    }

    async fn serve_guest(
        &self,
        connection: Connection,
        mut send: SendStream,
        recv: RecvStream,
        name: String,
        ticket: String,
        friend_code: Option<String>,
    ) {
        match self.admit(&connection, name, &ticket, friend_code) {
            Ok(admission) => {
                tokio::spawn(write_outbound(
                    connection.clone(),
                    send,
                    admission.outbound,
                    |message| matches!(message, HostMessage::Closed { .. }),
                    self.timing.farewell,
                ));
                self.read_guest(connection, recv, admission.id, admission.link)
                    .await;
            }
            Err(reason) => {
                if write_frame(&mut send, &HostMessage::Closed { reason })
                    .await
                    .is_ok()
                {
                    say_farewell(&connection, &mut send, self.timing.farewell).await;
                }
                connection.close(0u32.into(), b"refused");
            }
        }
    }

    fn admit(
        &self,
        connection: &Connection,
        name: String,
        ticket: &str,
        friend_code: Option<String>,
    ) -> Result<Admission, CloseReason> {
        let mut table = self.table();
        let endpoint_id = connection.remote_id();
        if !table.recognizes(endpoint_id, ticket) {
            return Err(CloseReason::Ended);
        }
        let now = Instant::now();
        let memory = self.timing.reconnect * 2;
        table
            .lost
            .retain(|_, (_, lost_at)| now.saturating_duration_since(*lost_at) < memory);
        let connected = table
            .peers
            .iter()
            .find(|(_, peer)| peer.endpoint_id == endpoint_id)
            .map(|(id, _)| *id);
        let id = match connected {
            Some(id) => id,
            None => {
                let remembered = table.lost.remove(&endpoint_id).map(|(id, _)| id);
                if remembered.is_none() && table.locked {
                    return Err(CloseReason::Locked);
                }
                if table.peers.len() + 1 >= MAX_PARTICIPANTS {
                    return Err(CloseReason::Full);
                }
                remembered.unwrap_or_else(|| {
                    table.last_id += 1;
                    table.last_id
                })
            }
        };
        table.last_link += 1;
        let link = table.last_link;
        let (outbound, queue) = mpsc::channel(OUTBOUND_QUEUE_FRAMES);
        let _ = outbound.try_send(HostMessage::Welcome {
            self_id: id,
            host_name: self.host_name.clone(),
            state: table.state.clone(),
            roster: table.roster.clone(),
        });
        let _ = outbound.try_send(HostMessage::Queue {
            items: table.queue.clone(),
        });
        let peer = Peer {
            link,
            endpoint_id,
            connection: connection.clone(),
            outbound,
        };
        if let Some(previous) = table.peers.insert(id, peer) {
            previous.connection.close(0u32.into(), b"replaced");
        }
        self.emit(
            &mut table,
            RoomEvent::PeerJoined {
                id,
                name,
                friend_code,
            },
        );
        Ok(Admission {
            id,
            link,
            outbound: queue,
        })
    }

    async fn read_guest(&self, connection: Connection, mut recv: RecvStream, id: u32, link: u64) {
        let mut bucket = TokenBucket::new(GUEST_RATE, Instant::now());
        let mut route = None;
        let reason = loop {
            let frame = tokio::time::timeout(self.timing.silence, read_frame(&mut recv)).await;
            let Ok(Ok(message)) = frame else {
                break PeerLeftReason::Lost;
            };
            let message: GuestMessage = message;
            if !bucket.allow(Instant::now()) || message.validate().is_err() {
                break PeerLeftReason::Lost;
            }
            let event = match message {
                GuestMessage::Bye {} => break PeerLeftReason::Left,
                GuestMessage::Status { status } => RoomEvent::PeerStatus { id, status },
                GuestMessage::Ping { ping_id, sent_at } => RoomEvent::PeerPing {
                    id,
                    ping_id,
                    sent_at,
                },
                GuestMessage::Playback { playing } => RoomEvent::PeerPlayback { id, playing },
                GuestMessage::Enqueue { media } => RoomEvent::PeerEnqueue { id, media },
                GuestMessage::Dequeue { item } => RoomEvent::PeerDequeue { id, item },
            };
            if !self.forward(id, link, event, &connection, &mut route) {
                return;
            }
        };
        let mut table = self.table();
        if table.is_current(id, link) {
            self.drop_peer(&mut table, id, reason);
        }
    }

    fn forward(
        &self,
        id: u32,
        link: u64,
        event: RoomEvent,
        connection: &Connection,
        known_route: &mut Option<Route>,
    ) -> bool {
        let mut table = self.table();
        if !table.is_current(id, link) {
            return false;
        }
        if let Some(route) = selected_route(connection) {
            if *known_route != Some(route) {
                *known_route = Some(route);
                self.emit(&mut table, RoomEvent::Route { id, route });
            }
        }
        self.emit(&mut table, event);
        true
    }
}

#[cfg(test)]
mod tests {
    use iroh::{defaults::prod::default_relay_map, RelayUrl, SecretKey};

    use super::{super::protocol::tests::participant, *};

    #[test]
    fn friends_can_join_without_an_invitation_until_the_host_blocks_entry() {
        let relay = default_relay_map().urls::<Vec<RelayUrl>>()[0].clone();
        let addr = EndpointAddr::new(SecretKey::generate().public()).with_relay_url(relay);
        let friend = SecretKey::generate().public();
        let other = SecretKey::generate().public();
        let mut table = PeerTable::new(
            encode_invite(&addr, &new_ticket()).unwrap(),
            participant(0, "Host"),
        );
        table.locked = true;
        assert!(table.friend_join(&addr, friend).is_none());
        assert!(table.tickets.is_empty());
        table.locked = false;
        let invite = table.friend_join(&addr, friend).unwrap();
        let ticket = super::super::invite::parse_invite(&invite).unwrap().ticket;
        assert_ne!(invite, table.invite);
        assert!(table.recognizes(friend, &ticket));
        assert!(!table.recognizes(other, &ticket));
        assert_eq!(table.friend_join(&addr, friend).unwrap(), invite);
        assert_eq!(table.issue_ticket(&addr, friend, None).unwrap(), invite);
        table.locked = true;
        assert!(table.friend_join(&addr, friend).is_none());
        table.locked = false;
        table.remove_guest(friend);
        assert!(!table.recognizes(friend, &ticket));
        assert!(table.friend_join(&addr, friend).is_none());
        assert!(table.friend_join(&addr, other).is_some());
        let accepted = table.issue_ticket(&addr, friend, None).unwrap();
        assert_ne!(accepted, invite);
        assert_eq!(table.friend_join(&addr, friend).unwrap(), accepted);
        table.end();
        assert!(table.friend_join(&addr, friend).is_none());
    }

    #[test]
    fn targeted_tickets_are_bound_to_one_device_and_one_open_room() {
        let relay = default_relay_map().urls::<Vec<RelayUrl>>()[0].clone();
        let addr = EndpointAddr::new(SecretKey::generate().public()).with_relay_url(relay);
        let first = SecretKey::generate().public();
        let second = SecretKey::generate().public();
        let shared = new_ticket();
        let mut table = PeerTable::new(
            encode_invite(&addr, &shared).unwrap(),
            participant(0, "Host"),
        );
        let invite = table.issue_ticket(&addr, first, None).unwrap();
        let ticket = super::super::invite::parse_invite(&invite).unwrap().ticket;
        assert_ne!(ticket, shared);
        assert!(table.recognizes(first, &ticket));
        assert!(!table.recognizes(second, &ticket));
        assert!(table.recognizes(second, &shared));
        assert!(!table.recognizes(first, ""));
        table.locked = true;
        assert!(table.issue_ticket(&addr, second, None).is_err());
        table.locked = false;
        table.state = super::super::protocol::tests::state();
        let changed = Watching {
            title: "Another series".into(),
            episode: "12".into(),
        };
        assert!(table.issue_ticket(&addr, second, Some(&changed)).is_err());
        assert!(!table.tickets.contains_key(&second));
        table.tickets.remove(&first);
        assert!(!table.recognizes(first, &ticket));
        table.end();
        assert!(!table.recognizes(first, &shared));
        assert!(table.issue_ticket(&addr, first, None).is_err());
    }

    #[test]
    fn invite_changes_only_when_the_relay_does() {
        let id = SecretKey::generate().public();
        let relays = default_relay_map().urls::<Vec<RelayUrl>>();
        let first = EndpointAddr::new(id).with_relay_url(relays[0].clone());
        let second = EndpointAddr::new(id).with_relay_url(relays[1].clone());
        let ticket = new_ticket();
        let mut table = PeerTable::new(
            encode_invite(&first, &ticket).unwrap(),
            participant(0, "Host"),
        );

        assert_eq!(table.changed_invite(&first), None);
        assert_eq!(table.changed_invite(&EndpointAddr::new(id)), None);
        let invite = table.changed_invite(&second).expect("a new invite");
        assert_eq!(invite, encode_invite(&second, &ticket).unwrap());
        assert_eq!(table.invite, invite);
        assert_eq!(table.changed_invite(&second), None);
    }
}
