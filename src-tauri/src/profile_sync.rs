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
    for (field, limit) in [("library", 20000), ("ratings", 20000), ("preferences", 16)] {
        if !file[field]
            .as_array()
            .is_some_and(|rows| rows.len() <= limit)
        {
            return Err(INVALID.into());
        }
    }
    let id = file["id"].as_str().ok_or(INVALID)?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(INVALID.into());
    }
    Ok(id.into())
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
    serialized(app, move |app| {
        if saved_grant(app)?.is_some() {
            return Err("Disconnect before choosing another profile.".into());
        }
        let id = initial.as_deref().map(profile_id).transpose()?;
        let Some((location, name)) = storage::choose(app, initial.is_some())? else {
            return Ok(None);
        };
        let connect = || {
            let id = match (initial.as_deref(), id) {
                (Some(contents), Some(id)) => {
                    storage::create(app, &location, contents)?;
                    id
                }
                _ => profile_id(&storage::read(app, &location)?)?,
            };
            let grant = Grant {
                location: location.clone(),
                link: ProfileLink {
                    id,
                    name,
                    devices: None,
                },
            };
            let path = config_path(app)?;
            fs::create_dir_all(path.parent().ok_or("Cannot find app data.")?)
                .map_err(|_| "Cannot create the app data folder.")?;
            write_export(&path, &serde_json::to_string(&grant).map_err(|_| INVALID)?)?;
            Ok(Some(grant.link))
        };
        let result = connect();
        if result.is_err() {
            storage::release(app, &location);
        }
        result
    })
    .await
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
    serialized(app, move |app| {
        let grant = current(app, &id)?;
        let contents = storage::read(app, &grant.location)?;
        if profile_id(&contents)? != id {
            return Err(WRONG_FILE.into());
        }
        Ok(ProfileRead::new(contents))
    })
    .await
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
    if !has_file(&app).await? {
        return devices
            .write(&id, device.as_deref(), expected, contents)
            .await;
    }
    serialized(app, move |app| {
        if expected.len() != 64 || profile_id(&contents)? != id {
            return Err(WRONG_FILE.into());
        }
        let grant = current(app, &id)?;
        storage::update(app, &grant.location, &expected, &contents)
    })
    .await
}

#[tauri::command]
pub async fn profile_disconnect(
    app: AppHandle,
    devices: State<'_, Arc<Devices>>,
) -> Result<(), String> {
    devices.disconnect().await?;
    serialized(app, |app| {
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
    })
    .await
}

#[cfg(desktop)]
mod storage {
    use std::{
        fs::{File, OpenOptions},
        io::{Read, Seek, Write},
        path::Path,
    };

    use tauri::AppHandle;
    use tauri_plugin_dialog::DialogExt;

    use super::{revision, LIMIT, UNAVAILABLE};

    const SAVE_FAILED: &str =
        "Cannot update the profile. Check its write permissions and free space.";

    pub fn choose(app: &AppHandle, create: bool) -> Result<Option<(String, String)>, String> {
        let dialog = app
            .dialog()
            .file()
            .add_filter("StreamsPlease profile", &["json"]);
        let choice = if create {
            dialog
                .set_title("Create profile in Google Drive")
                .set_file_name("StreamsPlease.profile.json")
                .blocking_save_file()
        } else {
            dialog
                .set_title("Open existing StreamsPlease profile")
                .blocking_pick_file()
        };
        let Some(choice) = choice else {
            return Ok(None);
        };
        let path = crate::library_file::json_file_path(
            choice.into_path().map_err(|_| UNAVAILABLE)?,
            create,
        )?;
        let name = path
            .file_name()
            .and_then(|part| part.to_str())
            .ok_or(UNAVAILABLE)?;
        Ok(Some((
            path.to_str().ok_or(UNAVAILABLE)?.to_string(),
            name.into(),
        )))
    }

    fn checked_file(location: &str) -> Result<&Path, String> {
        let path = Path::new(location);
        if !path.is_absolute()
            || !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(path)
    }

    fn read_bounded(file: &mut File) -> Result<String, String> {
        let mut contents = String::new();
        file.take(LIMIT as u64 + 1)
            .read_to_string(&mut contents)
            .map_err(|_| UNAVAILABLE)?;
        if contents.len() > LIMIT {
            return Err("The profile is larger than 8 MB.".into());
        }
        Ok(contents)
    }

    pub fn read(_: &AppHandle, location: &str) -> Result<String, String> {
        read_bounded(&mut File::open(checked_file(location)?).map_err(|_| UNAVAILABLE)?)
    }

    pub fn create(_: &AppHandle, location: &str, contents: &str) -> Result<(), String> {
        let path = checked_file(location)?;
        let mut file = File::create_new(path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                "This file already exists. Open it or choose a new name."
            } else {
                SAVE_FAILED
            }
        })?;
        file.write_all(contents.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|_| SAVE_FAILED.into())
    }

    fn replace(file: &mut File, data: &str) -> std::io::Result<()> {
        file.rewind()?;
        file.write_all(data.as_bytes())?;
        file.set_len(data.len() as u64)?;
        file.sync_all()
    }

    pub(super) fn write_if_current(
        path: &Path,
        expected: &str,
        data: &str,
    ) -> Result<bool, String> {
        let mut options = OpenOptions::new();
        options.read(true).write(true);
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut options, 0);
        let mut file = options.open(path).map_err(|_| SAVE_FAILED)?;
        let original = read_bounded(&mut file)?;
        if revision(&original) != expected {
            return Ok(false);
        }
        if replace(&mut file, data).is_err() {
            let _ = replace(&mut file, &original);
            return Err(SAVE_FAILED.into());
        }
        Ok(true)
    }

    pub fn update(
        _: &AppHandle,
        location: &str,
        expected: &str,
        data: &str,
    ) -> Result<bool, String> {
        write_if_current(checked_file(location)?, expected, data)
    }

    pub fn release(_: &AppHandle, _: &str) {}
}

#[cfg(target_os = "android")]
mod storage {
    use serde::Deserialize;
    use serde_json::json;
    use tauri::AppHandle;
    use tauri_plugin_streamsplease_mobile::call;

    use super::{revision, LIMIT};

    #[derive(Deserialize)]
    struct Document {
        uri: String,
        name: String,
    }

    pub fn choose(app: &AppHandle, create: bool) -> Result<Option<(String, String)>, String> {
        let selected: Option<Document> = call(app, "selectProfile", json!({"create": create}))?;
        Ok(selected.map(|file| (file.uri, file.name)))
    }

    pub fn read(app: &AppHandle, location: &str) -> Result<String, String> {
        #[derive(Deserialize)]
        struct Contents {
            contents: String,
        }
        let response: Contents =
            call(app, "readProfile", json!({"uri": location, "limit": LIMIT}))?;
        Ok(response.contents)
    }

    pub fn create(app: &AppHandle, location: &str, contents: &str) -> Result<(), String> {
        call(
            app,
            "writeProfile",
            json!({"uri": location, "contents": contents}),
        )
    }

    pub fn update(
        app: &AppHandle,
        location: &str,
        expected: &str,
        data: &str,
    ) -> Result<bool, String> {
        if revision(&read(app, location)?) != expected {
            return Ok(false);
        }
        create(app, location, data)?;
        Ok(true)
    }

    pub fn release(app: &AppHandle, location: &str) {
        let _ = call::<()>(app, "releaseProfile", json!({"uri": location}));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_profiles_with_a_bounded_envelope_and_identity_are_accepted() {
        let id = "0".repeat(32);
        let valid = serde_json::json!({"format": "streamsplease-profile", "version": 1, "id": id, "library": [], "ratings": [], "preferences": []});
        assert_eq!(profile_id(&valid.to_string()).unwrap(), id);
        for (key, value) in [
            ("format", serde_json::json!("streamsplease-library")),
            ("version", serde_json::json!(2)),
            ("id", serde_json::json!("../")),
            ("library", serde_json::json!(null)),
        ] {
            let mut bad = valid.clone();
            bad[key] = value;
            assert!(profile_id(&bad.to_string()).is_err());
        }
        assert!(profile_id(&" ".repeat(LIMIT + 1)).is_err());
    }

    #[cfg(desktop)]
    #[test]
    fn a_stale_write_cannot_replace_another_devices_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile.json");
        fs::write(&path, "edited elsewhere").unwrap();
        assert!(!storage::write_if_current(&path, &revision("old"), "new").unwrap());
        assert_eq!(fs::read_to_string(&path).unwrap(), "edited elsewhere");
        assert!(storage::write_if_current(&path, &revision("edited elsewhere"), "new").unwrap());
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        fs::remove_file(&path).unwrap();
        assert!(storage::write_if_current(&path, &revision("new"), "lost").is_err());
    }
}
