use std::{
    fs::{File, OpenOptions},
    io::{Read, Seek, Write},
    path::Path,
};

use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, FilePath};

use super::{revision, LIMIT, UNAVAILABLE};

const SAVE_FAILED: &str = "Cannot update the profile. Check its write permissions and free space.";

fn select_path(app: &AppHandle, create: bool) -> Option<FilePath> {
    let files = app.dialog().file();
    let dialog = files.add_filter("StreamsPlease profile", &["json"]);
    if create {
        dialog
            .set_title("Create profile in Google Drive")
            .set_file_name("StreamsPlease.profile.json")
            .blocking_save_file()
    } else {
        dialog
            .set_title("Open existing StreamsPlease profile")
            .blocking_pick_file()
    }
}

pub fn choose(app: &AppHandle, create: bool) -> Result<Option<(String, String)>, String> {
    let Some(choice) = select_path(app, create) else {
        return Ok(None);
    };
    let location = choice.into_path().map_err(|_| UNAVAILABLE)?;
    let path = crate::library_file::json_file_path(location, create)?;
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

fn open_exclusive(path: &Path) -> Result<File, String> {
    let mut options = OpenOptions::new();
    options.read(true).write(true);
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut options, 0);
    options.open(path).map_err(|_| SAVE_FAILED.into())
}

pub(super) fn write_if_current(path: &Path, expected: &str, data: &str) -> Result<bool, String> {
    let mut file = open_exclusive(path)?;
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

pub fn update(_: &AppHandle, location: &str, expected: &str, data: &str) -> Result<bool, String> {
    write_if_current(checked_file(location)?, expected, data)
}

pub fn release(_: &AppHandle, _: &str) {}
