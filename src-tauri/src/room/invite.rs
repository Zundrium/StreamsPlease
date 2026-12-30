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

pub(super) fn encode_address(addr: &EndpointAddr) -> Result<String, String> {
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

pub(super) fn decode_address(value: &str) -> Result<EndpointAddr, String> {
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

fn invite_parts(invite: &str) -> Result<(&str, &str), String> {
    let invite = invite.trim();
    if invite.len() > MAX_INVITE_LENGTH {
        return Err("The invite code is too long.".into());
    }
    if invite.starts_with("sproom1:") {
        return Err(
            "This room uses the old protocol. Both people need to update StreamsPlease.".into(),
        );
    }
    invite
        .strip_prefix(INVITE_PREFIX)
        .and_then(|value| value.split_once('#'))
        .ok_or_else(|| "Paste a complete StreamsPlease room invite code.".into())
}

pub fn parse_invite(invite: &str) -> Result<RoomInvite, String> {
    let (address, ticket) = invite_parts(invite)?;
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
mod tests;
