use iroh::endpoint::Connection;
use serde_json::{json, Value};

use super::{
    providers::{accept_silently, impersonate},
    *,
};

const PREVIOUS: &[u8] = b"streamsplease/devices/9";

pub(super) fn anna() -> Option<ActiveProfile> {
    Some(ActiveProfile {
        id: "a".repeat(32),
        name: "Anna".into(),
    })
}

fn report(playback: Option<Playback>) -> Report {
    let profile = anna();
    Report { playback, profile }
}

#[tokio::test]
async fn linked_devices_report_their_profile_without_playback() {
    let (mut desktop, phone) = linked(&Peers::default()).await;
    let peer = phone.peer().await;
    let first = phone.devices.tell(&peer, report(None)).await.unwrap();
    assert_eq!(first, Report::default());
    let device = desktop.peer().await;
    let report = report(None);
    let event = DeviceEvent::Playing {
        device: device.clone(),
        report: report.clone(),
    };
    assert_eq!(desktop.event().await, event);
    let answer = desktop.devices.tell(&device, Report::default()).await;
    assert_eq!(answer.unwrap(), report);
}

#[tokio::test]
async fn a_join_request_carries_the_profile_of_the_asking_device() {
    let (mut desktop, phone) = linked(&Peers::default()).await;
    let asker = Asker { profile: anna() };
    let request = Request::Join(asker.clone());
    let peer = phone.peer().await;
    phone.devices.request(&peer, request).await.unwrap();
    let device = desktop.peer().await;
    let asked = DeviceEvent::JoinAsked { device, asker };
    let value = serde_json::to_value(&asked).unwrap();
    assert_eq!(value["profile"]["name"], "Anna");
    assert_eq!(desktop.event().await, asked);
}

#[tokio::test]
async fn an_invalid_profile_is_not_delivered() {
    let (mut desktop, phone) = linked(&Peers::default()).await;
    let peer = phone.peer().await;
    for (id, name) in [("A", "Anna"), ("main", "A\nB"), ("main", &"a".repeat(41))] {
        let profile = Some(ActiveProfile {
            id: id.into(),
            name: name.into(),
        });
        let request = Request::Join(Asker { profile });
        assert!(phone.devices.request(&peer, request).await.is_err());
    }
    assert!(desktop.events.try_recv().is_err());
}

async fn take_request(connection: &Connection, reply: Value) -> Value {
    let (mut send, mut recv) = connection.accept_bi().await.unwrap();
    let request = recv.read_to_end(4096).await.unwrap();
    send.write_all(reply.to_string().as_bytes()).await.unwrap();
    send.finish().unwrap();
    connection.closed().await;
    serde_json::from_slice(&request).unwrap()
}

async fn answer_one(older: Endpoint, reply: Value) -> Value {
    let connection = older.accept().await.unwrap().await.unwrap();
    take_request(&connection, reply).await
}

async fn told(older: &Endpoint, phone: &Machine, playback: Option<Playback>) -> Value {
    let peer = phone.peer().await;
    let reply = json!({ "type": "playing", "playback": null });
    let answer = answer_one(older.clone(), reply);
    let (request, heard) = tokio::join!(answer, phone.devices.tell(&peer, report(playback)));
    assert_eq!(heard.unwrap(), Report::default());
    request
}

#[tokio::test]
async fn an_older_device_only_sees_a_room_it_can_join_by_hand() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let older = impersonate(&peers, desktop, PREVIOUS).await;
    let mut shared = playback(90.0);
    shared.room = true;
    let request = told(&older, &phone, Some(shared.clone())).await;
    assert!(request.get("profile").is_none());
    assert_eq!(request["playback"]["room"], false);
    assert_eq!(request["playback"]["roomName"], "Sem · ABC234");
    shared.room_name = None;
    let solo = told(&older, &phone, Some(shared)).await;
    assert!(solo["playback"].is_null());
}

#[tokio::test]
async fn an_older_device_gives_its_pass_only_to_the_main_profile() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, PREVIOUS).await;
    let answer = answer_one(older.clone(), json!({ "type": "received" }));
    let join = Request::Join(Asker::default());
    let (request, asked) = tokio::join!(answer, phone.devices.request(&peer, join));
    asked.unwrap();
    assert_eq!(request, json!({ "type": "join" }));
    tokio::spawn(accept_silently(older));
    let join = Request::Join(Asker { profile: anna() });
    let refused = phone.devices.request(&peer, join).await;
    assert_eq!(refused.unwrap_err(), protocol::OUTDATED);
}

struct Older {
    endpoint: Endpoint,
    address: iroh::EndpointAddr,
}

impl Older {
    async fn replace(peers: &Peers, phone: Machine) -> Self {
        let id = PublicKey::from_z32(&phone.peer().await).unwrap();
        let address = iroh::EndpointAddr::new(id).with_ip_addr(peers.lock().unwrap()[&id]);
        let endpoint = impersonate(peers, phone, PREVIOUS).await;
        Self { endpoint, address }
    }

    async fn ask(&self, request: Value) -> Value {
        let address = self.address.clone();
        let connection = self.endpoint.connect(address, PREVIOUS).await.unwrap();
        exchange(connection, &request).await
    }
}

async fn exchange(connection: Connection, request: &Value) -> Value {
    let (mut send, mut recv) = connection.open_bi().await.unwrap();
    let bytes = request.to_string();
    send.write_all(bytes.as_bytes()).await.unwrap();
    send.finish().unwrap();
    let reply = recv.read_to_end(4096).await.unwrap();
    connection.close(0u32.into(), b"done");
    serde_json::from_slice(&reply).unwrap()
}

#[tokio::test]
async fn requests_from_an_older_device_have_no_profile() {
    let peers = Peers::default();
    let (mut desktop, phone) = linked(&peers).await;
    let device = desktop.peer().await;
    let told = desktop.devices.tell(&device, report(None)).await;
    told.unwrap();
    let older = Older::replace(&peers, phone).await;
    let reply = older.ask(json!({ "type": "playing" })).await;
    assert!(reply.get("profile").is_none());
    desktop.event().await;
    older.ask(json!({ "type": "join" })).await;
    let asked = Asker::default().asked(device).unwrap();
    assert_eq!(desktop.event().await, asked);
}
