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
    let response: Contents = call(app, "readProfile", json!({"uri": location, "limit": LIMIT}))?;
    Ok(response.contents)
}

pub fn create(app: &AppHandle, location: &str, contents: &str) -> Result<(), String> {
    call(
        app,
        "writeProfile",
        json!({"uri": location, "contents": contents}),
    )
}

pub fn update(app: &AppHandle, location: &str, expected: &str, data: &str) -> Result<bool, String> {
    if revision(&read(app, location)?) != expected {
        return Ok(false);
    }
    create(app, location, data)?;
    Ok(true)
}

pub fn release(app: &AppHandle, location: &str) {
    let _ = call::<()>(app, "releaseProfile", json!({"uri": location}));
}
