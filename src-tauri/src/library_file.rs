use std::{collections::HashSet, io::Write, path::Path};
#[cfg(any(desktop, test))]
use std::{io::Read, path::PathBuf};

use serde_json::Value;
#[cfg(desktop)]
use tauri_plugin_dialog::{DialogExt, FilePath};

use crate::providers::is_slug;

const MAX_NAME_CHARS: usize = 120;
const LIBRARY_EXPORT_FORMAT: &str = "streamsplease-library";
const LIBRARY_EXPORT_VERSION: u64 = 1;
const MAX_LIBRARY_FILE_BYTES: usize = 5_000_000;
const MAX_LIBRARY_ENTRIES: usize = 10_000;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

pub(crate) fn clean_file_name(path: &str, fallback: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or_default();
    let plain = name.chars().filter(|letter| !letter.is_control());
    let name: String = plain.take(MAX_NAME_CHARS).collect();
    match name.trim() {
        "" => fallback.into(),
        name => name.into(),
    }
}

fn validate_library_export(source: &str) -> Result<(), String> {
    if source.len() > MAX_LIBRARY_FILE_BYTES {
        return Err("The library export is too large.".into());
    }
    let value =
        serde_json::from_str(source).map_err(|_| "The library export is not valid JSON.")?;
    let mut identities = LibraryIdentities::default();
    for entry in library_entries(&value)? {
        identities.record(entry)?;
    }
    Ok(())
}

fn library_entries(value: &Value) -> Result<&[Value], String> {
    if value.get("format").and_then(Value::as_str) != Some(LIBRARY_EXPORT_FORMAT)
        || value.get("version").and_then(Value::as_u64) != Some(LIBRARY_EXPORT_VERSION)
    {
        return Err("The library export has an invalid format.".into());
    }
    value
        .get("entries")
        .and_then(Value::as_array)
        .filter(|entries| entries.len() <= MAX_LIBRARY_ENTRIES)
        .map(Vec::as_slice)
        .ok_or_else(|| "The library export has an invalid entries list.".into())
}

#[derive(Default)]
struct LibraryIdentities<'a> {
    anilist_ids: HashSet<u64>,
    slugs: HashSet<&'a str>,
}

impl<'a> LibraryIdentities<'a> {
    fn record(&mut self, entry: &'a Value) -> Result<(), String> {
        let slug = entry
            .get("slug")
            .and_then(Value::as_str)
            .filter(|slug| is_slug(slug, 160))
            .ok_or("The library export contains an invalid entry.")?;
        if !self.slugs.insert(slug) {
            return Err("The library export contains duplicate shows.".into());
        }
        if let Some(value) = entry.get("anilistId") {
            self.record_anilist_id(value)?;
        }
        Ok(())
    }

    fn record_anilist_id(&mut self, value: &Value) -> Result<(), String> {
        let id = value
            .as_u64()
            .filter(|id| *id > 0 && *id <= MAX_SAFE_INTEGER)
            .ok_or("The library export contains an invalid AniList ID.")?;
        if !self.anilist_ids.insert(id) {
            return Err("The library export contains duplicate shows.".into());
        }
        Ok(())
    }
}

#[cfg(any(desktop, test))]
pub(crate) fn json_file_path(mut path: PathBuf, add_extension: bool) -> Result<PathBuf, String> {
    match path.extension().and_then(|extension| extension.to_str()) {
        Some(extension) if extension.eq_ignore_ascii_case("json") => Ok(path),
        None if add_extension => {
            path.set_extension("json");
            Ok(path)
        }
        _ => Err("Choose a JSON file.".into()),
    }
}

pub(crate) fn write_export(path: &Path, contents: &str) -> Result<(), String> {
    let directory = path.parent().ok_or("The export location is unavailable.")?;
    let mut file = tempfile::NamedTempFile::new_in(directory)
        .map_err(|error| format!("The temporary export file could not be created: {error}"))?;
    file.write_all(contents.as_bytes())
        .map_err(|error| format!("The export could not be written: {error}"))?;
    file.as_file()
        .sync_all()
        .map_err(|error| format!("The export could not be finalized: {error}"))?;
    file.persist(path)
        .map_err(|error| format!("The export could not be saved: {}", error.error))?;
    Ok(())
}

#[cfg(any(desktop, test))]
fn check_size(path: &Path, limit: usize, kind: &str) -> Result<(), String> {
    let metadata = std::fs::metadata(path)
        .map_err(|error| format!("The selected {kind} file could not be inspected: {error}"))?;
    if metadata.len() > limit as u64 {
        return Err(format!("The selected {kind} file is too large."));
    }
    Ok(())
}

#[cfg(any(desktop, test))]
pub(crate) fn read_source(path: &Path, limit: usize, kind: &str) -> Result<String, String> {
    check_size(path, limit, kind)?;
    let file = std::fs::File::open(path)
        .map_err(|error| format!("The selected {kind} file could not be opened: {error}"))?;
    let mut source = String::new();
    file.take(limit as u64 + 1)
        .read_to_string(&mut source)
        .map_err(|error| format!("The selected {kind} file could not be read: {error}"))?;
    if source.len() > limit {
        return Err(format!("The selected {kind} file is too large."));
    }
    Ok(source)
}

#[cfg(target_os = "android")]
fn export_library(app: &tauri::AppHandle, contents: &str) -> Result<bool, String> {
    tauri_plugin_streamsplease_mobile::call(
        app,
        "exportDocument",
        serde_json::json!({"contents": contents, "ratings": false}),
    )
}

#[cfg(target_os = "android")]
fn import_library(app: &tauri::AppHandle) -> Result<Option<String>, String> {
    tauri_plugin_streamsplease_mobile::call(app, "importLibrary", serde_json::json!({}))
}

#[cfg(desktop)]
fn choose_export(app: &tauri::AppHandle) -> Option<FilePath> {
    app.dialog()
        .file()
        .set_title("Export StreamsPlease library")
        .set_file_name("streamsplease-library.json")
        .add_filter("JSON", &["json"])
        .blocking_save_file()
}

#[cfg(desktop)]
fn export_library(app: &tauri::AppHandle, contents: &str) -> Result<bool, String> {
    let Some(path) = choose_export(app) else {
        return Ok(false);
    };
    let path = json_file_path(
        path.into_path()
            .map_err(|error| format!("The export location is unavailable: {error}"))?,
        true,
    )?;
    write_export(&path, contents)?;
    Ok(true)
}

#[cfg(desktop)]
pub(crate) fn pick_file(
    app: &tauri::AppHandle,
    title: &str,
    kind: &str,
    extension: &str,
) -> Result<Option<PathBuf>, String> {
    let dialog = app.dialog().file().set_title(title);
    let path = dialog.add_filter(kind, &[extension]).blocking_pick_file();
    path.map(FilePath::into_path)
        .transpose()
        .map_err(|error| format!("The selected file is unavailable: {error}"))
}

#[cfg(desktop)]
pub(crate) fn pick_json(app: &tauri::AppHandle, title: &str) -> Result<Option<PathBuf>, String> {
    let path = pick_file(app, title, "JSON", "json")?;
    path.map(|path| json_file_path(path, false)).transpose()
}

#[cfg(desktop)]
fn import_library(app: &tauri::AppHandle) -> Result<Option<String>, String> {
    let path = pick_json(app, "Import StreamsPlease library")?;
    path.map(|path| read_source(&path, MAX_LIBRARY_FILE_BYTES, "library"))
        .transpose()
}

#[tauri::command]
pub async fn export_library_file(app: tauri::AppHandle, contents: String) -> Result<bool, String> {
    validate_library_export(&contents)?;
    tauri::async_runtime::spawn_blocking(move || export_library(&app, &contents))
        .await
        .map_err(|error| format!("The library export could not be completed: {error}"))?
}

#[tauri::command]
pub async fn import_library_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || import_library(&app))
        .await
        .map_err(|error| format!("The library import could not be completed: {error}"))?
}

#[cfg(test)]
mod tests;
