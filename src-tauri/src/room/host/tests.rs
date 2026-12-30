use iroh::{defaults::prod::default_relay_map, RelayUrl, SecretKey};

use super::*;
use crate::room::{
    invite::parse_invite,
    protocol::tests::{participant, state},
    tests::relay_address,
};

fn table_at(addr: &EndpointAddr, ticket: &str) -> PeerTable {
    PeerTable::new(encode_invite(addr, ticket).unwrap(), participant(0, "Host"))
}

fn open_room() -> (EndpointAddr, PeerTable) {
    let addr = relay_address(SecretKey::generate().public());
    let table = table_at(&addr, &new_ticket());
    (addr, table)
}

#[test]
fn a_local_room_issues_its_first_public_invite_only_when_a_relay_arrives() {
    let id = SecretKey::generate().public();
    let mut table = PeerTable::new(String::new(), participant(0, "Host"));
    let local = EndpointAddr::new(id);
    assert!(table.changed_invite(&local).is_none());
    assert!(!table.recognizes(id, ""));
    let relay = relay_address(id);
    let invite = table.changed_invite(&relay).unwrap();
    let ticket = parse_invite(&invite).unwrap().ticket;
    assert!(table.recognizes(id, &ticket));
    assert!(table.changed_invite(&relay).is_none());
    assert_eq!(table.invite, invite);
}

#[test]
fn a_locked_room_never_releases_friend_tickets() {
    let (addr, mut table) = open_room();
    let friend = SecretKey::generate().public();
    table.locked = true;
    assert!(table.friend_join(&addr, friend).is_none());
    assert!(table.tickets.is_empty());
    table.locked = false;
    assert!(table.friend_join(&addr, friend).is_some());
    table.locked = true;
    assert!(table.friend_join(&addr, friend).is_none());
}

#[test]
fn a_friend_gets_one_personal_ticket_without_an_invitation() {
    let (addr, mut table) = open_room();
    let friend = SecretKey::generate().public();
    let other = SecretKey::generate().public();
    let invite = table.friend_join(&addr, friend).unwrap();
    let ticket = parse_invite(&invite).unwrap().ticket;
    assert_ne!(invite, table.invite);
    assert!(table.recognizes(friend, &ticket));
    assert!(!table.recognizes(other, &ticket));
    assert_eq!(table.friend_join(&addr, friend).unwrap(), invite);
    assert_eq!(table.issue_ticket(&addr, friend, None).unwrap(), invite);
}

#[test]
fn a_removed_friend_needs_a_new_invitation() {
    let (addr, mut table) = open_room();
    let friend = SecretKey::generate().public();
    let other = SecretKey::generate().public();
    let invite = table.friend_join(&addr, friend).unwrap();
    table.remove_guest(friend);
    assert!(!table.recognizes(friend, &parse_invite(&invite).unwrap().ticket));
    assert!(table.friend_join(&addr, friend).is_none());
    assert!(table.friend_join(&addr, other).is_some());
    let accepted = table.issue_ticket(&addr, friend, None).unwrap();
    assert_ne!(accepted, invite);
    assert_eq!(table.friend_join(&addr, friend).unwrap(), accepted);
    table.end();
    assert!(table.friend_join(&addr, friend).is_none());
}

fn remember_lost_device(table: &mut PeerTable, key: PublicKey) {
    table.remember_seat(key, 1);
    table.lost.insert(
        key,
        Lost {
            id: 2,
            person: 1,
            at: Instant::now(),
        },
    );
}

fn share_seat(
    table: &mut PeerTable,
    addr: &EndpointAddr,
    first: PublicKey,
    second: PublicKey,
) -> String {
    let invite = table.friend_join(addr, first).unwrap();
    let ticket = parse_invite(&invite).unwrap().ticket;
    assert!(matches!(table.seat(first, &ticket), Ok((1, 1))));
    table.remember_seat(first, 1);
    remember_lost_device(table, second);
    assert!(matches!(table.seat(first, &ticket), Ok((2, 1))));
    ticket
}

#[test]
fn removing_a_person_also_blocks_the_device_that_already_left() {
    let (addr, mut table) = open_room();
    let first = SecretKey::generate().public();
    let second = SecretKey::generate().public();
    let ticket = share_seat(&mut table, &addr, first, second);
    table.passes.insert(1, "pass".into());
    assert_eq!(table.pass_owner("pass"), Some(1));
    table.remove_person(1);
    assert!(!table.is_present(1));
    assert!(table.pass_owner("pass").is_none());
    assert!(table.seat(first, &ticket).is_err());
    assert!(table.friend_join(&addr, first).is_none());
    assert!(table.friend_join(&addr, second).is_none());
}

#[test]
fn targeted_tickets_are_bound_to_one_device_and_can_be_revoked() {
    let (addr, mut table) = open_room();
    let first = SecretKey::generate().public();
    let second = SecretKey::generate().public();
    let shared = parse_invite(&table.invite).unwrap().ticket;
    let invite = table.issue_ticket(&addr, first, None).unwrap();
    let ticket = parse_invite(&invite).unwrap().ticket;
    assert_ne!(ticket, shared);
    assert!(table.recognizes(first, &ticket));
    assert!(!table.recognizes(second, &ticket));
    assert!(table.recognizes(second, &shared));
    assert!(!table.recognizes(first, ""));
    table.tickets.remove(&first);
    assert!(!table.recognizes(first, &ticket));
}

#[test]
fn the_host_refuses_tickets_for_a_locked_or_changed_room() {
    let (addr, mut table) = open_room();
    let friend = SecretKey::generate().public();
    table.locked = true;
    assert!(table.issue_ticket(&addr, friend, None).is_err());
    table.locked = false;
    table.state = state();
    let changed = Watching {
        title: "Another series".into(),
        episode: "12".into(),
    };
    assert!(table.issue_ticket(&addr, friend, Some(&changed)).is_err());
    assert!(!table.tickets.contains_key(&friend));
}

#[test]
fn ending_a_room_invalidates_shared_and_targeted_tickets() {
    let (addr, mut table) = open_room();
    let friend = SecretKey::generate().public();
    let shared = parse_invite(&table.invite).unwrap().ticket;
    let invite = table.issue_ticket(&addr, friend, None).unwrap();
    table.end();
    assert!(!table.recognizes(friend, &shared));
    assert!(!table.recognizes(friend, &parse_invite(&invite).unwrap().ticket));
    assert!(table.issue_ticket(&addr, friend, None).is_err());
}

#[test]
fn invite_changes_only_when_the_relay_does() {
    let id = SecretKey::generate().public();
    let relays = default_relay_map().urls::<Vec<RelayUrl>>();
    let first = EndpointAddr::new(id).with_relay_url(relays[0].clone());
    let second = EndpointAddr::new(id).with_relay_url(relays[1].clone());
    let ticket = new_ticket();
    let mut table = table_at(&first, &ticket);
    assert_eq!(table.changed_invite(&first), None);
    assert_eq!(table.changed_invite(&EndpointAddr::new(id)), None);
    let invite = table.changed_invite(&second).expect("a new invite");
    assert_eq!(invite, encode_invite(&second, &ticket).unwrap());
    assert_eq!(table.invite, invite);
    assert_eq!(table.changed_invite(&second), None);
}
