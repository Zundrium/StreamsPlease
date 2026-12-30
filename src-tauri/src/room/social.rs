use std::{
    collections::HashMap,
    mem::Discriminant,
    sync::Arc,
    time::{Duration, Instant},
};

use iroh::{EndpointAddr, PublicKey};
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{oneshot, Mutex, RwLock, Semaphore},
    time::timeout,
};

use super::{
    identity::{Friend, Identity},
    invite::{friend_code, parse_invite},
    protocol::{clean_name, is_episode, is_text, write_frame, Rate, TokenBucket},
    transport::{say_farewell, Stream},
};

mod inbox;
mod incoming;
mod outgoing;
#[cfg(test)]
mod tests;

const CONTACT_TIMEOUT: Duration = Duration::from_secs(8);
const ANSWER_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_PENDING: usize = 8;
const UNREACHABLE: &str =
    "Could not reach this person. They may be offline or need to share a fresh friend code.";
const EXPIRED: &str = "This request has expired.";
const REQUEST_RATE: Rate = Rate {
    per_second: 1,
    burst: 8,
};
const CONTACT_RATE: Rate = Rate {
    per_second: 16,
    burst: 48,
};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Watching {
    pub title: String,
    pub episode: String,
}

impl Watching {
    pub fn validate(&self) -> Result<(), String> {
        if self.title.trim().is_empty()
            || !is_text(&self.title, 200)
            || !is_text(&self.episode, 16)
            || self.title.to_ascii_lowercase().contains("magnet:?")
            || self.title.contains('\\')
            || self.title.trim_start().starts_with('/')
            || self.episode.contains(['/', '\\', ':'])
        {
            return Err("The shared title or episode is invalid.".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Series {
    pub title: String,
    pub slug: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anilist_id: Option<u64>,
    pub image_url: String,
}

impl Series {
    pub fn validate(&self) -> Result<(), String> {
        let title = Watching {
            title: self.title.clone(),
            episode: String::new(),
        };
        if title.validate().is_err() || self.slug.is_empty() || !self.valid_metadata() {
            return Err("This series cannot be synced.".into());
        }
        Ok(())
    }

    fn valid_metadata(&self) -> bool {
        is_episode(
            &self.title,
            "",
            &self.slug,
            self.anilist_id,
            &self.image_url,
        )
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Add {},
    Status {},
    Invite { watching: Option<Watching> },
    Sync { series: Series },
}

impl Request {
    fn validate(&self) -> Result<(), String> {
        match self {
            Self::Invite {
                watching: Some(watching),
            } => watching.validate(),
            Self::Sync { series } => series.validate(),
            _ => Ok(()),
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Opening {
    Hello {
        name: String,
        ticket: String,
        friend_code: Option<String>,
    },
    Social {
        from: Friend,
        request: Request,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SocialEvent {
    FriendRequest {
        id: String,
        from: Friend,
    },
    Invitation {
        id: String,
        from: Friend,
        watching: Option<Watching>,
    },
    Sync {
        id: String,
        from: Friend,
        series: Series,
    },
    Expired {
        id: String,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FriendStatus {
    pub person: Friend,
    pub watching: Option<Watching>,
    pub rejoin: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Admission {
    invite: String,
}

fn verify_invite(invite: &str, host: PublicKey) -> Result<(), String> {
    if parse_invite(invite)?.addr.id != host {
        return Err("A friend can only invite you to their own room.".into());
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Reply {
    Accepted { status: FriendStatus },
    Declined {},
    Unavailable {},
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    friend: Option<Friend>,
    invite: Option<String>,
}

type AnswerSender = oneshot::Sender<Result<Answer, String>>;
pub(super) type EventSink = Arc<dyn Fn(SocialEvent) -> bool + Send + Sync>;

struct Pending {
    id: String,
    answer: oneshot::Sender<(bool, AnswerSender)>,
}

struct Inbox {
    pending: HashMap<PublicKey, Pending>,
    rate: TokenBucket,
    contacts: TokenBucket,
    last_request: HashMap<(PublicKey, Discriminant<Request>), Instant>,
}

struct Availability {
    name: String,
    watching: Option<Watching>,
    events: EventSink,
}

pub struct Social {
    pub identity: Identity,
    availability: RwLock<Availability>,
    inbox: Mutex<Inbox>,
    outbound: Semaphore,
}

impl Social {
    pub fn new(identity: Identity, name: &str, events: EventSink) -> Self {
        let name = clean_name(name);
        Self {
            identity,
            availability: RwLock::new(Availability {
                name,
                watching: None,
                events,
            }),
            inbox: Mutex::new(Inbox::new()),
            outbound: Semaphore::new(12),
        }
    }

    pub async fn subscribe(&self, events: EventSink) {
        let mut availability = self.availability.write().await;
        availability.events = events;
        availability.watching = None;
    }

    pub async fn remove(&self, peer: PublicKey) -> Result<(), String> {
        self.identity.remove(peer).await?;
        self.inbox.lock().await.pending.remove(&peer);
        Ok(())
    }

    pub async fn update(&self, name: &str, watching: Option<Watching>) -> Result<(), String> {
        if let Some(watching) = &watching {
            watching.validate()?;
        }
        let mut availability = self.availability.write().await;
        availability.name = clean_name(name);
        availability.watching = watching;
        Ok(())
    }

    async fn local(&self, addr: &EndpointAddr, share: bool) -> Result<FriendStatus, String> {
        let availability = self.availability.read().await;
        let person = Friend {
            name: availability.name.clone(),
            code: friend_code(addr)?,
        };
        person.verify(self.identity.key.public())?;
        Ok(FriendStatus {
            person,
            rejoin: None,
            watching: share.then(|| availability.watching.clone()).flatten(),
        })
    }

    pub async fn answer(&self, request_id: &str, accepted: bool) -> Result<Answer, String> {
        let pending = {
            let mut inbox = self.inbox.lock().await;
            let peer = inbox
                .pending
                .iter()
                .find(|(_, pending)| pending.id == request_id)
                .map(|(key, _)| *key)
                .ok_or(EXPIRED)?;
            inbox.pending.remove(&peer).ok_or(EXPIRED)?
        };
        let (send, receive) = oneshot::channel();
        pending.answer.send((accepted, send)).map_err(|_| EXPIRED)?;
        receive.await.map_err(|_| EXPIRED)?
    }
}

async fn send_reply(stream: &mut Stream, reply: &impl Serialize) -> Result<(), String> {
    timeout(CONTACT_TIMEOUT, write_frame(&mut stream.send, reply))
        .await
        .map_err(|_| UNREACHABLE)?
        .map_err(|_| UNREACHABLE)?;
    say_farewell(&stream.connection, &mut stream.send, Duration::from_secs(1)).await;
    Ok(())
}
