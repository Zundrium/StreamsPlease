use std::time::Duration;

use iroh::{defaults::prod::default_relay_map, EndpointAddr, PublicKey, RelayUrl};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

use super::{
    protocol::{
        tests::{media, participant, queue_item, state},
        CloseReason, GuestStatus, LinkStatus, ParticipantPhase, PeerLeftReason, PeerPong, Pong,
        RoomTransfer, Timing, ALPN,
    },
    *,
};

mod linked;

const PATIENCE: Duration = Duration::from_secs(10);

pub(super) fn relay_address(id: PublicKey) -> EndpointAddr {
    let relay = default_relay_map().urls::<Vec<RelayUrl>>()[0].clone();
    EndpointAddr::new(id).with_relay_url(relay)
}

struct Events(UnboundedReceiver<RoomEvent>);

impl Events {
    fn sink() -> (EventSink, Self) {
        let (sender, receiver) = unbounded_channel();
        let sink: EventSink = Arc::new(move |event| sender.send(event).is_ok());
        (sink, Self(receiver))
    }

    async fn next(&mut self) -> RoomEvent {
        loop {
            let event = tokio::time::timeout(PATIENCE, self.0.recv())
                .await
                .expect("an event within the patience window")
                .expect("an open event stream");
            if !matches!(event, RoomEvent::Route { .. }) {
                return event;
            }
        }
    }

    async fn expect(&mut self, expected: RoomEvent) {
        assert_eq!(self.next().await, expected);
    }

    async fn link(&mut self, status: LinkStatus) {
        self.expect(RoomEvent::Link { status }).await;
    }

    async fn closed(&mut self, reason: CloseReason) {
        self.expect(RoomEvent::Closed { reason }).await;
    }

    async fn left(&mut self, id: u32, reason: PeerLeftReason) {
        self.expect(RoomEvent::PeerLeft { id, reason }).await;
    }

    async fn ready(&mut self) {
        let status = ready();
        self.expect(RoomEvent::PeerStatus { id: 1, status }).await;
    }

    async fn queue(&mut self) {
        let items = vec![queue_item(5)];
        self.expect(RoomEvent::Queue { items }).await;
    }

    async fn pong(&mut self) {
        let pong = Pong {
            ping_id: 4,
            sent_at: 100.0,
            host_time: 150.0,
        };
        self.expect(RoomEvent::Pong(pong)).await;
    }

    async fn state(&mut self) {
        self.expect(RoomEvent::State { state: state() }).await;
    }

    async fn welcome(&mut self) {
        self.link(LinkStatus::Connected).await;
        assert!(matches!(self.next().await, RoomEvent::State { .. }));
        assert!(matches!(self.next().await, RoomEvent::Roster { .. }));
    }
}

fn timing() -> Timing {
    Timing {
        hello: Duration::from_millis(300),
        reconnect: Duration::from_secs(3),
        farewell: Duration::from_millis(500),
        ..Timing::default()
    }
}

pub(crate) async fn loopback_endpoint(alpns: Vec<Vec<u8>>) -> Endpoint {
    Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .alpns(alpns)
        .clear_ip_transports()
        .bind_addr("127.0.0.1:0")
        .expect("loopback address")
        .bind()
        .await
        .expect("bind loopback endpoint")
}

struct Room {
    host: HostSession,
    events: Events,
    addr: EndpointAddr,
}

async fn host_room() -> Room {
    let endpoint = loopback_endpoint(vec![ALPN.to_vec(), LINKED_ALPN.to_vec()]).await;
    let addr = EndpointAddr::new(endpoint.id()).with_ip_addr(endpoint.bound_sockets()[0]);
    let (sink, events) = Events::sink();
    let host = HostSession::serve(
        endpoint,
        "test-invite".into(),
        " The  Host ",
        sink,
        timing(),
        None,
    );
    Room { host, events, addr }
}

struct Guest {
    session: GuestSession,
    joined: guest::Joined,
    events: Events,
    endpoint: Endpoint,
}

async fn join_room(room: &Room, name: &str) -> Result<Guest, String> {
    join_with(room, name, "test-invite").await
}

async fn join_with(room: &Room, name: &str, ticket: &str) -> Result<Guest, String> {
    join_from(loopback_endpoint(Vec::new()).await, room, name, ticket).await
}

async fn join_from(
    endpoint: Endpoint,
    room: &Room,
    name: &str,
    ticket: &str,
) -> Result<Guest, String> {
    let (sink, events) = Events::sink();
    let invite = invite::RoomInvite {
        addr: room.addr.clone(),
        ticket: ticket.into(),
    };
    let (session, joined) =
        GuestSession::connect(endpoint.clone(), invite, name, sink, timing()).await?;
    Ok(Guest::new(session, joined, events, endpoint))
}

impl Guest {
    fn new(
        session: GuestSession,
        joined: guest::Joined,
        events: Events,
        endpoint: Endpoint,
    ) -> Self {
        Self {
            session,
            joined,
            events,
            endpoint,
        }
    }

    fn send(&self, message: RoomOutbound) {
        self.session.send(message).unwrap();
    }

    async fn welcome(&mut self) {
        self.events.welcome().await;
        assert!(matches!(self.events.next().await, RoomEvent::Queue { .. }));
    }

    async fn reconnect(&mut self, room: &Room, id: u32) {
        room.host.drop_connection(id);
        self.events.link(LinkStatus::Reconnecting).await;
        self.welcome().await;
    }
}

fn joined(id: u32, person: u32, name: &str) -> RoomEvent {
    RoomEvent::PeerJoined {
        id,
        person,
        name: name.into(),
        friend_code: None,
    }
}

impl Room {
    fn send(&self, message: RoomOutbound) {
        self.host.send(message).unwrap();
    }

    fn publish_state_and_roster(&self) -> RoomEvent {
        let mut host = participant(0, "The Host");
        host.transfer = ready().transfer;
        let participants = vec![host];
        self.send(state_update());
        self.send(RoomOutbound::Roster {
            participants: participants.clone(),
        });
        RoomEvent::Roster { participants }
    }

    async fn alice(&mut self) -> Guest {
        let mut guest = join_room(self, "Alice").await.unwrap();
        self.events.expect(joined(1, 1, "Alice")).await;
        guest.welcome().await;
        guest
    }

    async fn fill(&mut self) -> Vec<Guest> {
        let mut guests = Vec::new();
        for index in 0..7 {
            let name = format!("Guest {index}");
            guests.push(join_room(self, &name).await.unwrap());
            self.events.next().await;
        }
        guests
    }

    async fn extra_device(&mut self, name: &str, pass: &str, id: u32, person: u32) -> Guest {
        self.host.set_locked(true);
        let mut phone = join_with(self, name, pass).await.unwrap();
        assert_eq!(phone.joined.self_id, person);
        assert_eq!(phone.session.pass(), pass);
        self.events.expect(joined(id, person, name)).await;
        phone.welcome().await;
        phone
    }

    async fn expect_full(&self) {
        let refused = join_room(self, "Late").await.err().unwrap();
        assert_eq!(refused, "The room is full.");
    }
}

fn ready() -> GuestStatus {
    GuestStatus {
        epoch: 2,
        phase: ParticipantPhase::Ready,
        progress: None,
        transfer: Some(RoomTransfer {
            peers: 7,
            download_mbps: 1.25,
        }),
        confirmed: true,
    }
}

fn state_update() -> RoomOutbound {
    RoomOutbound::State { state: state() }
}

fn status_update() -> RoomOutbound {
    RoomOutbound::Status { status: ready() }
}

#[tokio::test]
async fn guest_is_welcomed_with_the_cached_state_and_roster() {
    let mut room = host_room().await;
    let roster = room.publish_state_and_roster();
    let mut guest = join_room(&room, "Alice\u{0007}").await.unwrap();
    assert_eq!(guest.joined.self_id, 1);
    assert_eq!(guest.joined.host_name, "The Host");
    room.events.expect(joined(1, 1, "Alice")).await;
    guest.events.link(LinkStatus::Connected).await;
    guest.events.state().await;
    guest.events.expect(roster).await;
    room.host.close().await;
}

async fn guest_reports_status_and_pings(guest: &Guest, room: &mut Room) {
    guest.send(status_update());
    guest.send(RoomOutbound::Ping {
        ping_id: 4,
        sent_at: 100.0,
    });
    room.events.ready().await;
    let ping = RoomEvent::PeerPing {
        id: 1,
        ping_id: 4,
        sent_at: 100.0,
    };
    room.events.expect(ping).await;
}

async fn host_replies_with_pong_and_state(room: &Room, guest: &mut Guest) {
    room.send(RoomOutbound::Pong(PeerPong {
        id: 1,
        ping_id: 4,
        sent_at: 100.0,
        host_time: 150.0,
    }));
    room.send(state_update());
    guest.events.pong().await;
    guest.events.state().await;
}

#[tokio::test]
async fn messages_travel_both_ways_and_roles_are_enforced() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    guest_reports_status_and_pings(&guest, &mut room).await;
    host_replies_with_pong_and_state(&room, &mut guest).await;
    assert!(guest.session.send(state_update()).is_err());
    assert!(room.host.send(status_update()).is_err());
    let mut state = state();
    state.speed = 9.0;
    assert!(room.host.send(RoomOutbound::State { state }).is_err());
    guest.session.close().await;
    room.events.left(1, PeerLeftReason::Left).await;
    room.host.close().await;
}

fn queue_message() -> RoomOutbound {
    RoomOutbound::Queue {
        items: vec![queue_item(5)],
    }
}

async fn request_queue_changes(room: &mut Room, guest: &Guest) {
    guest.send(RoomOutbound::Enqueue { media: media() });
    guest.send(RoomOutbound::Dequeue { item: 4 });
    let enqueue = RoomEvent::PeerEnqueue {
        id: 1,
        media: media(),
    };
    room.events.expect(enqueue).await;
    let dequeue = RoomEvent::PeerDequeue { id: 1, item: 4 };
    room.events.expect(dequeue).await;
    assert!(guest.session.send(queue_message()).is_err());
    let invalid = RoomOutbound::Enqueue { media: media() };
    assert!(room.host.send(invalid).is_err());
}

#[tokio::test]
async fn guests_ask_for_queue_changes_and_late_guests_get_the_queue() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    request_queue_changes(&mut room, &guest).await;
    room.send(queue_message());
    guest.events.queue().await;
    let mut late = join_room(&room, "Mika").await.unwrap();
    late.events.welcome().await;
    late.events.queue().await;
    room.host.close().await;
}

#[tokio::test]
async fn removed_guest_stays_out_while_the_room_is_locked() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    room.host.set_locked(true);
    room.host.remove(1).unwrap();
    room.events.left(1, PeerLeftReason::Removed).await;
    guest.events.closed(CloseReason::Removed).await;
    assert!(room.host.remove(1).is_err());
    let refused = join_room(&room, "Alice").await.err().unwrap();
    assert_eq!(refused, "The host locked the room.");
    room.host.set_locked(false);
    let returned = join_room(&room, "Alice").await.unwrap();
    assert_eq!(returned.joined.self_id, 2);
    room.host.close().await;
}

#[tokio::test]
async fn a_pass_adds_a_second_device_as_the_same_person() {
    let mut room = host_room().await;
    let computer = room.alice().await;
    let pass = computer.session.pass();
    let mut phone = room.extra_device("Alice", &pass, 2, 1).await;
    computer.session.close().await;
    room.events.left(1, PeerLeftReason::Left).await;
    phone.reconnect(&room, 2).await;
    room.host.close().await;
}

#[tokio::test]
async fn the_hosts_phone_and_tablet_share_a_seat_in_a_locked_and_full_room() {
    let mut room = host_room().await;
    let pass = room.host.pass();
    let _guests = room.fill().await;
    let phone = room.extra_device("The Host", &pass, 8, 0).await;
    let mut tablet = room.extra_device("Tablet", &pass, 9, 0).await;
    let fourth = join_with(&room, "Extra", &pass).await.err().unwrap();
    assert_eq!(fourth, "The room is full.");
    phone.endpoint.close().await;
    room.events.left(8, PeerLeftReason::Lost).await;
    room.send(state_update());
    tablet.events.state().await;
    tablet.reconnect(&room, 9).await;
    room.host.close().await;
}

async fn expect_expired_pass(pass: &str) {
    let next = host_room().await;
    let refused = join_with(&next, "The Host", pass).await.err().unwrap();
    assert_eq!(refused, "The room has ended.");
    next.host.close().await;
}

#[tokio::test]
async fn the_hosts_device_takes_no_seat_and_only_leaves_with_the_room() {
    let mut room = host_room().await;
    let pass = room.host.pass();
    let mut phone = join_with(&room, "The Host", &pass).await.unwrap();
    phone.welcome().await;
    room.events.expect(joined(1, 0, "The Host")).await;
    let _guests = room.fill().await;
    room.expect_full().await;
    assert!(room.host.remove(0).is_err());
    phone.send(status_update());
    room.host.close().await;
    phone.events.closed(CloseReason::Ended).await;
    expect_expired_pass(&pass).await;
}

#[tokio::test]
async fn removing_a_person_removes_every_device_and_their_pass() {
    let room = host_room().await;
    let mut computer = join_room(&room, "Alice").await.unwrap();
    let pass = computer.session.pass();
    let mut phone = join_with(&room, "Alice", &pass).await.unwrap();
    computer.welcome().await;
    phone.welcome().await;
    room.host.remove(1).unwrap();
    for guest in [&mut computer, &mut phone] {
        guest.events.closed(CloseReason::Removed).await;
    }
    let refused = join_with(&room, "Alice", &pass).await.err().unwrap();
    assert_eq!(refused, "The room has ended.");
    room.host.close().await;
}

#[tokio::test]
async fn a_device_with_its_own_seat_moves_to_the_owner_of_the_pass() {
    let mut room = host_room().await;
    let computer = join_room(&room, "Alice").await.unwrap();
    let phone = join_room(&room, "Phone").await.unwrap();
    assert_eq!(phone.joined.self_id, 2);
    room.events.next().await;
    room.events.next().await;
    let pass = computer.session.pass();
    let next = join_from(phone.endpoint.clone(), &room, "Alice", &pass);
    let moved = next.await.unwrap();
    assert_eq!(moved.joined.self_id, 1);
    room.events.left(2, PeerLeftReason::Left).await;
    room.events.expect(joined(3, 1, "Alice")).await;
    room.host.close().await;
}

#[tokio::test]
async fn eighth_guest_is_refused() {
    let mut room = host_room().await;
    let _guests = room.fill().await;
    room.expect_full().await;
    room.host.close().await;
}

#[tokio::test]
async fn silent_connection_is_dropped_after_the_hello_timeout() {
    let room = host_room().await;
    let endpoint = loopback_endpoint(Vec::new()).await;
    let connection = endpoint.connect(room.addr.clone(), ALPN).await.unwrap();
    let (_send, _recv) = connection.open_bi().await.unwrap();

    let closed = tokio::time::timeout(PATIENCE, connection.closed()).await;

    assert!(closed.is_ok());
    endpoint.close().await;
    room.host.close().await;
}

#[tokio::test]
async fn guest_reconnects_with_the_same_id() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    guest.reconnect(&room, 1).await;
    while room.events.next().await != joined(1, 1, "Alice") {}
    guest.send(status_update());
    room.events.ready().await;
    room.host.close().await;
}

#[tokio::test]
async fn ending_the_room_tells_the_guests() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    room.host.close().await;
    guest.events.closed(CloseReason::Ended).await;
    guest.session.close().await;
}

#[tokio::test]
async fn lost_event_channel_ends_the_room() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    room.events.0.close();
    guest.send(status_update());
    guest.events.closed(CloseReason::Ended).await;
    guest.session.close().await;
}

#[tokio::test]
async fn vanished_host_ends_the_guest_room_as_host_lost() {
    let mut room = host_room().await;
    let mut guest = room.alice().await;
    room.host.vanish().await;
    guest.events.link(LinkStatus::Reconnecting).await;
    guest.events.closed(CloseReason::HostLost).await;
    guest.endpoint.close().await;
}

#[tokio::test]
async fn newer_room_request_supersedes_an_older_one() {
    let service = RoomService::new();
    let first = service.replace().await;
    let second = service.replace().await;

    tokio::time::timeout(PATIENCE, service.superseded(first))
        .await
        .expect("the first request is superseded");
    let pending = tokio::time::timeout(Duration::from_millis(50), service.superseded(second));
    assert!(pending.await.is_err());
}
