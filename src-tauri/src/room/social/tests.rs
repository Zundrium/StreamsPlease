use super::*;
use crate::room::tests::relay_address;
use crate::room::{
    invite::{encode_invite, new_ticket},
    protocol::{read_frame, ALPN},
};
use iroh::{endpoint::presets, Endpoint, RelayMode, SecretKey};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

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

fn sender_friend(sender: &Endpoint) -> Friend {
    Friend {
        name: "Alex".into(),
        code: friend_code(&relay_address(sender.id())).unwrap(),
    }
}

async fn recipient_social(identity: Identity) -> (Arc<Social>, UnboundedReceiver<SocialEvent>) {
    let (send, events) = unbounded_channel();
    let social = Arc::new(Social::new(
        identity,
        "Jo",
        Arc::new(move |event| send.send(event).is_ok()),
    ));
    social.update("Jo", Some(activity())).await.unwrap();
    (social, events)
}

impl Pair {
    async fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        let identity = Identity::load(directory.path()).unwrap();
        let sender = endpoint(SecretKey::generate()).await;
        let recipient = endpoint(identity.key.clone()).await;
        let (social, events) = recipient_social(identity).await;
        Self {
            _directory: directory,
            from: sender_friend(&sender),
            sender,
            recipient,
            social,
            events,
        }
    }

    async fn request(&self, request: Request) -> Stream {
        let (client, _) = tokio::join!(self.connect(request), self.accept());
        client
    }

    async fn connect(&self, request: Request) -> Stream {
        let peer =
            EndpointAddr::new(self.recipient.id()).with_ip_addr(self.recipient.bound_sockets()[0]);
        let client = self.sender.connect(peer, ALPN).await.unwrap();
        let (mut send, recv) = client.open_bi().await.unwrap();
        let opening = Opening::Social {
            from: self.from.clone(),
            request,
        };
        write_frame(&mut send, &opening).await.unwrap();
        Stream::new(client, send, recv)
    }

    async fn accept(&self) {
        let connection = self.recipient.accept().await.unwrap().await.unwrap();
        let (send, mut recv) = connection.accept_bi().await.unwrap();
        let Opening::Social { from, request } = read_frame(&mut recv).await.unwrap() else {
            panic!()
        };
        let stream = Stream::new(connection, send, recv);
        self.respond(stream, from, request);
    }

    fn respond(&self, stream: Stream, from: Friend, request: Request) {
        let addr = relay_address(self.recipient.id());
        let join = encode_invite(&addr, &new_ticket()).unwrap();
        let social = self.social.clone();
        tokio::spawn(async move {
            social
                .receive(addr, stream, from, request, |_| Some(join))
                .await;
        });
    }

    async fn event(&mut self) -> SocialEvent {
        timeout(CONTACT_TIMEOUT, self.events.recv())
            .await
            .unwrap()
            .unwrap()
    }

    async fn status(&self) -> Reply {
        read_reply(self.request(Request::Status {}).await).await
    }

    async fn expect_unavailable(&mut self, request: Request) {
        let reply = read_reply(self.request(request).await).await;
        assert!(matches!(reply, Reply::Unavailable {}));
        assert!(self.events.try_recv().is_err());
    }

    async fn friend_request(&mut self) -> (String, Stream) {
        let client = self.request(Request::Add {}).await;
        let SocialEvent::FriendRequest { id, from } = self.event().await else {
            panic!()
        };
        assert_eq!(from, self.from);
        assert!(!self.social.identity.knows(self.sender.id()).await);
        (id, client)
    }

    async fn answer(&self, id: &str, accept: bool, stream: Stream) -> (Answer, Reply) {
        let reply = read_reply(stream);
        let (answer, received) = tokio::join!(self.social.answer(id, accept), reply);
        (answer.unwrap(), received)
    }

    async fn accept_friend(&mut self) {
        let (id, client) = self.friend_request().await;
        assert!(self.social.answer("wrong", true).await.is_err());
        let (answer, reply) = self.answer(&id, true, client).await;
        let Reply::Accepted { status } = reply else {
            panic!()
        };
        assert_eq!(status.person.name, "Jo");
        assert!(status.watching.is_none() && status.rejoin.is_none());
        assert_eq!(answer.friend, Some(self.from.clone()));
        assert!(answer.invite.is_none());
        assert!(self.social.answer(&id, true).await.is_err());
    }

    async fn expect_activity(&self, watching: Option<Watching>) {
        let Reply::Accepted { status } = self.status().await else {
            panic!()
        };
        assert_eq!(status.watching, watching);
        verify_invite(status.rejoin.as_deref().unwrap(), self.recipient.id()).unwrap();
    }

    async fn invitation(&mut self, expected: Option<Watching>) -> (String, Stream) {
        let request = Request::Invite {
            watching: expected.clone(),
        };
        let client = self.request(request).await;
        let SocialEvent::Invitation { id, watching, .. } = self.event().await else {
            panic!()
        };
        assert_eq!(watching, expected);
        (id, client)
    }

    async fn accept_invitation(&mut self) {
        let (id, mut client) = self.invitation(Some(activity())).await;
        let address = relay_address(self.sender.id());
        let invite = encode_invite(&address, &new_ticket()).unwrap();
        let admission = grant(&mut client, invite.clone());
        let (answer, _) = tokio::join!(self.social.answer(&id, true), admission);
        assert_eq!(answer.unwrap().invite.as_ref(), Some(&invite));
        client.connection.close(0u32.into(), b"done");
    }

    async fn remember_friend(&self) {
        self.social
            .identity
            .remember(self.from.clone(), true)
            .await
            .unwrap();
    }

    async fn expect_expired(&mut self, id: String) {
        let SocialEvent::Expired { id: withdrawn } = self.event().await else {
            panic!()
        };
        assert_eq!(id, withdrawn);
        assert!(self.social.answer(&id, true).await.is_err());
    }

    async fn sync_request(&mut self) -> (String, Stream) {
        self.social.inbox.lock().await.last_request.clear();
        let client = self.request(Request::Sync { series: series() }).await;
        let SocialEvent::Sync {
            id,
            series: offered,
            ..
        } = self.event().await
        else {
            panic!()
        };
        assert_eq!(offered, series());
        (id, client)
    }

    async fn close(self) {
        tokio::join!(self.sender.close(), self.recipient.close());
    }
}

async fn read_reply(mut stream: Stream) -> Reply {
    let reply = timeout(CONTACT_TIMEOUT, read_frame(&mut stream.recv))
        .await
        .unwrap()
        .unwrap();
    stream.connection.close(0u32.into(), b"done");
    reply
}

async fn grant(stream: &mut Stream, invite: String) {
    let Reply::Accepted { .. } = read_frame(&mut stream.recv).await.unwrap() else {
        panic!()
    };
    write_frame(&mut stream.send, &Admission { invite })
        .await
        .unwrap();
}

#[tokio::test]
async fn activity_and_invitations_require_consent_and_removal_takes_effect_immediately() {
    let mut pair = Pair::new().await;
    assert!(matches!(pair.status().await, Reply::Unavailable {}));
    pair.expect_unavailable(Request::Invite { watching: None })
        .await;
    pair.accept_friend().await;
    pair.expect_activity(Some(activity())).await;
    pair.accept_invitation().await;
    pair.social.update("Jo", None).await.unwrap();
    pair.expect_activity(None).await;
    pair.social.remove(pair.sender.id()).await.unwrap();
    assert!(matches!(pair.status().await, Reply::Unavailable {}));
    pair.close().await;
}

#[tokio::test]
async fn requests_are_bounded_and_declining_never_saves_a_contact() {
    let mut pair = Pair::new().await;
    let (id, client) = pair.friend_request().await;
    pair.expect_unavailable(Request::Add {}).await;
    let (answer, reply) = pair.answer(&id, false, client).await;
    assert!(matches!(reply, Reply::Declined {}));
    assert!(answer.friend.is_none() && answer.invite.is_none());
    assert!(!pair.social.identity.knows(pair.sender.id()).await);
    assert!(pair.events.try_recv().is_err());
    assert!(pair.social.inbox.lock().await.pending.is_empty());
    pair.close().await;
}

#[tokio::test]
async fn removing_a_friend_cancels_their_pending_invitation() {
    let mut pair = Pair::new().await;
    pair.remember_friend().await;
    let (id, _client) = pair.invitation(None).await;
    pair.social.remove(pair.sender.id()).await.unwrap();
    pair.expect_expired(id).await;
    assert!(matches!(pair.status().await, Reply::Unavailable {}));
    pair.close().await;
}

#[tokio::test]
async fn a_friend_can_accept_or_decline_syncing_a_series() {
    let mut pair = Pair::new().await;
    pair.expect_unavailable(Request::Sync { series: series() })
        .await;
    pair.remember_friend().await;
    for accepted in [true, false] {
        let (id, client) = pair.sync_request().await;
        let (answer, reply) = pair.answer(&id, accepted, client).await;
        assert_eq!(matches!(reply, Reply::Accepted { .. }), accepted);
        assert_eq!(matches!(reply, Reply::Declined {}), !accepted);
        assert_eq!(answer.friend.is_some(), accepted);
        assert!(answer.invite.is_none());
    }
    pair.close().await;
}

#[tokio::test]
async fn disconnected_sender_withdraws_the_popup() {
    let mut pair = Pair::new().await;
    let (id, client) = pair.friend_request().await;
    client.connection.close(0u32.into(), b"gone");
    pair.expect_expired(id).await;
    pair.close().await;
}

#[tokio::test]
async fn a_request_cannot_impersonate_a_different_device() {
    let mut pair = Pair::new().await;
    pair.from.code = friend_code(&relay_address(SecretKey::generate().public())).unwrap();
    let mut client = pair.request(Request::Add {}).await;
    assert!(
        timeout(CONTACT_TIMEOUT, read_frame::<_, Reply>(&mut client.recv))
            .await
            .unwrap()
            .is_err()
    );
    assert!(pair.events.try_recv().is_err());
    client.connection.close(0u32.into(), b"done");
    pair.close().await;
}

#[test]
fn activity_rejects_empty_titles_paths_and_control_characters() {
    for title in [
        "",
        " ",
        "C:\\video",
        " /home/person",
        "MAGNET:?xt=invalid",
        "A\u{202e}B",
    ] {
        let mut watching = activity();
        watching.title = title.into();
        assert!(watching.validate().is_err());
    }
}

#[test]
fn activity_rejects_episodes_with_path_separators() {
    let mut watching = activity();
    watching.episode = "1/2".into();
    assert!(watching.validate().is_err());
}

fn reject_series(change: impl FnOnce(&mut Series)) {
    let mut invalid = series();
    change(&mut invalid);
    assert!(invalid.validate().is_err());
}

#[test]
fn synced_series_require_valid_identity_and_artwork() {
    assert!(series().validate().is_ok());
    reject_series(|item| item.title = "C:\\video".into());
    reject_series(|item| item.slug.clear());
    reject_series(|item| item.slug = "../file".into());
    reject_series(|item| item.anilist_id = Some(0));
    reject_series(|item| item.image_url = "file:///poster.png".into());
}

#[test]
fn friend_frames_reject_extra_fields_and_foreign_rooms() {
    assert!(serde_json::from_str::<Request>(r#"{"type":"status","library":true}"#).is_err());
    assert!(serde_json::from_str::<Request>(
        r#"{"type":"invite","watching":null,"invite":"forged"}"#
    )
    .is_err());
    let host = SecretKey::generate().public();
    let invite = encode_invite(&relay_address(host), &new_ticket()).unwrap();
    assert!(verify_invite(&invite, host).is_ok());
    assert!(verify_invite(&invite, SecretKey::generate().public()).is_err());
}
