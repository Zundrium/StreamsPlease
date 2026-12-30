use super::*;
use crate::room::{loopback_endpoint, new_ticket, read_frame, write_frame, Stream};
use iroh::SecretKey;
use serde_json::Value;
use std::time::Duration;
use tauri::ipc::InvokeResponseBody;
use tokio::{
    sync::mpsc::{unbounded_channel, UnboundedReceiver},
    time::timeout,
};

const ADDRESSES: [&str; 6] = [
    "192.168.0.5",
    "127.0.0.1",
    "10.0.0.1",
    "8.8.8.8",
    "0.0.0.0",
    "224.0.0.1",
];

fn change(instance: &str, port: u16) -> Change {
    Change {
        instance: instance.into(),
        port,
        tv: false,
        tag: String::new(),
        addresses: ADDRESSES.map(|s| s.parse().unwrap()).into(),
    }
}

fn channel() -> (Events, UnboundedReceiver<Value>) {
    let (sender, receiver) = unbounded_channel();
    let events = Channel::new(move |message| {
        let InvokeResponseBody::Json(body) = message else {
            panic!("expected JSON")
        };
        let _ = sender.send(serde_json::from_str(&body).unwrap());
        Ok(())
    });
    (events, receiver)
}

#[test]
fn discovery_only_accepts_scoped_ephemeral_ids_and_private_addresses() {
    let key = SecretKey::generate().public();
    let name = Platform::Phone.instance(key);
    assert_eq!(parse(&name, false).unwrap().1, key);
    assert!(parse(&format!("tv-{}", key.to_z32()), true).is_none());
    assert!(parse("phone-hello", false).is_none());
    assert!(parse(&format!("pc-{}!", key.to_z32()), false).is_none());
    assert!(change(&name, 22).resolve(key).is_none());
    let addr = change(&name, 4444).resolve(key).unwrap();
    assert_eq!(addr.ip_addrs().count(), 2);
    assert!(addr
        .ip_addrs()
        .all(|ip| private(ip.ip()) && ip.port() == 4444));
    assert!(addr.relay_urls().next().is_none());
}

#[test]
fn a_tv_keeps_the_name_older_devices_accept_and_is_listed_as_a_tv() {
    let key = SecretKey::generate().public();
    let tv = Platform::Tv.device(key);
    assert_eq!(tv.id, Platform::Phone.instance(key));
    let listed = parse(&tv.id, true).unwrap().0;
    assert!(listed == tv && listed.name.starts_with("Android TV"));
    assert!(parse(&tv.id, false).unwrap().0.platform == Platform::Phone);
}

#[test]
fn only_devices_in_the_current_search_can_be_selected() {
    let nearby = Nearby::default();
    let name = Platform::Pc.instance(SecretKey::generate().public());
    let search = Search::new("one".into(), channel().0, Vec::new());
    nearby.start(search.clone()).unwrap();
    search.update(change(&name, 5544)).unwrap();
    assert!(nearby.target("one", &name).is_ok());
    assert!(nearby.target("two", &name).is_err());
    search.update(change(&name, 0)).unwrap();
    assert!(nearby.target("one", &name).is_err());
}

#[test]
fn old_search_cleanup_does_not_cancel_its_replacement() {
    let nearby = Nearby::default();
    let old = Search::new("old".into(), channel().0, Vec::new());
    let current = Search::new("current".into(), channel().0, Vec::new());
    nearby.start(old.clone()).unwrap();
    nearby.start(current.clone()).unwrap();
    nearby.stop("old");
    assert!(*old.stopped.borrow());
    assert!(!*current.stopped.borrow());
    nearby.stop("current");
    assert!(*current.stopped.borrow());
}

#[test]
fn discovery_limits_the_list_and_never_sends_socket_addresses() {
    let (events, mut updates) = channel();
    let search = Search::new(new_ticket(), events, Vec::new());
    for _ in 0..MAX_RESULTS + 4 {
        let instance = Platform::Phone.instance(SecretKey::generate().public());
        search.update(change(&instance, 3456)).unwrap();
    }
    assert_eq!(search.devices.lock().unwrap().len(), MAX_RESULTS);
    let first = updates.try_recv().unwrap();
    assert_eq!(first["type"], "devices");
    assert_eq!(first["devices"][0].as_object().unwrap().len(), 3);
    assert!(!first.to_string().contains("192.168"));
}

#[test]
fn own_and_linked_devices_stay_out_of_the_list_but_older_versions_are_shown() {
    let linked = SecretKey::generate().public();
    let search = Search::new("one".into(), channel().0, vec![linked]);
    let listed = |key: Option<PublicKey>| {
        let name = Platform::Pc.instance(SecretKey::generate().public());
        let mut found = change(&name, 5544);
        found.tag = key.map(|key| tag(key, &name)).unwrap_or_default();
        search.update(found).unwrap();
        search.devices.lock().unwrap().contains_key(&name)
    };
    assert!(!listed(Some(linked)));
    assert!(listed(Some(SecretKey::generate().public())));
    assert!(listed(None));
}

#[test]
fn renewing_extends_only_the_running_search() {
    let nearby = Nearby::default();
    let old = Search::new("old".into(), channel().0, Vec::new());
    let current = Search::new("current".into(), channel().0, Vec::new());
    nearby.start(old.clone()).unwrap();
    nearby.start(current.clone()).unwrap();
    let ends = [&old, &current].map(|search| *search.deadline.borrow());
    std::thread::sleep(Duration::from_millis(5));
    nearby.extend();
    assert_eq!(*old.deadline.borrow(), ends[0]);
    assert!(*current.deadline.borrow() > ends[1]);
}

async fn incoming(endpoint: &Endpoint) -> Stream {
    let connection = endpoint.accept().await.unwrap().await.unwrap();
    let (send, mut recv) = connection.accept_bi().await.unwrap();
    let _: Platform = read_frame(&mut recv).await.unwrap();
    Stream::new(connection, send, recv)
}

async fn outgoing(client: &Endpoint, server: &Endpoint) -> Stream {
    let addr = EndpointAddr::new(server.id()).with_ip_addr(server.bound_sockets()[0]);
    let connection = client.connect(addr, matching::ALPN).await.unwrap();
    let mut stream = Stream::open(connection).await.unwrap();
    write_frame(&mut stream.send, &Platform::Pc).await.unwrap();
    stream
}

struct Side {
    confirmation: Confirmation,
    events: Events,
    prompts: UnboundedReceiver<Value>,
}

impl Side {
    fn new() -> Self {
        let (events, prompts) = channel();
        Self {
            events,
            prompts,
            confirmation: Confirmation::default(),
        }
    }

    fn compare(
        &self,
        mut stream: Stream,
    ) -> impl std::future::Future<Output = Result<Stream, String>> {
        let gate = self.confirmation.clone();
        let events = self.events.clone();
        async move {
            gate.compare(&events, "Test".into(), &mut stream).await?;
            Ok(stream)
        }
    }

    async fn answer(&mut self, accept: bool) -> String {
        let event = self.prompts.recv().await.unwrap();
        assert_eq!(event["type"], "compare");
        let request = event["request"].as_str().unwrap();
        assert!(self.confirmation.decide("old", true).is_err());
        self.confirmation.decide(request, accept).unwrap();
        assert!(self.confirmation.decide(request, true).is_err());
        event["digits"].as_str().unwrap().to_string()
    }
}

async fn answers(mut a: Side, mut b: Side, decisions: (bool, bool)) {
    let first = a.answer(decisions.0).await;
    let second = b.answer(decisions.1).await;
    assert_eq!(first, second);
    assert_eq!(first.len(), 6);
    assert!(first.chars().all(|c| c.is_ascii_digit()));
    for mut side in [a, b] {
        let event = side.prompts.recv().await.unwrap();
        assert_eq!(event["type"], "dismiss");
        assert_eq!(event["matched"], decisions.0 && decisions.1);
    }
}

async fn pairing(decisions: (bool, bool)) {
    let server = loopback_endpoint(vec![matching::ALPN.to_vec()]).await;
    let client = loopback_endpoint(Vec::new()).await;
    let (inbound, outbound) = tokio::join!(incoming(&server), outgoing(&client, &server));
    let (left, right) = (Side::new(), Side::new());
    let host = left.compare(inbound);
    let guest = right.compare(outbound);
    let prompts = answers(left, right, decisions);
    let (a, b, ()) = tokio::join!(host, guest, prompts);
    assert_eq!(a.is_ok(), decisions.0 && decisions.1);
    assert_eq!(b.is_ok(), decisions.0 && decisions.1);
}

#[tokio::test]
async fn both_peers_must_approve_the_same_encrypted_session() {
    for decisions in [(true, true), (true, false), (false, true), (false, false)] {
        timeout(Duration::from_secs(8), pairing(decisions))
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn closing_a_pending_comparison_releases_its_request() {
    let server = loopback_endpoint(vec![matching::ALPN.to_vec()]).await;
    let client = loopback_endpoint(Vec::new()).await;
    let (inbound, _peer) = tokio::join!(incoming(&server), outgoing(&client, &server));
    let mut side = Side::new();
    let mut waiting = Box::pin(side.compare(inbound));
    let request = tokio::select! {
        _ = &mut waiting => panic!("a second confirmation is required"),
        event = side.prompts.recv() => event.unwrap()["request"].as_str().unwrap().to_string(),
    };
    drop(waiting);
    assert!(side.confirmation.decide(&request, true).is_err());
    assert_eq!(side.prompts.try_recv().unwrap()["matched"], false);
}
