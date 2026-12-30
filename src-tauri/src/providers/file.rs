#[cfg(any(desktop, test))]
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::validate::MAX_DOCUMENT_BYTES;

const MAX_NAME_CHARS: usize = 120;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ConfigFile {
    pub(super) name: String,
    pub(super) document: String,
}

fn file_name(path: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or_default();
    let plain = name.chars().filter(|letter| !letter.is_control());
    let name: String = plain.take(MAX_NAME_CHARS).collect();
    match name.trim() {
        "" => "providers.json".into(),
        name => name.into(),
    }
}

impl ConfigFile {
    pub(crate) const MAX_ENCODED_BYTES: usize = 2 * MAX_DOCUMENT_BYTES;

    pub(crate) fn new(name: &str, document: String) -> Self {
        let name = file_name(name);
        Self { name, document }
    }

    pub(crate) fn is_valid(&self) -> bool {
        file_name(&self.name) == self.name && self.document.len() <= MAX_DOCUMENT_BYTES
    }

    #[cfg(any(desktop, test))]
    pub(super) fn read(path: &Path) -> Result<Self, String> {
        let kind = "provider configuration";
        let document = crate::library_file::read_source(path, MAX_DOCUMENT_BYTES, kind)?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        Ok(Self::new(&name, document))
    }
}

#[cfg(desktop)]
pub(super) async fn choose(app: tauri::AppHandle) -> Result<Option<ConfigFile>, String> {
    let pick = move || {
        let path = crate::library_file::pick_json(&app, "Choose a provider configuration")?;
        path.map(|path| ConfigFile::read(&path)).transpose()
    };
    tauri::async_runtime::spawn_blocking(pick)
        .await
        .map_err(|_| "The file could not be opened.".to_string())?
}

#[cfg(target_os = "android")]
pub(super) async fn choose(app: tauri::AppHandle) -> Result<Option<ConfigFile>, String> {
    let args = serde_json::json!({});
    let file: Option<ConfigFile> =
        tauri_plugin_streamsplease_mobile::send(&app, "chooseProviders", args).await?;
    Ok(file.map(|file| ConfigFile::new(&file.name, file.document)))
}

#[cfg(desktop)]
pub(super) async fn can_choose(_: tauri::AppHandle) -> Result<bool, String> {
    Ok(true)
}

#[cfg(target_os = "android")]
pub(super) async fn can_choose(app: tauri::AppHandle) -> Result<bool, String> {
    tauri_plugin_streamsplease_mobile::send(&app, "canChooseFile", serde_json::json!({})).await
}
