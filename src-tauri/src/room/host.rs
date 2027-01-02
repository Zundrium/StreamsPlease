use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};

use iroh::{endpoint::Connection, Endpoint, EndpointAddr, PublicKey, Watcher};
use tokio::sync::mpsc;

use super::{
    bind_endpoint,
    invite::{encode_invite, friend_code, new_ticket, parse_friend},
    protocol::{
        clean_name, validate_participants, CloseReason, EventSink, HostMessage, Participant,
        ParticipantPhase, PeerLeftReason, QueueItem, RoomEvent, RoomOutbound, RoomState, Timing,
    },
    social::{Social, Watching},
};

mod linked;
mod listener;
mod peers;
mod seats;

use listener::listen;

const HOST_PERSON: u32 = 0;
const NO_RELAY: &str =
    "No relay answered within 10 seconds. Check the internet connection and try again.";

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

#[derive(Default)]
struct PeerTable {
    invite: String,
    ended: bool,
    locked: bool,
    tickets: HashMap<PublicKey, String>,
    passes: HashMap<u32, String>,
    seated: HashMap<PublicKey, u32>,
    shared: HashSet<PublicKey>,
    removed: HashSet<PublicKey>,
    linked: HashMap<String, String>,
    parties: HashMap<u32, String>,
    removed_parties: HashSet<String>,
    state: RoomState,
    roster: Vec<Participant>,
    queue: Vec<QueueItem>,
    peers: HashMap<u32, Peer>,
    lost: HashMap<PublicKey, Lost>,
    last_id: u32,
    last_link: u64,
}

struct Lost {
    id: u32,
    person: u32,
    at: Instant,
}

struct Peer {
    link: u64,
    person: u32,
    endpoint_id: PublicKey,
    connection: Connection,
    outbound: mpsc::Sender<HostMessage>,
}

async fn open_host(social: Option<&Social>, timing: Timing) -> Result<(Endpoint, String), String> {
    let endpoint = bind_endpoint(social).await?;
    let online = tokio::time::timeout(timing.online, endpoint.online()).await;
    let invite = match online {
        Ok(()) => encode_invite(&endpoint.addr(), &new_ticket()),
        Err(_) => Err(NO_RELAY.into()),
    };
    match invite {
        Ok(invite) => Ok((endpoint, invite)),
        Err(error) => {
            endpoint.close().await;
            Err(error)
        }
    }
}

fn host_participant(name: &str, endpoint: &Endpoint) -> Participant {
    Participant {
        id: HOST_PERSON,
        name: clean_name(name),
        friend_code: friend_code(&endpoint.addr()).ok(),
        host: true,
        phase: ParticipantPhase::Idle,
        progress: None,
        transfer: None,
        confirmed: false,
        blocking: false,
    }
}

impl HostSession {
    pub async fn start(
        name: &str,
        events: EventSink,
        social: Option<Arc<Social>>,
    ) -> Result<Self, String> {
        let timing = Timing::default();
        let (endpoint, invite) = open_host(social.as_deref(), timing).await?;
        let addrs = endpoint.watch_addr();
        let session = Self::serve(endpoint, invite, name, events, timing, social);
        tokio::spawn(session.room.clone().follow_invite(addrs));
        Ok(session)
    }

    pub fn serve(
        endpoint: Endpoint,
        invite: String,
        name: &str,
        events: EventSink,
        timing: Timing,
        social: Option<Arc<Social>>,
    ) -> Self {
        let host = host_participant(name, &endpoint);
        let room = Arc::new(HostRoom::new(endpoint, invite, host, events, timing));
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

    pub fn device_invite(&self) -> Result<String, String> {
        encode_invite(&self.room.endpoint.addr(), &self.pass())
    }

    pub fn linked_ticket(&self, party: String) -> Result<String, String> {
        self.room.table().linked_ticket(party)
    }

    pub fn linked_invite(&self, party: String) -> Result<String, String> {
        encode_invite(&self.room.endpoint.addr(), &self.linked_ticket(party)?)
    }

    pub fn pass(&self) -> String {
        self.room
            .table()
            .passes
            .get(&HOST_PERSON)
            .cloned()
            .unwrap_or_default()
    }

    pub fn revoke(&self, id: PublicKey) {
        self.room.table().tickets.remove(&id);
    }

    pub fn send(&self, message: RoomOutbound) -> Result<(), String> {
        if !matches!(message, RoomOutbound::Roster { .. }) {
            message.validate()?;
        }
        let mut table = self.room.table();
        if let RoomOutbound::Pong(pong) = message {
            self.room
                .deliver(&mut table, pong.id, HostMessage::Pong(pong.message()));
        } else {
            let update = table.update(message, &self.room.endpoint)?;
            self.room.broadcast(&mut table, update);
        }
        Ok(())
    }

    pub fn remove(&self, person: u32) -> Result<(), String> {
        if person == HOST_PERSON {
            return Err("The host cannot be removed from the room.".into());
        }
        let mut table = self.room.table();
        if !table.is_present(person) {
            return Err("That guest is no longer in the room.".into());
        }
        for (id, peer) in table.remove_person(person) {
            peer.dismiss(CloseReason::Removed);
            self.room.removed(&mut table, id);
        }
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

impl PeerTable {
    fn update(
        &mut self,
        message: RoomOutbound,
        endpoint: &Endpoint,
    ) -> Result<HostMessage, String> {
        match message {
            RoomOutbound::State { state } => Ok(self.update_state(state)),
            RoomOutbound::Queue { items } => Ok(self.update_queue(items)),
            RoomOutbound::Roster { participants } => self.update_roster(participants, endpoint),
            _ => Err("Only a guest can send this room message.".into()),
        }
    }

    fn update_state(&mut self, state: RoomState) -> HostMessage {
        self.state = state.clone();
        HostMessage::State { state }
    }

    fn update_queue(&mut self, items: Vec<QueueItem>) -> HostMessage {
        self.queue = items.clone();
        HostMessage::Queue { items }
    }

    fn update_roster(
        &mut self,
        mut participants: Vec<Participant>,
        endpoint: &Endpoint,
    ) -> Result<HostMessage, String> {
        for person in &mut participants {
            self.check_code(person, endpoint)?;
        }
        validate_participants(&participants)?;
        self.roster = participants.clone();
        Ok(HostMessage::Roster { participants })
    }

    fn check_code(&self, person: &mut Participant, endpoint: &Endpoint) -> Result<(), String> {
        if person.host {
            person.friend_code = friend_code(&endpoint.addr()).ok();
        } else if let Some(code) = &person.friend_code {
            let device = parse_friend(code)?.id;
            if self.seated.get(&device) != Some(&person.id) {
                person.friend_code = None;
            }
        }
        Ok(())
    }
}

impl HostRoom {
    fn new(
        endpoint: Endpoint,
        invite: String,
        host: Participant,
        events: EventSink,
        timing: Timing,
    ) -> Self {
        Self {
            endpoint,
            host_name: host.name.clone(),
            events,
            timing,
            table: Mutex::new(PeerTable::new(invite, host)),
        }
    }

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

    fn removed(&self, table: &mut PeerTable, id: u32) {
        let reason = PeerLeftReason::Removed;
        self.emit(table, RoomEvent::PeerLeft { id, reason });
    }

    fn drop_peer(&self, table: &mut PeerTable, id: u32, reason: PeerLeftReason) {
        let Some(peer) = table.peers.remove(&id) else {
            return;
        };
        peer.connection.close(0u32.into(), b"dropped");
        if reason == PeerLeftReason::Lost {
            let lost = Lost {
                id,
                person: peer.person,
                at: Instant::now(),
            };
            table.lost.insert(peer.endpoint_id, lost);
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
}

#[cfg(test)]
mod tests;
