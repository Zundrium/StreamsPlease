use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

use serde_json::Value;

use super::normalize_info_hash;

const SESSION_FILE_NAME: &str = "session.json";

fn can_restore(torrent: &Value, session_dir: &Path, download_dir: &Path) -> bool {
    let Some(hash) = torrent
        .get("info_hash")
        .and_then(Value::as_str)
        .and_then(normalize_info_hash)
    else {
        return false;
    };
    let folder = torrent.get("output_folder").and_then(Value::as_str);
    folder.is_some_and(|path| Path::new(path) == download_dir.join(&hash))
        && session_dir.join(format!("{hash}.torrent")).is_file()
}

pub(super) fn sanitize_session_database(
    source: &str,
    session_dir: &Path,
    download_dir: &Path,
) -> Option<String> {
    let mut root = serde_json::from_str::<Value>(source).ok()?;
    let torrents = root.get_mut("torrents")?.as_object_mut()?;
    torrents.retain(|_, torrent| can_restore(torrent, session_dir, download_dir));
    serde_json::to_string(&root).ok()
}

pub fn prepare_session_directory(session_dir: &Path, download_dir: &Path) {
    let database = session_dir.join(SESSION_FILE_NAME);
    let Ok(source) = fs::read_to_string(&database) else {
        return;
    };
    let result = match sanitize_session_database(&source, session_dir, download_dir) {
        Some(sanitized) if sanitized != source => fs::write(&database, sanitized),
        Some(_) => Ok(()),
        None => fs::remove_file(&database),
    };
    if let Err(error) = result {
        eprintln!("could not prepare the torrent session database: {error}");
    }
}

pub fn purge_orphaned_media(download_dir: &Path, keep: &HashSet<String>) {
    let Ok(entries) = fs::read_dir(download_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let hash = entry.file_name().to_str().and_then(normalize_info_hash);
        if hash.is_some_and(|hash| keep.contains(&hash)) {
            continue;
        }
        let path = entry.path();
        if let Err(error) = remove_orphan(&path) {
            eprintln!("could not remove cached media {path:?}: {error}");
        }
    }
}

fn remove_orphan(path: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

pub(super) async fn remove_episode(folder: PathBuf) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || match fs::remove_dir_all(&folder) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| format!("The cached episode files could not be removed: {error}"))
}
