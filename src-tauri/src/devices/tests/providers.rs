use iroh::endpoint::{presets, Connection};
use serde_json::{json, Value};

use super::{super::protocol::bind_loopback, *};

const PREVIOUS: &[u8] = b"streamsplease/devices/4";
const URL: &str = "https://example.com/sources.json?key=secret";

async fn impersonate(peers: &Peers, machine: Machine, alpn: &[u8]) -> Endpoint {
    let store = machine.devices.linked().await.unwrap();
    machine.devices.shutdown().await;
    let builder = Endpoint::builder(presets::Minimal)
        .alpns(vec![alpn.to_vec()])
        .secret_key(store.key.clone());
    bind_loopback(builder, peers).await
}

async fn reply_with(connection: &Connection, reply: &Value) {
    let (mut send, mut recv) = connection.accept_bi().await.unwrap();
    recv.read_to_end(1024).await.unwrap();
    let bytes = serde_json::to_vec(reply).unwrap();
    let _ = send.write_all(&bytes).await;
    let _ = send.finish();
    connection.closed().await;
}

fn answer_all(endpoint: Endpoint, replies: Vec<Value>) {
    tokio::spawn(async move {
        for reply in replies {
            let connection = endpoint.accept().await.unwrap().await.unwrap();
            reply_with(&connection, &reply).await;
        }
    });
}

#[tokio::test]
async fn a_linked_device_shares_its_offer_and_url_separately() {
    let (mut desktop, phone) = linked(&Peers::default()).await;
    configure(&desktop.devices.providers, FIXTURE);
    let peer = phone.peer().await;
    let offer = phone.devices.provider_offer(&peer).await.unwrap().unwrap();
    let document: Value = serde_json::from_str(FIXTURE).unwrap();
    let expected = json!({ "name": document["name"], "providers": 2 });
    assert_eq!(serde_json::to_value(offer).unwrap(), expected);
    assert_eq!(phone.devices.provider_url(&peer).await.unwrap(), URL);
    assert!(desktop.events.try_recv().is_err());
}

#[tokio::test]
async fn a_device_without_a_configuration_has_nothing_to_share() {
    let (desktop, phone) = linked(&Peers::default()).await;
    let peer = phone.peer().await;
    assert_eq!(phone.devices.provider_offer(&peer).await, Ok(None));
    let missing = phone.devices.provider_url(&peer).await.unwrap_err();
    assert_eq!(missing, "Desktop has no provider configuration.");
    drop(desktop);
}

#[tokio::test]
async fn a_removed_device_gets_no_configuration() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    configure(&desktop.devices.providers, FIXTURE);
    let peer = phone.peer().await;
    let _tablet = replace_phone(&peers, &desktop, &"a".repeat(32)).await;
    let offer = phone.devices.provider_offer(&peer).await;
    assert_eq!(offer.unwrap_err(), UNLINKED);
    let url = phone.devices.provider_url(&peer).await;
    assert_eq!(url.unwrap_err(), UNLINKED);
    let unknown = SecretKey::generate().public().to_z32();
    let unlinked = phone.devices.provider_url(&unknown).await;
    assert_eq!(unlinked.unwrap_err(), NOT_LINKED);
}

fn invalid_offers() -> Vec<Value> {
    let offer = |offer: Value| json!({ "type": "providerOffer", "offer": offer });
    vec![
        offer(json!({ "name": "a".repeat(81), "providers": 1 })),
        offer(json!({ "name": " ", "providers": 1 })),
        offer(json!({ "name": "A\nB", "providers": 1 })),
        offer(json!({ "name": "A", "providers": 0 })),
        offer(json!({ "name": "A", "providers": 17 })),
        offer(json!({ "name": "A", "providers": 1, "url": URL })),
        json!({ "type": "providerUrl", "url": URL }),
    ]
}

fn invalid_urls() -> Vec<Value> {
    let url = |url: String| json!({ "type": "providerUrl", "url": url });
    vec![
        url("http://example.com/secret".into()),
        url("https://user:secret@example.com/".into()),
        url("secret".into()),
        url(format!("https://example.com/secret{}", "a".repeat(2048))),
        url(format!("https://example.com/secret{}", "a".repeat(9000))),
        json!({ "type": "received" }),
    ]
}

#[tokio::test]
async fn invalid_or_oversized_answers_are_rejected_without_showing_them() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let rogue = impersonate(&peers, desktop, protocol::ALPN).await;
    answer_all(rogue, [invalid_offers(), invalid_urls()].concat());
    for offer in invalid_offers() {
        let result = phone.devices.provider_offer(&peer).await;
        assert!(!result.expect_err(&offer.to_string()).contains("secret"));
    }
    for url in invalid_urls() {
        let result = phone.devices.provider_url(&peer).await;
        assert!(!result.expect_err(&url.to_string()).contains("secret"));
    }
}

async fn accept_silently(endpoint: Endpoint) {
    while let Some(incoming) = endpoint.accept().await {
        incoming.await.unwrap().closed().await;
    }
}

#[tokio::test]
async fn an_older_device_needs_an_update_before_sharing() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, PREVIOUS).await;
    tokio::spawn(accept_silently(older));
    let update = "Update StreamsPlease on Desktop first.";
    let offer = phone.devices.provider_offer(&peer).await;
    assert_eq!(offer.unwrap_err(), update);
    assert_eq!(phone.devices.provider_url(&peer).await.unwrap_err(), update);
}

async fn read_from(older: &Endpoint, address: iroh::EndpointAddr) -> Value {
    let connection = older.connect(address, PREVIOUS).await.unwrap();
    let (mut send, mut recv) = connection.open_bi().await.unwrap();
    let request = json!({ "type": "read", "known": "" }).to_string();
    send.write_all(request.as_bytes()).await.unwrap();
    send.finish().unwrap();
    let reply = recv.read_to_end(10_000).await.unwrap();
    connection.close(0u32.into(), b"done");
    serde_json::from_slice(&reply).unwrap()
}

#[tokio::test]
async fn the_previous_version_still_syncs_and_receives_requests() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let id = PublicKey::from_z32(&phone.peer().await).unwrap();
    let older = impersonate(&peers, phone, PREVIOUS).await;
    let address = iroh::EndpointAddr::new(id).with_ip_addr(peers.lock().unwrap()[&id]);
    let reply = read_from(&older, address).await;
    assert_eq!(reply["contents"], profile('a', "start"));
    answer_all(older, vec![json!({ "type": "received" })]);
    let peer = desktop.peer().await;
    let pause = desktop.devices.request(&peer, Request::Pause {}).await;
    pause.unwrap();
}
