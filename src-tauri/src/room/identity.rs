use std::{
    collections::HashSet,
    fs::{self, File},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};

use iroh::{PublicKey, SecretKey};
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use tokio::sync::Mutex;

use super::{invite::parse_friend, protocol::is_clean_name};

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
        let profile = match File::open(&path) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(MAX_PROFILE_BYTES + 1)
                    .read_to_end(&mut bytes)
                    .map_err(storage_error)?;
                if bytes.len() as u64 > MAX_PROFILE_BYTES {
                    return Err(INVALID_PROFILE.into());
                }
                let plain = protect(&bytes, false)?;
                serde_json::from_slice::<SavedProfile>(&plain).map_err(|_| INVALID_PROFILE)?
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {
                let profile = SavedProfile {
                    key: SecretKey::generate().to_bytes(),
                    friends: Vec::new(),
                };
                save(&path, &profile, true)?;
                profile
            }
            Err(error) => return Err(storage_error(error)),
        };
        let key = SecretKey::from_bytes(&profile.key);
        let mut ids = HashSet::from([key.public()]);
        if profile.friends.len() > MAX_FRIENDS
            || profile
                .friends
                .iter()
                .any(|friend| !friend.id().is_ok_and(|id| ids.insert(id)))
        {
            return Err(INVALID_PROFILE.into());
        }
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
        friends
            .iter()
            .any(|person| person.id().ok() == Some(id))
            .then(action)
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
        let mut updated = current.clone();
        let index = current
            .iter()
            .position(|person| person.id().ok() == Some(id));
        match (index, friend) {
            (Some(index), Some(friend)) if updated[index] == friend => return Ok(()),
            (Some(index), Some(friend)) => updated[index] = friend,
            (Some(index), None) => {
                updated.remove(index);
            }
            (None, Some(friend)) if allow_new => {
                if updated.len() >= MAX_FRIENDS {
                    return Err("Your friends list is full.".into());
                }
                updated.push(friend);
            }
            _ => return Err("This person is not on your friends list.".into()),
        }
        let profile = SavedProfile {
            key: self.key.to_bytes(),
            friends: updated,
        };
        let path = self.path.clone();
        *current = tokio::task::spawn_blocking(move || {
            save(&path, &profile, false)?;
            Ok::<_, String>(profile.friends)
        })
        .await
        .map_err(|_| "Could not finish saving your friends list.")??;
        Ok(())
    }
}

fn storage_error(error: std::io::Error) -> String {
    format!("Could not access your local friends profile: {error}")
}

fn save(path: &Path, profile: &SavedProfile, create: bool) -> Result<(), String> {
    let plain = serde_json::to_vec(profile).map_err(|_| INVALID_PROFILE)?;
    let bytes = protect(&plain, true)?;
    let mut file =
        NamedTempFile::new_in(path.parent().ok_or(INVALID_PROFILE)?).map_err(storage_error)?;
    file.write_all(&bytes).map_err(storage_error)?;
    file.as_file().sync_all().map_err(storage_error)?;
    if create {
        file.persist_noclobber(path)
    } else {
        file.persist(path)
    }
    .map_err(|error| storage_error(error.error))?;
    Ok(())
}

#[cfg(windows)]
fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows::{
        core::{Array, HSTRING},
        Security::Cryptography::{CryptographicBuffer, DataProtection::DataProtectionProvider},
    };
    let transform = || -> windows::core::Result<Vec<u8>> {
        let buffer = CryptographicBuffer::CreateFromByteArray(bytes)?;
        let result = if encrypt {
            DataProtectionProvider::CreateOverloadExplicit(&HSTRING::from("LOCAL=user"))?
                .ProtectAsync(&buffer)?
                .get()?
        } else {
            DataProtectionProvider::new()?
                .UnprotectAsync(&buffer)?
                .get()?
        };
        let mut output = Array::new();
        CryptographicBuffer::CopyToByteArray(&result, &mut output)?;
        Ok(output.to_vec())
    };
    transform().map_err(|error| {
        format!("Windows could not access your protected friends profile: {error}")
    })
}

#[cfg(not(windows))]
fn protect(bytes: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Ok(bytes.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::room::invite::friend_code;
    use iroh::{defaults::prod::default_relay_map, EndpointAddr, RelayUrl};

    fn contact(id: PublicKey) -> Friend {
        let relay = default_relay_map().urls::<Vec<RelayUrl>>()[0].clone();
        Friend {
            name: "Alex".into(),
            code: friend_code(&EndpointAddr::new(id).with_relay_url(relay)).unwrap(),
        }
    }

    #[tokio::test]
    async fn friends_persist_by_authenticated_id_and_can_be_removed() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Identity::load(dir.path()).unwrap();
        let id = SecretKey::generate().public();
        let mut friend = contact(id);
        assert!(profile
            .remember(contact(profile.key.public()), true)
            .await
            .is_err());
        assert!(friend.verify(profile.key.public()).is_err());
        assert!(profile.remember(friend.clone(), false).await.is_err());
        profile.remember(friend.clone(), true).await.unwrap();
        friend.name = "Renamed".into();
        profile.remember(friend.clone(), false).await.unwrap();
        let restored = Identity::load(dir.path()).unwrap();
        assert_eq!(profile.key.public(), restored.key.public());
        assert_eq!(restored.profile().await.friends, vec![friend]);
        assert!(restored.knows(id).await);
        restored.remove(id).await.unwrap();
        assert!(!Identity::load(dir.path()).unwrap().knows(id).await);
    }

    #[test]
    fn corrupt_profiles_are_never_silently_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("friends-v1.bin");
        fs::write(&path, b"broken").unwrap();
        assert!(Identity::load(dir.path()).is_err());
        assert_eq!(fs::read(path).unwrap(), b"broken");
    }
}
