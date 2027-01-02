use iroh::{endpoint::Connection, PublicKey};
use tokio::time::timeout;

use super::{HostRoom, PeerTable};
use crate::room::{
    invite::new_ticket,
    linked::{TicketReply, TicketRequest},
    protocol::{read_frame, write_frame, CloseReason},
    transport::{say_farewell, Stream},
};

const MAX_PARTIES: usize = 32;

impl HostRoom {
    pub(super) async fn sponsor(&self, connection: Connection) {
        let _ = timeout(self.timing.hello, self.answer_sponsor(&connection)).await;
        connection.close(0u32.into(), b"done");
    }

    async fn answer_sponsor(&self, connection: &Connection) -> Option<()> {
        let (send, mut recv) = connection.accept_bi().await.ok()?;
        let request: TicketRequest = read_frame(&mut recv).await.ok()?;
        let ticket = self.table().sponsored(connection.remote_id(), request);
        let mut stream = Stream::new(connection.clone(), send, recv);
        let reply = TicketReply { ticket };
        write_frame(&mut stream.send, &reply).await.ok()?;
        say_farewell(connection, &mut stream.send, self.timing.farewell).await;
        Some(())
    }
}

impl PeerTable {
    fn sponsored(&mut self, endpoint: PublicKey, request: TicketRequest) -> Option<String> {
        let owner = self.pass_owner(&request.pass)?;
        let seated = self
            .peers
            .values()
            .any(|peer| peer.endpoint_id == endpoint && peer.person == owner);
        if !seated || !request.is_valid() {
            return None;
        }
        self.linked_ticket(request.party).ok()
    }

    pub(super) fn linked_ticket(&mut self, party: String) -> Result<String, String> {
        if self.ended {
            return Err("The room has ended.".into());
        }
        let known = self.linked.iter().find(|(_, other)| **other == party);
        if let Some((ticket, _)) = known {
            return Ok(ticket.clone());
        }
        if self.linked.len() >= MAX_PARTIES {
            return Err("The room cannot take more linked devices.".into());
        }
        let ticket = new_ticket();
        self.linked.insert(ticket.clone(), party);
        Ok(ticket)
    }

    pub(super) fn party_owner(
        &self,
        endpoint: PublicKey,
        party: &str,
    ) -> Result<Option<u32>, CloseReason> {
        if self.ended {
            return Err(CloseReason::Ended);
        }
        if self.removed.contains(&endpoint) || self.removed_parties.contains(party) {
            return Err(CloseReason::Removed);
        }
        let mut people = self.parties.iter().filter(|(_, known)| *known == party);
        let owner = people.find(|(person, _)| self.is_present(**person));
        Ok(owner.map(|(person, _)| *person))
    }
}
