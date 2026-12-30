use std::time::Instant;

use iroh::{EndpointAddr, PublicKey};
use tokio::time::timeout;

use super::{
    inbox::{Choice, Decision, Prompt},
    send_reply, verify_invite, Admission, Answer, Friend, Reply, Request, Social, ANSWER_TIMEOUT,
    CONTACT_TIMEOUT, EXPIRED,
};
use crate::room::{
    invite::new_ticket,
    protocol::{read_frame, write_frame},
    transport::Stream,
};

struct Incoming {
    address: EndpointAddr,
    stream: Stream,
    from: Friend,
    request: Request,
}

impl Social {
    pub async fn receive(
        &self,
        address: EndpointAddr,
        stream: Stream,
        from: Friend,
        request: Request,
        friend_join: impl FnOnce(PublicKey) -> Option<String>,
    ) {
        let incoming = Incoming::new(address, stream, from, request);
        incoming.handle(self, friend_join).await;
    }
}

impl Incoming {
    fn new(address: EndpointAddr, stream: Stream, from: Friend, request: Request) -> Self {
        Self {
            address,
            stream,
            from,
            request,
        }
    }

    fn peer(&self) -> PublicKey {
        self.stream.connection.remote_id()
    }

    async fn handle(
        mut self,
        social: &Social,
        friend_join: impl FnOnce(PublicKey) -> Option<String>,
    ) {
        if !self.valid(social).await {
            self.stream.connection.close(0u32.into(), b"invalid");
            return;
        }
        if let Some(reply) = self.automatic_reply(social, friend_join).await {
            let _ = send_reply(&mut self.stream, &reply).await;
            return;
        }
        self.ask(social).await;
    }

    async fn valid(&self, social: &Social) -> bool {
        let peer = self.peer();
        social.inbox.lock().await.contacts.allow(Instant::now())
            && self.from.verify(peer).is_ok()
            && self.request.validate().is_ok()
            && peer != self.address.id
    }

    async fn automatic_reply(
        &self,
        social: &Social,
        friend_join: impl FnOnce(PublicKey) -> Option<String>,
    ) -> Option<Reply> {
        let checking = matches!(self.request, Request::Status {});
        let adding = matches!(self.request, Request::Add {});
        let peer = self.peer();
        let rejoin = || if checking { friend_join(peer) } else { None };
        match social.identity.with_friend(peer, rejoin).await {
            Some(invite) if checking || adding => Some(self.status(social, checking, invite).await),
            None if !adding => Some(Reply::Unavailable {}),
            _ => None,
        }
    }

    async fn status(&self, social: &Social, share: bool, rejoin: Option<String>) -> Reply {
        match social.local(&self.address, share).await {
            Ok(mut status) => {
                status.rejoin = rejoin;
                Reply::Accepted { status }
            }
            Err(_) => Reply::Unavailable {},
        }
    }

    async fn ask(mut self, social: &Social) {
        let id = new_ticket();
        let Some(decision) = social.prompt(self.prompt(&id)).await else {
            let _ = send_reply(&mut self.stream, &Reply::Unavailable {}).await;
            return;
        };
        let Some((accepted, completion)) = self.choice(decision).await else {
            social.expire(id).await;
            self.stream.connection.close(0u32.into(), b"expired");
            return;
        };
        let _ = completion.send(self.complete(social, accepted).await);
    }

    fn prompt<'a>(&'a self, id: &'a str) -> Prompt<'a> {
        Prompt {
            id,
            peer: self.peer(),
            from: &self.from,
            request: &self.request,
        }
    }

    async fn choice(&self, decision: Decision) -> Option<Choice> {
        tokio::select! {
            _ = self.stream.connection.closed() => None,
            result = timeout(ANSWER_TIMEOUT, decision) => result.ok().and_then(Result::ok),
        }
    }

    async fn complete(mut self, social: &Social, accepted: bool) -> Result<Answer, String> {
        if !accepted {
            send_reply(&mut self.stream, &Reply::Declined {}).await?;
            return Ok(Answer::default());
        }
        let status = social.local(&self.address, false).await?;
        let adding = matches!(self.request, Request::Add {});
        social.identity.remember(self.from.clone(), adding).await?;
        let invite = self.accept(Reply::Accepted { status }).await?;
        Ok(Answer {
            friend: Some(self.from),
            invite,
        })
    }

    async fn accept(&mut self, reply: Reply) -> Result<Option<String>, String> {
        if !matches!(self.request, Request::Invite { .. }) {
            send_reply(&mut self.stream, &reply).await?;
            return Ok(None);
        }
        let admission = timeout(CONTACT_TIMEOUT, self.admission(reply))
            .await
            .map_err(|_| EXPIRED)?
            .map_err(|_| EXPIRED)?;
        verify_invite(&admission.invite, self.peer())?;
        self.stream.connection.close(0u32.into(), b"done");
        Ok(Some(admission.invite))
    }

    async fn admission(&mut self, reply: Reply) -> Result<Admission, String> {
        write_frame(&mut self.stream.send, &reply).await?;
        read_frame(&mut self.stream.recv).await
    }
}
