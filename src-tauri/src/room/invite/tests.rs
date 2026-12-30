use super::*;

#[test]
fn invite_round_trips_through_a_default_relay() {
    let id = SecretKey::generate().public();
    let relay = default_relay_map().urls::<Vec<RelayUrl>>()[0].clone();
    let addr = EndpointAddr::new(id).with_relay_url(relay.clone());
    let ticket = new_ticket();
    let invite = encode_invite(&addr, &ticket).unwrap();
    let parsed = parse_invite(&format!("  {invite}\n")).unwrap();

    assert!(invite.len() < MAX_INVITE_LENGTH);
    assert_eq!(parsed.ticket, ticket);
    assert_eq!(parsed.addr.id, id);
    assert_eq!(parsed.addr.relay_urls().collect::<Vec<_>>(), vec![&relay]);
}

#[test]
fn friend_codes_are_distinct_from_room_invites() {
    let addr = crate::room::tests::relay_address(SecretKey::generate().public());
    let ticket = new_ticket();
    let invite = encode_invite(&addr, &ticket).unwrap();
    let code = friend_code(&addr).unwrap();
    assert_eq!(parse_friend(&code).unwrap(), addr);
    assert!(parse_friend(&invite).is_err());
    assert!(parse_invite(&code).is_err());
    assert!(!code.contains(&ticket));
}

#[test]
fn invite_without_a_relay_cannot_be_encoded() {
    let id = SecretKey::generate().public();
    assert!(encode_invite(&EndpointAddr::new(id), &new_ticket()).is_err());
}

#[test]
fn invite_rejects_foreign_or_malformed_codes() {
    let id = SecretKey::generate().public().to_z32();
    let relay = "euc1-1.relay.n0.iroh.link";
    for invite in [
        format!("sproom1:{id}@{relay}"),
        format!("sproom2:not-a-key@{relay}#{id}"),
        format!("sproom2:{id}@relay.example.com#{id}"),
        format!("sproom2:{id}@{relay}#bad"),
        format!("sproom2:{id}@{relay}"),
        format!("sproom2:{id}"),
        format!("sproom2:{id}@{}#{id}", "a".repeat(MAX_INVITE_LENGTH)),
    ] {
        assert!(parse_invite(&invite).is_err(), "{invite}");
    }
}

#[test]
fn friend_codes_reject_non_default_relays() {
    let id = SecretKey::generate().public().to_z32();
    for host in [
        "localhost",
        "127.0.0.1",
        "relay.example.com",
        "foo@127.0.0.1",
        "",
    ] {
        assert!(parse_friend(&format!("spfriend1:{id}@{host}")).is_err());
    }
}
