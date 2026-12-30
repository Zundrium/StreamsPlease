use std::{
    collections::HashMap,
    mem::discriminant,
    time::{Duration, Instant},
};

use iroh::PublicKey;
use tokio::sync::oneshot;

use super::{
    AnswerSender, EventSink, Friend, Inbox, Pending, Request, Social, SocialEvent, TokenBucket,
    CONTACT_RATE, MAX_PENDING, REQUEST_RATE,
};

pub(super) type Choice = (bool, AnswerSender);
pub(super) type Decision = oneshot::Receiver<Choice>;

pub(super) struct Prompt<'a> {
    pub id: &'a str,
    pub peer: PublicKey,
    pub from: &'a Friend,
    pub request: &'a Request,
}

impl Social {
    pub(super) async fn prompt(&self, prompt: Prompt<'_>) -> Option<Decision> {
        let events = self.availability.read().await.events.clone();
        self.inbox.lock().await.notify(prompt, events)
    }

    pub(super) async fn expire(&self, id: String) {
        self.inbox
            .lock()
            .await
            .pending
            .retain(|_, entry| entry.id != id);
        (self.availability.read().await.events)(SocialEvent::Expired { id });
    }
}

impl Inbox {
    pub(super) fn new() -> Self {
        Self {
            pending: HashMap::new(),
            rate: TokenBucket::new(REQUEST_RATE, Instant::now()),
            contacts: TokenBucket::new(CONTACT_RATE, Instant::now()),
            last_request: HashMap::new(),
        }
    }

    fn allow(&mut self, peer: PublicKey, request: &Request, now: Instant) -> bool {
        let key = (peer, discriminant(request));
        self.last_request
            .retain(|_, last| now.duration_since(*last) < Duration::from_secs(5));
        self.pending.len() < MAX_PENDING
            && !self.pending.contains_key(&peer)
            && !self.last_request.contains_key(&key)
            && self.rate.allow(now)
    }

    fn notify(&mut self, prompt: Prompt<'_>, events: EventSink) -> Option<Decision> {
        let now = Instant::now();
        if !self.allow(prompt.peer, prompt.request, now) {
            return None;
        }
        let event = prompt
            .request
            .event(prompt.id.into(), prompt.from.clone())?;
        let (answer, decision) = oneshot::channel();
        if !events(event) {
            return None;
        }
        self.record(prompt, answer, now);
        Some(decision)
    }

    fn record(&mut self, prompt: Prompt<'_>, answer: oneshot::Sender<Choice>, now: Instant) {
        let key = (prompt.peer, discriminant(prompt.request));
        self.last_request.insert(key, now);
        let id = prompt.id.to_owned();
        self.pending.insert(prompt.peer, Pending { id, answer });
    }
}

impl Request {
    fn event(&self, id: String, from: Friend) -> Option<SocialEvent> {
        Some(match self {
            Self::Add {} => SocialEvent::FriendRequest { id, from },
            Self::Invite { watching } => {
                let watching = watching.clone();
                SocialEvent::Invitation { id, from, watching }
            }
            Self::Sync { series } => {
                let series = series.clone();
                SocialEvent::Sync { id, from, series }
            }
            Self::Status {} => return None,
        })
    }
}
