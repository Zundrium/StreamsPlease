use tempfile::TempDir;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

use super::{
    protocol::{encode_code, parse_code, Peers, HELLO_TIMEOUT},
    *,
};
use crate::providers::ProviderState;
use crate::room::new_ticket;
use crate::{
    profile_sync::revision,
    providers::tests::{configure, FIXTURE},
    room::RoomMedia,
};
use iroh::PublicKey;
use tokio::time::timeout;

mod group;
mod pairing;
mod profile;
mod providers;
mod vpn;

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
        let providers = ProviderState::load(directory.path().join("providers.bin"));
        let vpn = Arc::new(VpnState::load(directory.path().join("vpn.bin")));
        let mut devices = Devices::new(directory.path().into(), Arc::new(providers), vpn);
        devices.network.loopback = Some(peers.clone());
        let devices = Arc::new(devices);
        let events = subscribe(&devices).await;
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

async fn subscribe(devices: &Arc<Devices>) -> UnboundedReceiver<DeviceEvent> {
    let (sender, events) = unbounded_channel();
    let sink = Box::new(move |event| {
        let _ = sender.send(event);
    });
    devices.subscribe(sink).await.unwrap();
    events
}

fn profile(id: char, note: &str) -> String {
    serde_json::json!({
        "format": "streamsplease-profile", "version": 1, "id": id.to_string().repeat(32),
        "library": [{"note": note}], "ratings": [], "preferences": []
    })
    .to_string()
}

async fn scan_code(desktop: &mut Machine, phone: &Machine, code: &str) -> ProfileLink {
    let joined = phone.devices.join(code, "Phone").await.unwrap();
    assert_eq!(desktop.event().await, DeviceEvent::Linked);
    assert_eq!(joined.id, "a".repeat(32));
    joined
}

#[tokio::test]
async fn local_pairing_redeems_the_same_single_use_ticket_without_relay_access() {
    let peers = Peers::default();
    let mut desktop = Machine::start(&peers).await;
    let phone = Machine::start(&peers).await;
    let code = desktop.offer(profile('a', "LAN")).await;
    let id = parse_code(&code).unwrap().0;
    let hint = peers.lock().unwrap()[&id];
    let joined = phone.devices.join_at(&code, "Phone", Some(hint));
    let link = joined.await.unwrap();
    assert_eq!(link.id, "a".repeat(32));
    assert_eq!(desktop.event().await, DeviceEvent::Linked);
    let other = Machine::start(&peers).await;
    assert!(other.devices.join(&code, "Other").await.is_err());
}

async fn linked(peers: &Peers) -> (Machine, Machine) {
    let mut desktop = Machine::start(peers).await;
    let phone = Machine::start(peers).await;
    let code = desktop.offer(profile('a', "start")).await;
    scan_code(&mut desktop, &phone, &code).await;
    (desktop, phone)
}

async fn assert_code_consumed(peers: &Peers, code: &str) {
    let stranger = Machine::start(peers).await;
    let refused = stranger.devices.join(code, "Stranger").await.err();
    assert_eq!(refused.unwrap(), EXPIRED);
    assert!(stranger.devices.link().await.unwrap().is_none());
    assert!(!stranger.is_online().await);
}

async fn offer_without_self_link(desktop: &Machine) -> String {
    assert!(!desktop.is_online().await);
    let code = desktop.offer(profile('a', "start")).await;
    assert!(desktop.devices.link().await.unwrap().is_none());
    assert!(desktop.devices.join(&code, "Desktop").await.is_err());
    code
}

#[tokio::test]
async fn scanning_a_code_links_both_devices_to_one_profile_once() {
    let peers = Peers::default();
    let mut desktop = Machine::start(&peers).await;
    let phone = Machine::start(&peers).await;
    let code = offer_without_self_link(&desktop).await;
    let joined = scan_code(&mut desktop, &phone, &code).await;
    assert_eq!(joined.devices.unwrap()[0].name, "Desktop");
    let own = desktop.devices.link().await.unwrap().unwrap();
    assert_eq!(own.devices.unwrap()[0].name, "Phone");
    let copy = phone.devices.read(&joined.id, None).await.unwrap();
    assert_eq!(copy.contents, profile('a', "start"));
    assert_code_consumed(&peers, &code).await;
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

async fn change_profile(phone: &Machine, id: &str, peer: &str, next: &str) -> String {
    let first = phone.devices.read(id, Some(peer)).await.unwrap();
    assert_eq!(first.contents, profile('a', "start"));
    let write = phone
        .devices
        .write(id, Some(peer), first.revision.clone(), next.into());
    assert!(write.await.unwrap());
    first.revision
}

async fn reject_writes(phone: &Machine, id: &str, peer: &str, stale: String, next: &str) {
    let write = |expected, contents| phone.devices.write(id, Some(peer), expected, contents);
    assert!(!write(stale, profile('a', "stale")).await.unwrap());
    let foreign = write(revision(next), profile('b', "foreign")).await;
    assert!(foreign.is_err());
}

#[tokio::test]
async fn linked_devices_exchange_changes_and_refuse_stale_or_foreign_writes() {
    let (mut desktop, phone) = linked(&Peers::default()).await;
    let id = "a".repeat(32);
    let peer = phone.peer().await;
    let next = profile('a', "watched");
    let stale = change_profile(&phone, &id, &peer, &next).await;
    assert_eq!(desktop.event().await, DeviceEvent::Changed);
    reject_writes(&phone, &id, &peer, stale, &next).await;
    assert!(desktop.events.try_recv().is_err());
    let own = desktop.devices.read(&id, None).await.unwrap();
    assert_eq!(own.contents, next);
    let changed = phone.devices.read(&id, Some(&peer)).await.unwrap();
    assert_eq!(changed.contents, next);
}

fn media() -> RoomMedia {
    RoomMedia {
        magnet: "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10".into(),
        title: "Sintel".into(),
        episode: "03".into(),
        slug: "sintel".into(),
        anilist_id: None,
        image_url: String::new(),
        quality: "1080".into(),
        seeders: None,
    }
}

pub(super) fn playback(position: f64) -> Playback {
    Playback {
        media: media(),
        playing: false,
        position,
        duration: 1400.0,
        speed: 1.0,
        room: false,
        room_name: Some("Sem · ABC234".into()),
    }
}

#[test]
fn malformed_room_names_are_rejected_before_forwarding() {
    for name in ["", " Room", "A\nB", "1234567890123456789012345"] {
        let mut data = playback(120.0);
        data.room_name = Some(name.into());
        assert!(data.validate().is_err());
    }
}

#[test]
fn a_playing_episode_moves_on_with_time_but_not_past_its_end() {
    let playing = Playback {
        playing: true,
        speed: 1.5,
        ..playback(100.0)
    };
    let later = |seconds| playing.clone().after(Duration::from_secs(seconds)).position;
    assert_eq!(later(10), 115.0);
    assert_eq!(later(9_000), 1400.0);
    assert_eq!(
        playback(100.0).after(Duration::from_secs(10)).position,
        100.0
    );
}

fn report(playback: Playback) -> Report {
    Report {
        playback: Some(playback),
        profile: None,
    }
}

async fn share_position(phone: &Machine, desktop: &mut Machine) {
    let peer = phone.peer().await;
    let answer = phone.devices.tell(&peer, report(playback(90.0))).await;
    assert_eq!(answer.unwrap(), Report::default());
    let playing = DeviceEvent::Playing {
        device: desktop.peer().await,
        report: report(playback(90.0)),
    };
    assert_eq!(desktop.event().await, playing);
}

#[tokio::test]
async fn linked_devices_share_what_they_play_and_can_pause_each_other() {
    let (mut desktop, mut phone) = linked(&Peers::default()).await;
    let peer = desktop.peer().await;
    share_position(&phone, &mut desktop).await;
    let answer = desktop.devices.tell(&peer, Report::default()).await;
    assert_eq!(answer.unwrap(), report(playback(90.0)));
    let heard = phone.event().await;
    assert!(matches!(heard, DeviceEvent::Playing { report, .. } if report == Report::default()));
    let pause = Request::Pause(Asker::default());
    desktop.devices.request(&peer, pause).await.unwrap();
    assert_eq!(phone.event().await, DeviceEvent::Pause(Asker::default()));
}

#[tokio::test]
async fn invalid_playback_is_not_delivered_to_a_linked_device() {
    let (mut desktop, phone) = linked(&Peers::default()).await;
    let peer = phone.peer().await;
    let broken = phone.devices.tell(&peer, report(playback(-1.0))).await;
    assert!(broken.is_err());
    assert!(desktop.events.try_recv().is_err());
}

#[tokio::test]
async fn a_removed_device_cannot_request_a_pause() {
    let (desktop, phone) = linked(&Peers::default()).await;
    let to_desktop = phone.peer().await;
    let to_phone = desktop.peer().await;
    let removed = desktop.devices.remove(to_phone).await.unwrap();
    assert!(removed.is_none());
    let pause = Request::Pause(Asker::default());
    assert!(phone.devices.request(&to_desktop, pause).await.is_err());
}

async fn ask_to_join(phone: &Machine, desktop: &mut Machine) {
    let peer = phone.peer().await;
    phone
        .devices
        .request(&peer, Request::Join(Asker::default()))
        .await
        .unwrap();
    let device = desktop.peer().await;
    let asker = Asker::default();
    assert_eq!(
        desktop.event().await,
        DeviceEvent::JoinAsked { device, asker }
    );
}

#[tokio::test]
async fn a_linked_device_asks_to_join_a_room_and_gets_an_answer() {
    let (mut desktop, mut phone) = linked(&Peers::default()).await;
    ask_to_join(&phone, &mut desktop).await;
    let peer = desktop.peer().await;
    let answer = |invite| desktop.devices.request(&peer, Request::Answer { invite });
    assert!(answer(Some("sproom2:bad".into())).await.is_err());
    answer(None).await.unwrap();
    let declined = DeviceEvent::JoinAnswered {
        device: phone.peer().await,
        invite: None,
    };
    assert_eq!(phone.event().await, declined);
}

async fn replace_phone(peers: &Peers, desktop: &Machine, id: &str) -> Machine {
    let other = Machine::start(peers).await;
    let code = desktop.offer(profile('b', "unused")).await;
    assert_eq!(other.devices.join(&code, "Tablet").await.unwrap().id, id);
    let removed = desktop.peer().await;
    let left = desktop.devices.remove(removed).await.unwrap().unwrap();
    assert_eq!(left.devices.unwrap()[0].name, "Tablet");
    other
}

async fn assert_unlinked(phone: &Machine) {
    assert!(phone.devices.link().await.unwrap().is_none());
    assert!(!phone.is_online().await);
    let files = std::fs::read_dir(phone.directory.path()).unwrap();
    assert_eq!(files.count(), 0);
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
    let _tablet = replace_phone(&peers, &desktop, &id).await;
    let refused = phone.devices.read(&id, Some(&peer)).await.err();
    assert_eq!(refused.unwrap(), REMOVED);
    assert_unlinked(&phone).await;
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

fn loopback(peers: &Peers) -> Network {
    Network {
        loopback: Some(peers.clone()),
        ..Network::default()
    }
}

#[tokio::test]
async fn closing_the_app_does_not_wait_for_a_silent_device() {
    let peers = Peers::default();
    let phone = Machine::start(&peers).await;
    let network = loopback(&peers);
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
    let stranger = loopback(&peers).bind(SecretKey::generate()).await.unwrap();
    let id = PublicKey::from_z32(&phone.peer().await).unwrap();
    let address = iroh::EndpointAddr::new(id).with_ip_addr(peers.lock().unwrap()[&id]);
    let mut held = Vec::new();
    for _ in 0..MAX_CONNECTIONS + 4 {
        held.push(stranger.connect(address.clone(), protocol::ALPN).await);
    }
    let peer = phone.peer().await;
    let id = "a".repeat(32);
    assert!(phone.devices.read(&id, Some(&peer)).await.is_ok());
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

fn private_requests() -> [Request; 6] {
    [
        Request::Playing(Report::default()),
        Request::Join(Asker::default()),
        Request::Pause(Asker::default()),
        Request::ProviderOffer {},
        Request::ProviderUrl {},
        Request::Read {
            known: String::new(),
        },
    ]
}

async fn refused_requests(
    network: &Network,
    stranger: &Endpoint,
    id: PublicKey,
    desktop: &mut Machine,
) {
    for request in private_requests() {
        let reply = network.ask(stranger, id, &request).await.unwrap();
        assert!(matches!(reply, Reply::Unlinked {}));
        assert!(desktop.events.try_recv().is_err());
    }
}

#[tokio::test]
async fn an_unlinked_device_cannot_request_playback_or_join_during_pairing() {
    let peers = Peers::default();
    let mut desktop = Machine::start(&peers).await;
    let code = desktop.offer(profile('a', "private")).await;
    configure(&desktop.devices.providers, FIXTURE);
    let (id, _) = parse_code(&code).unwrap();
    let network = loopback(&peers);
    let stranger = network.bind(SecretKey::generate()).await.unwrap();
    refused_requests(&network, &stranger, id, &mut desktop).await;
    let phone = Machine::start(&peers).await;
    phone.devices.join(&code, "Phone").await.unwrap();
    assert_eq!(desktop.event().await, DeviceEvent::Linked);
    stranger.close().await;
}
