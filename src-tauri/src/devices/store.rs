use std::{
    fs::{self, File},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use iroh::{PublicKey, SecretKey};
use serde::{Deserialize, Serialize};

use super::group::{self, Member};
use crate::{
    library_file::write_export,
    profile_sync::{profile_id, revision, ProfileRead, LIMIT, WRONG_FILE},
    protected,
};

pub const MAX_DEVICES: usize = 8;
const MAX_STORE_BYTES: u64 = 16 * 1024;
pub const FULL: &str = "You can link up to 8 devices. Remove one first.";
const DAMAGED: &str = "The saved device links are damaged. Disconnect and link your devices again.";
const UNSAVED: &str = "Cannot save the linked profile on this device. Check available storage.";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Device {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Saved {
    key: [u8; 32],
    profile: String,
    devices: Vec<Member>,
}

pub struct Store {
    pub key: SecretKey,
    pub profile: String,
    directory: PathBuf,
    devices: Mutex<Vec<Member>>,
}

fn links_path(directory: &Path) -> PathBuf {
    directory.join("devices-v1.bin")
}

fn profile_path(directory: &Path) -> PathBuf {
    directory.join("linked-profile.json")
}

fn remove_file(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != ErrorKind::NotFound => {
            Err("Cannot remove the saved device links.".into())
        }
        _ => Ok(()),
    }
}

impl Saved {
    fn read(file: File) -> Result<Self, String> {
        let mut bytes = Vec::new();
        file.take(MAX_STORE_BYTES)
            .read_to_end(&mut bytes)
            .map_err(|_| DAMAGED)?;
        let plain = protected::protect(&bytes, false)?;
        let saved: Self = serde_json::from_slice(&plain).map_err(|_| DAMAGED)?;
        if !group::is_consistent(&saved.devices) {
            return Err(DAMAGED.into());
        }
        Ok(saved)
    }
}

impl Store {
    fn new(directory: &Path, key: SecretKey, profile: String, devices: Vec<Member>) -> Self {
        Self {
            key,
            profile,
            directory: directory.into(),
            devices: Mutex::new(devices),
        }
    }

    pub fn load(directory: &Path) -> Result<Option<Self>, String> {
        let file = match File::open(links_path(directory)) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Cannot read the saved device links.".into()),
        };
        let saved = Saved::read(file)?;
        let key = SecretKey::from_bytes(&saved.key);
        Ok(Some(Self::new(
            directory,
            key,
            saved.profile,
            saved.devices,
        )))
    }

    pub fn create(
        directory: &Path,
        key: SecretKey,
        contents: &str,
        device: Device,
    ) -> Result<Self, String> {
        let store = Self::new(directory, key, profile_id(contents)?, Vec::new());
        fs::create_dir_all(directory).map_err(|_| UNSAVED)?;
        write_export(&profile_path(directory), contents).map_err(|_| UNSAVED)?;
        store.add(device)?;
        Ok(store)
    }

    pub fn delete(directory: &Path) -> Result<(), String> {
        remove_file(&links_path(directory))?;
        remove_file(&profile_path(directory))
    }

    fn lock(&self) -> MutexGuard<'_, Vec<Member>> {
        self.devices
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn save(&self, current: &mut Vec<Member>, devices: Vec<Member>) -> Result<(), String> {
        let saved = Saved {
            key: self.key.to_bytes(),
            profile: self.profile.clone(),
            devices,
        };
        let plain = serde_json::to_vec(&saved).map_err(|_| UNSAVED)?;
        protected::save(&links_path(&self.directory), &plain, false)?;
        *current = saved.devices;
        Ok(())
    }

    pub fn devices(&self) -> Vec<Device> {
        group::active(&self.lock())
    }

    pub fn members(&self) -> Vec<Member> {
        self.lock().clone()
    }

    pub fn removal(&self, id: PublicKey) -> Option<u64> {
        let id = id.to_z32();
        let current = self.lock();
        let removed = current.iter().find(|one| one.removed && one.id == id);
        removed.map(|member| member.version)
    }

    pub fn linked_after(&self, version: u64) -> bool {
        let current = self.lock();
        current
            .iter()
            .any(|member| !member.removed && member.version > version)
    }

    pub fn merge(&self, peer: &str, incoming: Vec<Member>) -> Result<(), String> {
        let mut current = self.lock();
        let own = self.key.public().to_z32();
        let members = group::merge(&current, incoming, [&own, peer]);
        if members == *current {
            return Ok(());
        }
        self.save(&mut current, members)
    }

    pub fn name(&self, id: &str) -> String {
        let mut devices = self.devices().into_iter();
        let device = devices.find(|device| device.id == id);
        device.map_or_else(|| "that device".into(), |device| device.name)
    }

    pub fn knows(&self, id: PublicKey) -> bool {
        let id = id.to_z32();
        self.devices().iter().any(|device| device.id == id)
    }

    pub fn has_room(&self, id: PublicKey) -> bool {
        self.knows(id) || self.devices().len() < MAX_DEVICES
    }

    pub fn add(&self, device: Device) -> Result<(), String> {
        let mut current = self.lock();
        let mut devices = current.clone();
        devices.retain(|known| known.id != device.id);
        if group::is_full(&devices) {
            return Err(FULL.into());
        }
        devices.push(Member::added(device, &current));
        group::trim(&mut devices);
        self.save(&mut current, devices)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut current = self.lock();
        let mut devices = current.clone();
        group::mark_removed(&mut devices, id);
        self.save(&mut current, devices)
    }

    fn contents(&self) -> Result<String, String> {
        let mut contents = String::new();
        File::open(profile_path(&self.directory))
            .and_then(|file| file.take(LIMIT as u64 + 1).read_to_string(&mut contents))
            .map_err(|_| DAMAGED)?;
        if profile_id(&contents).map_err(|_| DAMAGED)? != self.profile {
            return Err(DAMAGED.into());
        }
        Ok(contents)
    }

    pub fn read(&self) -> Result<ProfileRead, String> {
        let _guard = self.lock();
        Ok(ProfileRead::new(self.contents()?))
    }

    pub fn write(&self, expected: &str, contents: &str) -> Result<bool, String> {
        if profile_id(contents)? != self.profile {
            return Err(WRONG_FILE.into());
        }
        let _guard = self.lock();
        if revision(&self.contents()?) != expected {
            return Ok(false);
        }
        write_export(&profile_path(&self.directory), contents).map_err(|_| UNSAVED)?;
        Ok(true)
    }
}
