use iroh::SecretKey;

use super::*;
use crate::room::linked::party;

fn hers() -> String {
    party("group", &"a".repeat(32))
}

async fn join_as(room: &Room, key: &SecretKey, ticket: &str) -> Result<Guest, String> {
    let endpoint = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .secret_key(key.clone())
        .clear_ip_transports()
        .bind_addr("127.0.0.1:0")
        .unwrap();
    let endpoint = endpoint.bind().await.unwrap();
    join_from(endpoint, room, "Anna", ticket).await
}

async fn refused(room: &Room, key: &SecretKey, ticket: &str) -> String {
    join_as(room, key, ticket).await.err().unwrap()
}

fn device() -> SecretKey {
    SecretKey::generate()
}

impl Room {
    async fn anna(&mut self, ticket: &str, id: u32, person: u32) -> Guest {
        let anna = join_as(self, &device(), ticket).await.unwrap();
        assert_eq!(anna.joined.self_id, person);
        self.events.expect(joined(id, person, "Anna")).await;
        anna
    }

    async fn visit(&mut self, key: &SecretKey, ticket: &str, id: u32, person: u32) {
        let mut guest = join_as(self, key, ticket).await.unwrap();
        assert_eq!(guest.joined.self_id, person);
        self.events.expect(joined(id, person, "Anna")).await;
        guest.welcome().await;
        guest.session.close().await;
        self.events.left(id, PeerLeftReason::Left).await;
    }
}

#[tokio::test]
async fn another_profile_joins_his_computer_as_a_second_person() {
    let mut room = host_room().await;
    let ticket = room.host.linked_ticket(hers()).unwrap();
    assert_ne!(ticket, room.host.pass());
    let mut pc = room.anna(&ticket, 1, 1).await;
    assert_ne!(pc.session.pass(), room.host.pass());
    pc.welcome().await;
    pc.reconnect(&room, 1).await;
    room.events.left(1, PeerLeftReason::Lost).await;
    room.events.expect(joined(1, 1, "Anna")).await;
    let _phone = room.anna(&ticket, 2, 1).await;
    room.host.close().await;
}

#[tokio::test]
async fn the_hosts_second_device_returns_as_another_person_after_a_switch() {
    let mut room = host_room().await;
    let (phone, pass) = (device(), room.host.pass());
    let ticket = room.host.linked_ticket(hers()).unwrap();
    room.visit(&phone, &pass, 1, 0).await;
    room.visit(&phone, &ticket, 2, 2).await;
    room.visit(&phone, &pass, 3, 0).await;
    room.visit(&phone, "test-invite", 4, 4).await;
    room.host.close().await;
}

#[tokio::test]
async fn a_lost_second_device_does_not_keep_its_seat_for_another_profile() {
    let mut room = host_room().await;
    let phone = device();
    let mut own = join_as(&room, &phone, &room.host.pass()).await.unwrap();
    room.events.next().await;
    own.welcome().await;
    own.endpoint.close().await;
    room.events.left(1, PeerLeftReason::Lost).await;
    let ticket = room.host.linked_ticket(hers()).unwrap();
    let guest = join_as(&room, &phone, &ticket).await.unwrap();
    assert_eq!(guest.joined.self_id, 2);
    room.host.close().await;
}

#[tokio::test]
async fn a_guest_gets_a_ticket_from_the_host_for_another_profile() {
    let mut room = host_room().await;
    let alice = room.alice().await;
    let ticket = alice.session.sponsor().ticket(hers()).await.unwrap();
    assert_ne!(ticket, alice.session.pass());
    let anna = join_as(&room, &device(), &ticket).await.unwrap();
    assert_eq!(anna.joined.self_id, 2);
    room.events.expect(joined(2, 2, "Anna")).await;
    room.host.close().await;
}

#[tokio::test]
async fn only_a_seated_guest_can_ask_for_a_ticket() {
    let mut room = host_room().await;
    let alice = room.alice().await;
    let mut stranger = alice.session.sponsor();
    stranger.endpoint = loopback_endpoint(Vec::new()).await;
    assert!(stranger.ticket(hers()).await.is_err());
    let mut guessed = alice.session.sponsor();
    guessed.pass = new_ticket();
    assert!(guessed.ticket(hers()).await.is_err());
    let invalid = alice.session.sponsor().ticket("main".into()).await;
    assert!(invalid.is_err());
    room.host.close().await;
}

#[tokio::test]
async fn a_linked_ticket_respects_a_lock() {
    let room = host_room().await;
    let ticket = room.host.linked_ticket(hers()).unwrap();
    room.host.set_locked(true);
    let locked = refused(&room, &device(), &ticket).await;
    assert_eq!(locked, "The host locked the room.");
    room.host.close().await;
}

#[tokio::test]
async fn a_removed_profile_stays_out_on_every_device() {
    let mut room = host_room().await;
    let ticket = room.host.linked_ticket(hers()).unwrap();
    let _anna = room.anna(&ticket, 1, 1).await;
    room.host.remove(1).unwrap();
    let pc = device();
    let removed = refused(&room, &pc, &ticket).await;
    assert_eq!(removed, "The host removed you from this room.");
    let other = room.host.linked_ticket(party("group", "main")).unwrap();
    assert!(join_as(&room, &pc, &other).await.is_ok());
    room.host.close().await;
}

#[tokio::test]
async fn a_linked_ticket_respects_a_full_room() {
    let mut room = host_room().await;
    let ticket = room.host.linked_ticket(hers()).unwrap();
    let _guests = room.fill().await;
    let full = refused(&room, &device(), &ticket).await;
    assert_eq!(full, "The room is full.");
    room.host.close().await;
}

#[test]
fn equal_profiles_of_other_groups_are_different_people() {
    assert_ne!(party("one", "main"), party("two", "main"));
}
