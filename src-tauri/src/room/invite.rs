use iroh::{defaults::prod::default_relay_map, EndpointAddr, PublicKey, RelayUrl, SecretKey};

const INVITE_PREFIX: &str = "sproom2:";
const FRIEND_PREFIX: &str = "spfriend1:";
const MAX_INVITE_LENGTH: usize = 256;

pub struct RoomInvite {
    pub addr: EndpointAddr,
    pub ticket: String,
}

pub fn new_ticket() -> String {
    SecretKey::generate().public().to_z32()
}

fn encode_address(addr: &EndpointAddr) -> Result<String, String> {
    let relay_host = addr
        .relay_urls()
        .find_map(|relay| relay.host_str())
        .ok_or("The room has no relay yet. Check the internet connection and try again.")?;
    Ok(format!(
        "{}@{}",
        addr.id.to_z32(),
        relay_host.trim_end_matches('.')
    ))
}

pub fn encode_invite(addr: &EndpointAddr, ticket: &str) -> Result<String, String> {
    Ok(format!("{INVITE_PREFIX}{}#{ticket}", encode_address(addr)?))
}

pub fn friend_code(addr: &EndpointAddr) -> Result<String, String> {
    Ok(format!("{FRIEND_PREFIX}{}", encode_address(addr)?))
}

fn decode_address(value: &str) -> Result<EndpointAddr, String> {
    let (id, host) = value.split_once('@').ok_or("The code is incomplete.")?;
    let key = PublicKey::from_z32(id).map_err(|_| "The code has an invalid ID.")?;
    if key.to_z32() != id {
        return Err("The code has an invalid ID.".into());
    }
    let relay =
        known_relay(host).ok_or("The code names an unknown relay. Check the app version.")?;
    Ok(EndpointAddr::new(key).with_relay_url(relay))
}

pub fn parse_friend(code: &str) -> Result<EndpointAddr, String> {
    let value = code
        .strip_prefix(FRIEND_PREFIX)
        .filter(|_| code.len() <= MAX_INVITE_LENGTH)
        .ok_or("Paste a StreamsPlease friend code, starting with spfriend1:.")?;
    decode_address(value)
}

pub fn parse_invite(invite: &str) -> Result<RoomInvite, String> {
    let invite = invite.trim();
    if invite.len() > MAX_INVITE_LENGTH {
        return Err("The invite code is too long.".into());
    }
    if invite.starts_with("sproom1:") {
        return Err(
            "This room uses the old protocol. Both people need to update StreamsPlease.".into(),
        );
    }
    let (address, ticket) = invite
        .strip_prefix(INVITE_PREFIX)
        .and_then(|value| value.split_once('#'))
        .ok_or("Paste a complete StreamsPlease room invite code.")?;
    if PublicKey::from_z32(ticket).is_err() {
        return Err("The room invite is damaged. Copy it again from the host.".into());
    }
    Ok(RoomInvite {
        addr: decode_address(address)?,
        ticket: ticket.into(),
    })
}

fn known_relay(relay_host: &str) -> Option<RelayUrl> {
    default_relay_map()
        .urls::<Vec<RelayUrl>>()
        .into_iter()
        .find(|url| {
            url.host_str()
                .is_some_and(|host| host.trim_end_matches('.').eq_ignore_ascii_case(relay_host))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invite_round_trips_through_a_default_relay() {
        let id = SecretKey::generate().public();
        let relay = default_relay_map().urls::<Vec<RelayUrl>>()[0].clone();
        let addr = EndpointAddr::new(id).with_relay_url(relay.clone());
        let ticket = new_ticket();
        let invite = encode_invite(&addr, &ticket).unwrap();
        let code = friend_code(&addr).unwrap();
        let parsed = parse_invite(&format!("  {invite}\n")).unwrap();

        assert!(invite.len() < MAX_INVITE_LENGTH);
        assert_eq!(parsed.ticket, ticket);
        assert_eq!(parsed.addr.id, id);
        assert_eq!(parsed.addr.relay_urls().collect::<Vec<_>>(), vec![&relay]);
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
}
