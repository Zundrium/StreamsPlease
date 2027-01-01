use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HdrFormat {
    Hdr10,
    Hlg,
    DolbyVision,
}

#[cfg(windows)]
mod windows;

#[cfg(windows)]
#[tauri::command]
pub async fn hdr_formats(window: tauri::WebviewWindow) -> Result<Vec<HdrFormat>, String> {
    tauri::async_runtime::spawn_blocking(move || windows::formats(&window))
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "Windows could not identify the active display.".into())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn hdr_formats(app: tauri::AppHandle) -> Result<Vec<HdrFormat>, String> {
    tauri_plugin_streamsplease_mobile::send(&app, "hdrFormats", serde_json::json!({})).await
}

#[cfg(not(any(windows, target_os = "android")))]
#[tauri::command]
pub fn hdr_formats() -> Vec<HdrFormat> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_names_are_shared_with_the_player() {
        let names = r#"["hdr10","hlg","dolbyVision"]"#;
        let values = serde_json::from_str::<Vec<HdrFormat>>(names).unwrap();
        assert_eq!(serde_json::to_string(&values).unwrap(), names);
        assert!(serde_json::from_str::<Vec<HdrFormat>>(r#"["10bit"]"#).is_err());
    }
}
