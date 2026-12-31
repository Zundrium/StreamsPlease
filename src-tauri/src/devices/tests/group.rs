use serde_json::json;

use super::{
    super::group::{check, merge, Member},
    providers::{accept_silently, answer_all, impersonate},
    *,
};

async fn ids(machine: &Machine) -> Vec<String> {
    let link = machine.devices.link().await.unwrap().unwrap();
    let mut ids: Vec<_> = link
        .devices
        .unwrap()
        .into_iter()
        .map(|one| one.id)
        .collect();
    ids.sort();
    ids
}

async fn own_id(machine: &Machine) -> String {
    let store = machine.devices.linked().await.unwrap();
    store.key.public().to_z32()
}

async fn share(from: &Machine, to: &Machine) -> Option<ProfileLink> {
    from.devices.group(&own_id(to).await).await.unwrap()
}

async fn trio(peers: &Peers) -> [Machine; 3] {
    let (desktop, phone) = linked(peers).await;
    let mut tv = Machine::start(peers).await;
    let code = tv.offer(profile('b', "television")).await;
    phone.devices.join(&code, "Phone").await.unwrap();
    assert_eq!(tv.event().await, DeviceEvent::Linked);
    [desktop, phone, tv]
}

async fn assert_all_linked([desktop, phone, tv]: &[Machine; 3]) {
    let [a, b, c] = [own_id(desktop).await, own_id(phone).await, own_id(tv).await];
    for (machine, mut others) in [(desktop, [&b, &c]), (phone, [&a, &c]), (tv, [&a, &b])] {
        others.sort();
        assert_eq!(ids(machine).await.iter().collect::<Vec<_>>(), others);
    }
}

#[tokio::test]
async fn a_device_added_by_one_member_reaches_the_others_directly() {
    let mut group = trio(&Peers::default()).await;
    assert!(share(&group[1], &group[2]).await.is_none());
    assert_eq!(group[2].event().await, DeviceEvent::Grouped);
    assert!(share(&group[0], &group[1]).await.is_some());
    assert_all_linked(&group).await;
    assert!(share(&group[0], &group[1]).await.is_none());
    let tv = own_id(&group[2]).await;
    let id = "a".repeat(32);
    assert!(group[0].devices.read(&id, Some(&tv)).await.is_ok());
}

async fn connected(peers: &Peers) -> [Machine; 3] {
    let group = trio(peers).await;
    share(&group[1], &group[2]).await;
    share(&group[0], &group[1]).await;
    assert_all_linked(&group).await;
    group
}

async fn assert_expelled(removed: &mut Machine, member: &Machine) {
    while removed.events.try_recv().is_ok() {}
    let refused = removed.devices.group(&own_id(member).await).await;
    assert_eq!(refused.err().unwrap(), REMOVED);
    assert_eq!(removed.event().await, DeviceEvent::Removed);
    assert_unlinked(removed).await;
}

#[tokio::test]
async fn a_removed_device_loses_access_everywhere_and_stays_removed() {
    let peers = Peers::default();
    let [desktop, phone, mut tv] = connected(&peers).await;
    let removed = own_id(&tv).await;
    desktop.devices.remove(removed.clone()).await.unwrap();
    assert!(share(&phone, &desktop).await.is_some());
    let phone = phone.restart(&peers).await;
    share(&desktop, &phone).await;
    assert_eq!(ids(&desktop).await, [own_id(&phone).await]);
    assert_eq!(ids(&phone).await, [own_id(&desktop).await]);
    assert_expelled(&mut tv, &phone).await;
}

#[tokio::test]
async fn a_device_that_is_not_known_yet_is_not_treated_as_removed() {
    let group = trio(&Peers::default()).await;
    let [desktop, phone, tv] = &group;
    share(tv, phone).await;
    let early = tv.devices.group(&own_id(desktop).await).await;
    assert_eq!(early.err().unwrap(), UNKNOWN);
    assert_eq!(ids(tv).await.len(), 2);
    share(desktop, phone).await;
    assert!(share(tv, desktop).await.is_none());
    assert_all_linked(&group).await;
}

#[tokio::test]
async fn a_removed_device_with_a_long_list_still_hears_about_it() {
    let peers = Peers::default();
    let [desktop, _phone, tv] = connected(&peers).await;
    let store = tv.devices.linked().await.unwrap();
    while store.devices().len() < store::MAX_DEVICES {
        let id = SecretKey::generate().public().to_z32();
        let name = "A long device name 12345".into();
        store.add(Device { id, name }).unwrap();
    }
    desktop.devices.remove(own_id(&tv).await).await.unwrap();
    let refused = tv.devices.group(&own_id(&desktop).await).await;
    assert_eq!(refused.err().unwrap(), REMOVED);
}

#[tokio::test]
async fn links_saved_by_an_older_version_still_load() {
    let id = SecretKey::generate().public().to_z32();
    let saved = json!({ "id": id, "name": "TV" });
    let member: Member = serde_json::from_value(saved).unwrap();
    assert_eq!((member.version, member.removed), (0, false));
    assert!(check(vec![member]).is_ok());
}

#[tokio::test]
async fn a_removed_device_can_be_linked_again() {
    let peers = Peers::default();
    let group = connected(&peers).await;
    let [desktop, phone, tv] = &group;
    desktop.devices.remove(own_id(tv).await).await.unwrap();
    share(phone, desktop).await;
    let code = tv.offer(profile('c', "unused")).await;
    phone.devices.join(&code, "Phone").await.unwrap();
    let early = tv.devices.group(&own_id(desktop).await).await;
    assert_eq!(early.err().unwrap(), UNKNOWN);
    share(desktop, phone).await;
    assert_all_linked(&group).await;
}

#[tokio::test]
async fn an_older_device_keeps_its_own_list_without_an_error() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let older = impersonate(&peers, desktop, b"streamsplease/devices/8").await;
    tokio::spawn(accept_silently(older));
    assert!(phone.devices.group(&peer).await.unwrap().is_none());
    assert_eq!(ids(&phone).await, [peer]);
}

#[tokio::test]
async fn an_invalid_list_changes_nothing() {
    let peers = Peers::default();
    let (desktop, phone) = linked(&peers).await;
    let peer = phone.peer().await;
    let rogue = impersonate(&peers, desktop, protocol::ALPN).await;
    let devices = json!([{ "id": "bad", "name": "TV", "version": 1, "removed": false }]);
    answer_all(
        rogue,
        vec![json!({ "type": "devices", "devices": devices })],
    );
    assert_eq!(phone.devices.group(&peer).await.err().unwrap(), UNEXPECTED);
    assert_eq!(ids(&phone).await, [peer]);
}

fn member(version: u64, removed: bool) -> Member {
    Member {
        id: SecretKey::generate().public().to_z32(),
        name: "TV".into(),
        version,
        removed,
    }
}

#[test]
fn the_newest_change_wins_and_a_removal_wins_a_tie() {
    let known = member(5, false);
    let change = |version, removed| Member {
        version,
        removed,
        ..known.clone()
    };
    let merged = |next: Member| merge(std::slice::from_ref(&known), vec![next], ["", ""]);
    assert_eq!(merged(change(4, true)), [known.clone()]);
    assert_eq!(merged(change(5, true)), [change(5, true)]);
    assert_eq!(merged(change(6, true)), [change(6, true)]);
    assert!(merge(&[], vec![known.clone()], [&known.id, ""]).is_empty());
}

#[test]
fn a_full_list_takes_no_more_devices_until_one_is_removed() {
    let full: Vec<_> = (0..8).map(|_| member(1, false)).collect();
    let next = member(2, false);
    assert_eq!(merge(&full, vec![next.clone()], ["", ""]), full);
    let removed = Member {
        version: 2,
        removed: true,
        ..full[0].clone()
    };
    let merged = merge(&full, vec![next.clone(), removed], ["", ""]);
    assert!(merged.contains(&next));
    assert!(check(merged).is_ok());
}

#[test]
fn only_the_newest_removals_are_remembered() {
    let removed: Vec<_> = (0..40).map(|version| member(version, true)).collect();
    let merged = merge(&removed[..20], removed[20..].to_vec(), ["", ""]);
    assert_eq!(merged, removed[8..]);
    assert!(check(removed).is_err());
}
