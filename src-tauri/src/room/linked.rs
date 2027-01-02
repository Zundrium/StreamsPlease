use std::time::Duration;

use iroh::{endpoint::Connection, Endpoint, EndpointAddr};
use serde::{Deserialize, Serialize};
use tokio::time::timeout;

use super::{
    invite::encode_invite,
    protocol::{is_ticket, read_frame, write_frame},
    transport::Stream,
};
use crate::profile_sync::revision;

pub const LINKED_ALPN: &[u8] = b"streamsplease/room-linked/1";
const UNAVAILABLE: &str =
    "The host did not hand out an invitation. Ask them to update StreamsPlease.";

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TicketRequest {
    pub pass: String,
    pub party: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TicketReply {
    pub ticket: Option<String>,
}

pub fn party(group: &str, profile: &str) -> String {
    revision(&format!("{group}/{profile}"))
}

impl TicketRequest {
    pub fn is_valid(&self) -> bool {
        is_ticket(&self.pass) && self.party.len() == 64 && self.party.is_ascii()
    }
}

pub struct Sponsor {
    pub endpoint: Endpoint,
    pub host: EndpointAddr,
    pub pass: String,
    pub patience: Duration,
}

impl Sponsor {
    pub async fn invite(self, party: String) -> Result<String, String> {
        let host = self.host.clone();
        encode_invite(&host, &self.ticket(party).await?)
    }

    pub async fn ticket(self, party: String) -> Result<String, String> {
        let ticket = timeout(self.patience, self.ask(party)).await;
        let ticket = ticket.ok().flatten().filter(|ticket| is_ticket(ticket));
        ticket.ok_or_else(|| UNAVAILABLE.into())
    }

    async fn ask(self, party: String) -> Option<String> {
        let connection = self.endpoint.connect(self.host, LINKED_ALPN).await.ok()?;
        let request = TicketRequest {
            pass: self.pass,
            party,
        };
        let ticket = exchange(connection.clone(), request).await;
        connection.close(0u32.into(), b"done");
        ticket
    }
}

async fn exchange(connection: Connection, request: TicketRequest) -> Option<String> {
    let mut stream = Stream::open(connection).await?;
    write_frame(&mut stream.send, &request).await.ok()?;
    let reply: TicketReply = read_frame(&mut stream.recv).await.ok()?;
    reply.ticket
}
