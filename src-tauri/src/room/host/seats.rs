use std::collections::{HashMap, HashSet};

use iroh::{endpoint::Connection, EndpointAddr, PublicKey};

use super::{Peer, PeerTable, HOST_PERSON};
use crate::room::{
    invite::{encode_invite, new_ticket, parse_friend},
    protocol::{CloseReason, Participant, MAX_DEVICES_PER_PERSON, MAX_PARTICIPANTS},
    social::Watching,
};

type Seat = (u32, u32);

impl PeerTable {
    pub(super) fn issue_ticket(
        &mut self,
        address: &EndpointAddr,
        peer: PublicKey,
        expected: Option<&Watching>,
    ) -> Result<String, String> {
        self.can_invite(peer)?;
        self.check_episode(expected)?;
        let invite = self.ticket(address, peer)?;
        self.removed.remove(&peer);
        Ok(invite)
    }

    fn check_episode(&self, expected: Option<&Watching>) -> Result<(), String> {
        if let (Some(expected), Some(media)) = (expected, &self.state.media) {
            if expected.title != media.title || expected.episode != media.episode {
                return Err("The episode changed. Send a new invitation.".into());
            }
        }
        Ok(())
    }

    pub(super) fn friend_join(
        &mut self,
        address: &EndpointAddr,
        peer: PublicKey,
    ) -> Option<String> {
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

    pub(super) fn remove_guest(&mut self, peer: PublicKey) {
        self.tickets.remove(&peer);
        self.removed.insert(peer);
    }

    pub(super) fn remove_person(&mut self, person: u32) -> Vec<(u32, Peer)> {
        self.forget_person(person);
        let devices: Vec<_> = self
            .seated
            .extract_if(|_, seat| *seat == person)
            .map(|(endpoint_id, _)| endpoint_id)
            .collect();
        for endpoint_id in devices {
            self.remove_guest(endpoint_id);
        }
        self.peers
            .extract_if(|_, peer| peer.person == person)
            .collect()
    }

    fn forget_person(&mut self, person: u32) {
        self.passes.remove(&person);
        self.removed_parties.extend(self.parties.remove(&person));
        self.lost.retain(|_, lost| lost.person != person);
    }

    pub(super) fn is_present(&self, person: u32) -> bool {
        person == HOST_PERSON
            || self.devices(person) > 0
            || self.lost.values().any(|lost| lost.person == person)
    }

    fn people(&self) -> usize {
        let people: HashSet<u32> = self
            .peers
            .values()
            .map(|peer| peer.person)
            .filter(|person| *person != HOST_PERSON)
            .collect();
        people.len()
    }

    fn devices(&self, person: u32) -> usize {
        let connected = self
            .peers
            .values()
            .filter(|peer| peer.person == person)
            .count();
        connected + usize::from(person == HOST_PERSON)
    }

    pub(super) fn pass_owner(&self, pass: &str) -> Option<u32> {
        let (person, _) = self.passes.iter().find(|(_, known)| *known == pass)?;
        (!self.ended && self.is_present(*person)).then_some(*person)
    }

    fn connected(&self, endpoint: PublicKey) -> Option<Seat> {
        self.peers
            .iter()
            .find(|(_, peer)| peer.endpoint_id == endpoint)
            .map(|(id, peer)| (*id, peer.person))
    }

    fn lost_seat(&self, endpoint: PublicKey) -> Option<Seat> {
        self.lost.get(&endpoint).map(|lost| (lost.id, lost.person))
    }

    fn check_ticket(&self, endpoint: PublicKey, ticket: &str) -> Result<Option<u32>, CloseReason> {
        let owner = self.pass_owner(ticket);
        if owner.is_none() && !self.recognizes(endpoint, ticket) {
            return Err(CloseReason::Ended);
        }
        Ok(owner)
    }

    // A device that shows someone's pass becomes that person, so a lock does not stop it.
    pub(super) fn seat(&mut self, endpoint: PublicKey, ticket: &str) -> Result<Seat, CloseReason> {
        let (seat, shared) = self.claim(endpoint, ticket)?;
        if shared {
            self.shared.insert(endpoint);
        } else {
            self.shared.remove(&endpoint);
        }
        Ok(seat)
    }

    fn claim(&mut self, endpoint: PublicKey, ticket: &str) -> Result<(Seat, bool), CloseReason> {
        if let Some(party) = self.linked.get(ticket).cloned() {
            return Ok((self.party_seat(endpoint, party)?, true));
        }
        let owner = self.check_ticket(endpoint, ticket)?;
        let seat = if owner.is_none() && self.shared.contains(&endpoint) {
            self.new_seat(endpoint)?
        } else {
            self.find_seat(endpoint, owner)?
        };
        Ok((seat, owner.is_some()))
    }

    fn party_seat(&mut self, endpoint: PublicKey, party: String) -> Result<Seat, CloseReason> {
        let owner = self.party_owner(endpoint, &party)?;
        let seat = match owner {
            Some(_) => self.find_seat(endpoint, owner)?,
            None => self.new_seat(endpoint)?,
        };
        self.parties.insert(seat.1, party);
        Ok(seat)
    }

    fn new_seat(&mut self, endpoint: PublicKey) -> Result<Seat, CloseReason> {
        if self.locked {
            return Err(CloseReason::Locked);
        }
        self.seated.remove(&endpoint);
        self.assign(endpoint, None, None)
    }

    fn find_seat(&mut self, endpoint: PublicKey, owner: Option<u32>) -> Result<Seat, CloseReason> {
        let connected = self.connected(endpoint);
        let known = connected.or_else(|| self.lost_seat(endpoint));
        let own = known.filter(|(_, person)| owner.is_none_or(|owner| owner == *person));
        if let Some(seat) = own.filter(|_| connected.is_some()) {
            return Ok(seat);
        }
        if known.is_none() && owner.is_none() && self.locked {
            return Err(CloseReason::Locked);
        }
        let person = own.map(|(_, person)| person).or(owner);
        self.assign(endpoint, person, own)
    }

    fn assign(
        &mut self,
        endpoint: PublicKey,
        person: Option<u32>,
        own: Option<Seat>,
    ) -> Result<Seat, CloseReason> {
        let earlier = self.seated.get(&endpoint).copied();
        let person = person.or(earlier.filter(|person| self.is_present(*person)));
        self.check_capacity(person)?;
        self.lost.remove(&endpoint);
        Ok(own.unwrap_or_else(|| {
            self.last_id += 1;
            (self.last_id, person.unwrap_or(self.last_id))
        }))
    }

    fn check_capacity(&self, person: Option<u32>) -> Result<(), CloseReason> {
        let devices = person.map_or(0, |person| self.devices(person));
        if devices >= MAX_DEVICES_PER_PERSON
            || (devices == 0 && self.people() + 1 >= MAX_PARTICIPANTS)
        {
            return Err(CloseReason::Full);
        }
        Ok(())
    }

    // The cached roster may still list this device's code under an earlier seat.
    pub(super) fn remember_seat(&mut self, endpoint_id: PublicKey, person: u32) {
        self.seated.insert(endpoint_id, person);
        for participant in &mut self.roster {
            let code = participant.friend_code.as_deref();
            if participant.id != person
                && code.is_some_and(|code| parse_friend(code).is_ok_and(|a| a.id == endpoint_id))
            {
                participant.friend_code = None;
            }
        }
    }

    pub(super) fn recognizes(&self, peer: PublicKey, ticket: &str) -> bool {
        !self.ended
            && !ticket.is_empty()
            && (self.invite.rsplit('#').next() == Some(ticket)
                || self.tickets.get(&peer).map(String::as_str) == Some(ticket))
    }

    pub(super) fn can_invite(&self, id: PublicKey) -> Result<(), String> {
        if self.ended {
            return Err("The room has ended.".into());
        }
        if self.locked {
            return Err("Unlock the room before inviting friends.".into());
        }
        if self.peers.values().any(|peer| peer.endpoint_id == id) {
            return Err("This friend is already in the room.".into());
        }
        if self.people() + 1 >= MAX_PARTICIPANTS {
            return Err("The room is full.".into());
        }
        Ok(())
    }

    pub(super) fn new(invite: String, host: Participant) -> Self {
        Self {
            invite,
            passes: HashMap::from([(HOST_PERSON, new_ticket())]),
            roster: vec![host],
            ..Self::default()
        }
    }

    pub(super) fn changed_invite(&mut self, addr: &EndpointAddr) -> Option<String> {
        let ticket = self.invite.split_once('#')?.1;
        let invite = encode_invite(addr, ticket).ok()?;
        if invite == self.invite {
            return None;
        }
        self.invite = invite.clone();
        Some(invite)
    }

    pub(super) fn end(&mut self) -> Vec<Connection> {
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

    pub(super) fn is_current(&self, id: u32, link: u64) -> bool {
        self.peers.get(&id).is_some_and(|peer| peer.link == link)
    }
}
