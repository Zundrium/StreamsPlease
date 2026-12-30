use iroh::{
    endpoint::{presets, Connection},
    EndpointAddr,
};
use serde_json::{json, Value};
use tokio::sync::oneshot::{channel, error::TryRecvError, Receiver};

use super::{super::protocol::bind_loopback, *};

const UPDATE: &str = "Update StreamsPlease on the other device first.";
const SEPARATE: &str =
    "Both devices already belong to another group. Disconnect one of them first.";

async fn names(machine: &Machine) -> Vec<String> {
    let link = machine.devices.link().await.unwrap();
    let devices = link.and_then(|link| link.devices).unwrap_or_default();
    devices.into_iter().map(|device| device.name).collect()
}

async fn copy(machine: &Machine) -> String {
    let link = machine.devices.link().await.unwrap().unwrap();
    let copy = machine.devices.read(&link.id, None).await.unwrap();
    copy.contents
}

async fn fill(machine: &Machine) {
    let store = machine.devices.linked().await.unwrap();
    while store.devices().len() < store::MAX_DEVICES {
        let id = SecretKey::generate().public().to_z32();
        let name = "Other".into();
        store.add(Device { id, name }).unwrap();
    }
}

fn failed(error: &str) -> DeviceEvent {
    DeviceEvent::PairingFailed {
        error: error.into(),
    }
}

async fn redeem(joining: &Machine, code: &str) -> Result<ProfileLink, String> {
    let joined = joining.devices.join(code, "Phone");
    timeout(Duration::from_secs(20), joined).await.unwrap()
}

#[tokio::test]
async fn an_unlinked_device_that_shows_a_code_joins_the_group_that_redeems_it() {
    let peers = Peers::default();
    let (_desktop, phone) = linked(&peers).await;
    let mut tv = Machine::start(&peers).await;
    let code = tv.offer(profile('b', "television")).await;
    let link = redeem(&phone, &code).await.unwrap();
    assert_eq!(link.id, "a".repeat(32));
    assert_eq!(tv.event().await, DeviceEvent::Linked);
    assert_eq!(names(&phone).await, ["Desktop", "Desktop"]);
    assert_eq!(names(&tv).await, ["Phone"]);
    assert_eq!(copy(&tv).await, profile('a', "start"));
    let peer = tv.peer().await;
    assert!(tv.devices.read(&link.id, Some(&peer)).await.is_ok());
    assert_code_consumed(&peers, &code).await;
}

async fn join_group(peers: &Peers, member: &Machine) -> Machine {
    let mut joined = Machine::start(peers).await;
    let code = joined.offer(profile('c', "new")).await;
    redeem(member, &code).await.unwrap();
    assert_eq!(joined.event().await, DeviceEvent::Linked);
    joined
}

#[tokio::test]
async fn two_devices_of_one_group_add_each_other_once_and_refresh_the_name() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let mut tv = join_group(&peers, &phone).await;
    let code = tv.offer(profile('d', "unused")).await;
    redeem(&desktop, &code).await.unwrap();
    assert_eq!(names(&tv).await.len(), 2);
    let code = tv.devices.pair("Living room", profile('d', "unused")).await;
    redeem(&desktop, &code.unwrap()).await.unwrap();
    assert_eq!(names(&desktop).await, ["Phone", "Living room"]);
    assert_eq!(names(&tv).await.len(), 2);
    assert_eq!(tv.event().await, DeviceEvent::Linked);
}

async fn offering(peers: &Peers) -> (Machine, String) {
    let machine = Machine::start(peers).await;
    let code = machine.offer(profile('a', "start")).await;
    (machine, code)
}

async fn delivered(machine: &Machine) -> String {
    let links = machine.devices.links.lock().await;
    links.credential().unwrap().code
}

async fn announce(machine: &Machine) -> Receiver<()> {
    let (stop, stopped) = channel();
    let mut links = machine.devices.links.lock().await;
    links.pairing.as_mut().unwrap().nearby = Some(stop);
    stopped
}

#[tokio::test]
async fn renewing_replaces_the_code_and_keeps_the_device_visible() {
    let peers = Peers::default();
    let (desktop, old) = offering(&peers).await;
    let phone = Machine::start(&peers).await;
    let mut visible = announce(&desktop).await;
    let code = desktop.devices.renew(profile('a', "later")).await;
    let code = code.unwrap();
    assert_eq!(visible.try_recv(), Err(TryRecvError::Empty));
    assert_eq!(delivered(&desktop).await, code);
    assert!(redeem(&phone, &old).await.is_err());
    redeem(&phone, &code).await.unwrap();
    assert_eq!(copy(&phone).await, profile('a', "later"));
}

#[tokio::test]
async fn a_closed_offer_cannot_be_renewed() {
    let desktop = Machine::start(&Peers::default()).await;
    desktop.offer(profile('a', "start")).await;
    desktop.devices.stop_pairing().await;
    let renewed = desktop.devices.renew(profile('a', "late")).await;
    assert_eq!(renewed.err().unwrap(), EXPIRED);
}

async fn other_group(peers: &Peers) -> Machine {
    let mut other = Machine::start(peers).await;
    let tablet = Machine::start(peers).await;
    let code = other.offer(profile('b', "separate")).await;
    redeem(&tablet, &code).await.unwrap();
    other.event().await;
    other
}

#[tokio::test]
async fn two_groups_are_never_merged() {
    let peers = Peers::default();
    let (mut desktop, _phone) = linked(&peers).await;
    let other = other_group(&peers).await;
    let code = desktop.offer(profile('c', "unused")).await;
    assert_eq!(redeem(&other, &code).await.err().unwrap(), SEPARATE);
    assert_eq!(desktop.event().await, failed(SEPARATE));
    assert_eq!(names(&desktop).await, ["Phone"]);
    assert_eq!(names(&other).await, ["Phone"]);
    assert_eq!(copy(&desktop).await, profile('a', "start"));
    assert_eq!(copy(&other).await, profile('b', "separate"));
}

#[tokio::test]
async fn a_full_joining_device_keeps_the_code_unused() {
    let peers = Peers::default();
    let (_desktop, phone) = linked(&peers).await;
    let tv = Machine::start(&peers).await;
    let code = tv.offer(profile('b', "television")).await;
    fill(&phone).await;
    assert_eq!(redeem(&phone, &code).await.err().unwrap(), store::FULL);
    assert!(tv.devices.links.lock().await.pairing.is_some());
    assert!(names(&tv).await.is_empty());
}

#[tokio::test]
async fn a_full_offering_device_changes_neither_side() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let mut tv = join_group(&peers, &phone).await;
    let code = tv.offer(profile('d', "unused")).await;
    fill(&tv).await;
    let error = redeem(&desktop, &code).await.err().unwrap();
    assert!(error.starts_with("The other device is already linked to 8"));
    assert_eq!(tv.event().await, failed(store::FULL));
    assert_eq!(names(&desktop).await, ["Phone"]);
}

struct Stranger {
    endpoint: Endpoint,
    address: EndpointAddr,
    ticket: String,
}

impl Stranger {
    async fn new(peers: &Peers, code: &str) -> Self {
        let endpoint = loopback(peers).bind(SecretKey::generate()).await.unwrap();
        let (id, ticket) = parse_code(code).unwrap();
        let address = EndpointAddr::new(id).with_ip_addr(peers.lock().unwrap()[&id]);
        Self {
            endpoint,
            address,
            ticket,
        }
    }

    async fn dial(&self) -> Connection {
        let address = self.address.clone();
        self.endpoint
            .connect(address, protocol::ALPN)
            .await
            .unwrap()
    }

    fn hello(&self, ticket: &str) -> Value {
        let profile = "a".repeat(32);
        json!({ "type": "connect", "ticket": ticket, "name": "Phone", "profile": profile })
    }
}

async fn say(connection: &Connection, message: &Value) -> Option<Value> {
    let (mut send, mut recv) = connection.open_bi().await.ok()?;
    let _ = send.write_all(message.to_string().as_bytes()).await;
    let _ = send.finish();
    let reply = timeout(Duration::from_secs(1), recv.read_to_end(10_000)).await;
    serde_json::from_slice(&reply.ok()?.ok()?).ok()
}

fn oversized() -> Value {
    json!({ "type": "adopt", "contents": profile('a', &"x".repeat(100_000)) })
}

async fn refuse(stranger: &Stranger, ticket: &str) {
    let connection = stranger.dial().await;
    let reply = say(&connection, &stranger.hello(ticket)).await;
    assert_eq!(reply, Some(json!({ "type": "expired" })));
    assert_eq!(say(&connection, &oversized()).await, None);
    connection.close(0u32.into(), b"done");
}

#[tokio::test]
async fn a_wrong_or_expired_ticket_cannot_send_a_profile() {
    let peers = Peers::default();
    let tv = Machine::start(&peers).await;
    let code = tv.offer(profile('b', "television")).await;
    let stranger = Stranger::new(&peers, &code).await;
    refuse(&stranger, &new_ticket()).await;
    let early = stranger.dial().await;
    assert_eq!(say(&early, &oversized()).await, None);
    if let Some(pairing) = &mut tv.devices.links.lock().await.pairing {
        pairing.expires = Instant::now();
    }
    refuse(&stranger, &stranger.ticket).await;
    assert!(names(&tv).await.is_empty());
}

async fn send_document(peers: &Peers, code: &str, contents: String) {
    let stranger = Stranger::new(peers, code).await;
    let connection = stranger.dial().await;
    let reply = say(&connection, &stranger.hello(&stranger.ticket)).await;
    assert_eq!(reply, Some(json!({ "type": "sendProfile" })));
    let document = json!({ "type": "adopt", "contents": contents });
    assert_eq!(say(&connection, &document).await, None);
}

#[tokio::test]
async fn a_foreign_or_invalid_profile_is_refused_after_the_ticket() {
    for contents in [profile('b', "foreign"), "{}".into()] {
        let peers = Peers::default();
        let mut tv = Machine::start(&peers).await;
        let code = tv.offer(profile('b', "television")).await;
        send_document(&peers, &code, contents).await;
        assert!(matches!(
            tv.event().await,
            DeviceEvent::PairingFailed { .. }
        ));
        assert!(names(&tv).await.is_empty());
    }
}

async fn drop_transfer(peers: &Peers, code: &str) {
    let stranger = Stranger::new(peers, code).await;
    let connection = stranger.dial().await;
    say(&connection, &stranger.hello(&stranger.ticket)).await;
    let (mut send, _recv) = connection.open_bi().await.unwrap();
    send.write_all(b"{\"type\":\"adopt\"").await.unwrap();
    connection.close(1u32.into(), b"lost");
    stranger.endpoint.close().await;
}

#[tokio::test]
async fn a_connection_lost_during_the_transfer_links_nothing_and_can_be_retried() {
    let peers = Peers::default();
    let (_desktop, phone) = linked(&peers).await;
    let mut tv = Machine::start(&peers).await;
    let code = tv.offer(profile('b', "television")).await;
    drop_transfer(&peers, &code).await;
    assert_eq!(tv.event().await, failed(protocol::INTERRUPTED));
    assert!(names(&tv).await.is_empty());
    assert!(!tv.is_online().await);
    let code = tv.offer(profile('b', "television")).await;
    redeem(&phone, &code).await.unwrap();
    assert_eq!(tv.event().await, DeviceEvent::Linked);
}

#[tokio::test]
async fn retrying_repairs_a_link_that_only_one_side_saved() {
    let peers = Peers::default();
    let (_desktop, phone) = linked(&peers).await;
    let mut tv = join_group(&peers, &phone).await;
    let lost = phone.devices.linked().await.unwrap();
    lost.remove(&lost.devices()[1].id).unwrap();
    let code = tv.offer(profile('b', "unused")).await;
    redeem(&phone, &code).await.unwrap();
    assert_eq!(tv.event().await, DeviceEvent::Linked);
    assert_eq!(names(&phone).await.len(), 2);
    assert_eq!(names(&tv).await, ["Phone"]);
}

async fn lose_reply(desktop: &Machine, phone: &Machine) {
    let mut links = phone.devices.links.lock().await;
    let key = links.key.clone().unwrap();
    links.store = None;
    drop(links);
    Store::delete(phone.directory.path()).unwrap();
    let known = desktop.devices.linked().await.unwrap();
    assert!(known.knows(key.public()));
}

#[tokio::test]
async fn a_new_device_that_missed_the_reply_replaces_its_own_entry() {
    let peers = Peers::default();
    let (mut desktop, phone) = linked(&peers).await;
    lose_reply(&desktop, &phone).await;
    let code = desktop.offer(profile('b', "unused")).await;
    scan_code(&mut desktop, &phone, &code).await;
    assert_eq!(names(&desktop).await, ["Phone"]);
    lose_reply(&desktop, &phone).await;
    let code = phone.offer(profile('b', "unused")).await;
    redeem(&desktop, &code).await.unwrap();
    assert_eq!(names(&desktop).await.len(), 1);
}

async fn choose_each_other(first: &Machine, second: &Machine) {
    let one = first.offer(profile('c', "one")).await;
    let two = second.offer(profile('d', "two")).await;
    let (a, b) = tokio::join!(redeem(first, &two), redeem(second, &one));
    for error in [a.err(), b.err()].into_iter().flatten() {
        let retry = error.contains("ry again") || error.contains("interrupted");
        assert!(retry, "{error}");
    }
    assert!(names(second).await.len() <= 1);
    let code = second.offer(profile('d', "two")).await;
    redeem(first, &code).await.unwrap();
    assert_eq!(names(second).await.len(), 1);
}

#[tokio::test]
async fn devices_that_choose_each_other_end_in_one_link_or_a_retry() {
    for _ in 0..5 {
        let peers = Peers::default();
        let (_desktop, phone) = linked(&peers).await;
        let tv = Machine::start(&peers).await;
        choose_each_other(&phone, &tv).await;
        let (one, two) = (Machine::start(&peers).await, Machine::start(&peers).await);
        choose_each_other(&one, &two).await;
    }
}

async fn older_host(peers: &Peers, alpn: &[u8]) -> Endpoint {
    let builder = Endpoint::builder(presets::Minimal).alpns(vec![alpn.to_vec()]);
    bind_loopback(builder, peers).await
}

async fn answer_pair(endpoint: Endpoint) -> Value {
    let connection = endpoint.accept().await.unwrap().await.unwrap();
    let (mut send, mut recv) = connection.accept_bi().await.unwrap();
    let request = recv.read_to_end(1024).await.unwrap();
    let reply = json!({ "type": "paired", "name": "Old", "contents": profile('a', "old") });
    send.write_all(reply.to_string().as_bytes()).await.unwrap();
    send.finish().unwrap();
    connection.closed().await;
    serde_json::from_slice(&request).unwrap()
}

async fn refuse_group(host: &Endpoint, phone: &Machine, code: &str) {
    let silent = host.clone();
    let refusing = tokio::spawn(async move { silent.accept().await.unwrap().await });
    assert_eq!(redeem(phone, code).await.err().unwrap(), UPDATE);
    refusing.await.unwrap().unwrap().closed().await;
    assert_eq!(names(phone).await, ["Desktop"]);
}

#[tokio::test]
async fn an_older_device_that_shows_a_code_links_a_new_device_but_not_a_group() {
    for alpn in [b"streamsplease/devices/6", b"streamsplease/devices/5"] {
        let peers = Peers::default();
        let (_desktop, phone) = linked(&peers).await;
        let host = older_host(&peers, alpn).await;
        let code = encode_code(host.id(), &new_ticket());
        refuse_group(&host, &phone, &code).await;
        let tv = Machine::start(&peers).await;
        let (request, joined) = tokio::join!(answer_pair(host), redeem(&tv, &code));
        assert_eq!(request.as_object().unwrap().len(), 3);
        assert_eq!(joined.unwrap().id, "a".repeat(32));
    }
}

async fn pair_older(peers: &Peers, code: &str, alpn: &[u8]) -> Value {
    let mut older = Stranger::new(peers, code).await;
    older.endpoint = older_host(peers, alpn).await;
    let address = older.address.clone();
    let connection = older.endpoint.connect(address, alpn).await.unwrap();
    let pair = json!({ "type": "pair", "ticket": older.ticket, "name": "Old" });
    let reply = say(&connection, &pair).await.unwrap();
    connection.close(0u32.into(), b"done");
    reply
}

#[tokio::test]
async fn an_older_device_without_links_still_redeems_a_code() {
    for alpn in [b"streamsplease/devices/6", b"streamsplease/devices/5"] {
        let peers = Peers::default();
        let mut desktop = Machine::start(&peers).await;
        let code = desktop.offer(profile('a', "start")).await;
        let reply = pair_older(&peers, &code, alpn).await;
        assert_eq!(reply["contents"], profile('a', "start"));
        assert_eq!(desktop.event().await, DeviceEvent::Linked);
        assert_eq!(names(&desktop).await, ["Old"]);
    }
}
