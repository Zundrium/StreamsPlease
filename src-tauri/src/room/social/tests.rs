use super::*;
use crate::room::invite::encode_invite;
use iroh::{defaults::prod::default_relay_map, endpoint::presets, RelayMode, RelayUrl, SecretKey};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

fn published(id: PublicKey) -> EndpointAddr {
    EndpointAddr::new(id).with_relay_url(default_relay_map().urls::<Vec<RelayUrl>>()[0].clone())
}

fn activity() -> Watching {
    Watching {
        title: "Sintel".into(),
        episode: "01".into(),
    }
}

fn series() -> Series {
    Series {
        title: "Sintel".into(),
        slug: "sintel".into(),
        anilist_id: Some(7),
        image_url: "https://s4.anilist.co/sintel.jpg".into(),
    }
}

async fn endpoint(key: SecretKey) -> Endpoint {
    Endpoint::builder(presets::Minimal)
        .secret_key(key)
        .relay_mode(RelayMode::Disabled)
        .alpns(vec![ALPN.to_vec()])
        .clear_ip_transports()
        .bind_addr("127.0.0.1:0")
        .unwrap()
        .bind()
        .await
        .unwrap()
}

struct Pair {
    _directory: tempfile::TempDir,
    sender: Endpoint,
    recipient: Endpoint,
    from: Friend,
    social: Arc<Social>,
    events: UnboundedReceiver<SocialEvent>,
}

impl Pair {
    async fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        let identity = Identity::load(directory.path()).unwrap();
        let sender = endpoint(SecretKey::generate()).await;
        let recipient = endpoint(identity.key.clone()).await;
        let from = Friend {
            name: "Alex".into(),
            code: friend_code(&published(sender.id())).unwrap(),
        };
        let (send, events) = unbounded_channel();
        let social = Arc::new(Social::new(
            identity,
            "Jo",
            Arc::new(move |event| send.send(event).is_ok()),
        ));
        social.update("Jo", Some(activity())).await.unwrap();
        Self {
            _directory: directory,
            sender,
            recipient,
            from,
            social,
            events,
        }
    }

    async fn request(&self, request: Request) -> (Connection, SendStream, RecvStream) {
        let peer =
            EndpointAddr::new(self.recipient.id()).with_ip_addr(self.recipient.bound_sockets()[0]);
        let connecting = async {
            let client = self.sender.connect(peer, ALPN).await.unwrap();
            let (mut send, recv) = client.open_bi().await.unwrap();
            let opening = Opening::Social {
                from: self.from.clone(),
                request,
            };
            write_frame(&mut send, &opening).await.unwrap();
            (client, send, recv)
        };
        let accepting = async {
            let connection = self.recipient.accept().await.unwrap().await.unwrap();
            let (send, mut recv) = connection.accept_bi().await.unwrap();
            let Opening::Social { from, request } = read_frame(&mut recv).await.unwrap() else {
                panic!()
            };
            let addr = published(self.recipient.id());
            let join = encode_invite(&addr, &new_ticket()).unwrap();
            let social = self.social.clone();
            tokio::spawn(async move {
                social
                    .receive(addr, connection, (send, recv), from, request, |_| {
                        Some(join)
                    })
                    .await;
            });
        };
        let (client, _) = tokio::join!(connecting, accepting);
        client
    }

    async fn event(&mut self) -> SocialEvent {
        timeout(CONTACT_TIMEOUT, self.events.recv())
            .await
            .unwrap()
            .unwrap()
    }

    async fn status(&self) -> Reply {
        let (client, _send, mut recv) = self.request(Request::Status {}).await;
        let reply = timeout(CONTACT_TIMEOUT, read_frame(&mut recv))
            .await
            .unwrap()
            .unwrap();
        client.close(0u32.into(), b"done");
        reply
    }

    async fn close(self) {
        tokio::join!(self.sender.close(), self.recipient.close());
    }
}

#[tokio::test]
async fn activity_and_invitations_require_consent_and_removal_takes_effect_immediately() {
    let mut pair = Pair::new().await;
    assert!(matches!(pair.status().await, Reply::Unavailable {}));
    let (client, _send, mut recv) = pair.request(Request::Invite { watching: None }).await;
    assert!(matches!(
        read_frame(&mut recv).await.unwrap(),
        Reply::Unavailable {}
    ));
    client.close(0u32.into(), b"done");
    assert!(pair.events.try_recv().is_err());

    let (client, _send, mut recv) = pair.request(Request::Add {}).await;
    let SocialEvent::FriendRequest { id, from } = pair.event().await else {
        panic!()
    };
    assert_eq!(from, pair.from);
    assert!(!pair.social.identity.knows(pair.sender.id()).await);
    assert!(pair.social.answer("wrong", true).await.is_err());
    let receive = async {
        let Reply::Accepted { status } = read_frame(&mut recv).await.unwrap() else {
            panic!()
        };
        assert_eq!(status.person.name, "Jo");
        assert!(status.watching.is_none() && status.rejoin.is_none());
        client.close(0u32.into(), b"done");
    };
    let (answer, _) = tokio::join!(pair.social.answer(&id, true), receive);
    let answer = answer.unwrap();
    assert_eq!(answer.friend, Some(pair.from.clone()));
    assert!(answer.invite.is_none());
    assert!(pair.social.answer(&id, true).await.is_err());
    let Reply::Accepted { status } = pair.status().await else {
        panic!()
    };
    assert_eq!(status.watching, Some(activity()));
    verify_invite(status.rejoin.as_deref().unwrap(), pair.recipient.id()).unwrap();

    let (client, mut send, mut recv) = pair
        .request(Request::Invite {
            watching: Some(activity()),
        })
        .await;
    let SocialEvent::Invitation { id, watching, .. } = pair.event().await else {
        panic!()
    };
    assert_eq!(watching, Some(activity()));
    let invite = encode_invite(&published(pair.sender.id()), &new_ticket()).unwrap();
    let grant = async {
        let Reply::Accepted { .. } = read_frame(&mut recv).await.unwrap() else {
            panic!()
        };
        write_frame(
            &mut send,
            &Admission {
                invite: invite.clone(),
            },
        )
        .await
        .unwrap();
    };
    let (answer, _) = tokio::join!(pair.social.answer(&id, true), grant);
    assert_eq!(answer.unwrap().invite.as_ref(), Some(&invite));
    client.close(0u32.into(), b"done");

    pair.social.update("Jo", None).await.unwrap();
    let Reply::Accepted { status } = pair.status().await else {
        panic!()
    };
    assert!(status.watching.is_none());
    assert!(status.rejoin.is_some());
    pair.social.remove(pair.sender.id()).await.unwrap();
    assert!(matches!(pair.status().await, Reply::Unavailable {}));
    pair.close().await;
}

#[tokio::test]
async fn requests_are_bounded_and_declining_never_saves_a_contact() {
    let mut pair = Pair::new().await;
    let (client, _send, mut recv) = pair.request(Request::Add {}).await;
    let SocialEvent::FriendRequest { id, .. } = pair.event().await else {
        panic!()
    };
    let (duplicate, _send, mut other) = pair.request(Request::Add {}).await;
    assert!(matches!(
        read_frame(&mut other).await.unwrap(),
        Reply::Unavailable {}
    ));
    duplicate.close(0u32.into(), b"done");
    let decline = async {
        assert!(matches!(
            read_frame(&mut recv).await.unwrap(),
            Reply::Declined {}
        ));
        client.close(0u32.into(), b"done");
    };
    let (answer, _) = tokio::join!(pair.social.answer(&id, false), decline);
    let answer = answer.unwrap();
    assert!(answer.friend.is_none() && answer.invite.is_none());
    assert!(!pair.social.identity.knows(pair.sender.id()).await);
    assert!(pair.events.try_recv().is_err());
    assert!(pair.social.inbox.lock().await.pending.is_empty());
    pair.close().await;
}

#[tokio::test]
async fn removing_a_friend_cancels_their_pending_invitation() {
    let mut pair = Pair::new().await;
    pair.social
        .identity
        .remember(pair.from.clone(), true)
        .await
        .unwrap();
    let (_client, _send, _recv) = pair.request(Request::Invite { watching: None }).await;
    let SocialEvent::Invitation { id, .. } = pair.event().await else {
        panic!()
    };
    pair.social.remove(pair.sender.id()).await.unwrap();
    let SocialEvent::Expired { id: withdrawn } = pair.event().await else {
        panic!()
    };
    assert_eq!(id, withdrawn);
    assert!(pair.social.answer(&id, true).await.is_err());
    assert!(matches!(pair.status().await, Reply::Unavailable {}));
    pair.close().await;
}

#[tokio::test]
async fn a_friend_can_accept_or_decline_syncing_a_series() {
    let mut pair = Pair::new().await;
    let request = Request::Sync { series: series() };
    let (client, _send, mut recv) = pair.request(request.clone()).await;
    assert!(matches!(
        read_frame(&mut recv).await.unwrap(),
        Reply::Unavailable {}
    ));
    client.close(0u32.into(), b"done");
    assert!(pair.events.try_recv().is_err());

    pair.social
        .identity
        .remember(pair.from.clone(), true)
        .await
        .unwrap();
    for accepted in [true, false] {
        pair.social.inbox.lock().await.last_request.clear();
        let (client, _send, mut recv) = pair.request(request.clone()).await;
        let SocialEvent::Sync {
            id,
            series: offered,
            ..
        } = pair.event().await
        else {
            panic!()
        };
        assert_eq!(offered, series());
        let receive = async {
            let reply = read_frame::<_, Reply>(&mut recv).await.unwrap();
            assert_eq!(matches!(reply, Reply::Accepted { .. }), accepted);
            assert_eq!(matches!(reply, Reply::Declined {}), !accepted);
            client.close(0u32.into(), b"done");
        };
        let (answer, _) = tokio::join!(pair.social.answer(&id, accepted), receive);
        let answer = answer.unwrap();
        assert_eq!(answer.friend.is_some(), accepted);
        assert!(answer.invite.is_none());
    }
    pair.close().await;
}

#[tokio::test]
async fn disconnected_sender_withdraws_the_popup() {
    let mut pair = Pair::new().await;
    let (client, _send, _recv) = pair.request(Request::Add {}).await;
    let SocialEvent::FriendRequest { id, .. } = pair.event().await else {
        panic!()
    };
    client.close(0u32.into(), b"gone");
    let SocialEvent::Expired { id: withdrawn } = pair.event().await else {
        panic!()
    };
    assert_eq!(id, withdrawn);
    assert!(pair.social.answer(&id, true).await.is_err());
    pair.close().await;
}

#[tokio::test]
async fn a_request_cannot_impersonate_a_different_device() {
    let mut pair = Pair::new().await;
    pair.from.code = friend_code(&published(SecretKey::generate().public())).unwrap();
    let (client, _send, mut recv) = pair.request(Request::Add {}).await;
    assert!(timeout(CONTACT_TIMEOUT, read_frame::<_, Reply>(&mut recv))
        .await
        .unwrap()
        .is_err());
    assert!(pair.events.try_recv().is_err());
    client.close(0u32.into(), b"done");
    pair.close().await;
}

#[test]
fn friend_frames_reject_paths_extra_fields_and_foreign_rooms() {
    for title in [
        "",
        " ",
        "C:\\video",
        " /home/person",
        "MAGNET:?xt=invalid",
        "A\u{202e}B",
    ] {
        assert!(Watching {
            title: title.into(),
            ..activity()
        }
        .validate()
        .is_err());
    }
    assert!(Watching {
        episode: "1/2".into(),
        ..activity()
    }
    .validate()
    .is_err());
    assert!(serde_json::from_str::<Request>(r#"{"type":"status","library":true}"#).is_err());
    assert!(series().validate().is_ok());
    for invalid in [
        Series {
            title: "C:\\video".into(),
            ..series()
        },
        Series {
            slug: String::new(),
            ..series()
        },
        Series {
            slug: "../file".into(),
            ..series()
        },
        Series {
            anilist_id: Some(0),
            ..series()
        },
        Series {
            image_url: "file:///poster.png".into(),
            ..series()
        },
    ] {
        assert!(invalid.validate().is_err());
    }
    assert!(serde_json::from_str::<Request>(
        r#"{"type":"invite","watching":null,"invite":"forged"}"#
    )
    .is_err());
    let host = SecretKey::generate().public();
    let invite = encode_invite(&published(host), &new_ticket()).unwrap();
    assert!(verify_invite(&invite, host).is_ok());
    assert!(verify_invite(&invite, SecretKey::generate().public()).is_err());
}
