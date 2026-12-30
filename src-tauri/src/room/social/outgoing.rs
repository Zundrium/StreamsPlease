use iroh::{Endpoint, EndpointAddr, PublicKey};
use tokio::{sync::SemaphorePermit, time::timeout};

use super::{
    send_reply, verify_invite, Admission, FriendStatus, Opening, Reply, Request, Social, Watching,
    ANSWER_TIMEOUT, CONTACT_TIMEOUT, EXPIRED, UNREACHABLE,
};
use crate::room::{
    host::HostSession,
    protocol::{read_frame, write_frame, ALPN},
    transport::Stream,
};

type ContactResult = Result<Option<FriendStatus>, String>;

struct Contact<'a> {
    social: &'a Social,
    peer: PublicKey,
    adding: bool,
    status_only: bool,
    expected: Option<Watching>,
    host: Option<HostSession>,
}

impl Social {
    pub async fn contact(
        &self,
        endpoint: &Endpoint,
        address: EndpointAddr,
        request: Request,
        host: Option<HostSession>,
    ) -> Result<Option<FriendStatus>, String> {
        let contact = Contact::new(self, address.id, &request, host);
        let opening = contact.opening(endpoint, request).await?;
        let _permit = self.reserve()?;
        let mut stream = contact.open(endpoint, address, opening).await?;
        let reply = contact.reply(&mut stream).await?;
        contact.finish(stream, reply).await
    }

    fn reserve(&self) -> Result<SemaphorePermit<'_>, String> {
        self.outbound
            .try_acquire()
            .map_err(|_| "Too many pending requests. Try again shortly.".into())
    }
}

impl Request {
    fn expected_activity(&self) -> Option<Watching> {
        match self {
            Self::Invite { watching } => watching.clone(),
            _ => None,
        }
    }
}

impl<'a> Contact<'a> {
    fn new(
        social: &'a Social,
        peer: PublicKey,
        request: &Request,
        host: Option<HostSession>,
    ) -> Self {
        Self {
            social,
            peer,
            adding: matches!(request, Request::Add {}),
            status_only: matches!(request, Request::Status {}),
            expected: request.expected_activity(),
            host,
        }
    }

    async fn opening(&self, endpoint: &Endpoint, request: Request) -> Result<Opening, String> {
        self.check_peer().await?;
        let from = self.social.local(&endpoint.addr(), false).await?.person;
        request.validate()?;
        if matches!(request, Request::Invite { .. }) != self.host.is_some() {
            return Err("Only the host can invite a friend.".into());
        }
        Ok(Opening::Social { from, request })
    }

    async fn check_peer(&self) -> Result<(), String> {
        if self.peer == self.social.identity.key.public() {
            return Err("This is your own friend code.".into());
        }
        if !self.adding && !self.social.identity.knows(self.peer).await {
            return Err("Add this person as a friend first.".into());
        }
        Ok(())
    }

    async fn open(
        &self,
        endpoint: &Endpoint,
        address: EndpointAddr,
        opening: Opening,
    ) -> Result<Stream, String> {
        let attempt = self.connect(endpoint, address, opening);
        timeout(CONTACT_TIMEOUT, attempt)
            .await
            .ok()
            .flatten()
            .ok_or_else(|| UNREACHABLE.into())
    }

    async fn connect(
        &self,
        endpoint: &Endpoint,
        address: EndpointAddr,
        opening: Opening,
    ) -> Option<Stream> {
        let connection = endpoint.connect(address, ALPN).await.ok()?;
        let mut stream = Stream::open(connection).await?;
        write_frame(&mut stream.send, &opening).await.ok()?;
        if self.host.is_none() {
            stream.send.finish().ok()?;
        }
        Some(stream)
    }

    async fn reply(&self, stream: &mut Stream) -> Result<Reply, String> {
        let wait = if self.status_only {
            CONTACT_TIMEOUT
        } else {
            ANSWER_TIMEOUT + CONTACT_TIMEOUT
        };
        timeout(wait, read_frame(&mut stream.recv))
            .await
            .map_err(|_| EXPIRED)?
            .map_err(|_| UNREACHABLE.into())
    }

    async fn finish(&self, mut stream: Stream, reply: Reply) -> ContactResult {
        let result = match reply {
            Reply::Accepted { status } => {
                self.accept(&mut stream, &status).await?;
                Ok(Some(status))
            }
            Reply::Declined {} => Ok(None),
            Reply::Unavailable {} => {
                Err("This person cannot receive your request right now.".into())
            }
        };
        stream.connection.close(0u32.into(), b"done");
        result
    }

    async fn accept(&self, stream: &mut Stream, status: &FriendStatus) -> Result<(), String> {
        self.verify(status)?;
        self.social
            .identity
            .remember(status.person.clone(), self.adding)
            .await?;
        if let Some(host) = &self.host {
            let invite = self.invite(host).await?;
            send_reply(stream, &Admission { invite }).await?;
        }
        Ok(())
    }

    fn verify(&self, status: &FriendStatus) -> Result<(), String> {
        status.person.verify(self.peer)?;
        if !self.status_only && (status.watching.is_some() || status.rejoin.is_some()) {
            return Err("Unexpected friend activity.".into());
        }
        if let Some(invite) = &status.rejoin {
            verify_invite(invite, self.peer)?;
        }
        if let Some(watching) = &status.watching {
            watching.validate()?;
        }
        Ok(())
    }

    async fn invite(&self, host: &HostSession) -> Result<String, String> {
        let issue = || host.invite_friend(self.peer, self.expected.as_ref());
        self.social
            .identity
            .with_friend(self.peer, issue)
            .await
            .ok_or("This person is no longer a friend.")?
    }
}
