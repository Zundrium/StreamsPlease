use super::*;
use crate::room::{loopback_endpoint, new_ticket, read_frame, write_frame, Stream};
use iroh::SecretKey;
use serde_json::Value;
use std::time::Duration;
use tauri::ipc::InvokeResponseBody;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

fn change(instance: &str, port: u16) -> Change {
    let addresses = [
        "192.168.0.5",
        "127.0.0.1",
        "10.0.0.1",
        "8.8.8.8",
        "0.0.0.0",
        "224.0.0.1",
    ];
    Change {
        instance: instance.into(),
        port,
        addresses: addresses.map(|s| s.parse().unwrap()).into(),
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
    let name = Platform::Tv.instance(key);
    assert_eq!(parse(&name, Kind::Tv).unwrap().1, key);
    assert!(parse(&name, Kind::Profile).is_none());
    assert!(parse("tv-hello", Kind::Tv).is_none());
    assert!(parse(&format!("pc-{}!", key.to_z32()), Kind::Profile).is_none());
    assert!(change(&name, 22).resolve(key).is_none());
    let addr = change(&name, 4444).resolve(key).unwrap();
    assert_eq!(addr.ip_addrs().count(), 2);
    assert!(addr
        .ip_addrs()
        .all(|ip| private(ip.ip()) && ip.port() == 4444));
    assert!(addr.relay_urls().next().is_none());
}

#[test]
fn only_devices_in_the_current_search_can_be_selected() {
    let nearby = Nearby::default();
    let name = Platform::Pc.instance(SecretKey::generate().public());
    let search = Search::new("one".into(), Kind::Profile, channel().0);
    nearby.start(search.clone()).unwrap();
    search.update(change(&name, 5544)).unwrap();
    assert!(nearby.target("one", &name, Kind::Profile).is_ok());
    assert!(nearby.target("two", &name, Kind::Profile).is_err());
    assert!(nearby.target("one", &name, Kind::Tv).is_err());
    search.update(change(&name, 0)).unwrap();
    assert!(nearby.target("one", &name, Kind::Profile).is_err());
}

#[test]
fn old_search_cleanup_does_not_cancel_its_replacement() {
    let nearby = Nearby::default();
    let old = Search::new("old".into(), Kind::Tv, channel().0);
    let current = Search::new("current".into(), Kind::Tv, channel().0);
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
    let search = Search::new(new_ticket(), Kind::Tv, events);
    for _ in 0..MAX_RESULTS + 4 {
        let instance = Platform::Tv.instance(SecretKey::generate().public());
        search.update(change(&instance, 3456)).unwrap();
    }
    assert_eq!(search.devices.lock().unwrap().len(), MAX_RESULTS);
    let first = updates.try_recv().unwrap();
    assert_eq!(first["type"], "devices");
    assert_eq!(first["devices"][0].as_object().unwrap().len(), 2);
    assert!(!first.to_string().contains("192.168"));
}

async fn incoming(endpoint: &Endpoint) -> Stream {
    let connection = endpoint.accept().await.unwrap().await.unwrap();
    let (send, mut recv) = connection.accept_bi().await.unwrap();
    let _: Platform = read_frame(&mut recv).await.unwrap();
    Stream::new(connection, send, recv)
}

async fn outgoing(client: &Endpoint, server: &Endpoint) -> Stream {
    let addr = EndpointAddr::new(server.id()).with_ip_addr(server.bound_sockets()[0]);
    let connection = client.connect(addr, Kind::Tv.alpn()).await.unwrap();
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
    let server = loopback_endpoint(vec![Kind::Tv.alpn().to_vec()]).await;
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
    let server = loopback_endpoint(vec![Kind::Tv.alpn().to_vec()]).await;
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
