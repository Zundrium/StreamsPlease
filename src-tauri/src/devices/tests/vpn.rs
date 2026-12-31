use serde_json::json;

use super::{
    providers::{accept_silently, answer_all, impersonate},
    *,
};
use crate::vpn::tests::example;

#[tokio::test]
async fn a_linked_device_offers_its_vpn_and_copies_it_on_request() {
    let (desktop, phone) = linked(&Peers::default()).await;
    desktop.devices.vpn.set(example()).unwrap();
    let peer = phone.peer().await;
    let offer = phone.devices.vpn_offer(&peer).await.unwrap();
    let expected = json!({ "name": "nl.conf", "server": "nl.example.com" });
    assert_eq!(serde_json::to_value(offer).unwrap(), expected);
    let file = phone.devices.vpn_copy(&peer).await.unwrap();
    assert!(file == example());
    phone.devices.vpn.set(file).unwrap();
    assert!(phone.devices.vpn.shared().is_some());
}

#[tokio::test]
async fn a_device_without_a_vpn_or_a_link_shares_nothing() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    assert_eq!(phone.devices.vpn_offer(&peer).await, Ok(None));
    let missing = phone.devices.vpn_copy(&peer).await.unwrap_err();
    assert_eq!(missing, "Desktop has no VPN configuration.");
    desktop.devices.vpn.set(example()).unwrap();
    let _tablet = replace_phone(&peers, &desktop, &"a".repeat(32)).await;
    let offer = phone.devices.vpn_offer(&peer).await;
    assert_eq!(offer.unwrap_err(), REMOVED);
    let copy = phone.devices.vpn_copy(&peer).await;
    assert_eq!(copy.unwrap_err(), NOT_LINKED);
}

#[tokio::test]
async fn an_invalid_vpn_is_rejected_without_showing_it() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let rogue = impersonate(&peers, desktop, protocol::ALPN).await;
    let file = |document: String| json!({ "type": "vpnFile", "file": { "name": "a.conf", "document": document } });
    let answers = vec![file("secret".into()), file("secret".repeat(20_000))];
    answer_all(rogue, answers);
    for _ in 0..2 {
        let error = phone.devices.vpn_copy(&peer).await.unwrap_err();
        assert!(!error.contains("secret"));
    }
}

#[tokio::test]
async fn an_older_device_needs_an_update_before_sharing_a_vpn() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, b"streamsplease/devices/7").await;
    tokio::spawn(accept_silently(older));
    let update = "Update StreamsPlease on Desktop first.";
    let offer = phone.devices.vpn_offer(&peer).await;
    assert_eq!(offer.unwrap_err(), update);
    let copy = phone.devices.vpn_copy(&peer).await;
    assert_eq!(copy.unwrap_err(), update);
}
