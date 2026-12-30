use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::{
    devices::{Device, Devices},
    library_file::write_export,
};

#[cfg(target_os = "android")]
mod android;
#[cfg(desktop)]
mod desktop;
#[cfg(target_os = "android")]
use android as storage;
#[cfg(desktop)]
use desktop as storage;

pub const LIMIT: usize = 8_000_000;
const INVALID: &str = "Choose a valid StreamsPlease profile file.";
pub const WRONG_FILE: &str = "The selected profile changed. Disconnect and open the correct file.";
#[cfg(desktop)]
const UNAVAILABLE: &str =
    "Cannot read the profile file. Check your Drive connection and file access.";

#[derive(Default)]
pub struct ProfileSync(Mutex<()>);

#[derive(Serialize, Deserialize)]
pub struct ProfileLink {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub devices: Option<Vec<Device>>,
}

#[derive(Serialize, Deserialize)]
struct Grant {
    link: ProfileLink,
    location: String,
}

#[derive(Serialize)]
pub struct ProfileRead {
    pub contents: String,
    pub revision: String,
}

impl ProfileRead {
    pub fn new(contents: String) -> Self {
        Self {
            revision: revision(&contents),
            contents,
        }
    }
}

pub fn profile_id(source: &str) -> Result<String, String> {
    if source.len() > LIMIT {
        return Err("The profile is larger than 8 MB.".into());
    }
    let file: serde_json::Value = serde_json::from_str(source).map_err(|_| INVALID)?;
    if file["format"] != "streamsplease-profile" || file["version"] != 1 {
        return Err(INVALID.into());
    }
    validate_collections(&file)?;
    let id = file["id"].as_str().ok_or(INVALID)?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(INVALID.into());
    }
    Ok(id.into())
}

fn validate_collections(file: &serde_json::Value) -> Result<(), String> {
    for (field, limit) in [("library", 20000), ("ratings", 20000), ("preferences", 16)] {
        if !file[field]
            .as_array()
            .is_some_and(|rows| rows.len() <= limit)
        {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Cannot find app data.")?;
    Ok(dir.join("profile-link.json"))
}

fn saved_grant(app: &AppHandle) -> Result<Option<Grant>, String> {
    let path = config_path(app)?;
    match fs::read(&path) {
        Ok(data) => serde_json::from_slice(&data).map(Some).map_err(|_| {
            "The saved profile link is damaged. Disconnect and choose the file again.".into()
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Cannot read the saved profile link.".into()),
    }
}

fn current(app: &AppHandle, id: &str) -> Result<Grant, String> {
    saved_grant(app)?
        .filter(|grant| grant.link.id == id)
        .ok_or_else(|| WRONG_FILE.into())
}

pub fn revision(source: &str) -> String {
    blake3::hash(source.as_bytes()).to_hex().to_string()
}

async fn serialized<T: Send + 'static>(
    app: AppHandle,
    task: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ProfileSync>();
        let _guard = state.0.lock().map_err(|_| "Profile sync is unavailable.")?;
        task(&app)
    })
    .await
    .map_err(|_| "The profile operation was interrupted.")?
}

async fn file_link(app: &AppHandle) -> Result<Option<ProfileLink>, String> {
    serialized(app.clone(), |app| {
        Ok(saved_grant(app)?.map(|grant| grant.link))
    })
    .await
}

pub async fn has_file(app: &AppHandle) -> Result<bool, String> {
    Ok(file_link(app).await?.is_some())
}

#[tauri::command]
pub async fn profile_status(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
) -> Result<Option<ProfileLink>, String> {
    match file_link(&app).await? {
        Some(link) => Ok(Some(link)),
        None => devices.link().await,
    }
}

#[tauri::command]
pub async fn profile_select(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    initial: Option<String>,
) -> Result<Option<ProfileLink>, String> {
    devices.stop_pairing().await;
    if devices.link().await?.is_some() {
        return Err("Disconnect your linked devices before choosing a profile file.".into());
    }
    serialized(app, move |app| select_file(app, initial.as_deref())).await
}

fn select_file(app: &AppHandle, initial: Option<&str>) -> Result<Option<ProfileLink>, String> {
    if saved_grant(app)?.is_some() {
        return Err("Disconnect before choosing another profile.".into());
    }
    let id = initial.map(profile_id).transpose()?;
    let Some((location, name)) = storage::choose(app, initial.is_some())? else {
        return Ok(None);
    };
    let result = connect(app, &location, name, initial.zip(id));
    if result.is_err() {
        storage::release(app, &location);
    }
    result.map(Some)
}

fn connect(
    app: &AppHandle,
    location: &str,
    name: String,
    initial: Option<(&str, String)>,
) -> Result<ProfileLink, String> {
    let id = if let Some((contents, id)) = initial {
        storage::create(app, location, contents)?;
        id
    } else {
        profile_id(&storage::read(app, location)?)?
    };
    let link = ProfileLink::file(id, name);
    save_grant(app, location, link)
}

impl ProfileLink {
    fn file(id: String, name: String) -> Self {
        Self {
            id,
            name,
            devices: None,
        }
    }
}

fn save_grant(app: &AppHandle, location: &str, link: ProfileLink) -> Result<ProfileLink, String> {
    let grant = Grant {
        location: location.to_owned(),
        link,
    };
    let path = config_path(app)?;
    fs::create_dir_all(path.parent().ok_or("Cannot find app data.")?)
        .map_err(|_| "Cannot create the app data folder.")?;
    write_export(&path, &serde_json::to_string(&grant).map_err(|_| INVALID)?)?;
    Ok(grant.link)
}

#[tauri::command]
pub async fn profile_read(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    id: String,
    device: Option<String>,
) -> Result<ProfileRead, String> {
    if !has_file(&app).await? {
        return devices.read(&id, device.as_deref()).await;
    }
    serialized(app, move |app| read_file(app, &id)).await
}

fn read_file(app: &AppHandle, id: &str) -> Result<ProfileRead, String> {
    let grant = current(app, id)?;
    let contents = storage::read(app, &grant.location)?;
    if profile_id(&contents)? != id {
        return Err(WRONG_FILE.into());
    }
    Ok(ProfileRead::new(contents))
}

#[tauri::command]
pub async fn profile_write(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
    id: String,
    device: Option<String>,
    expected: String,
    contents: String,
) -> Result<bool, String> {
    if has_file(&app).await? {
        return serialized(app, move |app| write_file(app, &id, &expected, &contents)).await;
    }
    devices
        .write(&id, device.as_deref(), expected, contents)
        .await
}

fn write_file(app: &AppHandle, id: &str, expected: &str, contents: &str) -> Result<bool, String> {
    if expected.len() != 64 || profile_id(contents)? != id {
        return Err(WRONG_FILE.into());
    }
    let grant = current(app, id)?;
    storage::update(app, &grant.location, expected, contents)
}

#[tauri::command]
pub async fn profile_disconnect(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
) -> Result<(), String> {
    devices.disconnect().await?;
    serialized(app, disconnect_file).await
}

fn disconnect_file(app: &AppHandle) -> Result<(), String> {
    let grant = saved_grant(app).ok().flatten();
    match fs::remove_file(config_path(app)?) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("Cannot remove the saved profile link.".into()),
    }
    if let Some(grant) = grant {
        storage::release(app, &grant.location);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
