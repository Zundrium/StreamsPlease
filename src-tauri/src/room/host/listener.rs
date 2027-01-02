use std::sync::Arc;

use iroh::{
    endpoint::{Connection, Incoming},
    Endpoint, EndpointAddr, PublicKey,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::timeout,
};

use super::{peers::Joining, HostRoom};
use crate::room::{
    identity::Friend,
    linked::LINKED_ALPN,
    protocol::{read_frame, Timing},
    social::{Opening, Request, Social},
    transport::Stream,
};

const MAX_PENDING_HANDSHAKES: usize = 16;

#[derive(Clone)]
struct Listener {
    host: Option<Arc<HostRoom>>,
    social: Option<Arc<Social>>,
    timing: Timing,
}

struct Pending {
    stream: Stream,
    address: EndpointAddr,
    permit: OwnedSemaphorePermit,
}

pub(super) fn listen(
    endpoint: Endpoint,
    host: Option<Arc<HostRoom>>,
    social: Option<Arc<Social>>,
    timing: Timing,
) {
    let listener = Listener {
        host,
        social,
        timing,
    };
    tokio::spawn(listener.run(endpoint));
}

impl Listener {
    async fn run(self, endpoint: Endpoint) {
        let handshakes = Arc::new(Semaphore::new(MAX_PENDING_HANDSHAKES));
        while let Some(incoming) = endpoint.accept().await {
            let Ok(permit) = handshakes.clone().try_acquire_owned() else {
                incoming.refuse();
                continue;
            };
            tokio::spawn(self.clone().accept(incoming, endpoint.addr(), permit));
        }
    }

    async fn accept(self, incoming: Incoming, address: EndpointAddr, permit: OwnedSemaphorePermit) {
        let Ok(Ok(connection)) = timeout(self.timing.hello, incoming).await else {
            return;
        };
        if connection.alpn() == LINKED_ALPN {
            return self.sponsor(connection).await;
        }
        let attempt = timeout(self.timing.hello, read_opening(&connection)).await;
        let Ok(Some((stream, opening))) = attempt else {
            connection.close(0u32.into(), b"hello");
            return;
        };
        let pending = Pending::new(stream, address, permit);
        self.dispatch(pending, opening).await;
    }

    async fn sponsor(self, connection: Connection) {
        match self.host {
            Some(host) => host.sponsor(connection).await,
            None => connection.close(0u32.into(), b"hello"),
        }
    }

    async fn dispatch(self, pending: Pending, opening: Opening) {
        match opening {
            Opening::Hello {
                name,
                ticket,
                friend_code,
            } => {
                let guest = Joining::new(name, ticket, friend_code);
                pending.admit(self.host, guest).await;
            }
            Opening::Social { from, request } => self.contact(pending, from, request).await,
        }
    }

    async fn contact(self, pending: Pending, from: Friend, request: Request) {
        let Some(social) = self.social else {
            pending.stream.connection.close(0u32.into(), b"hello");
            return;
        };
        let join = |peer| friend_join(self.host.as_deref(), peer);
        social
            .receive(pending.address, pending.stream, from, request, join)
            .await;
    }
}

impl Pending {
    fn new(stream: Stream, address: EndpointAddr, permit: OwnedSemaphorePermit) -> Self {
        Self {
            stream,
            address,
            permit,
        }
    }

    async fn admit(self, host: Option<Arc<HostRoom>>, guest: Joining) {
        let peer = self.stream.connection.remote_id();
        let Some(host) = host.filter(|_| guest.valid(peer)) else {
            self.stream.connection.close(0u32.into(), b"hello");
            return;
        };
        drop(self.permit);
        host.serve_guest(self.stream, guest).await;
    }
}

fn friend_join(host: Option<&HostRoom>, peer: PublicKey) -> Option<String> {
    let host = host?;
    host.table().friend_join(&host.endpoint.addr(), peer)
}

async fn read_opening(connection: &Connection) -> Option<(Stream, Opening)> {
    let (send, mut recv) = connection.accept_bi().await.ok()?;
    let opening = read_frame(&mut recv).await.ok()?;
    let stream = Stream::new(connection.clone(), send, recv);
    Some((stream, opening))
}
