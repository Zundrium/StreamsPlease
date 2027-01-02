use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum MobileAction {
    Init {
        language: String,
        #[serde(default)]
        hdr: bool,
    },
    Destroy,
    Stop,
    Load {
        url: String,
        start: u32,
    },
    Seek {
        seconds: f64,
    },
    Pause {
        value: bool,
    },
    Mute {
        value: bool,
    },
    Speed {
        value: f64,
    },
    Volume {
        value: f64,
    },
    Language {
        value: String,
    },
    Audio {
        value: String,
    },
    Subtitles {
        value: String,
    },
    Path,
    Position,
    Buffering,
    Viewport {
        top: f64,
        bottom: f64,
        left: f64,
        right: f64,
    },
    Awake {
        value: bool,
    },
    Backdrop {
        value: bool,
    },
    Fullscreen {
        value: bool,
    },
    Background,
}

fn numeric_id(value: &str) -> bool {
    value.bytes().all(|c| c.is_ascii_digit()) && value.parse::<u32>().is_ok()
}

fn media_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.!~*'()%".contains(&b))
}

fn local_media(url: &str, port: u16) -> bool {
    if url.len() > 4096 {
        return false;
    }
    let Some(path) = url.strip_prefix(&format!("http://127.0.0.1:{port}/torrents/")) else {
        return false;
    };
    let mut parts = path.split('/');
    parts.next().is_some_and(numeric_id)
        && parts.next() == Some("stream")
        && parts.next().is_some_and(numeric_id)
        && parts.next().is_some_and(media_name)
        && parts.next().is_none()
}

fn valid_track(value: &str) -> bool {
    matches!(value, "auto" | "no")
        || (value.len() <= 9
            && value.bytes().all(|b| b.is_ascii_digit())
            && value.parse::<u32>().is_ok_and(|id| id > 0))
}

fn valid_language(value: &str) -> bool {
    matches!(value, "en" | "nl,en" | "ja,en")
}

fn valid_settings(action: &MobileAction) -> bool {
    use MobileAction::*;
    match action {
        Init { language, .. } => valid_language(language),
        Language { value } => valid_language(value),
        Audio { value } | Subtitles { value } => valid_track(value),
        Speed { value } => (0.25..=4.0).contains(value),
        Volume { value } => (0.0..=100.0).contains(value),
        _ => false,
    }
}

fn valid_viewport(action: &MobileAction) -> bool {
    let MobileAction::Viewport {
        top,
        bottom,
        left,
        right,
    } = action
    else {
        return false;
    };
    [top, bottom, left, right]
        .into_iter()
        .all(|n| (0.0..=1.0).contains(n))
}

fn validate(action: &MobileAction, port: u16) -> Result<(), String> {
    use MobileAction::*;
    let valid = match action {
        Load { url, start } => *start <= 604_800 && local_media(url, port),
        Seek { seconds } => (0.0..=604_800.0).contains(seconds),
        Viewport { .. } => valid_viewport(action),
        Destroy | Stop | Path | Position | Buffering | Background => true,
        Pause { .. } | Mute { .. } | Awake { .. } => true,
        Backdrop { .. } | Fullscreen { .. } => true,
        _ => valid_settings(action),
    };
    valid
        .then_some(())
        .ok_or_else(|| "Invalid Android player operation.".into())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn mobile_events(
    app: tauri::AppHandle,
    on_event: tauri::ipc::Channel<serde_json::Value>,
) -> Result<(), String> {
    tauri_plugin_streamsplease_mobile::send(
        &app,
        "events",
        serde_json::json!({"channel": on_event}),
    )
    .await
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn mobile_player(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::torrent::TorrentState>,
    action: MobileAction,
) -> Result<serde_json::Value, String> {
    validate(&action, state.stream_port())?;
    tauri_plugin_streamsplease_mobile::send(&app, "player", action).await
}

#[cfg(test)]
mod tests;
