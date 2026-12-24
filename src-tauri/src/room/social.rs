use std::{
    collections::HashMap,
    mem::{discriminant, Discriminant},
    sync::Arc,
    time::{Duration, Instant},
};

use iroh::{
    endpoint::{Connection, RecvStream, SendStream},
    Endpoint, EndpointAddr, PublicKey,
};
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{oneshot, Mutex, RwLock, Semaphore},
    time::timeout,
};

use super::{
    host::HostSession,
    identity::{Friend, Identity},
    invite::{friend_code, new_ticket, parse_invite},
    protocol::{clean_name, is_episode, is_text, read_frame, write_frame, Rate, TokenBucket, ALPN},
    say_farewell,
};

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
        if title.validate().is_err()
            || self.slug.is_empty()
            || !is_episode(
                &self.title,
                "",
                &self.slug,
                self.anilist_id,
                &self.image_url,
            )
        {
            return Err("This series cannot be synced.".into());
        }
        Ok(())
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
type EventSink = Arc<dyn Fn(SocialEvent) -> bool + Send + Sync>;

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
            inbox: Mutex::new(Inbox {
                pending: HashMap::new(),
                rate: TokenBucket::new(REQUEST_RATE, Instant::now()),
                contacts: TokenBucket::new(CONTACT_RATE, Instant::now()),
                last_request: HashMap::new(),
            }),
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
            watching: if share {
                availability.watching.clone()
            } else {
                None
            },
        })
    }

    pub async fn contact(
        &self,
        endpoint: &Endpoint,
        address: EndpointAddr,
        request: Request,
        host: Option<HostSession>,
    ) -> Result<Option<FriendStatus>, String> {
        if address.id == self.identity.key.public() {
            return Err("This is your own friend code.".into());
        }
        let adding = matches!(request, Request::Add {});
        let status_only = matches!(request, Request::Status {});
        let expected = match &request {
            Request::Invite { watching } => watching.clone(),
            _ => None,
        };
        if !adding && !self.identity.knows(address.id).await {
            return Err("Add this person as a friend first.".into());
        }
        let from = self.local(&endpoint.addr(), false).await?.person;
        request.validate()?;
        if matches!(request, Request::Invite { .. }) != host.is_some() {
            return Err("Only the host can invite a friend.".into());
        }
        let _permit = self
            .outbound
            .try_acquire()
            .map_err(|_| "Too many pending requests. Try again shortly.")?;
        let (connection, mut send, mut recv) = timeout(CONTACT_TIMEOUT, async {
            let connection = endpoint
                .connect(address.clone(), ALPN)
                .await
                .map_err(|_| UNREACHABLE)?;
            let (mut send, recv) = connection.open_bi().await.map_err(|_| UNREACHABLE)?;
            write_frame(&mut send, &Opening::Social { from, request })
                .await
                .map_err(|_| UNREACHABLE)?;
            if host.is_none() {
                send.finish().map_err(|_| UNREACHABLE)?;
            }
            Ok::<_, String>((connection, send, recv))
        })
        .await
        .map_err(|_| UNREACHABLE)??;
        let wait = if status_only {
            CONTACT_TIMEOUT
        } else {
            ANSWER_TIMEOUT + CONTACT_TIMEOUT
        };
        let reply = timeout(wait, read_frame::<_, Reply>(&mut recv))
            .await
            .map_err(|_| EXPIRED)?
            .map_err(|_| UNREACHABLE)?;
        let result = match reply {
            Reply::Accepted { status } => {
                status.person.verify(address.id)?;
                if !status_only && (status.watching.is_some() || status.rejoin.is_some()) {
                    return Err("Unexpected friend activity.".into());
                }
                if let Some(invite) = &status.rejoin {
                    verify_invite(invite, address.id)?;
                }
                if let Some(watching) = &status.watching {
                    watching.validate()?;
                }
                self.identity
                    .remember(status.person.clone(), adding)
                    .await?;
                if let Some(host) = host {
                    let invite = self
                        .identity
                        .with_friend(address.id, || {
                            host.invite_friend(address.id, expected.as_ref())
                        })
                        .await
                        .ok_or("This person is no longer a friend.")??;
                    timeout(
                        CONTACT_TIMEOUT,
                        write_frame(&mut send, &Admission { invite }),
                    )
                    .await
                    .map_err(|_| UNREACHABLE)?
                    .map_err(|_| UNREACHABLE)?;
                    say_farewell(&connection, &mut send, Duration::from_secs(1)).await;
                }
                Ok(Some(status))
            }
            Reply::Declined {} => Ok(None),
            Reply::Unavailable {} => {
                Err("This person cannot receive your request right now.".into())
            }
        };
        connection.close(0u32.into(), b"done");
        result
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

    pub async fn receive(
        &self,
        addr: EndpointAddr,
        connection: Connection,
        streams: (SendStream, RecvStream),
        from: Friend,
        request: Request,
        friend_join: impl FnOnce(PublicKey) -> Option<String>,
    ) {
        let (mut send, mut recv) = streams;
        let peer = connection.remote_id();
        if !self.inbox.lock().await.contacts.allow(Instant::now())
            || from.verify(peer).is_err()
            || request.validate().is_err()
            || peer == addr.id
        {
            connection.close(0u32.into(), b"invalid");
            return;
        }
        let checking = matches!(request, Request::Status {});
        let access = self
            .identity
            .with_friend(peer, || if checking { friend_join(peer) } else { None })
            .await;
        if checking || (access.is_some() && matches!(request, Request::Add {})) {
            let reply = if let Some(rejoin) = access {
                match self.local(&addr, checking).await {
                    Ok(mut status) => {
                        status.rejoin = rejoin;
                        Reply::Accepted { status }
                    }
                    Err(_) => Reply::Unavailable {},
                }
            } else {
                Reply::Unavailable {}
            };
            let _ = send_reply(&connection, &mut send, reply).await;
            return;
        }
        if access.is_none() && !matches!(request, Request::Add {}) {
            let _ = send_reply(&connection, &mut send, Reply::Unavailable {}).await;
            return;
        }
        let id = new_ticket();
        let Some(decision) = self.prompt(&id, peer, &from, &request).await else {
            let _ = send_reply(&connection, &mut send, Reply::Unavailable {}).await;
            return;
        };
        let choice = tokio::select! {
            _ = connection.closed() => None,
            result = timeout(ANSWER_TIMEOUT, decision) => result.ok().and_then(Result::ok),
        };
        let Some((accepted, completion)) = choice else {
            self.inbox
                .lock()
                .await
                .pending
                .retain(|_, entry| entry.id != id);
            (self.availability.read().await.events)(SocialEvent::Expired { id });
            connection.close(0u32.into(), b"expired");
            return;
        };
        let result = async {
            if !accepted {
                send_reply(&connection, &mut send, Reply::Declined {}).await?;
                return Ok(Answer::default());
            }
            let status = self.local(&addr, false).await?;
            let adding = matches!(request, Request::Add {});
            self.identity.remember(from.clone(), adding).await?;
            let reply = Reply::Accepted { status };
            let invite = if !matches!(request, Request::Invite { .. }) {
                send_reply(&connection, &mut send, reply).await?;
                None
            } else {
                let admission = timeout(CONTACT_TIMEOUT, async {
                    write_frame(&mut send, &reply).await?;
                    read_frame::<_, Admission>(&mut recv).await
                })
                .await
                .map_err(|_| EXPIRED)?
                .map_err(|_| EXPIRED)?;
                verify_invite(&admission.invite, peer)?;
                connection.close(0u32.into(), b"done");
                Some(admission.invite)
            };
            Ok(Answer {
                friend: Some(from),
                invite,
            })
        }
        .await;
        let _ = completion.send(result);
    }

    async fn prompt(
        &self,
        id: &str,
        peer: PublicKey,
        from: &Friend,
        request: &Request,
    ) -> Option<oneshot::Receiver<(bool, AnswerSender)>> {
        let events = self.availability.read().await.events.clone();
        let mut inbox = self.inbox.lock().await;
        let now = Instant::now();
        let key = (peer, discriminant(request));
        inbox
            .last_request
            .retain(|_, last| now.duration_since(*last) < Duration::from_secs(5));
        if inbox.pending.len() >= MAX_PENDING
            || inbox.pending.contains_key(&peer)
            || inbox.last_request.contains_key(&key)
            || !inbox.rate.allow(now)
        {
            return None;
        }
        let from = from.clone();
        let id = id.to_owned();
        let event = match request {
            Request::Add {} => SocialEvent::FriendRequest {
                id: id.clone(),
                from,
            },
            Request::Invite { watching, .. } => SocialEvent::Invitation {
                id: id.clone(),
                from,
                watching: watching.clone(),
            },
            Request::Sync { series } => SocialEvent::Sync {
                id: id.clone(),
                from,
                series: series.clone(),
            },
            Request::Status {} => return None,
        };
        let (answer, decision) = oneshot::channel();
        if !events(event) {
            return None;
        }
        inbox.last_request.insert(key, now);
        inbox.pending.insert(peer, Pending { id, answer });
        Some(decision)
    }
}

async fn send_reply(
    connection: &Connection,
    send: &mut SendStream,
    reply: Reply,
) -> Result<(), String> {
    timeout(CONTACT_TIMEOUT, write_frame(send, &reply))
        .await
        .map_err(|_| UNREACHABLE)?
        .map_err(|_| UNREACHABLE)?;
    say_farewell(connection, send, Duration::from_secs(1)).await;
    Ok(())
}
