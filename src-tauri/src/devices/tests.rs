use tempfile::TempDir;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

use super::{protocol::Peers, *};
use crate::profile_sync::revision;

struct Machine {
    devices: Arc<Devices>,
    events: UnboundedReceiver<DeviceEvent>,
    directory: TempDir,
}

impl Machine {
    async fn start(peers: &Peers) -> Self {
        Self::open(peers, tempfile::tempdir().unwrap()).await
    }

    async fn open(peers: &Peers, directory: TempDir) -> Self {
        let mut devices = Devices::new(directory.path().into());
        devices.network.loopback = Some(peers.clone());
        let devices = Arc::new(devices);
        let (sender, events) = unbounded_channel();
        devices
            .subscribe(Box::new(move |event| {
                let _ = sender.send(event);
            }))
            .await
            .unwrap();
        Self {
            devices,
            events,
            directory,
        }
    }

    async fn restart(self, peers: &Peers) -> Self {
        self.devices.shutdown().await;
        Self::open(peers, self.directory).await
    }

    async fn offer(&self, contents: String) -> String {
        self.devices.pair("Desktop", contents).await.unwrap()
    }

    async fn event(&mut self) -> DeviceEvent {
        timeout(HELLO_TIMEOUT, self.events.recv())
            .await
            .unwrap()
            .unwrap()
    }

    async fn is_online(&self) -> bool {
        self.devices.links.lock().await.endpoint.is_some()
    }

    async fn peer(&self) -> String {
        self.devices.link().await.unwrap().unwrap().devices.unwrap()[0]
            .id
            .clone()
    }
}

fn profile(id: char, note: &str) -> String {
    serde_json::json!({
        "format": "streamsplease-profile", "version": 1, "id": id.to_string().repeat(32),
        "library": [{"note": note}], "ratings": [], "preferences": []
    })
    .to_string()
}

async fn linked(peers: &Peers) -> (Machine, Machine) {
    let mut desktop = Machine::start(peers).await;
    let phone = Machine::start(peers).await;
    let code = desktop.offer(profile('a', "start")).await;
    phone.devices.join(&code, "Phone").await.unwrap();
    assert_eq!(desktop.event().await, DeviceEvent::Linked);
    (desktop, phone)
}

#[tokio::test]
async fn scanning_a_code_links_both_devices_to_one_profile_once() {
    let peers = Peers::default();
    let mut desktop = Machine::start(&peers).await;
    let phone = Machine::start(&peers).await;
    assert!(!desktop.is_online().await);
    let code = desktop.offer(profile('a', "start")).await;
    assert!(desktop.devices.link().await.unwrap().is_none());
    assert!(desktop.devices.join(&code, "Desktop").await.is_err());

    let joined = phone.devices.join(&code, "Phone").await.unwrap();

    assert_eq!(desktop.event().await, DeviceEvent::Linked);
    assert_eq!(joined.id, "a".repeat(32));
    assert_eq!(joined.devices.unwrap()[0].name, "Desktop");
    let own = desktop.devices.link().await.unwrap().unwrap();
    assert_eq!(own.devices.unwrap()[0].name, "Phone");
    let copy = phone.devices.read(&joined.id, None).await.unwrap();
    assert_eq!(copy.contents, profile('a', "start"));

    let stranger = Machine::start(&peers).await;
    let refused = stranger.devices.join(&code, "Stranger").await.err();
    assert_eq!(refused.unwrap(), EXPIRED);
    assert!(stranger.devices.link().await.unwrap().is_none());
    assert!(!stranger.is_online().await);
}

#[tokio::test]
async fn a_closed_or_expired_code_cannot_be_used() {
    let peers = Peers::default();
    let desktop = Machine::start(&peers).await;
    let phone = Machine::start(&peers).await;
    let code = desktop.offer(profile('a', "start")).await;
    if let Some(pairing) = &mut desktop.devices.links.lock().await.pairing {
        pairing.expires = Instant::now();
    }
    let refused = phone.devices.join(&code, "Phone").await.err();
    assert_eq!(refused.unwrap(), EXPIRED);
    desktop.devices.stop_pairing().await;
    assert!(!desktop.is_online().await);
    assert!(phone.devices.join(&code, "Phone").await.is_err());
}

#[tokio::test]
async fn linked_devices_exchange_changes_and_refuse_stale_or_foreign_writes() {
    let peers = Peers::default();
    let (mut desktop, phone) = linked(&peers).await;
    let id = "a".repeat(32);
    let peer = phone.peer().await;
    let peer = Some(peer.as_str());
    let first = phone.devices.read(&id, peer).await.unwrap();
    assert_eq!(first.contents, profile('a', "start"));

    let next = profile('a', "watched");
    let write =
        |expected: String, contents: String| phone.devices.write(&id, peer, expected, contents);
    assert!(write(first.revision.clone(), next.clone()).await.unwrap());
    assert_eq!(desktop.event().await, DeviceEvent::Changed);
    assert!(!write(first.revision, profile('a', "stale")).await.unwrap());
    assert!(write(revision(&next), profile('b', "foreign"))
        .await
        .is_err());
    let own = desktop.devices.read(&id, None).await.unwrap();
    assert_eq!(own.contents, next);
    let changed = phone.devices.read(&id, peer).await.unwrap();
    assert_eq!(changed.contents, next);
}

#[tokio::test]
async fn links_survive_a_restart_and_a_removed_device_loses_access() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let id = "a".repeat(32);
    let desktop = desktop.restart(&peers).await;
    let phone = phone.restart(&peers).await;
    let peer = phone.peer().await;
    assert!(phone.devices.read(&id, Some(&peer)).await.is_ok());

    let other = Machine::start(&peers).await;
    let code = desktop.offer(profile('b', "unused")).await;
    assert_eq!(other.devices.join(&code, "Tablet").await.unwrap().id, id);
    let removed = desktop.peer().await;
    let left = desktop.devices.remove(removed).await.unwrap().unwrap();
    assert_eq!(left.devices.unwrap()[0].name, "Tablet");
    let refused = phone.devices.read(&id, Some(&peer)).await.err();
    assert_eq!(refused.unwrap(), UNLINKED);

    assert!(phone.devices.remove(peer).await.unwrap().is_none());
    assert!(!phone.is_online().await);
    assert_eq!(
        std::fs::read_dir(phone.directory.path()).unwrap().count(),
        0
    );
}

#[tokio::test]
async fn an_unused_code_closes_the_endpoint_without_ending_a_newer_one() {
    let peers = Peers::default();
    let desktop = Machine::start(&peers).await;
    let old = desktop.offer(profile('a', "one")).await;
    let new = desktop.offer(profile('a', "two")).await;
    let (_, old) = parse_code(&old).unwrap();
    let (_, new) = parse_code(&new).unwrap();
    desktop.devices.expire(&old).await;
    assert!(desktop.is_online().await);
    desktop.devices.expire(&new).await;
    assert!(!desktop.is_online().await);
}

#[tokio::test]
async fn closing_the_app_does_not_wait_for_a_silent_device() {
    let peers = Peers::default();
    let phone = Machine::start(&peers).await;
    let network = Network {
        loopback: Some(peers.clone()),
    };
    let silent = network.bind(SecretKey::generate()).await.unwrap();
    let code = encode_code(silent.id(), &new_ticket());
    let devices = phone.devices.clone();
    let joining = tokio::spawn(async move { devices.join(&code, "Phone").await.err() });
    tokio::time::sleep(Duration::from_millis(200)).await;
    timeout(Duration::from_secs(5), phone.devices.shutdown())
        .await
        .unwrap();
    assert!(joining.await.unwrap().is_some());
}

#[tokio::test]
async fn unknown_devices_cannot_crowd_out_a_linked_one() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let network = Network {
        loopback: Some(peers.clone()),
    };
    let stranger = network.bind(SecretKey::generate()).await.unwrap();
    let id = PublicKey::from_z32(&phone.peer().await).unwrap();
    let address = iroh::EndpointAddr::new(id).with_ip_addr(peers.lock().unwrap()[&id]);
    let mut held = Vec::new();
    for _ in 0..MAX_CONNECTIONS + 4 {
        held.push(stranger.connect(address.clone(), protocol::ALPN).await);
    }
    let read = phone
        .devices
        .read(&"a".repeat(32), Some(&phone.peer().await))
        .await;
    assert!(read.is_ok());
    desktop.devices.shutdown().await;
}

#[test]
fn the_qr_code_contains_the_whole_device_code() {
    let code = encode_code(SecretKey::generate().public(), &new_ticket());
    let drawn = draw(code.clone()).unwrap();
    let qr = QrCode::with_error_correction_level(&code, EcLevel::M).unwrap();
    assert_eq!(drawn.code, code);
    assert_eq!(drawn.modules.len(), qr.width() * qr.width());
    assert!(drawn.modules.starts_with("11111110"));
}
