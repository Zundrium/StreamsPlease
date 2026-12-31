use std::{
    cmp::Reverse,
    collections::HashSet,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use iroh::PublicKey;
use serde::{Deserialize, Serialize};

use super::{
    blocking,
    store::{Store, MAX_DEVICES},
    Device, Devices, NOT_LINKED, UNEXPECTED,
};
use crate::room::clean_name;

const MAX_MEMBERS: usize = 32;
const MAX_VERSION: u64 = 1 << 53;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Member {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: u64,
    #[serde(default)]
    pub removed: bool,
}

impl Member {
    pub fn added(device: Device, known: &[Self]) -> Self {
        Self {
            version: next_version(known, &device.id),
            id: device.id,
            name: device.name,
            removed: false,
        }
    }

    fn replaces(&self, known: &Self) -> bool {
        (self.version, self.removed) > (known.version, known.removed)
    }

    fn is_valid(&self) -> bool {
        self.version <= MAX_VERSION && clean_name(&self.name) == self.name
    }
}

fn next_version(known: &[Member], id: &str) -> u64 {
    let elapsed = SystemTime::now().duration_since(UNIX_EPOCH);
    let now = elapsed.map_or(0, |time| time.as_millis() as u64);
    let known = known.iter().find(|member| member.id == id);
    now.max(known.map_or(0, |member| member.version + 1))
        .min(MAX_VERSION)
}

pub fn active(members: &[Member]) -> Vec<Device> {
    let linked = members.iter().filter(|member| !member.removed);
    linked
        .map(|member| Device {
            id: member.id.clone(),
            name: member.name.clone(),
        })
        .collect()
}

pub fn is_full(members: &[Member]) -> bool {
    members.iter().filter(|member| !member.removed).count() >= MAX_DEVICES
}

pub fn is_consistent(members: &[Member]) -> bool {
    let mut ids = HashSet::new();
    let unique = members
        .iter()
        .all(|member| PublicKey::from_z32(&member.id).is_ok() && ids.insert(&member.id));
    unique && members.len() <= MAX_MEMBERS && active(members).len() <= MAX_DEVICES
}

pub fn check(members: Vec<Member>) -> Result<Vec<Member>, String> {
    if is_consistent(&members) && members.iter().all(Member::is_valid) {
        Ok(members)
    } else {
        Err(UNEXPECTED.into())
    }
}

pub fn mark_removed(members: &mut Vec<Member>, id: &str) {
    let version = next_version(members, id);
    if let Some(member) = members.iter_mut().find(|member| member.id == id) {
        member.version = version;
        member.removed = true;
    }
    trim(members);
}

pub fn trim(members: &mut Vec<Member>) {
    while members.len() > MAX_MEMBERS {
        let removed = members.iter().enumerate().filter(|(_, one)| one.removed);
        let Some((oldest, _)) = removed.min_by_key(|(_, one)| (one.version, &one.id)) else {
            return;
        };
        members.remove(oldest);
    }
}

pub fn merge(current: &[Member], mut incoming: Vec<Member>, skipped: [&str; 2]) -> Vec<Member> {
    let mut members = current.to_vec();
    incoming.retain(|member| !skipped.contains(&member.id.as_str()));
    incoming.sort_by_key(|member| Reverse(member.removed));
    for member in incoming {
        accept(&mut members, member);
    }
    trim(&mut members);
    members
}

fn accept(members: &mut Vec<Member>, member: Member) {
    let known = members.iter().position(|known| known.id == member.id);
    let was_linked = known.is_some_and(|index| !members[index].removed);
    if !member.removed && !was_linked && is_full(members) {
        return;
    }
    match known {
        Some(index) if member.replaces(&members[index]) => members[index] = member,
        Some(_) => {}
        None => members.push(member),
    }
}

impl Devices {
    pub(super) async fn merge_group(
        &self,
        store: &Arc<Store>,
        peer: &str,
        incoming: Vec<Member>,
    ) -> Result<bool, String> {
        let links = self.links.lock().await;
        let before = store.devices();
        if !links.holds(Some(store)) || !before.iter().any(|device| device.id == peer) {
            return Err(NOT_LINKED.into());
        }
        let after = store.clone().merge_from(peer.into(), incoming).await?;
        self.forget_removed(&before, &after);
        Ok(before != after)
    }

    fn forget_removed(&self, before: &[Device], after: &[Device]) {
        for device in before {
            if !after.iter().any(|kept| kept.id == device.id) {
                self.network.forget(&device.id);
            }
        }
    }
}

impl Store {
    async fn merge_from(
        self: Arc<Self>,
        peer: String,
        incoming: Vec<Member>,
    ) -> Result<Vec<Device>, String> {
        blocking(move || {
            self.merge(&peer, incoming)?;
            Ok(self.devices())
        })
        .await
    }
}
