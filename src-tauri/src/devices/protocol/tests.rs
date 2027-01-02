use super::*;
use crate::devices::tests::playback;

fn report(position: f64) -> Report {
    Report {
        playback: Some(playback(position)),
        profile: None,
    }
}

async fn answer_legacy(server: Endpoint) {
    let incoming = server.accept().await.unwrap();
    let connection = incoming.await.unwrap();
    assert_eq!(connection.alpn(), LEGACY_ALPN);
    let (send, request) = receive(&connection, true).await.unwrap();
    let value = serde_json::to_value(request).unwrap();
    assert_eq!(value["playback"]["position"], 120.0);
    assert!(value["playback"].get("roomName").is_none());
    let reply = Reply::Playing(report(130.0));
    answer(&connection, send, reply).await;
}

async fn legacy_pair() -> (Network, Endpoint, Endpoint) {
    let peers = Peers::default();
    let builder = Endpoint::builder(presets::Minimal).alpns(vec![LEGACY_ALPN.to_vec()]);
    let server = bind_loopback(builder, &peers).await;
    let network = Network {
        loopback: Some(peers),
        ..Network::default()
    };
    let client = network.bind(SecretKey::generate()).await.unwrap();
    (network, client, server)
}

#[tokio::test]
async fn older_devices_exchange_paused_positions_without_room_names() {
    let (network, client, server) = legacy_pair().await;
    let id = server.id();
    let task = tokio::spawn(answer_legacy(server));
    let request = Request::Playing(report(120.0));
    let reply = network.ask(&client, id, &request).await.unwrap();
    let value = serde_json::to_value(reply).unwrap();
    assert_eq!(value["playback"]["position"], 130.0);
    assert!(value["playback"].get("roomName").is_none());
    task.await.unwrap();
}

#[test]
fn only_complete_device_codes_are_accepted() {
    let id = SecretKey::generate().public();
    let ticket = SecretKey::generate().public().to_z32();
    let code = encode_code(id, &ticket);
    assert_eq!(
        parse_code(&format!(" {code}\n")).unwrap(),
        (id, ticket.clone())
    );
}

#[test]
fn malformed_device_codes_are_rejected() {
    let id = SecretKey::generate().public();
    let ticket = SecretKey::generate().public().to_z32();
    let code = encode_code(id, &ticket);
    for bad in [
        format!("spfriend1:{}#{ticket}", id.to_z32()),
        format!("{CODE_PREFIX}{}", id.to_z32()),
        format!("{CODE_PREFIX}bad#{ticket}"),
        format!("{CODE_PREFIX}{}#bad", id.to_z32()),
        format!("{code}{}", "a".repeat(MAX_CODE_LENGTH)),
    ] {
        assert!(parse_code(&bad).is_err(), "{bad}");
    }
}

#[test]
fn a_device_is_dialed_through_every_default_relay() {
    let address = Network::default().address(SecretKey::generate().public());
    let relays = default_relay_map().urls::<Vec<RelayUrl>>();
    assert!(!relays.is_empty());
    assert_eq!(address.relay_urls().count(), relays.len());
}
