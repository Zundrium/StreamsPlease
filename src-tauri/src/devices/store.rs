use std::{
    collections::HashSet,
    fs::{self, File},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use iroh::{PublicKey, SecretKey};
use serde::{Deserialize, Serialize};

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
    devices: Vec<Device>,
}

pub struct Store {
    pub key: SecretKey,
    pub profile: String,
    directory: PathBuf,
    devices: Mutex<Vec<Device>>,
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
        saved.validate()?;
        Ok(saved)
    }

    fn validate(&self) -> Result<(), String> {
        let mut ids = HashSet::new();
        if self.devices.len() > MAX_DEVICES {
            return Err(DAMAGED.into());
        }
        for device in &self.devices {
            if PublicKey::from_z32(&device.id).is_err() || !ids.insert(&device.id) {
                return Err(DAMAGED.into());
            }
        }
        Ok(())
    }
}

impl Store {
    fn new(directory: &Path, key: SecretKey, profile: String, devices: Vec<Device>) -> Self {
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

    fn lock(&self) -> MutexGuard<'_, Vec<Device>> {
        self.devices
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn save(&self, current: &mut Vec<Device>, devices: Vec<Device>) -> Result<(), String> {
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
        self.lock().clone()
    }

    pub fn name(&self, id: &str) -> String {
        let mut devices = self.devices().into_iter();
        let device = devices.find(|device| device.id == id);
        device.map_or_else(|| "that device".into(), |device| device.name)
    }

    pub fn knows(&self, id: PublicKey) -> bool {
        let id = id.to_z32();
        self.lock().iter().any(|device| device.id == id)
    }

    pub fn has_room(&self, id: PublicKey) -> bool {
        self.knows(id) || self.devices().len() < MAX_DEVICES
    }

    pub fn add(&self, device: Device) -> Result<(), String> {
        let mut current = self.lock();
        let mut devices = current.clone();
        devices.retain(|known| known.id != device.id);
        if devices.len() >= MAX_DEVICES {
            return Err(FULL.into());
        }
        devices.push(device);
        self.save(&mut current, devices)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut current = self.lock();
        let mut devices = current.clone();
        devices.retain(|device| device.id != id);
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
