use std::{
    collections::HashSet,
    fs::{self, File},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
};

use iroh::{PublicKey, SecretKey};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use super::{invite::parse_friend, protocol::is_clean_name};
use crate::protected;

const UNKNOWN_FRIEND: &str = "This person is not on your friends list.";
const MAX_FRIENDS: usize = 128;
const MAX_PROFILE_BYTES: u64 = 128 * 1024;
#[cfg(windows)]
const INVALID_PROFILE: &str =
    "The local friends profile is damaged or belongs to a different Windows user.";
#[cfg(not(windows))]
const INVALID_PROFILE: &str = "The local friends profile is damaged or unreadable on this device.";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Friend {
    pub name: String,
    pub code: String,
}

impl Friend {
    pub fn id(&self) -> Result<PublicKey, String> {
        if !is_clean_name(&self.name) {
            return Err("The friend name is invalid.".into());
        }
        Ok(parse_friend(&self.code)?.id)
    }

    pub fn verify(&self, id: PublicKey) -> Result<(), String> {
        if self.id()? != id {
            return Err("This friend code does not match the connected device.".into());
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedProfile {
    key: [u8; 32],
    friends: Vec<Friend>,
}

#[derive(Serialize)]
pub struct Profile {
    pub id: String,
    pub friends: Vec<Friend>,
}

pub struct Identity {
    pub key: SecretKey,
    path: PathBuf,
    friends: Mutex<Vec<Friend>>,
}

impl Identity {
    pub fn load(directory: &Path) -> Result<Self, String> {
        fs::create_dir_all(directory).map_err(storage_error)?;
        let path = directory.join("friends-v1.bin");
        let profile = SavedProfile::open(&path)?;
        let key = SecretKey::from_bytes(&profile.key);
        profile.validate(key.public())?;
        Ok(Self {
            key,
            path,
            friends: Mutex::new(profile.friends),
        })
    }

    pub async fn profile(&self) -> Profile {
        Profile {
            id: self.key.public().to_z32(),
            friends: self.friends.lock().await.clone(),
        }
    }

    pub async fn knows(&self, id: PublicKey) -> bool {
        self.with_friend(id, || ()).await.is_some()
    }

    pub async fn with_friend<T>(&self, id: PublicKey, action: impl FnOnce() -> T) -> Option<T> {
        let friends = self.friends.lock().await;
        friend_index(&friends, id).map(|_| action())
    }

    pub async fn remember(&self, friend: Friend, allow_new: bool) -> Result<(), String> {
        let id = friend.id()?;
        if id == self.key.public() {
            return Err("This is your own friend code.".into());
        }
        self.update(id, Some(friend), allow_new).await
    }

    pub async fn remove(&self, id: PublicKey) -> Result<(), String> {
        self.update(id, None, false).await
    }

    async fn update(
        &self,
        id: PublicKey,
        friend: Option<Friend>,
        allow_new: bool,
    ) -> Result<(), String> {
        let mut current = self.friends.lock().await;
        let mut profile = SavedProfile::snapshot(&self.key, &current);
        if profile.change(id, friend, allow_new)? {
            *current = profile.commit(self.path.clone()).await?;
        }
        Ok(())
    }
}

impl SavedProfile {
    fn snapshot(key: &SecretKey, friends: &[Friend]) -> Self {
        Self {
            key: key.to_bytes(),
            friends: friends.to_vec(),
        }
    }

    fn open(path: &Path) -> Result<Self, String> {
        match File::open(path) {
            Ok(file) => Self::read(file),
            Err(error) if error.kind() == ErrorKind::NotFound => {
                let profile = Self {
                    key: SecretKey::generate().to_bytes(),
                    friends: Vec::new(),
                };
                save(path, &profile, true)?;
                Ok(profile)
            }
            Err(error) => Err(storage_error(error)),
        }
    }

    fn read(file: File) -> Result<Self, String> {
        let mut bytes = Vec::new();
        file.take(MAX_PROFILE_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(storage_error)?;
        if bytes.len() as u64 > MAX_PROFILE_BYTES {
            return Err(INVALID_PROFILE.into());
        }
        let plain = protected::protect(&bytes, false)?;
        serde_json::from_slice(&plain).map_err(|_| INVALID_PROFILE.into())
    }

    fn validate(&self, own: PublicKey) -> Result<(), String> {
        let mut ids = HashSet::from([own]);
        if self.friends.len() > MAX_FRIENDS
            || self
                .friends
                .iter()
                .any(|friend| !friend.id().is_ok_and(|id| ids.insert(id)))
        {
            return Err(INVALID_PROFILE.into());
        }
        Ok(())
    }

    fn change(
        &mut self,
        id: PublicKey,
        friend: Option<Friend>,
        allow_new: bool,
    ) -> Result<bool, String> {
        match friend_index(&self.friends, id) {
            Some(index) => Ok(self.replace(index, friend)),
            None if allow_new => self.add(friend.ok_or(UNKNOWN_FRIEND)?),
            None => Err(UNKNOWN_FRIEND.into()),
        }
    }

    fn replace(&mut self, index: usize, friend: Option<Friend>) -> bool {
        match friend {
            Some(friend) if self.friends[index] == friend => return false,
            Some(friend) => self.friends[index] = friend,
            None => {
                self.friends.remove(index);
            }
        }
        true
    }

    fn add(&mut self, friend: Friend) -> Result<bool, String> {
        if self.friends.len() >= MAX_FRIENDS {
            return Err("Your friends list is full.".into());
        }
        self.friends.push(friend);
        Ok(true)
    }

    async fn commit(self, path: PathBuf) -> Result<Vec<Friend>, String> {
        tokio::task::spawn_blocking(move || {
            save(&path, &self, false)?;
            Ok(self.friends)
        })
        .await
        .map_err(|_| "Could not finish saving your friends list.")?
    }
}

fn friend_index(friends: &[Friend], id: PublicKey) -> Option<usize> {
    friends
        .iter()
        .position(|person| person.id().ok() == Some(id))
}

fn storage_error(error: std::io::Error) -> String {
    format!("Could not access your local friends profile: {error}")
}

fn save(path: &Path, profile: &SavedProfile, create: bool) -> Result<(), String> {
    let plain = serde_json::to_vec(profile).map_err(|_| INVALID_PROFILE)?;
    protected::save(path, &plain, create)
}

#[cfg(test)]
mod tests;
