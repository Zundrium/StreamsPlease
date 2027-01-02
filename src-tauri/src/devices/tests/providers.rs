use iroh::endpoint::{presets, Connection};
use serde_json::{json, Value};

use super::{super::protocol::bind_loopback, *};
use crate::providers::{
    tests::{configure_file, document_of_size},
    ConfigFile, SharedConfig,
};

const PREVIOUS: &[u8] = b"streamsplease/devices/5";
const PROFILE_ONLY: &[u8] = b"streamsplease/devices/4";
const URL: &str = "https://example.com/sources.json?key=secret";

pub(super) async fn impersonate(peers: &Peers, machine: Machine, alpn: &[u8]) -> Endpoint {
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

pub(super) fn answer_all(endpoint: Endpoint, replies: Vec<Value>) {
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
    let copied = phone.devices.provider_copy(&peer).await.unwrap();
    assert_eq!(copied, SharedConfig::Url(URL.into()));
    assert!(desktop.events.try_recv().is_err());
}

#[tokio::test]
async fn a_device_without_a_configuration_has_nothing_to_share() {
    let (desktop, phone) = linked(&Peers::default()).await;
    let peer = phone.peer().await;
    assert_eq!(phone.devices.provider_offer(&peer).await, Ok(None));
    let missing = phone.devices.provider_copy(&peer).await.unwrap_err();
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
    assert_eq!(offer.unwrap_err(), REMOVED);
    let url = phone.devices.provider_copy(&peer).await;
    assert_eq!(url.unwrap_err(), NOT_LINKED);
    let unknown = SecretKey::generate().public().to_z32();
    let unlinked = phone.devices.provider_copy(&unknown).await;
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

fn file(name: &str, document: String) -> Value {
    json!({ "type": "providerFile", "file": { "name": name, "document": document } })
}

fn invalid_urls() -> Vec<Value> {
    let url = |url: String| json!({ "type": "providerUrl", "url": url });
    vec![
        url("http://example.com/secret".into()),
        url("https://user:secret@example.com/".into()),
        url("secret".into()),
        url(format!("https://example.com/secret{}", "a".repeat(2048))),
        url(format!("https://example.com/secret{}", "a".repeat(9000))),
        file("folder/secret.json", "{}".into()),
        file("a.json", "secret".repeat(50_000)),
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
        let result = phone.devices.provider_copy(&peer).await;
        assert!(!result.expect_err(&url.to_string()).contains("secret"));
    }
}

#[tokio::test]
async fn a_linked_device_copies_a_file_configuration() {
    let (desktop, phone) = linked(&Peers::default()).await;
    let document = document_of_size(256 * 1024);
    configure_file(&desktop.devices.providers, document.clone());
    let peer = phone.peer().await;
    let offer = phone.devices.provider_offer(&peer).await.unwrap();
    assert!(offer.is_some());
    let shared = phone.devices.provider_copy(&peer).await.unwrap();
    let expected = SharedConfig::File(ConfigFile::new("sources.json", document));
    assert_eq!(shared, expected);
    let providers = phone.devices.providers.clone();
    let summary = providers.set(shared).await.unwrap();
    let summary = serde_json::to_value(summary).unwrap();
    assert_eq!(summary["file"], "sources.json");
}

#[tokio::test]
async fn an_invalid_copied_document_keeps_the_current_configuration() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    configure(&phone.devices.providers, FIXTURE);
    let peer = phone.peer().await;
    let rogue = impersonate(&peers, desktop, protocol::ALPN).await;
    answer_all(rogue, vec![file("a.json", "{}".into())]);
    let shared = phone.devices.provider_copy(&peer).await.unwrap();
    let providers = &phone.devices.providers;
    let error = providers.clone().set(shared).await.unwrap_err();
    assert!(error.contains("is invalid"), "{error}");
    let (_, current) = providers.shared().unwrap().unwrap();
    assert_eq!(current, SharedConfig::Url(URL.into()));
}

#[tokio::test]
async fn the_first_release_shares_its_url_but_needs_an_update_for_more() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, PREVIOUS).await;
    let url = |url: Value| json!({ "type": "providerUrl", "url": url });
    answer_all(older, vec![url(json!(URL)), url(Value::Null)]);
    let copied = phone.devices.provider_copy(&peer).await.unwrap();
    assert_eq!(copied, SharedConfig::Url(URL.into()));
    let missing = phone.devices.provider_copy(&peer).await.unwrap_err();
    assert_eq!(missing, "Update StreamsPlease on Desktop first.");
}

async fn ask_both(older: &Endpoint, address: &iroh::EndpointAddr) -> (Value, Value) {
    let offer = json!({ "type": "providerOffer" });
    let url = json!({ "type": "providerUrl" });
    (
        ask_from(older, address.clone(), offer).await["offer"].clone(),
        ask_from(older, address.clone(), url).await,
    )
}

#[tokio::test]
async fn the_first_release_gets_a_url_and_sees_no_file() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let id = PublicKey::from_z32(&phone.peer().await).unwrap();
    let older = impersonate(&peers, phone, PREVIOUS).await;
    let address = iroh::EndpointAddr::new(id).with_ip_addr(peers.lock().unwrap()[&id]);
    configure(&desktop.devices.providers, FIXTURE);
    let (offer, url) = ask_both(&older, &address).await;
    assert_eq!(offer["providers"], 2);
    assert_eq!(url, json!({ "type": "providerUrl", "url": URL }));
    configure_file(&desktop.devices.providers, FIXTURE);
    let (offer, url) = ask_both(&older, &address).await;
    assert_eq!(offer, Value::Null);
    assert_eq!(url, json!({ "type": "providerUrl", "url": null }));
}

#[tokio::test]
async fn the_previous_version_still_shares_a_file() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, b"streamsplease/devices/6").await;
    answer_all(older, vec![file("a.json", "{}".into())]);
    let shared = phone.devices.provider_copy(&peer).await.unwrap();
    assert_eq!(
        shared,
        SharedConfig::File(ConfigFile::new("a.json", "{}".into()))
    );
}

pub(super) async fn accept_silently(endpoint: Endpoint) {
    while let Some(incoming) = endpoint.accept().await {
        incoming.await.unwrap().closed().await;
    }
}

#[tokio::test]
async fn an_older_device_needs_an_update_before_sharing() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, PROFILE_ONLY).await;
    tokio::spawn(accept_silently(older));
    let update = "Update StreamsPlease on Desktop first.";
    let offer = phone.devices.provider_offer(&peer).await;
    assert_eq!(offer.unwrap_err(), update);
    assert_eq!(
        phone.devices.provider_copy(&peer).await.unwrap_err(),
        update
    );
}

async fn ask_from(older: &Endpoint, address: iroh::EndpointAddr, request: Value) -> Value {
    let connection = older.connect(address, PREVIOUS).await.unwrap();
    let (mut send, mut recv) = connection.open_bi().await.unwrap();
    send.write_all(request.to_string().as_bytes())
        .await
        .unwrap();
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
    let read = json!({ "type": "read", "known": "" });
    let reply = ask_from(&older, address, read).await;
    assert_eq!(reply["contents"], profile('a', "start"));
    answer_all(older, vec![json!({ "type": "received" })]);
    let peer = desktop.peer().await;
    let pause = Request::Pause(Asker::default());
    desktop.devices.request(&peer, pause).await.unwrap();
}
